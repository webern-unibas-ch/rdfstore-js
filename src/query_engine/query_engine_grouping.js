"use strict";

const { QueryFilters } = require("../query_filters/query_filters");
const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineGroupPlan = require("./query_engine_group_plan");

const QueryEngineGrouping = {};

// The rows of a grouped SELECT (`group` from GroupCheck.implicitGroup) over its solutions: one per group that
// passes HAVING, ordered, projected and modified. Calls back with { bindings, denorm: true }, as the rows hold
// terms, or with an error for a projection the groups don't give.
QueryEngineGrouping.selectGroups = function (unit, group, solutions, dataset, env, callback) {
    if (!GroupCheck.checkGroupSemantics(group, unit.projection)) {
        return callback(new Error("Incompatible Group and Projection variables"));
    }
    const ungrouped = GroupCheck.ungroupedVariable(group, unit.projection, unit.having, unit.order);
    if (ungrouped != null) {
        return callback(new Error("Variable ?" + ungrouped + " is neither grouped nor aggregated"));
    }
    const plan = QueryEngineGroupPlan.planGroups(group, unit.projection, unit.having, unit.order);
    this.groupSolution(solutions, group, dataset, env, (groups) => {
        this.groupScopes(plan, groups, dataset, env, (scopes) => {
            this.applyOrderBy(plan.order, scopes, dataset, env, (orderedScopes) => {
                const rows = orderedScopes.map((scope) => {
                    const row = {};
                    for (const column of plan.projection) {
                        row[column.name] = scope[column.name];
                    }
                    return row;
                });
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
    for (const projected of plan.projection) {
        const value =
            projected.expression == null
                ? QueryFilters.runAggregator(projected.item, denormGroup, this, dataset, env)
                : QueryFilters.runFilter(projected.expression, scope, this, dataset, env);
        // an error leaves the variable unbound
        if (!QueryFilters.isEbvError(value)) {
            scope[projected.name] = Terms.resultTerm(value);
        }
    }
    return scope;
};

module.exports = QueryEngineGrouping;
