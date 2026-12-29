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
    this.groupSolution(solutions, group, dataset, env, (groups) => {
        this.groupScopes(plan, groups, dataset, env, (scopes) => {
            const joined = unit.values == null ? scopes : this.joinGroupValues(plan, scopes, unit.values, dataset, env);
            this.applyOrderBy(plan.order, joined, dataset, env, (orderErr, orderedScopes) => {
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
    });
};

// The scope of each group (groupScope), in order, without the groups that fail a HAVING condition.
QueryEngineGrouping.groupScopes = function (plan, groups, dataset, env, callback) {
    const scopes = [];
    Utils.eachSeries(
        groups,
        (solutions, k) => {
            this.copyDenormalizedBindings(solutions, env.outCache, (denormGroup) => {
                const scope = this.groupScope(plan, denormGroup, dataset, env);
                const passes = plan.having.every(
                    (having) => QueryFilters.ebv(QueryFilters.runFilter(having, scope, this, dataset, env)) === true,
                );
                if (passes) {
                    scopes.push(scope);
                }
                k();
            });
        },
        () => callback(scopes),
    );
};

QueryEngineGrouping.groupSolution = function (bindings, group, dataset, queryEnv, callback) {
    const order = [];
    const filteredBindings = [];
    let initialized = false;
    if (group === "singleGroup") {
        callback([bindings]);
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
                        let orderVariable = null;

                        if (currentOrderClause.token === "var") {
                            orderVariable = currentOrderClause.value;

                            if (!initialized) {
                                order.push(orderVariable);
                            }
                            kk();
                        } else if (currentOrderClause.token === "aliased_expression") {
                            orderVariable = currentOrderClause.alias.value;
                            if (!initialized) {
                                order.push(orderVariable);
                            }

                            if (currentOrderClause.expression.primaryexpression === "var") {
                                currentBindings[currentOrderClause.alias.value] =
                                    currentBindings[currentOrderClause.expression.value.value];
                                kk();
                            } else {
                                this.copyDenormalizedBindings(
                                    [currentBindings],
                                    queryEnv.outCache,
                                    (denormBindings) => {
                                        const filterResultEbv = QueryFilters.runFilter(
                                            currentOrderClause.expression,
                                            denormBindings[0],
                                            this,
                                            dataset,
                                            queryEnv,
                                        );
                                        if (!QueryFilters.isEbvError(filterResultEbv)) {
                                            currentBindings[currentOrderClause.alias.value] =
                                                Terms.resultTerm(filterResultEbv);
                                        } else {
                                            mustAddBindings = false;
                                        }
                                        kk();
                                    },
                                );
                            }
                        } else {
                            // In this case, we create an additional variable in the binding to hold the group variable value:
                            // one per group clause, registered even if the first solution fails to evaluate
                            orderVariable = "groupCondition" + group.indexOf(currentOrderClause);
                            if (!initialized) {
                                order.push(orderVariable);
                            }
                            this.copyDenormalizedBindings([currentBindings], queryEnv.outCache, (denormBindings) => {
                                const filterResultEbv = QueryFilters.runFilter(
                                    currentOrderClause,
                                    denormBindings[0],
                                    this,
                                    dataset,
                                    queryEnv,
                                );
                                if (!QueryFilters.isEbvError(filterResultEbv)) {
                                    currentBindings[orderVariable] = Terms.resultTerm(filterResultEbv);
                                } else {
                                    mustAddBindings = false;
                                }
                                kk();
                            });
                        }
                    },
                    () => {
                        if (!initialized) {
                            initialized = true;
                        }
                        if (mustAddBindings === true) {
                            filteredBindings.push(currentBindings);
                        }
                        k();
                    },
                );
            },
            () => {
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

                callback(groups);
            },
        );
    }
};

// One group's solution as SELECT expressions, HAVING and ORDER BY see it: the group variables, the
// aggregates of the plan and the projected values.
QueryEngineGrouping.groupScope = function (plan, denormGroup, dataset, env) {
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
            env,
        );
        if (!QueryFilters.isEbvError(value)) {
            scope[aggregate.name] = value;
        }
    }
    projectScope(this, plan, scope, denormGroup, dataset, env);
    return scope;
};

/**
 * Binds the projected names of the plan in a scope, in order; an error leaves a name unbound. A single aggregate is
 * computed over denormGroup; without it (null) the aggregates are kept and only the expressions are evaluated. A
 * projected variable that is no group variable is one of the VALUES after the query: only the join binds it.
 */
const projectScope = function (engine, plan, scope, denormGroup, dataset, env) {
    for (const projected of plan.projection) {
        let value;
        if (projected.expression != null) {
            value = QueryFilters.runFilter(projected.expression, scope, engine, dataset, env);
        } else if (denormGroup != null && (projected.item.kind !== "var" || plan.groupVars.includes(projected.name))) {
            value = QueryFilters.runAggregator(projected.item, denormGroup, engine, dataset, env);
        } else {
            continue;
        }
        if (QueryFilters.isEbvError(value)) {
            delete scope[projected.name];
        } else {
            scope[projected.name] = Terms.resultTerm(value);
        }
    }
};

/**
 * The scopes of the groups joined with the rows of the VALUES after the query, which comes after HAVING and before the
 * SELECT expressions (SPARQL 1.1 18.2.4.3): the expressions are evaluated again on the joined scopes. Both sides hold
 * terms.
 */
QueryEngineGrouping.joinGroupValues = function (plan, scopes, values, dataset, env) {
    const joined = QueryPlan.joinBindings(scopes, QueryPlan.valuesBindings(values));
    for (const scope of joined) {
        projectScope(this, plan, scope, null, dataset, env);
    }
    return joined;
};

module.exports = QueryEngineGrouping;
