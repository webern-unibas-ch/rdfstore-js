"use strict";

const Utils = require("../utils");

const { QueryPlan } = require("./query_plan_base");

const QueryPlanBgp = {};

/**
 * Finds variable in a BGP. Variables can be actual variables or blank nodes.
 * The variables are returned as an array and assigned as a property of the BGP object.
 * @param bgp
 * @returns Array with the found variables.
 */
QueryPlanBgp.variablesInBGP = function (bgp) {
    // may be cached in the pattern
    let variables = bgp.variables;
    if (variables) {
        return variables;
    }

    const components = bgp.value || bgp;
    variables = [];
    for (const comp in components) {
        if (components[comp]?.token === "var") {
            variables.push(components[comp].value);
        } else if (components[comp]?.token === "blank" && components[comp].oid == null) {
            // a blank node with an OID is a bound blank node of the store (EXISTS), so a constant
            variables.push("blank:" + components[comp].value);
        }
    }
    bgp.variables = variables;

    return variables;
};

QueryPlanBgp.executeEmptyJoinBGP = function (bgp, dataset, queryEngine, queryEnv, callback) {
    return QueryPlan.executeBGPDatasets(bgp, dataset, queryEngine, queryEnv, callback);
};

QueryPlanBgp.executeBGPDatasets = function (bgp, dataset, queryEngine, queryEnv, callback) {
    // avoid duplicate queries in the same graph
    // merge of graphs is not guaranteed here.
    const duplicates = {};

    if (bgp.graph == null) {
        //union through all default graph(s)
        const acum = [];
        Utils.eachSeries(
            dataset.implicit,
            (implicitGraph, k) => {
                if (duplicates[implicitGraph.oid] == null) {
                    duplicates[implicitGraph.oid] = true;
                    bgp.graph = implicitGraph; //.oid
                    queryEngine.rangeQuery(bgp, queryEnv, (results) => {
                        results = QueryPlan.buildBindingsFromRange(results, bgp);
                        acum.push(results);
                        k();
                    });
                } else {
                    k();
                }
            },
            () => {
                // the default graph is the RDF merge of these graphs: a triple in several of them counts once
                callback(acum.length > 1 ? QueryPlan.distinctUnionBindings(acum) : QueryPlan.unionManyBindings(acum));
            },
        );
    } else if (bgp.graph.token === "var") {
        // union through all named datasets
        const graphVar = bgp.graph.value;
        let acum = [];

        Utils.eachSeries(
            dataset.named,
            (graph, k) => {
                if (duplicates[graph.oid] == null) {
                    duplicates[graph.oid] = true;
                    bgp.graph = graph; //.oid
                    if (acum != null) {
                        queryEngine.rangeQuery(bgp, queryEnv, (results) => {
                            if (results != null) {
                                results = QueryPlan.buildBindingsFromRange(results, bgp);
                                // add the graph bound variable to the result
                                for (const result of results) {
                                    result[graphVar] = graph.oid;
                                }
                                acum.push(results);
                            } else {
                                acum = null;
                            }
                            k();
                        });
                    } else {
                        k();
                    }
                } else {
                    k();
                }
            },
            () => {
                if (acum == null) {
                    callback(null);
                } else {
                    const acumBindings = QueryPlan.unionManyBindings(acum);
                    callback(acumBindings);
                }
            },
        );
    } else {
        // a graph IRI: match it, if the query names named graphs only one of them
        const match = function () {
            queryEngine.rangeQuery(bgp, queryEnv, (results) => {
                if (results != null) {
                    results = QueryPlan.buildBindingsFromRange(results, bgp);
                    callback(results);
                } else {
                    callback(null);
                }
            });
        };
        if (dataset.named == null || dataset.named.length === 0 || dataset.union === true) {
            match();
        } else {
            queryEngine.isDatasetGraph(bgp.graph, dataset, queryEnv, (inDataset) => {
                if (inDataset) {
                    match();
                } else {
                    callback([]);
                }
            });
        }
    }
};

QueryPlanBgp.buildBindingsFromRange = function (results, bgp) {
    QueryPlan.variablesInBGP(bgp);

    const components = bgp.value || bgp;
    const bindings = {};
    for (const comp in components) {
        if (components[comp]?.token === "var") {
            bindings[comp] = components[comp].value;
        } else if (components[comp]?.token === "blank" && components[comp].oid == null) {
            bindings[comp] = "blank:" + components[comp].value;
        }
    }

    const resultsBindings = [];

    if (results != null) {
        for (const result of results) {
            const binding = {};
            let duplicated = false;
            for (const comp in bindings) {
                const value = result[comp];
                if (binding[bindings[comp]] == null || binding[bindings[comp]] === value) {
                    binding[bindings[comp]] = value;
                } else {
                    duplicated = true;
                    break;
                }
            }
            if (!duplicated) resultsBindings.push(binding);
        }
    }

    return resultsBindings;
};

module.exports = QueryPlanBgp;
