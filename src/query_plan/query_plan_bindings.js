"use strict";

const Terms = require("../terms");
const Utils = require("../utils");

const { QueryPlan } = require("./query_plan_base");

const QueryPlanBindings = {};

// Two solutions are compatible if every variable bound in both has the same value: the same OID, or the
// same RDF term for values that are no OIDs (e.g. BIND results). An unbound (null) variable matches anything.
QueryPlanBindings.areCompatibleBindings = function (bindingsA, bindingsB) {
    for (const variable in bindingsA) {
        const a = bindingsA[variable];
        const b = bindingsB[variable];
        // an OID equals only itself (a term object is never in the lexicon); the keys only for two term objects
        if (
            a != null &&
            b != null &&
            a !== b &&
            (typeof a === "number" || typeof b === "number" || Terms.termKey(a) !== Terms.termKey(b))
        ) {
            return false;
        }
    }

    return true;
};

QueryPlanBindings.mergeBindings = function (bindingsA, bindingsB) {
    const merged = {};
    for (const variable in bindingsA) {
        merged[variable] = bindingsA[variable];
    }

    // an unbound value on the right doesn't replace a bound one on the left
    for (const variable in bindingsB) {
        if (bindingsB[variable] != null || !(variable in merged)) {
            merged[variable] = bindingsB[variable];
        }
    }

    return merged;
};

// Whether two solutions share a variable bound in both, other than notShared
const shareVariable = function (bindingsA, bindingsB, notShared) {
    for (const variable in bindingsA) {
        if (bindingsA[variable] != null && bindingsB[variable] != null && variable !== notShared) {
            return true;
        }
    }
    return false;
};

// Key of a solution over the given variables, or null unless all of them are bound to OIDs.
const oidKey = function (vars, bindings) {
    let key = "";
    for (const variable of vars) {
        const value = bindings[variable];
        if (typeof value !== "number") {
            return null;
        }
        key += value + "_";
    }
    return key;
};

/**
 * The left solutions without those that a right solution is compatible with and shares a variable with, in their
 * order (SPARQL 1.1 18.5, Minus). notShared: a variable that must match but doesn't count as shared (the internal
 * variable of an enclosing GRAPH ?g, see AbstractQueryTree). sharesOuterVariable: both sides share a variable of
 * the outer solution of EXISTS, which the solutions lack as its value was put into their patterns (see
 * AbstractQueryTree.bind). Like hashJoinBindings, a left solution is compared only with the right solutions that can
 * match it; a right solution with its OID key matches it.
 */
QueryPlanBindings.minusBindings = function (bindingsA, bindingsB, notShared, sharesOuterVariable = false) {
    const varsA = QueryPlan.variablesOf(bindingsA);
    const commonVars = Object.keys(QueryPlan.variablesOf(bindingsB)).filter((variable) => varsA[variable] === true);
    if (!sharesOuterVariable && !commonVars.some((variable) => variable !== notShared)) {
        return bindingsA;
    }
    // the right solutions by OID key; null: those without one
    const buckets = Utils.groupBy(bindingsB, (bindings) => oidKey(commonVars, bindings));
    const wildcards = buckets.get(null) ?? [];
    const matches = (left, right) =>
        (sharesOuterVariable || shareVariable(left, right, notShared)) && QueryPlan.areCompatibleBindings(left, right);

    return bindingsA.filter((left) => {
        const key = oidKey(commonVars, left);
        if (key !== null && buckets.has(key)) {
            return false;
        }
        return !(key === null ? bindingsB : wildcards).some((right) => matches(left, right));
    });
};

// The solutions of both sides with the same values for the join variables, merged: for each right solution in turn,
// the left solutions with its values, in their order.
QueryPlanBindings.joinBindings2 = function (bindingVars, bindingsA, bindingsB) {
    // the OID key, else the terms' keys as a JSON array, which no OID key equals
    const joinKey = (bindings) =>
        oidKey(bindingVars, bindings) ??
        JSON.stringify(bindingVars.map((variable) => Terms.termKey(bindings[variable])));
    const leftByKey = Utils.groupBy(bindingsA, joinKey);

    const joined = [];
    for (const bindings of bindingsB) {
        for (const matched of leftByKey.get(joinKey(bindings)) ?? []) {
            joined.push(QueryPlan.mergeBindings(matched, bindings));
        }
    }
    return joined;
};

