"use strict";

const { QueryPlan } = require("./query_plan_base");

const QueryPlanBindings = {};

// Two term objects (no OIDs) for the same RDF term
const sameTerm = function (a, b) {
    return (
        typeof a === "object" &&
        typeof b === "object" &&
        a.token === b.token &&
        a.value == b.value &&
        (a.type || null) === (b.type || null) &&
        (a.lang || null) === (b.lang || null)
    );
};

// Two solutions are compatible if every variable bound in both has the same value: the same OID, or the
// same RDF term for values that are no OIDs (e.g. BIND results). An unbound (null) variable matches anything.
QueryPlanBindings.areCompatibleBindings = function (bindingsA, bindingsB) {
    for (const variable in bindingsA) {
        const a = bindingsA[variable];
        const b = bindingsB[variable];
        if (a != null && b != null && a !== b && !sameTerm(a, b)) {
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

QueryPlanBindings.joinBindings2 = function (bindingVars, bindingsA, bindingsB) {
    const acum = {};
    let variable, variableValue, values, tmp;
    const joined = [];

    for (const bindings of bindingsA) {
        tmp = acum;
        for (let j = 0; j < bindingVars.length; j++) {
            variable = bindingVars[j];
            variableValue = bindings[variable];
            if (j == bindingVars.length - 1) {
                values = tmp[variableValue] || [];
                values.push(bindings);
                tmp[variableValue] = values;
            } else {
                values = tmp[variableValue] || {};
                tmp[variableValue] = values;
                tmp = values;
            }
        }
    }

    for (const bindings of bindingsB) {
        tmp = acum;
        for (let j = 0; j < bindingVars.length; j++) {
            variable = bindingVars[j];
            variableValue = bindings[variable];

            if (tmp[variableValue] != null) {
                if (j == bindingVars.length - 1) {
                    for (const matched of tmp[variableValue]) {
                        joined.push(QueryPlan.mergeBindings(matched, bindings));
                    }
                } else {
                    tmp = tmp[variableValue];
                }
            }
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

// Same rows in the same order as a nested loop over areCompatibleBindings, but each left
// solution is only compared with the right solutions that can match it: those with the same
// OIDs on the shared variables, plus those with a shared variable unbound or bound to a
// non-OID value (e.g. a BIND result). A left solution without an OID key is compared with all.
// An optional leftSolutions Map receives each merged solution -> the left solution it came from.
QueryPlanBindings.hashJoinBindings = function (bindingsA, bindingsB, leftOuter, leftSolutions) {
    const varsA = {};
    const varsB = {};
    const sharedVars = [];
    let i, p, key;
    for (i = 0; i < bindingsA.length; i++) {
        for (p in bindingsA[i]) {
            varsA[p] = true;
        }
    }
    for (i = 0; i < bindingsB.length; i++) {
        for (p in bindingsB[i]) {
            varsB[p] = true;
        }
    }
    for (p in varsB) {
        if (varsA[p] === true) {
            sharedVars.push(p);
        }
    }

    const buckets = {};
    const wildcards = [];
    for (i = 0; i < bindingsB.length; i++) {
        key = oidKey(sharedVars, bindingsB[i]);
        if (key === null) {
            wildcards.push(i);
        } else {
            buckets[key] ??= [];
            buckets[key].push(i);
        }
    }

    const result = [];
    let bindingA, matched;
    const tryJoin = function (j) {
        if (QueryPlan.areCompatibleBindings(bindingA, bindingsB[j])) {
            matched = true;
            const merged = QueryPlan.mergeBindings(bindingA, bindingsB[j]);
            if (leftSolutions != null) {
                leftSolutions.set(merged, bindingA);
            }
            result.push(merged);
        }
    };
    for (i = 0; i < bindingsA.length; i++) {
        bindingA = bindingsA[i];
        matched = false;
        key = oidKey(sharedVars, bindingA);
        if (key === null) {
            for (let j = 0; j < bindingsB.length; j++) {
                tryJoin(j);
            }
        } else {
            // both index lists are ascending: merge them to keep the nested loop's order
            const bucket = buckets[key] || [];
            let b = 0,
                w = 0;
            while (b < bucket.length || w < wildcards.length) {
                if (w === wildcards.length || (b < bucket.length && bucket[b] < wildcards[w])) {
                    tryJoin(bucket[b++]);
                } else {
                    tryJoin(wildcards[w++]);
                }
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
    const seen = new Set();
    const acum = [];
    for (const bindingList of bindingLists) {
        for (const bindings of bindingList) {
            const key = Object.keys(bindings)
                .sort()
                .map((name) => name + "=" + bindings[name])
                .join(" ");
            if (!seen.has(key)) {
                seen.add(key);
                acum.push(bindings);
            }
        }
    }
    return acum;
};

module.exports = QueryPlanBindings;
