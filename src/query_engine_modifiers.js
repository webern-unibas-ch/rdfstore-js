"use strict";

const QueryEngineAggregates = require("./query_engine_aggregates");
const QueryFilters = require("./query_filters").QueryFilters;
const Utils = require("./utils");

const QueryEngineModifiers = {};

QueryEngineModifiers.applyModifier = function (modifier, projectedBindings) {
    if (modifier == "DISTINCT") {
        const map = {};
        const result = [];
        for (let i = 0; i < projectedBindings.length; i++) {
            const bindings = projectedBindings[i];
            let key = "";

            // if no projection variables hash is passed, all the bound
            // variable in the current bindings will be used.
            for (const p in bindings) {
                // hashing the object
                const obj = bindings[p];
                if (obj == null) {
                    key = key + p + "null";
                } else if (obj.token == "literal") {
                    if (obj.value != null) {
                        key = key + obj.value;
                    }
                    if (obj.lang != null) {
                        key = key + obj.lang;
                    }
                    if (obj.type != null) {
                        key = key + obj.type;
                    }
                } else if (obj.value) {
                    key = key + p + obj.value;
                } else {
                    key = key + p + obj;
                }
            }

            if (map[key] == null) {
                // this will preserve the order in projectedBindings
                result.push(bindings);
                map[key] = true;
            }
        }
        return result;
    } else {
        return projectedBindings;
    }
};

QueryEngineModifiers.applyLimitOffset = function (offset, limit, bindings) {
    if (limit == null && offset == null) {
        return bindings;
    }

    if (offset == null) {
        offset = 0;
    }

    if (limit == null) {
        limit = bindings.length;
    } else {
        limit = offset + limit;
    }

    return bindings.slice(offset, limit);
};

QueryEngineModifiers.applySingleOrderBy = function (orderFilters, modifiedBindings, dataset, outEnv, callback) {
    const acum = [];
    const that = this;
    Utils.eachSeries(
        orderFilters,
        function (orderFilter, k) {
            QueryFilters.collect(orderFilter.expression, [modifiedBindings], dataset, outEnv, that, function (results) {
                acum.push(results[0].value);
                k();
            });
        },
        function () {
            callback({ binding: modifiedBindings, value: acum });
        },
    );
};

QueryEngineModifiers.applyOrderBy = function (order, modifiedBindings, dataset, outEnv, callback) {
    const that = this;
    const acum = [];
    if (order != null && order.length > 0) {
        Utils.eachSeries(
            modifiedBindings,
            function (bindings, k) {
                that.applySingleOrderBy(order, bindings, dataset, outEnv, function (results) {
                    acum.push(results);
                    k();
                });
            },
            function () {
                acum.sort(function (a, b) {
                    return that.compareFilteredBindings(a, b, order, outEnv);
                });

                const toReturn = [];
                for (let i = 0; i < acum.length; i++) {
                    toReturn.push(acum[i].binding);
                }

                callback(toReturn);
            },
        );
    } else {
        callback(modifiedBindings);
    }
};

const untypedOrString = function (term) {
    return term.token === "literal" && (term.type == null || QueryFilters.isXsdType("string", term));
};

