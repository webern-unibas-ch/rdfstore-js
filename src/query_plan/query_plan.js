"use strict";

const Utils = require("../utils");

const { QueryPlan } = require("./query_plan_base");

// This file holds the dynamic programming join planner; the functions of each other concern live in their own module,
// and a name may be defined only once across them.
Object.assign(QueryPlan, require("./query_plan_bgp"), require("./query_plan_bindings"));

/**
 * Checks if two plans are connected due to at least on common variable.
 * @param leftPlan
 * @param rightPlan
 * @returns {boolean}
 */
QueryPlan.connected = function (leftPlan, rightPlan) {
    const varsLeft = "/" + leftPlan.vars.join("/") + "/";
    for (const variable of rightPlan.vars) {
        if (varsLeft.includes("/" + variable + "/")) {
            return true;
        }
    }

    return false;
};

// Whether any of the variables of a pattern is among the variables of a group, written as /a/b/
const detectVarsInGroup = function (bgpVars, varsOfGroup) {
    for (const variable of bgpVars) {
        if (varsOfGroup.includes("/" + variable + "/")) {
            return true;
        }
    }

    return false;
};

/**
 * All BGPs sharing variables are grouped together.
 */
QueryPlan.executeAndBGPsGroups = function (bgps) {
    let groups = {};
    let groupVars = {};
    let groupId = 0;
    let vars;

    // Creates a new group merging the vars and the groups
    const mergeGroups = function (bgp, toJoin, newGroups, newGroupVars) {
        let acumGroups = [];
        let acumId = "";
        let acumVars = "";
        for (const gid in toJoin) {
            acumId = acumId + gid; // new group id
            acumGroups = acumGroups.concat(groups[gid]);
            acumVars = acumVars + groupVars[gid];
        }

        acumVars = acumVars + vars.join("/") + "/";
        acumGroups.push(bgp);

        newGroups[acumId] = acumGroups;
        newGroupVars[acumId] = acumVars;
    };

    for (const bgp of bgps) {
        const newGroups = {};
        const newGroupVars = {};

        vars = QueryPlan.variablesInBGP(bgp);
        const toJoin = {};

        for (const nextGroupId in groupVars) {
            if (detectVarsInGroup(vars, groupVars[nextGroupId])) {
                // we need to merge this group fo the next iteration
                toJoin[nextGroupId] = true;
            } else {
                // this group does not need merge for the next iteration
                newGroups[nextGroupId] = groups[nextGroupId];
                newGroupVars[nextGroupId] = groupVars[nextGroupId];
            }
        }

        if (Object.keys(toJoin).length === 0) {
            // we haven't found a single existing group sharing vars
            // with the BGP. We need to create a new group only for this BGP.
            newGroups["g" + groupId] = [bgp];
            newGroupVars["g" + groupId] = "/" + vars.join("/") + "/";
            groupId++;
        } else {
            // We merge all the groups sharing vars with the BGP.
            mergeGroups(bgp, toJoin, newGroups, newGroupVars);
        }

        groups = newGroups;
        groupVars = newGroupVars;
    }

    return Utils.values(groups);
};

/**
 * Checks if there is an intersection between search plans.
 * @param leftPlan
 * @param rightPlan
 * @returns 0 or 1 if there's an intersection
 */
QueryPlan.intersectionSize = function (leftPlan, rightPlan) {
    // the first and last ids are empty: they match nothing, as no plan id contains "__"
    const idsRight = rightPlan.i.split("_");
    for (const id of idsRight) {
        if (leftPlan.i.includes("_" + id + "_")) {
            return 1; // we just need to know if this value is >0
        }
    }
    return 0;
};

/**
 * Creates  a new join tree merging two query plans with shared variables.
 * @param left plan object
 * @param right plan object
 * @returns a new query plan object
 */
