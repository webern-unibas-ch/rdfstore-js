"use strict";

const QueryEngineAggregates = require("./query_engine_aggregates");
const QueryFilters = require("./query_filters").QueryFilters;
const Utils = require("./utils");

const QueryEngineGrouping = {};

QueryEngineGrouping.groupSolution = function (bindings, group, dataset, queryEnv, callback) {
    const order = [];
    const filteredBindings = [];
    let initialized = false;
    const that = this;
    if (group === "singleGroup") {
        callback([bindings]);
    } else {
        Utils.eachSeries(
            bindings,
            function (currentBindings, k) {
                let mustAddBindings = true;

                /**
                 * In this loop, we iterate through all the group clauses and transform the current bindings
                 * according to the group by clauses.
                 * If it is the first iteration we also save in a different array the order for the
                 * grouped variables that will be used later to build the final groups
                 */
                Utils.eachSeries(
                    group,
                    function (currentOrderClause, kk) {
                        let orderVariable = null;

                        if (currentOrderClause.token === "var") {
                            orderVariable = currentOrderClause.value;

                            if (initialized == false) {
                                order.push(orderVariable);
                            }
                            kk();
                        } else if (currentOrderClause.token === "aliased_expression") {
                            orderVariable = currentOrderClause.alias.value;
                            if (initialized == false) {
                                order.push(orderVariable);
                            }

                            if (currentOrderClause.expression.primaryexpression === "var") {
                                currentBindings[currentOrderClause.alias.value] =
                                    currentBindings[currentOrderClause.expression.value.value];
                                kk();
                            } else {
                                that.copyDenormalizedBindings(
                                    [currentBindings],
                                    queryEnv.outCache,
                                    function (denormBindings) {
                                        const filterResultEbv = QueryFilters.runFilter(
                                            currentOrderClause.expression,
                                            denormBindings[0],
                                            that,
                                            dataset,
                                            queryEnv,
                                        );
                                        if (!QueryFilters.isEbvError(filterResultEbv)) {
                                            currentBindings[currentOrderClause.alias.value] =
                                                QueryFilters.resultTerm(filterResultEbv);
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
                            if (initialized == false) {
                                order.push(orderVariable);
                            }
                            that.copyDenormalizedBindings(
                                [currentBindings],
                                queryEnv.outCache,
                                function (denormBindings) {
                                    const filterResultEbv = QueryFilters.runFilter(
                                        currentOrderClause,
                                        denormBindings[0],
                                        that,
                                        dataset,
                                        queryEnv,
                                    );
                                    if (!QueryFilters.isEbvError(filterResultEbv)) {
                                        currentBindings[orderVariable] = filterResultEbv;
                                    } else {
                                        mustAddBindings = false;
                                    }
                                    kk();
                                },
                            );
                        }
                    },
                    function () {
                        if (initialized == false) {
                            initialized = true;
                        }
                        if (mustAddBindings === true) {
                            filteredBindings.push(currentBindings);
                        }
                        k();
                    },
                );
            },
            function () {
                /**
                 * After processing all the bindings, we build the group using the
                 * information stored about the order of the group variables.
                 */
                const dups = {};
                for (const filteredBinding of filteredBindings) {
                    // one entry per group clause, so ("a","bc") and ("ab","c") or 1 and "1" stay apart;
                    // a single OID keeps its plain key and with it the previous (numeric) group order
                    const keyParts = [];
                    for (const groupVar of order) {
                        const maybeObject = filteredBinding[groupVar];
                        if (maybeObject == null) {
                            keyParts.push(null);
                        } else if (typeof maybeObject === "object") {
                            keyParts.push([
                                maybeObject.token,
                                maybeObject.value,
                                maybeObject.type || null,
                                maybeObject.lang || null,
                            ]);
                        } else {
                            keyParts.push(maybeObject);
                        }
                    }
                    const key =
                        keyParts.length === 1 && typeof keyParts[0] !== "object"
                            ? String(keyParts[0])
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
            scope[projected.name] = QueryFilters.resultTerm(value);
        }
    }
    return scope;
};

QueryEngineGrouping.checkGroupSemantics = function (groupVars, projectionVars) {
    if (projectionVars[0].kind === "*") {
        return false;
    }
    // aggregates without GROUP BY ('singleGroup') have no group variables: nothing may be projected without being aggregated
    const projection = {};
    const names = QueryEngineAggregates.groupVariables(groupVars);
    for (const name of names) {
        projection[name] = true;
    }

    for (const projectionVar of projectionVars) {
        if (projectionVar.kind === "var") {
            if (projection[projectionVar.value.value] == null) {
                return false;
            }
        } else if (
            projectionVar.kind === "aliased" &&
            projectionVar.expression &&
            projectionVar.expression.primaryexpression === "var"
        ) {
            if (projection[projectionVar.expression.value.value] == null) {
                return false;
            }
        }
    }

    return true;
};

module.exports = QueryEngineGrouping;