QueryEngineModifiers.compareFilteredBindings = function (a, b, order, env) {
    const found = false;
    let i = 0;
    while (!found) {
        if (i == a.value.length) {
            return 0;
        }
        const direction = order[i].direction;
        let filterResult;

        // unbound first
        if (a.value[i] == null && b.value[i] == null) {
            i++;
            continue;
        } else if (a.value[i] == null) {
            filterResult = { value: false };
        } else if (b.value[i] == null) {
            filterResult = { value: true };
        } else
            // blanks
            if (a.value[i].token === "blank" && b.value[i].token === "blank") {
                i++;
                continue;
            } else if (a.value[i].token === "blank") {
                filterResult = { value: false };
            } else if (b.value[i].token === "blank") {
                filterResult = { value: true };
            } else
                // uris
                if (a.value[i].token === "uri" && b.value[i].token === "uri") {
                    if (QueryFilters.runEqualityFunction(a.value[i], b.value[i], [], this, null, env).value == true) {
                        i++;
                        continue;
                    } else {
                        filterResult = QueryFilters.runTotalGtFunction(a.value[i], b.value[i], []);
                    }
                } else if (a.value[i].token === "uri") {
                    filterResult = { value: false };
                } else if (b.value[i].token === "uri") {
                    filterResult = { value: true };
                } else
                    // literals without a datatype, and xsd:string (the same as a simple literal in RDF 1.1)
                    if (untypedOrString(a.value[i]) && untypedOrString(b.value[i])) {
                        if (
                            QueryFilters.runEqualityFunction(a.value[i], b.value[i], [], this, null, env).value == true
                        ) {
                            i++;
                            continue;
                        } else {
                            filterResult = QueryFilters.runTotalGtFunction(a.value[i], b.value[i], []);
                        }
                    } else if (untypedOrString(a.value[i])) {
                        filterResult = { value: false };
                    } else if (untypedOrString(b.value[i])) {
                        filterResult = { value: true };
                    } else
                        // literals
                        if (
                            QueryFilters.runEqualityFunction(a.value[i], b.value[i], [], this, null, env).value == true
                        ) {
                            i++;
                            continue;
                        } else {
                            filterResult = QueryFilters.runTotalGtFunction(a.value[i], b.value[i], []);
                        }

        // choose value for comparison based on the direction
        if (filterResult.value == true) {
            if (direction === "ASC") {
                return 1;
            } else {
                return -1;
            }
        } else {
            if (direction === "ASC") {
                return -1;
            } else {
                return 1;
            }
        }
    }
};

// Adds the SELECT aliases to copies of the solutions (SPARQL 1.1 Extend, before ORDER BY). Expressions are
// evaluated on the terms of the variables they use, not on OIDs; an error leaves the alias unbound.
QueryEngineModifiers.extendBindings = function (projection, results, dataset, env, callback) {
    const aliased = [];
    const used = [];
    for (let j = 0; projection[0].kind !== "*" && j < projection.length; j++) {
        if (projection[j].kind === "aliased") {
            aliased.push(projection[j]);
            QueryEngineAggregates.expressionVariables(projection[j].expression, used);
        }
    }
    if (aliased.length === 0) {
        return callback(results);
    }
    const usedBindings = results.map(function (result) {
        const usedResult = {};
        for (let u = 0; u < used.length; u++) {
            usedResult[used[u]] = result[used[u]];
        }
        return usedResult;
    });
    const that = this;
    this.copyDenormalizedBindings(usedBindings, env.outCache, function (denormResults) {
        const expressionEnv = { blanks: {}, outCache: {}, namespaces: env.namespaces, base: env.base };
        const extended = [];
        for (let i = 0; i < results.length; i++) {
            const extendedResult = {};
            for (const p in results[i]) {
                extendedResult[p] = results[i][p];
            }
            for (let j = 0; j < aliased.length; j++) {
                const ebv = QueryFilters.runFilter(
                    aliased[j].expression,
                    denormResults[i],
                    that,
                    dataset,
                    expressionEnv,
                );
                extendedResult[aliased[j].alias.value] = QueryFilters.isEbvError(ebv)
                    ? null
                    : QueryFilters.resultTerm(ebv);
            }
            extended.push(extendedResult);
        }

        if (env.unsupportedFeature == null) env.unsupportedFeature = expressionEnv.unsupportedFeature;
        callback(extended);
    });
};

QueryEngineModifiers.projectBindings = function (projection, results) {
    if (projection[0].kind === "*") {
        return results;
    }
    return results.map(function (result) {
        const projected = {};
        for (let j = 0; j < projection.length; j++) {
            const name = projection[j].kind === "aliased" ? projection[j].alias.value : projection[j].value.value;
            projected[name] = result[name];
        }
        return projected;
    });
};

module.exports = QueryEngineModifiers;
