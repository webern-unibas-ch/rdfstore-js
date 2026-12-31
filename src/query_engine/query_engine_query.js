"use strict";

const RDFModel = require("../rdf/rdf_model");
const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineQuery = {};

// Runs a query, its IRIs resolved (QueryEngineTerms.resolveTerms)
QueryEngineQuery.executeQuery = function (syntaxTree, callback, defaultDataset, namedDataset) {
    // the blank nodes of the query and the terms read from the lexicon
    const queryEnv = { blanks: {}, outCache: {} };

    // retrieval queries can only have 1 executable unit
    const aqt = this.abstractQueryTree.parseExecutableUnit(syntaxTree.units[0]);

    this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, (err, result) => {
        if (err != null) {
            callback(err);
        } else if (aqt.kind === "ask") {
            // whether a solution or group is left; ASK needs no terms
            callback(null, result.length > 0);
        } else {
            this.denormalizeBindingsList(result, queryEnv, (rows) => {
                if (aqt.kind === "select") {
                    callback(null, this.resultBindingsList(rows));
                } else {
                    callback(null, constructGraph(this, aqt, rows));
                }
            });
        }
    });
};

// A bound blank node of a CONSTRUCT solution, from the store or BNODE(), stays as it is (templateTerms' isNew)
const neverNew = () => false;

// The template of a CONSTRUCT built for each solution (templateTerms): a blank node of the template is one new blank
// node per label and solution, _:b1, _:b2, … in the order they appear; a template triple with an unbound variable is
// left out
const constructGraph = function (engine, aqt, denormBindings) {
    const graph = new RDFModel.Graph();
    let blankCount = 0;
    const newBlank = () => Terms.blank("_:b" + ++blankCount);
    const template = aqt.template.triplesContext.map((triple) => [triple.subject, triple.predicate, triple.object]);
    for (const bindings of denormBindings) {
        const fresh = new Map();
        for (const terms of template) {
            // its variables replaced by their values
            const instance = engine.templateTerms(terms, bindings, fresh, newBlank, neverNew);
            if (instance != null) {
                graph.add(new RDFModel.Triple(...instance.map((term) => RDFModel.buildRDFResource(term))));
            }
        }
    }
    return graph;
};

// Calls back with the triples of a graph, or only those of a subject (null: all), as an RDFModel.Graph. Both are IRIs.
// The tree is the parser's for CONSTRUCT { ?s ?p ?o } FROM <graph> WHERE { ?s ?p ?o }, with the subject in ?s; as
// FROM, the graph may also be the store's default graph.
QueryEngineQuery.tripleGraph = function (subject, graph, callback) {
    const triple = () => ({
        subject: subject == null ? Terms.variable("s") : Terms.iri(subject),
        predicate: Terms.variable("p"),
        object: Terms.variable("o"),
    });
    const unit = {
        kind: "construct",
        token: "executableunit",
        dataset: { named: [], implicit: [Terms.iri(graph)] },
        template: { token: "triplestemplate", triplesContext: [triple()] },
        pattern: {
            token: "groupgraphpattern",
            patterns: [{ token: "basicgraphpattern", triplesContext: [triple()] }],
            filters: [],
        },
    };
    const prologue = { token: "prologue", declarations: [] };
    this.executeTree({ token: "query", kind: "query", prologue: prologue, units: [unit] }, callback);
};

/**
 * Where the RDF dataset of a unit comes from: "given" by the unit (FROM, FROM NAMED, USING, USING NAMED or the graphs
 * passed to execute), else the dataset of the store: "union" for a query of a store with unionDefaultGraph, whose
 * default graph is the merge of all graphs, "store" otherwise (and for the WHERE of an update, kind "modify"). The
 * engine (completeDataset) and the observed queries (through defaultGraphTerms) choose by it.
 */
QueryEngineQuery.datasetChoice = function (dataset, unionDefaultGraph, kind) {
    if (dataset.implicit.length > 0 || dataset.named.length > 0) {
        return "given";
    }
    return unionDefaultGraph && kind !== "modify" ? "union" : "store";
};

/**
 * The graphs of a unit's default graph, as terms without OIDs, by datasetChoice: the FROM (or USING) graphs it gives;
 * with "union" a variable, which matches every graph of the store, also one created later; else the WITH graph of an
 * update or the store's default graph. The engine (completeDataset) and the observed queries
 * (CallbacksBackend._observedPatterns) take the default graph from it.
 */
QueryEngineQuery.defaultGraphTerms = function (unit) {
    switch (this.datasetChoice(unit.dataset, this.unionDefaultGraph, unit.kind)) {
        case "given":
            return unit.dataset.implicit;
        case "union":
            return [Terms.variable("_")];
        default:
            // only the unit of an update has a WITH graph; copies, as completeDataset gives them their OIDs
            return [unit.with == null ? { ...this.lexicon.defaultGraphUriTerm } : { ...unit.with }];
    }
};

