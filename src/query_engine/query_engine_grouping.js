"use strict";

const { QueryFilters } = require("../query_filters/query_filters");
const { QueryPlan } = require("../query_plan/query_plan");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineGroupPlan = require("./query_engine_group_plan");

const QueryEngineGrouping = {};

/**
 * The rows of a grouped SELECT (`group` from GroupCheck.implicitGroup; checked by AbstractQueryTree.parseSelect) over
 * its solutions, in the steps of SPARQL 1.1 18.2.4.1: the solutions grouped, the aggregates of each group, the groups
 * that pass HAVING, joined with the VALUES after the query, extended by the SELECT expressions, then ordered, projected
 * and modified. Calls back with { bindings, denorm: true }, as the rows hold terms.
 */
QueryEngineGrouping.selectGroups = function (unit, group, solutions, dataset, env, callback) {
    const valuesVars = (unit.values?.variables ?? []).map((variable) => variable.value);
    const plan = QueryEngineGroupPlan.planGroups(group, unit.projection, unit.having, unit.order, valuesVars);
    Utils.seq(
        (k) => this.groupSolution(solutions, group, dataset, env, k),
        (groups, k) => this.groupScopes(plan, groups, dataset, env, k),
        (scopes, k) => k(null, unit.values == null ? scopes : this.joinGroupValues(scopes, unit.values)),
        (scopes, k) => this.extendScopes(plan, scopes, dataset, env, k),
        (scopes, k) => this.applyOrderBy(plan.order, scopes, dataset, env, k),
    )((err, orderedScopes) => {
        if (err != null) {
            return callback(err);
        }
        const rows = this.projectBindings(unit, orderedScopes);
        const modifiedRows = this.applyModifier(unit.modifier, rows);
        callback(null, {
            bindings: this.applyLimitOffset(unit.offset, unit.limit, modifiedRows),
            denorm: true,
        });
    });
};

// Whether a group's scope (groupScope) passes every HAVING condition; the pattern of an EXISTS of HAVING is bound with
// that scope, the group variables, as SPARQL 1.1 18.2.4.2 hides the SELECT expressions from HAVING
const passesHaving = function (engine, plan, scope, dataset, env, callback) {
    QueryFilters.preprocessExistentialFilters(plan.having, [scope], engine, dataset, env, (err, havingEnv) => {
        if (err != null) {
            return callback(err);
        }
        const passes = plan.having.every(
            (having) => QueryFilters.ebv(QueryFilters.runFilter(having, scope, engine, dataset, havingEnv)) === true,
        );
        callback(null, passes);
    });
};

// The scope of each group (groupScope), in order, without the groups that fail a HAVING condition.
QueryEngineGrouping.groupScopes = function (plan, groups, dataset, env, callback) {
    const scopes = [];
    Utils.eachSeries(
        groups,
        (solutions, k) => {
            this.copyDenormalizedBindings(solutions, env.outCache, (denormGroup) => {
                this.groupScope(plan, denormGroup, dataset, env, (err, scope) => {
                    if (err != null) {
                        return k(err);
                    }
                    passesHaving(this, plan, scope, dataset, env, (havingErr, passes) => {
                        if (havingErr != null) {
                            return k(havingErr);
                        }
                        if (passes) {
                            scopes.push(scope);
                        }
                        k();
                    });
                });
            });
        },
        (err) => (err == null ? callback(null, scopes) : callback(err)),
    );
};

// The value of a GROUP BY expression for a solution, its EXISTS evaluated first: a term or an error
const groupKeyValue = function (engine, expression, solution, dataset, env, callback) {
    engine.copyDenormalizedBindings([solution], env.outCache, (denormBindings) => {
        QueryFilters.runFilterEach(expression, denormBindings, engine, dataset, env, (err, values) =>
            err == null ? callback(null, values[0]) : callback(err),
        );
    });
};

// The variable a GROUP BY clause binds: the variable itself, the alias, or for an expression without an alias a
// variable of its own per clause
const groupClauseVariable = function (clause, index) {
    if (clause.token === "var") {
        return clause.value;
    } else if (clause.token === "aliased_expression") {
        return clause.alias.value;
    }
    return "groupCondition" + index;
};

