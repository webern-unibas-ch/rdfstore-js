"use strict";

const QueryEngineGroupPlan = require("./query_engine_group_plan");
const QueryFilters = require("../query_filters/query_filters").QueryFilters;
const Utils = require("../utils");

const QueryEngineModifiers = {};

QueryEngineModifiers.applyModifier = function (modifier, projectedBindings) {
    if (modifier == "DISTINCT") {
        const map = {};
        const result = [];
        for (const bindings of projectedBindings) {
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
    Utils.eachSeries(
        orderFilters,
        (orderFilter, k) => {
            QueryFilters.collect(orderFilter.expression, [modifiedBindings], dataset, outEnv, this, (results) => {
                acum.push(results[0].value);
                k();
            });
        },
        () => {
            callback({ binding: modifiedBindings, value: acum });
        },
    );
};

QueryEngineModifiers.applyOrderBy = function (order, modifiedBindings, dataset, outEnv, callback) {
    const acum = [];
    if (order != null && order.length > 0) {
        Utils.eachSeries(
            modifiedBindings,
            (bindings, k) => {
                this.applySingleOrderBy(order, bindings, dataset, outEnv, (results) => {
                    acum.push(results);
                    k();
                });
            },
            () => {
                acum.sort((a, b) => this.compareFilteredBindings(a, b, order, outEnv));

                const toReturn = [];
                for (const entry of acum) {
                    toReturn.push(entry.binding);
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

// The kinds of terms in ORDER BY order: unbound, blank node, IRI, literal without a datatype or xsd:string (the
// same as a simple literal in RDF 1.1), other literal.
const orderRank = function (term) {
    if (term == null) {
        return 0;
    } else if (term.token === "blank") {
        return 1;
    } else if (term.token === "uri") {
        return 2;
    } else if (untypedOrString(term)) {
        return 3;
    }
    return 4;
};

QueryEngineModifiers.compareFilteredBindings = function (a, b, order, env) {
    for (let i = 0; i < a.value.length; i++) {
        const termA = a.value[i];
        const termB = b.value[i];
        const rankA = orderRank(termA);
        const rankB = orderRank(termB);
        let greater;
        if (rankA !== rankB) {
            greater = rankA > rankB;
        } else if (rankA <= 1 || QueryFilters.runEqualityFunction(termA, termB, [], this, null, env).value === true) {
            // unbound values and blank nodes are equal among themselves, like equal terms: the next key decides
            continue;
        } else {
            greater = QueryFilters.runTotalGtFunction(termA, termB, []).value === true;
        }
        const sign = order[i].direction === "ASC" ? 1 : -1;
        return greater ? sign : -sign;
    }
    return 0;
};

// Adds the SELECT aliases to copies of the solutions (SPARQL 1.1 Extend, before ORDER BY). Expressions are
// evaluated on the terms of the variables they use, not on OIDs; an error leaves the alias unbound.
QueryEngineModifiers.extendBindings = function (projection, results, dataset, env, callback) {
    const aliased = [];
    const used = [];
    for (let j = 0; projection[0].kind !== "*" && j < projection.length; j++) {
        if (projection[j].kind === "aliased") {
            aliased.push(projection[j]);
            QueryEngineGroupPlan.expressionVariables(projection[j].expression, used);
        }
    }
    if (aliased.length === 0) {
        return callback(results);
    }
    const usedBindings = results.map((result) => {
        const usedResult = {};
        for (const variable of used) {
            usedResult[variable] = result[variable];
        }
        return usedResult;
    });
    this.copyDenormalizedBindings(usedBindings, env.outCache, (denormResults) => {
        const expressionEnv = { blanks: {}, outCache: {}, namespaces: env.namespaces, base: env.base };
        const extended = [];
        for (let i = 0; i < results.length; i++) {
            const extendedResult = {};
            for (const p in results[i]) {
                extendedResult[p] = results[i][p];
            }
            for (const item of aliased) {
                const ebv = QueryFilters.runFilter(item.expression, denormResults[i], this, dataset, expressionEnv);
                extendedResult[item.alias.value] = QueryFilters.isEbvError(ebv) ? null : QueryFilters.resultTerm(ebv);
            }
            extended.push(extendedResult);
        }

        callback(extended);
    });
};

QueryEngineModifiers.projectBindings = function (projection, results) {
    if (projection[0].kind === "*") {
        return results;
    }
    return results.map((result) => {
        const projected = {};
        for (const item of projection) {
            const name = item.kind === "aliased" ? item.alias.value : item.value.value;
            projected[name] = result[name];
        }
        return projected;
    });
};

module.exports = QueryEngineModifiers;
