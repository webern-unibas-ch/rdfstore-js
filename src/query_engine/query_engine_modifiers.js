"use strict";

const { QueryFilters } = require("../query_filters/query_filters");
const { AbstractQueryTree } = require("../sparql/abstract_query_tree");
const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineModifiers = {};

// DISTINCT keeps the first of equal solutions, in their order
QueryEngineModifiers.applyModifier = function (modifier, projectedBindings) {
    return modifier == "DISTINCT" ? Utils.distinctBy(projectedBindings, Terms.solutionKey) : projectedBindings;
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

// Adds the SELECT aliases to copies of the solutions (SPARQL 1.1 Extend, before ORDER BY), in order, so that an
// expression sees the aliases before it. Expressions are evaluated on the terms of the variables they use, not on
// OIDs; an error leaves the alias unbound.
QueryEngineModifiers.extendBindings = function (projection, results, dataset, env, callback) {
    const aliased = [];
    const used = [];
    for (let j = 0; projection[0].kind !== "*" && j < projection.length; j++) {
        if (projection[j].kind === "aliased") {
            aliased.push(projection[j]);
            GroupCheck.expressionVariables(projection[j].expression, used);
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
        const expressionEnv = { blanks: {}, outCache: {} };
        const extended = [];
        for (const [i, result] of results.entries()) {
            const extendedResult = {};
            for (const p in result) {
                extendedResult[p] = result[p];
            }
            const scope = denormResults[i];
            for (const item of aliased) {
                const ebv = QueryFilters.runFilter(item.expression, scope, this, dataset, expressionEnv);
                const value = QueryFilters.isEbvError(ebv) ? null : Terms.resultTerm(ebv);
                extendedResult[item.alias.value] = value;
                scope[item.alias.value] = value;
            }
            extended.push(extendedResult);
        }

        callback(extended);
    });
};

/**
 * The solutions of a SELECT unit with only the variables it projects (AbstractQueryTree.projectedVariables), in that
 * order; a variable a solution doesn't bind is undefined, which the caller gets as null. The solutions of the other
 * units (ASK, CONSTRUCT, the WHERE part of an update) stay as they are.
 */
QueryEngineModifiers.projectBindings = function (unit, results) {
    if (unit.kind !== "select") {
        return results;
    }
    const names = AbstractQueryTree.projectedVariables(unit);
    return results.map((result) => {
        const projected = {};
        for (const name of names) {
            projected[name] = result[name];
        }
        return projected;
    });
};

module.exports = QueryEngineModifiers;