// The graphs of a list with their OIDs, each once, without the IRIs the lexicon doesn't know (OID -1)
const knownGraphs = (graphs) =>
    Utils.distinctBy(
        graphs.filter((graph) => graph.oid !== -1),
        (graph) => graph.oid,
    );

/**
 * Completes the RDF dataset of a unit and gives its graphs their OIDs, each graph once, then calls back. A dataset the
 * unit gives stays as it is, but for the graphs the store doesn't hold, which it drops: its named graphs are those of
 * its FROM NAMED IRIs that are graphs of the store (Lexicon.registeredGraphs), and FROM alone gives none (SPARQL 1.1
 * 13.2.1). The dataset of the store has all its graphs as named graphs (Lexicon.registeredGraphTerms, with their
 * OIDs), and as default graph (defaultGraphTerms) the store's default graph, which is no named graph, the WITH graph
 * of an update (SPARQL 1.1 Update 3.1.3, the other graphs of the store stay named graphs), or with "union" a variable,
 * which matches every graph, so a triple pattern reads the merge of all graphs with one range query
 * (QueryPlan.executeBGPDatasets). Every GRAPH reads only the named graphs (QueryEngineTerms.activeGraphs).
 */
QueryEngineQuery.completeDataset = function (unit, env, callback) {
    const dataset = unit.dataset;
    if (this.datasetChoice(dataset, this.unionDefaultGraph, unit.kind) === "given") {
        // storeGraphs: the OIDs of the graphs of the store, to keep only those of the given named graphs (null: keep all)
        const normalize = (storeGraphs) => {
            this.normalizeDatasets(dataset.implicit.concat(dataset.named), env, () => {
                dataset.implicit = knownGraphs(dataset.implicit);
                dataset.named = knownGraphs(dataset.named).filter((graph) => storeGraphs?.has(graph.oid) ?? true);
                callback();
            });
        };
        if (dataset.named.length === 0) {
            return normalize(null);
        }
        return this.lexicon.registeredGraphs(false, (oids) => normalize(new Set(oids)));
    }
    // chosen before the named graphs are set, which would make the dataset one the unit gives
    const implicit = this.defaultGraphTerms(unit);
    this.lexicon.registeredGraphTerms((graphs) => {
        dataset.named = graphs;
        // the variable of "union" needs no OID
        if (implicit[0].token === "var") {
            dataset.implicit = implicit;
            return callback();
        }
        this.normalizeDatasets(implicit, env, () => {
            dataset.implicit = knownGraphs(implicit);
            callback();
        });
    });
};

// Evaluates a unit (SELECT, ASK, CONSTRUCT or the WHERE part of an update) over its dataset (completeDataset), or over
// the graphs passed in place of it
QueryEngineQuery.executeSelect = function (unit, env, defaultDataset, namedDataset, callback) {
    if (unit.kind === "select" || unit.kind === "ask" || unit.kind === "construct" || unit.kind === "modify") {
        const dataset = unit.dataset;

        if (defaultDataset != null || namedDataset != null) {
            dataset.implicit = defaultDataset || [];
            dataset.named = namedDataset || [];
        }

        this.completeDataset(unit, env, () => {
            this.selectSolutions(unit, dataset, env, callback);
        });
    } else {
        callback(new Error("Cannot execute " + unit.kind + " query as a select query"));
    }
};

// The solutions of a unit over a dataset whose graphs have their OIDs (normalizeDatasets): its pattern evaluated, then
// grouped (selectGroups) or extended by the SELECT expressions, ordered, projected, modified and limited. The same for
// every query form: ASK and CONSTRUCT have an empty SELECT list, and their solutions are not projected. Calls back with
// the rows, whose values are OIDs or terms (computed and grouped values).
QueryEngineQuery.selectSolutions = function (unit, dataset, env, callback) {
    const projection = unit.projection;
    this.executeSelectUnit(projection, dataset, unit.pattern, env, (err, result) => {
        if (err != null) {
            callback(err);
        } else if (result != null) {
            const group = GroupCheck.implicitGroup(unit);
            if (group != null) {
                this.selectGroups(unit, group, result, dataset, env, callback);
            } else {
                this.extendBindings(projection, result, dataset, env, (extendErr, extendedBindings) => {
                    if (extendErr != null) {
                        return callback(extendErr);
                    }
                    this.applyOrderBy(unit.order, extendedBindings, dataset, env, (orderErr, orderedBindings) => {
                        if (orderErr != null) {
                            return callback(orderErr);
                        }
                        const projectedBindings = this.projectBindings(unit, orderedBindings);
                        const modifiedBindings = this.applyModifier(unit.modifier, projectedBindings);
                        const limitedBindings = this.applyLimitOffset(unit.offset, unit.limit, modifiedBindings);
                        callback(null, limitedBindings);
                    });
                });
            }
        } else {
            // fail selectUnit
            callback(new Error("Error executing SELECT query."));
        }
    });
};

module.exports = QueryEngineQuery;
