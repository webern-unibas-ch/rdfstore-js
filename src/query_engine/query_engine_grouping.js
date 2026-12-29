"use strict";

const { QueryFilters } = require("../query_filters/query_filters");
const { QueryPlan } = require("../query_plan/query_plan");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineGroupPlan = require("./query_engine_group_plan");

const QueryEngineGrouping = {};

// The rows of a grouped SELECT (`group` from GroupCheck.implicitGroup; its projection checked by
// AbstractQueryTree.parseSelect) over its solutions: one per group that passes HAVING, ordered, projected and
// modified. Calls back with { bindings, denorm: true }, as the rows hold terms.
QueryEngineGrouping.selectGroups = function (unit, group, solutions, dataset, env, callback) {
    const plan = QueryEngineGroupPlan.planGroups(group, unit.projection, unit.having, unit.order);
    scopesBeforeOrder(this, unit, plan, group, solutions, dataset, env, (err, scopes) => {
        if (err != null) {
            return callback(err);
        }
        this.applyOrderBy(plan.order, scopes, dataset, env, (orderErr, orderedScopes) => {
            if (orderErr != null) {
                return callback(orderErr);
            }
            const rows = this.projectBindings(unit, orderedScopes);
            const modifiedRows = this.applyModifier(unit.modifier, rows);
            callback(null, {
                bindings: this.applyLimitOffset(unit.offset, unit.limit, modifiedRows),
                denorm: true,
            });
        });
    });
};

// The scopes as ORDER BY gets them: the solutions grouped (groupSolution), the scopes of the groups that pass HAVING
// (groupScopes), joined with the VALUES after the query (joinGroupValues)
const scopesBeforeOrder = function (engine, unit, plan, group, solutions, dataset, env, callback) {
    engine.groupSolution(solutions, group, dataset, env, (groupErr, groups) => {
        if (groupErr != null) {
            return callback(groupErr);
        }
        engine.groupScopes(plan, groups, dataset, env, (scopesErr, scopes) => {
            if (scopesErr != null) {
                callback(scopesErr);
            } else if (unit.values == null) {
                callback(null, scopes);
            } else {
                engine.joinGroupValues(plan, scopes, unit.values, dataset, env, callback);
            }
        });
    });
};

// Whether a group's scope passes every HAVING condition. The group variables are bound in the pattern of an EXISTS of
// HAVING, as in the WHERE clause.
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
    QueryFilters.preprocessExistentialFilters(expression, [solution], engine, dataset, env, (err, keyEnv) => {
        if (err != null) {
            return callback(err);
        }
        engine.copyDenormalizedBindings([solution], env.outCache, (denormBindings) => {
            callback(null, QueryFilters.runFilter(expression, denormBindings[0], engine, dataset, keyEnv));
        });
    });
};

