"use strict";

const NonSupportedSparqlFeatureError = require("../sparql/abstract_query_tree").NonSupportedSparqlFeatureError;
const QueryEngineGroupPlan = require("./query_engine_group_plan");
const QueryFilters = require("../query_filters/query_filters").QueryFilters;
const RDFModel = require("../rdf/rdf_model");
const Utils = require("../utils");

const QueryEngineQuery = {};

QueryEngineQuery.executeQuery = function (syntaxTree, callback, defaultDataset, namedDataset) {
    const prologue = syntaxTree.prologue;
    const units = syntaxTree.units;

    // environment for the operation -> base ns, declared ns, etc.
    const queryEnv = { blanks: {}, outCache: {} };
    this.registerNsInEnvironment(prologue, queryEnv);

    // retrieval queries can only have 1 executable unit
    const aqt = this.abstractQueryTree.parseExecutableUnit(units[0]);

    // can be anything else but a select???
    if (aqt.kind === "select") {
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, (err, result) => {
            if (err == null) {
                if (typeof result === "object" && result.denorm === true) {
                    callback(null, this.resultBindingsList(result["bindings"]));
                } else {
                    this.denormalizeBindingsList(result, queryEnv, (denormBindings) => {
                        callback(null, this.resultBindingsList(denormBindings));
                    });
                }
            } else {
                callback(err);
            }
        });
    } else if (aqt.kind === "ask") {
        aqt.projection = [{ token: "variable", kind: "*" }];
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, (err, result) => {
            if (err == null) {
                if (result.length > 0) {
                    callback(null, true);
                } else {
                    callback(null, false);
                }
            } else {
                callback(err);
            }
        });
    } else if (aqt.kind === "construct") {
        if (aqt.group != null || aqt.having != null) {
            return callback(
                new NonSupportedSparqlFeatureError(
                    "GROUP BY in CONSTRUCT",
                    "GROUP BY and HAVING are not supported in CONSTRUCT queries",
                ),
            );
        }
        aqt.projection = [{ token: "variable", kind: "*" }];
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, (err, result) => {
            if (err == null) {
                this.denormalizeBindingsList(result, queryEnv, (denormBindings) => {
                    if (denormBindings != null) {
                        const graph = new RDFModel.Graph();

                        let blankIdCounter = 1;
                        const toClear = [];
                        for (const bindings of denormBindings) {
                            for (const blank of toClear) delete blank.valuetmp;

                            for (const tripleTemplate of aqt.template.triplesContext) {
                                // fresh IDs for blank nodes in the construct template
                                const components = ["subject", "predicate", "object"];
                                for (const component of components) {
                                    if (tripleTemplate[component].token === "blank") {
                                        if (!tripleTemplate[component].valuetmp) {
                                            const blankId = "_:b" + blankIdCounter;
                                            blankIdCounter++;
                                            tripleTemplate[component].valuetmp = blankId;
                                            toClear.push(tripleTemplate[component]);
                                        }
                                    }
                                }
                                const s = RDFModel.buildRDFResource(tripleTemplate.subject, bindings, this, queryEnv);
                                const pred = RDFModel.buildRDFResource(
                                    tripleTemplate.predicate,
                                    bindings,
                                    this,
                                    queryEnv,
                                );
                                const o = RDFModel.buildRDFResource(tripleTemplate.object, bindings, this, queryEnv);
                                if (s != null && pred != null && o != null) {
                                    const triple = new RDFModel.Triple(s, pred, o);
                                    graph.add(triple);
                                }
                            }
                        }
                        callback(null, graph);
                    } else {
                        callback(new Error("Error denormalizing bindings."));
                    }
                });
            } else {
                callback(err);
            }
        });
    }
};

// Calls back with the triples of a graph, or only those of a subject (null: all), as an RDFModel.Graph. Both are IRIs.
// The tree is the parser's for CONSTRUCT { ?s ?p ?o } WHERE { GRAPH <graph> { ?s ?p ?o } }, with the subject in ?s.
QueryEngineQuery.tripleGraph = function (subject, graph, callback) {
    const triple = () => ({
        subject: subject == null ? { token: "var", value: "s" } : { token: "uri", value: subject },
        predicate: { token: "var", value: "p" },
        object: { token: "var", value: "o" },
    });
    const graphPattern = {
        token: "graphgraphpattern",
        graph: { token: "uri", value: graph },
        value: {
            token: "groupgraphpattern",
            patterns: [{ token: "basicgraphpattern", triplesContext: [triple()] }],
            filters: [],
        },
    };
    const unit = {
        kind: "construct",
        token: "executableunit",
        dataset: { named: [], implicit: [] },
        template: { token: "triplestemplate", triplesContext: [triple()] },
        pattern: { token: "groupgraphpattern", patterns: [graphPattern], filters: [] },
    };
    this.executeTree({ token: "query", kind: "query", units: [unit] }, callback);
};

