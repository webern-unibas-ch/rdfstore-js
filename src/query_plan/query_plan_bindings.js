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

// The solutions of both sides with the same values for the join variables, merged: for each right solution in turn,
// the left solutions with its values, in their order.
QueryPlanBindings.joinBindings2 = function (bindingVars, bindingsA, bindingsB) {
    const joinKey = (bindings) => JSON.stringify(bindingVars.map((variable) => Terms.termKey(bindings[variable])));
    const leftByKey = new Map();
    for (const bindings of bindingsA) {
        const key = joinKey(bindings);
        if (leftByKey.has(key)) {
            leftByKey.get(key).push(bindings);
        } else {
            leftByKey.set(key, [bindings]);
        }
    }

    const joined = [];
    for (const bindings of bindingsB) {
        for (const matched of leftByKey.get(joinKey(bindings)) ?? []) {
            joined.push(QueryPlan.mergeBindings(matched, bindings));
        }
    }
    return joined;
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

// The variables of a list of solutions, as an object variable -> true
const variablesOf = function (rows) {
    const variables = {};
    for (const row of rows) {
        for (const variable in row) {
            variables[variable] = true;
        }
    }
    return variables;
};

// The indexes of the rows by their OID key over the given variables, and those without one, both ascending
const indexesByKey = function (rows, vars) {
    const buckets = new Map();
    const wildcards = [];
    for (const [index, row] of rows.entries()) {
        const key = oidKey(vars, row);
        if (key === null) {
            wildcards.push(index);
        } else if (buckets.has(key)) {
            buckets.get(key).push(index);
        } else {
            buckets.set(key, [index]);
        }
    }
    return { buckets, wildcards };
};

// Two ascending lists of indexes as one ascending list
const mergeAscending = function (indexesA, indexesB) {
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
    const varsA = variablesOf(bindingsA);
    const varsB = variablesOf(bindingsB);
    const sharedVars = Object.keys(varsB).filter((variable) => varsA[variable] === true);
    const { buckets, wildcards } = indexesByKey(bindingsB, sharedVars);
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
