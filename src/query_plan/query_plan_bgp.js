"use strict";

const Utils = require("../utils");

const { QueryPlan } = require("./query_plan_base");

const QueryPlanBgp = {};

// The variable of each component of a triple pattern that matches like a variable, as { component: name }: a variable,
// or a blank node as blank:<label>; a blank node with an OID is a bound blank node of the store (EXISTS), so a constant
const patternVariables = function (bgp) {
    const variables = {};
    for (const comp in bgp) {
        const term = bgp[comp];
        if (term?.token === "var") {
            variables[comp] = term.value;
        } else if (term?.token === "blank" && term.oid == null) {
            variables[comp] = "blank:" + term.value;
        }
    }
    return variables;
};

// The binding of a range key to the variables of the pattern, or null if a variable repeated in the pattern gets
// different values
const rangeBinding = function (result, variables) {
    const binding = {};
    for (const comp in variables) {
        const name = variables[comp];
        if (binding[name] != null && binding[name] !== result[comp]) {
            return null;
        }
        binding[name] = result[comp];
    }
    return binding;
};

// The graphs of a dataset, each once
const distinctGraphs = function (graphs) {
    const oids = new Set();
    return graphs.filter((graph) => {
        if (oids.has(graph.oid)) {
            return false;
        }
        oids.add(graph.oid);
        return true;
    });
};

/**
 * Finds variable in a BGP. Variables can be actual variables or blank nodes.
 * The variables are returned as an array and assigned as a property of the BGP object.
 * @param bgp
 * @returns Array with the found variables.
 */
QueryPlanBgp.variablesInBGP = function (bgp) {
    // may be cached in the pattern
    bgp.variables ??= Object.values(patternVariables(bgp));
    return bgp.variables;
};

QueryPlanBgp.executeEmptyJoinBGP = function (bgp, dataset, queryEngine, queryEnv, callback) {
    return QueryPlan.executeBGPDatasets(bgp, dataset, queryEngine, queryEnv, callback);
};

// Calls back with the solutions of a triple pattern in each graph, as one list per graph; the pattern is matched as a
// copy in that graph, so a graph variable binds to the graph of the range key
const matchInGraphs = function (bgp, graphs, queryEngine, queryEnv, callback) {
    const acum = [];
    Utils.eachSeries(
        distinctGraphs(graphs),
        (graph, k) => {
            queryEngine.rangeQuery({ ...bgp, graph }, queryEnv, (results) => {
                acum.push(QueryPlan.buildBindingsFromRange(results, bgp));
                k();
            });
        },
        () => {
            callback(acum);
        },
    );
};

QueryPlanBgp.executeBGPDatasets = function (bgp, dataset, queryEngine, queryEnv, callback) {
    if (bgp.graph == null) {
        matchInGraphs(bgp, dataset.implicit, queryEngine, queryEnv, (acum) => {
            // the default graph is the RDF merge of these graphs: a triple in several of them counts once
            callback(acum.length > 1 ? QueryPlan.distinctUnionBindings(acum) : QueryPlan.unionManyBindings(acum));
        });
    } else if (bgp.graph.token === "var") {
        matchInGraphs(bgp, dataset.named, queryEngine, queryEnv, (acum) => {
            callback(QueryPlan.unionManyBindings(acum));
        });
    } else {
        // a graph IRI: match it, if the query names named graphs only one of them
        const match = function () {
            queryEngine.rangeQuery(bgp, queryEnv, (results) => {
                callback(QueryPlan.buildBindingsFromRange(results, bgp));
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

// The solutions of a triple pattern from its range keys; a pattern with a term the engine can't normalize has none
// (null)
QueryPlanBgp.buildBindingsFromRange = function (results, bgp) {
    const variables = patternVariables(bgp);
    const bindings = [];
    for (const result of results ?? []) {
        const binding = rangeBinding(result, variables);
        if (binding != null) {
            bindings.push(binding);
        }
    }
    return bindings;
};

module.exports = QueryPlanBgp;