QueryEngineGrouping.groupSolution = function (bindings, group, dataset, queryEnv, callback) {
    const order = [];
    const filteredBindings = [];
    let initialized = false;
    if (group === "singleGroup") {
        callback(null, [bindings]);
    } else {
        Utils.eachSeries(
            bindings,
            (currentBindings, k) => {
                let mustAddBindings = true;

                /**
                 * In this loop, we iterate through all the group clauses and transform the current bindings
                 * according to the group by clauses.
                 * If it is the first iteration we also save in a different array the order for the
                 * grouped variables that will be used later to build the final groups
                 */
                Utils.eachSeries(
                    group,
                    (currentOrderClause, kk) => {
                        let orderVariable;
                        // the expression whose value the clause binds to orderVariable, if any
                        let expression = null;
                        if (currentOrderClause.token === "var") {
                            orderVariable = currentOrderClause.value;
                        } else if (currentOrderClause.token === "aliased_expression") {
                            orderVariable = currentOrderClause.alias.value;
                            if (currentOrderClause.expression.primaryexpression === "var") {
                                currentBindings[orderVariable] =
                                    currentBindings[currentOrderClause.expression.value.value];
                            } else {
                                expression = currentOrderClause.expression;
                            }
                        } else {
                            // In this case, we create an additional variable in the binding to hold the group variable value:
                            // one per group clause, registered even if the first solution fails to evaluate
                            orderVariable = "groupCondition" + group.indexOf(currentOrderClause);
                            expression = currentOrderClause;
                        }
                        if (!initialized) {
                            order.push(orderVariable);
                        }
                        if (expression == null) {
                            return kk();
                        }
                        groupKeyValue(this, expression, currentBindings, dataset, queryEnv, (err, value) => {
                            if (err != null) {
                                return kk(err);
                            }
                            if (QueryFilters.isEbvError(value)) {
                                mustAddBindings = false;
                            } else {
                                currentBindings[orderVariable] = Terms.resultTerm(value);
                            }
                            kk();
                        });
                    },
                    (err) => {
                        initialized = true;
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

// The aggregates of a plan computed over a group: those inside expressions and the single ones projected
const aggregateExpressions = (plan) => [
    ...plan.aggregates.map((aggregate) => aggregate.expression),
    ...plan.projection.filter((projected) => projected.expression == null).map((projected) => projected.item),
];

// One group's solution as SELECT expressions, HAVING and ORDER BY see it: the group variables, the
// aggregates of the plan and the projected values. The EXISTS of the aggregates' arguments are evaluated for each
// solution of the group.
QueryEngineGrouping.groupScope = function (plan, denormGroup, dataset, env, callback) {
    QueryFilters.preprocessExistentialFilters(
        aggregateExpressions(plan),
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
            projectScope(this, plan, scope, denormGroup, dataset, groupEnv, (projectErr) =>
                projectErr == null ? callback(null, scope) : callback(projectErr),
            );
        },
    );
};

/**
 * Binds the projected names of the plan in a scope, in order; an error leaves a name unbound. A single aggregate is
 * computed over denormGroup (with env, which holds the EXISTS results of its argument); without it (null) the
 * aggregates are kept and only the expressions are evaluated, each with its EXISTS evaluated on the scope, so that they
 * see the names before it. A projected variable that is no group variable is one of the VALUES after the query: only
 * the join binds it.
 */
const projectScope = function (engine, plan, scope, denormGroup, dataset, env, callback) {
    const bind = (projected, value) => {
        if (QueryFilters.isEbvError(value)) {
            delete scope[projected.name];
        } else {
            scope[projected.name] = Terms.resultTerm(value);
        }
    };
    Utils.eachSeries(
        plan.projection,
        (projected, k) => {
            if (projected.expression != null) {
                QueryFilters.preprocessExistentialFilters(
                    projected.expression,
                    [scope],
                    engine,
                    dataset,
                    env,
                    (err, itemEnv) => {
                        if (err != null) {
                            return k(err);
                        }
                        bind(projected, QueryFilters.runFilter(projected.expression, scope, engine, dataset, itemEnv));
                        k();
                    },
                );
            } else {
                if (denormGroup != null && (projected.item.kind !== "var" || plan.groupVars.includes(projected.name))) {
                    bind(projected, QueryFilters.runAggregator(projected.item, denormGroup, engine, dataset, env));
                }
                k();
            }
        },
        callback,
    );
};

/**
 * The scopes of the groups joined with the rows of the VALUES after the query, which comes after HAVING and before the
 * SELECT expressions (SPARQL 1.1 18.2.4.3): the expressions are evaluated again on the joined scopes. Both sides hold
 * terms.
 */
QueryEngineGrouping.joinGroupValues = function (plan, scopes, values, dataset, env, callback) {
    const joined = QueryPlan.joinBindings(scopes, QueryPlan.valuesBindings(values));
    Utils.eachSeries(
        joined,
        (scope, k) => projectScope(this, plan, scope, null, dataset, env, k),
        (err) => (err == null ? callback(null, joined) : callback(err)),
    );
};

module.exports = QueryEngineGrouping;