QueryEngineQuery.executeSelect = function (unit, env, defaultDataset, namedDataset, callback) {
    if (unit.kind === "select" || unit.kind === "ask" || unit.kind === "construct" || unit.kind === "modify") {
        const projection = unit.projection;
        const dataset = unit.dataset;
        const modifier = unit.modifier;
        const limit = unit.limit;
        const offset = unit.offset;
        const order = unit.order;

        if (defaultDataset != null || namedDataset != null) {
            dataset.implicit = defaultDataset || [];
            dataset.named = namedDataset || [];
        }

        const completeDataset = (next) => {
            if (dataset.implicit.length > 0 || dataset.named.length > 0) {
                next();
            } else if (this.unionDefaultGraph && unit.kind !== "modify") {
                // a query (not an update) without a dataset: the default graph is the merge of all graphs, and the
                // named graphs are all graphs of the store. As without FROM NAMED, GRAPH <iri> stays unrestricted
                // (store.graph() reads the default graph by its IRI).
                this.lexicon.registeredGraphs(true, (uris) => {
                    const graphs = uris.map((uri) => ({ token: "uri", prefix: null, suffix: null, value: uri }));
                    dataset.implicit = [this.lexicon.defaultGraphUriTerm].concat(graphs);
                    dataset.named = graphs;
                    dataset.union = true;
                    next();
                });
            } else {
                dataset.implicit.push(this.lexicon.defaultGraphUriTerm);
                next();
            }
        };

        completeDataset(() => {
            this.normalizeDatasets(dataset.implicit.concat(dataset.named), env, () => {
                this.executeSelectUnit(projection, dataset, unit.pattern, env, (err, result) => {
                    if (err != null) {
                        callback(err);
                    } else if (result != null) {
                        // detect single group: aggregates (in SELECT or ORDER BY) or HAVING without GROUP BY
                        // (no group clause leaves `group` unset)
                        if (unit.group == null || unit.group === "") {
                            let foundUniqueGroup = unit.having != null;
                            for (const projected of unit.projection) {
                                if (QueryEngineGroupPlan.containsAggregate(projected.expression)) {
                                    foundUniqueGroup = true;
                                }
                            }
                            if (order != null) {
                                for (const orderCondition of order) {
                                    if (QueryEngineGroupPlan.containsAggregate(orderCondition.expression)) {
                                        foundUniqueGroup = true;
                                    }
                                }
                            }
                            if (foundUniqueGroup === true) {
                                unit.group = "singleGroup";
                            }
                        }
                        if (unit.group && unit.group != "") {
                            if (QueryEngineGroupPlan.checkGroupSemantics(unit.group, projection)) {
                                const plan = QueryEngineGroupPlan.planGroups(
                                    unit.group,
                                    projection,
                                    unit.having,
                                    order,
                                );
                                if (plan.ungroupedVariable != null) {
                                    return callback(
                                        new Error(
                                            "Variable ?" +
                                                plan.ungroupedVariable +
                                                " is neither grouped nor aggregated",
                                        ),
                                    );
                                }
                                this.groupSolution(result, unit.group, dataset, env, (groupedBindings) => {
                                    const scopes = [];
                                    Utils.eachSeries(
                                        groupedBindings,
                                        (groupedBindingsGroup, k) => {
                                            this.copyDenormalizedBindings(
                                                groupedBindingsGroup,
                                                env.outCache,
                                                (denormGroup) => {
                                                    const scope = this.groupScope(plan, denormGroup, dataset, env);
                                                    for (const having of plan.having) {
                                                        if (
                                                            QueryFilters.ebv(
                                                                QueryFilters.runFilter(
                                                                    having,
                                                                    scope,
                                                                    this,
                                                                    dataset,
                                                                    env,
                                                                ),
                                                            ) !== true
                                                        ) {
                                                            return k();
                                                        }
                                                    }
                                                    scopes.push(scope);
                                                    k();
                                                },
                                            );
                                        },
                                        () => {
                                            this.applyOrderBy(plan.order, scopes, dataset, env, (orderedScopes) => {
                                                const aggregatedBindings = [];
                                                for (const scope of orderedScopes) {
                                                    const projected = {};
                                                    for (const column of plan.projection) {
                                                        projected[column.name] = scope[column.name];
                                                    }
                                                    aggregatedBindings.push(projected);
                                                }
                                                const modifiedBindings = this.applyModifier(
                                                    modifier,
                                                    aggregatedBindings,
                                                );
                                                const limitedBindings = this.applyLimitOffset(
                                                    offset,
                                                    limit,
                                                    modifiedBindings,
                                                );
                                                callback(null, { bindings: limitedBindings, denorm: true });
                                            });
                                        },
                                    );
                                });
                            } else {
                                callback(new Error("Incompatible Group and Projection variables"));
                            }
                        } else {
                            this.extendBindings(projection, result, dataset, env, (extendedBindings) => {
                                this.applyOrderBy(order, extendedBindings, dataset, env, (orderedBindings) => {
                                    const projectedBindings = this.projectBindings(projection, orderedBindings);
                                    const modifiedBindings = this.applyModifier(modifier, projectedBindings);
                                    const limitedBindings = this.applyLimitOffset(offset, limit, modifiedBindings);
                                    callback(null, limitedBindings);
                                });
                            });
                        }
                    } else {
                        // fail selectUnit
                        callback(new Error("Error executing SELECT query."));
                    }
                });
            });
        });
    } else {
        callback(new Error("Cannot execute " + unit.kind + " query as a select query"));
    }
};

module.exports = QueryEngineQuery;
