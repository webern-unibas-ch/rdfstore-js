"use strict";

const { QueryFilters, solutionKey, xmlSchema } = require("./query_filters_base");
const Utils = require("./utils");

const QueryFiltersAggregates = {};

// The value of an aggregate's expression for one solution; null if it is unbound or an error, which aggregates skip
const aggregateValue = function (aggregator, bindings, queryEngine, dataset, env) {
    const ebv = QueryFilters.runFilter(aggregator.expression.expression, bindings, queryEngine, dataset, env);
    return QueryFilters.isEbvError(ebv) ? null : ebv;
};

// @todo add more aggregation functions here
QueryFiltersAggregates.runAggregator = function (aggregator, bindingsGroup, queryEngine, dataset, env) {
    if (bindingsGroup == null || bindingsGroup.length === 0) {
        // an aggregate without GROUP BY over no solutions: SPARQL 1.1 defines 0 for COUNT, SUM, AVG and "" for GROUP_CONCAT
        const aggregateType = aggregator.expression?.aggregateType ?? null;
        if (aggregateType === "count" || aggregateType === "sum" || aggregateType === "avg") {
            return { token: "literal", type: xmlSchema + "integer", value: "0" };
        } else if (aggregateType === "group_concat") {
            return { token: "literal", value: "" };
        }
        // MIN, MAX and anything else stay unbound, like an unmatched OPTIONAL variable
        return null;
    } else if (aggregator.token === "variable" && aggregator.kind == "var") {
        return bindingsGroup[0][aggregator.value.value];
    } else if (aggregator.token === "variable" && aggregator.kind === "aliased") {
        if (aggregator.expression.expressionType === "aggregate") {
            const aggregateType = aggregator.expression.aggregateType;
            const isDistinct = aggregator.expression.distinct != null && aggregator.expression.distinct != "";
            if (aggregateType === "max" || aggregateType === "min") {
                // SPARQL defines MIN and MAX by the ORDER BY order, which also orders values that < can't compare
                const sign = aggregateType === "max" ? 1 : -1;
                let best = null;
                for (const solution of bindingsGroup) {
                    const ebv = aggregateValue(aggregator, solution, queryEngine, dataset, env);
                    if (
                        ebv != null &&
                        (best === null ||
                            sign *
                                queryEngine.compareFilteredBindings(
                                    { value: [ebv] },
                                    { value: [best] },
                                    [{ direction: "ASC" }],
                                    env,
                                ) >
                                0)
                    ) {
                        best = ebv;
                    }
                }

                return best === null ? QueryFilters.ebvError() : QueryFilters.resultTerm(best);
            } else if (aggregateType === "count") {
                const distinct = {};
                let count = 0;
                if (aggregator.expression.expression === "*") {
                    if (isDistinct) {
                        for (const solution of bindingsGroup) {
                            const key = solutionKey(solution);
                            if (distinct[key] == null) {
                                distinct[key] = true;
                                count++;
                            }
                        }
                    } else {
                        count = bindingsGroup.length;
                    }
                } else {
                    for (const solution of bindingsGroup) {
                        const ebv = aggregateValue(aggregator, solution, queryEngine, dataset, env);
                        if (ebv != null) {
                            if (isDistinct) {
                                const key = Utils.hashTerm(ebv);
                                if (distinct[key] == null) {
                                    distinct[key] = true;
                                    count++;
                                }
                            } else {
                                count++;
                            }
                        }
                    }
                }

                return { token: "literal", type: xmlSchema + "integer", value: "" + count };
            } else if (aggregateType === "sum" || aggregateType === "avg") {
                const distinct = {};
                let aggregated = { token: "literal", type: xmlSchema + "integer", value: "0" };
                let count = 0;
                for (const solution of bindingsGroup) {
                    const ebv = aggregateValue(aggregator, solution, queryEngine, dataset, env);
                    if (ebv == null) {
                        continue;
                    } else if (!QueryFilters.isNumeric(ebv)) {
                        // a value that is no number makes the aggregate a type error
                        return QueryFilters.ebvError();
                    }
                    if (isDistinct) {
                        const key = Utils.hashTerm(ebv);
                        if (distinct[key] != null) {
                            continue;
                        }
                        distinct[key] = true;
                    }
                    aggregated = QueryFilters.runSumFunction(aggregated, ebv);
                    count++;
                }

                if (aggregateType === "sum" || count === 0) {
                    // AVG of no values is 0, as for an empty group
                    return QueryFilters.resultTerm(aggregated);
                }
                return QueryFilters.resultTerm(
                    QueryFilters.runDivFunction(aggregated, {
                        token: "literal",
                        type: xmlSchema + "integer",
                        value: "" + count,
                    }),
                );
            } else if (aggregateType === "group_concat") {
                const distinct = isDistinct ? new Set() : null;
                const values = [];
                const separator = aggregator.expression.separator ?? " ";
                for (const solution of bindingsGroup) {
                    const term = aggregateValue(aggregator, solution, queryEngine, dataset, env);
                    if (term == null) continue;
                    if (term.token !== "literal" || (term.type != null && term.type !== xmlSchema + "string")) {
                        return QueryFilters.ebvError();
                    }
                    if (distinct) {
                        const key = Utils.hashTerm(term);
                        if (distinct.has(key)) continue;
                        distinct.add(key);
                    }
                    values.push(term.value);
                }

                return { token: "literal", value: values.join(separator) };
            }
        }
    }
};

module.exports = QueryFiltersAggregates;
