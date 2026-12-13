"use strict";

const { QueryPlan } = require("./query_plan_base");
const Utils = require("./utils");

/**
 * Functions to build and execute query plans for a particular query
 * using a dynamic programming join algorithm.
 */

// the functions of each concern live in their own module; a name may be defined only once across them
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

/**
 * All BGPs sharing variables are grouped together.
 */
QueryPlan.executeAndBGPsGroups = function (bgps) {
    let groups = {};
    let groupVars = {};
    let groupId = 0;
    let vars;

    // Returns true if the any of the passed vars are in the vars
    // associated to the group.
    const detectVarsInGroup = function (bgpVars, varsOfGroup) {
        for (const variable of bgpVars) {
            const thisVar = "/" + variable + "/";
            if (varsOfGroup.includes(thisVar)) {
                return true;
            }
        }

        return false;
    };

    // Creates a new group merging the vars and the groups
    const mergeGroups = function (bgp, toJoin, newGroups, newGroupVars) {
        let acumGroups = [];
        let acumId = "";
        let acumVars = "";
        for (const gid in toJoin) {
            acumId = acumId + gid; // new group id
            acumGroups = acumGroups.concat(groups[gid]);
            acumVars = acumVars + groupVars[gid]; // @todo bug here? we were not adding...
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
    const idsRight = rightPlan.i.split("_");
    for (const id of idsRight) {
        if (id == "") continue;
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
    if (queryPlan.left == null) {
        QueryPlan.executeEmptyJoinBGP(queryPlan.right, dataset, queryEngine, env, callback);
    } else if (queryPlan.right == null) {
        QueryPlan.executeEmptyJoinBGP(queryPlan.left, dataset, queryEngine, env, callback);
    } else {
        QueryPlan.executeBushyTree(queryPlan.left, dataset, queryEngine, env, (resultsLeft) => {
            if (resultsLeft != null) {
                QueryPlan.executeBushyTree(queryPlan.right, dataset, queryEngine, env, (resultsRight) => {
                    if (resultsRight != null) {
                        callback(QueryPlan.joinBindings2(queryPlan.join, resultsLeft, resultsRight));
                    } else {
                        callback(null);
                    }
                });
            } else {
                callback(null);
            }
        });
    }
};

QueryPlan.executeAndBGPsDPSize = function (allBgps, dataset, queryEngine, env, callback) {
    const groups = QueryPlan.executeAndBGPsGroups(allBgps);
    const groupResults = [];

    Utils.eachSeries(
        groups,
        (groupBgps, k) => {
            // @todo
            // this lambda function should be moved to its named function

            // Build bushy tree for this group
            queryEngine.computeCosts(groupBgps, env, (bgps) => {
                const bestPlans = {};
                const plans = {};
                const sizes = {};

                let maxSize = 1;
                let maxPlan = null;

                const cache = {};

                sizes["1"] = [];

                // Building plans of size 1
                for (let i = 0; i < bgps.length; i++) {
                    const vars = [];

                    delete bgps[i]["variables"];
                    for (const comp in bgps[i]) {
                        if (comp != "_cost") {
                            if (bgps[i][comp].token === "var") {
                                vars.push(bgps[i][comp].value);
                            } else if (bgps[i][comp].token === "blank" && bgps[i][comp].oid == null) {
                                // named like the bindings (buildBindingsFromRange), so blank nodes join
                                vars.push("blank:" + bgps[i][comp].value);
                            }
                        }
                    }

                    plans["_" + i + "_"] = {
                        left: bgps[i],
                        right: null,
                        cost: bgps[i]._cost,
                        i: "_" + i + "_",
                        vars: vars,
                    };
                    const plan = { left: bgps[i], right: null, cost: bgps[i]._cost, i: "_" + i + "_", vars: vars };
                    bestPlans["_" + i + "_"] = plan;
                    delete bgps[i]["_cost"];
                    cache["_" + i + "_"] = true;
                    sizes["1"].push("_" + i + "_");
                    if (maxPlan == null || maxPlan.cost > plan.cost) {
                        maxPlan = plan;
                    }
                }

                // dynamic programming -> build plans of increasing size
                for (let s = 2; s <= bgps.length; s++) {
                    // size
                    for (let sl = 1; sl < s; sl++) {
                        // size left plan
                        const sr = s - sl; // size right plan
                        const leftPlans = sizes["" + sl] || [];
                        const rightPlans = sizes["" + sr] || [];
                        for (const leftId of leftPlans) {
                            for (const rightId of rightPlans) {
                                if (leftId === rightId) continue;
                                const leftPlan = plans[leftId];
                                const rightPlan = plans[rightId];

                                // condition (1)
                                if (QueryPlan.intersectionSize(leftPlan, rightPlan) == 0) {
                                    // condition (2)

                                    if (QueryPlan.connected(leftPlan, rightPlan)) {
                                        maxSize = s;
                                        const p1 = bestPlans[leftPlan.i]; //QueryPlanAsync.bestPlan(leftPlan, bestPlans);
                                        const p2 = bestPlans[rightPlan.i]; //QueryPlanAsync.bestPlan(rightPlan, bestPlans);

                                        const currPlan = QueryPlan.createJoinTree(p1, p2);
                                        if (!cache[currPlan.i]) {
                                            cache[currPlan.i] = true;

                                            let costUnion = currPlan.cost + 1;
                                            if (bestPlans[currPlan.i] != null) {
                                                costUnion = bestPlans[currPlan.i].cost;
                                            }

                                            const acum = sizes[s] || [];
                                            acum.push(currPlan.i);
                                            plans[currPlan.i] = currPlan;
                                            sizes[s] = acum;

                                            if (costUnion > currPlan.cost) {
                                                if (maxSize === s) {
                                                    maxPlan = currPlan;
                                                }
                                                bestPlans[currPlan.i] = currPlan;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                groupResults.push(maxPlan);
                k();
            });
        },
        () => {
            // now execute the Bushy trees and perform
            // cross products between groups
            let acum = null;
            Utils.eachSeries(
                groupResults,
                (tree, k) => {
                    QueryPlan.executeBushyTree(tree, dataset, queryEngine, env, (result) => {
                        if (result) {
                            if (acum == null) {
                                acum = result;
                                k();
                            } else {
                                acum = QueryPlan.crossProductBindings(acum, result);
                                k();
                            }
                        } else {
                            k(new Error("Error executing bushy tree"));
                        }
                    });
                },
                (err) => {
                    if (err) {
                        callback(err);
                    } else {
                        callback(null, acum);
                    }
                },
            );
        },
    );
};

module.exports = {
    QueryPlan: QueryPlan,
};