// Two ascending lists of indexes as one ascending list
const mergeAscending = function (indexesA, indexesB) {
    if (indexesB.length === 0) {
        return indexesA;
    }
    const merged = [];
    let a = 0;
    let b = 0;
    while (a < indexesA.length || b < indexesB.length) {
        if (b === indexesB.length || (a < indexesA.length && indexesA[a] < indexesB[b])) {
            merged.push(indexesA[a++]);
        } else {
            merged.push(indexesB[b++]);
        }
    }
    return merged;
};

// Same rows in the same order as a nested loop over areCompatibleBindings, but each left
// solution is only compared with the right solutions that can match it: those with the same
// OIDs on the shared variables, plus those with a shared variable unbound or bound to a
// non-OID value (e.g. a BIND result). A left solution without an OID key is compared with all.
// An optional leftSolutions Map receives each merged solution -> the left solution it came from.
QueryPlanBindings.hashJoinBindings = function (bindingsA, bindingsB, leftOuter, leftSolutions) {
    const varsA = QueryPlan.variablesOf(bindingsA);
    const varsB = QueryPlan.variablesOf(bindingsB);
    const sharedVars = Object.keys(varsB).filter((variable) => varsA[variable] === true);
    // ascending indexes of the right solutions by OID key; null: those without one
    const buckets = Utils.groupBy(bindingsB.keys(), (index) => oidKey(sharedVars, bindingsB[index]));
    const wildcards = buckets.get(null) ?? [];
    const allIndexes = [...bindingsB.keys()];

    const result = [];
    for (const bindingA of bindingsA) {
        const key = oidKey(sharedVars, bindingA);
        // the nested loop's order: the bucket and the wildcards merged by index
        const candidates = key === null ? allIndexes : mergeAscending(buckets.get(key) ?? [], wildcards);
        let matched = false;
        for (const index of candidates) {
            if (QueryPlan.areCompatibleBindings(bindingA, bindingsB[index])) {
                matched = true;
                const merged = QueryPlan.mergeBindings(bindingA, bindingsB[index]);
                leftSolutions?.set(merged, bindingA);
                result.push(merged);
            }
        }
        if (leftOuter && matched === false) {
            // the right side's variables must be present (as null) for further
            // processing, e.g. filtering by not present value (DAWG test bev-6)
            QueryPlan.augmentMissingBindings(bindingA, varsB);
            result.push(bindingA);
        }
    }
    return result;
};

QueryPlanBindings.joinBindings = function (bindingsA, bindingsB) {
    return QueryPlan.hashJoinBindings(bindingsA, bindingsB, false);
};

QueryPlanBindings.augmentMissingBindings = function (bindingA, bindingB) {
    for (const pb in bindingB) {
        if (bindingA[pb] == null) {
            bindingA[pb] = null;
        }
    }
    return bindingA;
};

// The solutions of a VALUES pattern (AbstractQueryTree): one per row, in order, without the variables of UNDEF (null)
QueryPlanBindings.valuesBindings = function (values) {
    return values.rows.map((row) => {
        const bindings = {};
        values.variables.forEach((variable, i) => {
            if (row[i] != null) {
                bindings[variable.value] = row[i];
            }
        });
        return bindings;
    });
};

// The variables of a list of solutions, as an object variable -> true (the form augmentMissingBindings takes)
QueryPlanBindings.variablesOf = function (bindingsList) {
    const variables = {};
    for (const bindings of bindingsList) {
        for (const variable in bindings) {
            variables[variable] = true;
        }
    }
    return variables;
};

QueryPlanBindings.leftOuterJoinBindings = function (bindingsA, bindingsB, leftSolutions) {
    return QueryPlan.hashJoinBindings(bindingsA, bindingsB, true, leftSolutions);
};

QueryPlanBindings.crossProductBindings = function (bindingsA, bindingsB) {
    const result = [];

    for (const bindingA of bindingsA) {
        for (const bindingB of bindingsB) {
            result.push(QueryPlan.mergeBindings(bindingA, bindingB));
        }
    }

    return result;
};

QueryPlanBindings.unionBindings = function (bindingsA, bindingsB) {
    return bindingsA.concat(bindingsB);
};

QueryPlanBindings.unionManyBindings = function (bindingLists) {
    let acum = [];
    for (const bindings of bindingLists) {
        acum = QueryPlan.unionBindings(acum, bindings);
    }

    return acum;
};

/**
 * The bindings of one triple pattern over several graphs without duplicates. The pattern's constants and the
 * values of its variables (OIDs) fix the matched triple, so equal bindings mean the same triple.
 */
QueryPlanBindings.distinctUnionBindings = function (bindingLists) {
    return Utils.distinctBy(bindingLists.flat(), Terms.solutionKey);
};

module.exports = QueryPlanBindings;