QueryEngineGrouping.groupSolution = function (bindings, group, dataset, queryEnv, callback) {
    const filteredBindings = [];
    if (group === "singleGroup") {
        callback(null, [bindings]);
    } else {
        const order = group.map((clause, index) => groupClauseVariable(clause, index));
        Utils.eachSeries(
            bindings,
            (currentBindings, k) => {
                let mustAddBindings = true;

                // binds the value of each group clause in the solution; one whose expression is an error drops it
                Utils.eachSeries(
                    [...group.entries()],
                    ([index, clause], kk) => {
                        if (clause.token === "var") {
                            return kk();
                        } else if (
                            clause.token === "aliased_expression" &&
                            clause.expression.primaryexpression === "var"
                        ) {
                            currentBindings[order[index]] = currentBindings[clause.expression.value.value];
                            return kk();
                        }
                        const expression = clause.token === "aliased_expression" ? clause.expression : clause;
                        groupKeyValue(this, expression, currentBindings, dataset, queryEnv, (err, value) => {
                            if (err != null) {
                                return kk(err);
                            }
                            if (QueryFilters.isEbvError(value)) {
                                mustAddBindings = false;
                            } else {
                                currentBindings[order[index]] = Terms.resultTerm(value);
                            }
                            kk();
                        });
                    },
                    (err) => {
                        if (err != null) {
                            return k(err);
                        }
                        if (mustAddBindings === true) {
                            filteredBindings.push(currentBindings);
                        }
                        k();
                    },
                );
            },
            (err) => {
                if (err != null) {
                    return callback(err);
                }
                /**
                 * After processing all the bindings, we build the group using the
                 * information stored about the order of the group variables.
                 */
                const dups = {};
                for (const filteredBinding of filteredBindings) {
                    // one entry per group clause, so ("a","bc") and ("ab","c") stay apart; a single OID keeps its
                    // plain key, so such groups come in the order of their OIDs
                    const keyParts = order.map((groupVar) => Terms.termKey(filteredBinding[groupVar]));
                    const key =
                        keyParts.length === 1 && typeof filteredBinding[order[0]] === "number"
                            ? keyParts[0]
                            : JSON.stringify(keyParts);

                    if (dups[key] == null) {
                        dups[key] = [filteredBinding];
                    } else {
                        dups[key].push(filteredBinding);
                    }
                }

                // The final result is an array of arrays with all the groups
                const groups = [];

                for (const k in dups) {
                    groups.push(dups[k]);
                }

                callback(null, groups);
            },
        );
    }
};

// One group's solution as HAVING sees it: the group variables and the aggregates of the plan (SPARQL 1.1 18.2.4.1).
// The EXISTS of the aggregates' arguments are evaluated for each solution of the group.
QueryEngineGrouping.groupScope = function (plan, denormGroup, dataset, env, callback) {
    QueryFilters.preprocessExistentialFilters(
        plan.aggregates.map((aggregate) => aggregate.expression),
        denormGroup,
        this,
        dataset,
        env,
        (err, groupEnv) => {
            if (err != null) {
                return callback(err);
            }
            const scope = {};
            for (const groupVar of plan.groupVars) {
                scope[groupVar] = denormGroup.length > 0 ? denormGroup[0][groupVar] : null;
            }
            for (const aggregate of plan.aggregates) {
                const value = QueryFilters.runAggregator(
                    { token: "variable", kind: "aliased", expression: aggregate.expression },
                    denormGroup,
                    this,
                    dataset,
                    groupEnv,
                );
                if (!QueryFilters.isEbvError(value)) {
                    scope[aggregate.name] = value;
                }
            }
            callback(null, scope);
        },
    );
};

// The scopes of the groups joined with the rows of the VALUES after the query, which comes after HAVING and before the
// SELECT expressions (SPARQL 1.1 18.2.4.3). Both sides hold terms.
QueryEngineGrouping.joinGroupValues = function (scopes, values) {
    return QueryPlan.joinBindings(scopes, QueryPlan.valuesBindings(values));
};

// Binds the names of the SELECT expressions in each scope, in order, so that an expression sees the names before it
// (SPARQL 1.1 18.2.4.4); each is evaluated with its EXISTS, an error leaves its name unbound. A projected variable is
// bound by GROUP BY or by the VALUES after the query.
QueryEngineGrouping.extendScopes = function (plan, scopes, dataset, env, callback) {
    const expressions = plan.projection.filter((projected) => projected.expression != null);
    const extend = (scope, projected, k) => {
        QueryFilters.runFilterEach(projected.expression, [scope], this, dataset, env, (err, values) => {
            if (err != null) {
                return k(err);
            }
            if (QueryFilters.isEbvError(values[0])) {
                delete scope[projected.name];
            } else {
                scope[projected.name] = Terms.resultTerm(values[0]);
            }
            k();
        });
    };
    Utils.eachSeries(
        scopes,
        (scope, k) => Utils.eachSeries(expressions, (projected, kk) => extend(scope, projected, kk), k),
        (err) => (err == null ? callback(null, scopes) : callback(err)),
    );
};

module.exports = QueryEngineGrouping;