QueryPlan.createJoinTree = function (leftPlan, rightPlan) {
    const varsLeft = "/" + leftPlan.vars.join("/") + "/";
    const accumVars = [...leftPlan.vars];

    const join = [];

    // Search for the join vars trying to find shared vars between
    // the left plan and the right plan.
    for (const variable of rightPlan.vars) {
        if (varsLeft.includes("/" + variable + "/")) {
            join.push(variable);
        } else {
            accumVars.push(variable);
        }
    }

    // Creates a new identifier for the join tree using the union
    // of both plans identifiers.
    const rightIds = rightPlan.i.split("_");
    const leftIds = leftPlan.i.split("_");
    const distinct = {};
    for (const id of rightIds) {
        if (id != "") {
            distinct[id] = true;
        }
    }
    for (const id of leftIds) {
        if (id != "") {
            distinct[id] = true;
        }
    }
    const ids = Utils.keys(distinct);

    // Returns the new join tree
    return {
        left: leftPlan,
        right: rightPlan,
        cost: leftPlan.cost + rightPlan.cost,
        i: "_" + ids.sort().join("_") + "_",
        vars: accumVars,
        join: join,
    };
};

/**
 * Algorithm that chooses the best way to execute an execution plan in the query engine.
 * @param treeNode
 * @param dataset
 * @param queryEngine
 * @param env
 * @returns {*}
 */
QueryPlan.executeBushyTree = function (queryPlan, dataset, queryEngine, env, callback) {
    if (queryPlan.right == null) {
        // a leaf: its pattern is on the left
        QueryPlan.executeEmptyJoinBGP(queryPlan.left, dataset, queryEngine, env, callback);
    } else {
        QueryPlan.executeBushyTree(queryPlan.left, dataset, queryEngine, env, (resultsLeft) => {
            QueryPlan.executeBushyTree(queryPlan.right, dataset, queryEngine, env, (resultsRight) => {
                callback(QueryPlan.joinBindings2(queryPlan.join, resultsLeft, resultsRight));
            });
        });
    }
};

// The joins of a plan with each of the right plans that has no pattern in common with it and shares a variable with it
const joinsWith = function (left, rights) {
    return rights
        .filter((right) => QueryPlan.intersectionSize(left, right) === 0 && QueryPlan.connected(left, right))
        .map((right) => QueryPlan.createJoinTree(left, right));
};

// The plans of a size: the joins of the smaller plans with the plans of the rest of the size; plansOfSize[n] holds the
// plans of n patterns, each set of patterns once
const joinPlans = function (plansOfSize, size) {
    const plans = [];
    const ids = new Set();
    for (let leftSize = 1; leftSize < size; leftSize++) {
        for (const left of plansOfSize[leftSize]) {
            for (const plan of joinsWith(left, plansOfSize[size - leftSize])) {
                if (!ids.has(plan.i)) {
                    ids.add(plan.i);
                    plans.push(plan);
                }
            }
        }
    }
    return plans;
};

// The plan of a group of patterns sharing variables, by dynamic programming over the number of patterns: a tree that
// joins each pattern once, on shared variables; a group is connected, so there is a plan of all its patterns
const groupPlan = function (bgps) {
    const plansOfSize = [
        [],
        bgps.map((bgp, i) => ({
            left: bgp,
            right: null,
            cost: bgp._cost,
            i: "_" + i + "_",
            vars: QueryPlan.variablesInBGP(bgp),
        })),
    ];
    for (let size = 2; size <= bgps.length; size++) {
        plansOfSize.push(joinPlans(plansOfSize, size));
    }
    return plansOfSize[bgps.length][0];
};

QueryPlan.executeAndBGPsDPSize = function (allBgps, dataset, queryEngine, env, callback) {
    const groups = QueryPlan.executeAndBGPsGroups(allBgps);
    const groupResults = [];

    Utils.eachSeries(
        groups,
        (groupBgps, k) => {
            queryEngine.computeCosts(groupBgps, env, (bgps) => {
                groupResults.push(groupPlan(bgps));
                k();
            });
        },
        () => {
            // execute the plan of each group; groups share no variables, so their solutions combine as the cross product
            let acum = null;
            Utils.eachSeries(
                groupResults,
                (tree, k) => {
                    QueryPlan.executeBushyTree(tree, dataset, queryEngine, env, (result) => {
                        acum = acum == null ? result : QueryPlan.crossProductBindings(acum, result);
                        k();
                    });
                },
                () => {
                    callback(null, acum);
                },
            );
        },
    );
};

module.exports = {
    QueryPlan: QueryPlan,
};
