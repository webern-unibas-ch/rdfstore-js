"use strict";

//imports
const AbstractQueryTree = require("./abstract_query_tree").AbstractQueryTree;
const NonSupportedSparqlFeatureError = require("./abstract_query_tree").NonSupportedSparqlFeatureError;
const Utils = require("./utils");
const QueryFilters = require("./query_filters").QueryFilters;
const RDFModel = require("./rdf_model");
const RDFLoader = require("./rdf_loader").RDFLoader;
const Callbacks = require("./graph_callbacks").CallbacksBackend;
const Aggregates = require("./query_engine_aggregates");

const QueryEngine = function (params) {
    if (arguments.length != 0) {
        this.backend = params.backend;
        this.lexicon = params.lexicon;
        // batch loads should generate events?
        this.eventsOnBatchLoad = params.eventsOnBatchLoad || false;
        // list of namespaces that will be automatically added to every query
        this.defaultPrefixes = {};
        this.abstractQueryTree = new AbstractQueryTree();
        this.rdfLoader = new RDFLoader(params["communication"]);
        this.callbacksBackend = new Callbacks(this);
        this.customFns = params.customFns || {};
        // queries without a dataset read all graphs (store option unionDefaultGraph)
        this.unionDefaultGraph = params.unionDefaultGraph === true;
        // labels of the blank nodes BNODE() creates, unique for the engine; per solution, BNODE(str) -> label
        this.bnodeCounter = 0;
        this.bnodeLabels = new WeakMap();
    }
};

// the methods of each concern live in their own module; a name may be defined only once across them
Object.assign(
    QueryEngine.prototype,
    require("./query_engine_terms"),
    require("./query_engine_modifiers"),
    require("./query_engine_grouping"),
    require("./query_engine_patterns"),
    require("./query_engine_update"),
);

QueryEngine.prototype.setCustomFunctions = function (customFns) {
    this.customFns = customFns;
};

// Utils
// Adds the PREFIX and BASE declarations of a prologue to env, after those it has (the default prefixes for a new env)
QueryEngine.prototype.registerNsInEnvironment = function (prologue, env) {
    const namespaces = {};
    let p;
    const previous = env.namespaces || this.defaultPrefixes;
    for (p in previous) {
        namespaces[p] = previous[p];
    }

    // in order: a BASE resolves against the BASE before it, a PREFIX IRI against the BASE in effect there
    let base = env.base || null;
    const declarations = prologue != null && prologue.declarations != null ? prologue.declarations : [];
    for (let i = 0; i < declarations.length; i++) {
        const declaration = declarations[i];
        if (declaration.token === "base") {
            base = Utils.resolveIri(base, declaration.value);
        } else if (declaration.token === "prefix") {
            namespaces[declaration.prefix] = Utils.resolveIri(base, declaration.local);
        }
    }

    env.namespaces = namespaces;
    env.base = base;
};

QueryEngine.prototype.resolveNsInEnvironment = function (prefix, env) {
    const namespaces = env.namespaces;
    return namespaces[prefix];
};

QueryEngine.prototype.registerDefaultNamespace = function (ns, prefix) {
    this.defaultPrefixes[ns] = prefix;
};

// Queries execution

QueryEngine.prototype.execute = function (queryString, callback, defaultDataset, namedDataset) {
    const that = this;
    const done = Utils.once(callback);
    let modificationStarted = false;
    try {
        queryString = Utils.normalizeUnicodeLiterals(queryString);
        const syntaxTree = this.abstractQueryTree.parseQueryString(queryString);
        if (syntaxTree == null) {
            done(new Error("Error parsing query string"));
        } else if (syntaxTree.token === "query" && syntaxTree.kind == "update") {
            this.callbacksBackend.startGraphModification();
            modificationStarted = true;
            this.executeUpdate(syntaxTree, function (err, result) {
                if (that.lexicon.updateAfterWrite) that.lexicon.updateAfterWrite();

                if (err) {
                    that.callbacksBackend.cancelGraphModification();
                    done(err, result);
                } else {
                    that.callbacksBackend.endGraphModification(function () {
                        done(null, result);
                    });
                }
            });
        } else if (syntaxTree.token === "query" && syntaxTree.kind == "query") {
            this.executeQuery(syntaxTree, done, defaultDataset, namedDataset);
        } else {
            done(new Error("Cannot execute query of kind " + syntaxTree.kind));
        }
    } catch (e) {
        // an exception from the caller's own callback is not a query error: let it propagate
        if (done.called) throw e;
        if (modificationStarted) this.callbacksBackend.cancelGraphModification();
        done(Utils.toError(e));
    }
};

// Retrieval queries

QueryEngine.prototype.executeQuery = function (syntaxTree, callback, defaultDataset, namedDataset) {
    const prologue = syntaxTree.prologue;
    const units = syntaxTree.units;
    let that = this;

    // environment for the operation -> base ns, declared ns, etc.
    const queryEnv = { blanks: {}, outCache: {} };
    this.registerNsInEnvironment(prologue, queryEnv);

    // retrieval queries can only have 1 executable unit
    const aqt = that.abstractQueryTree.parseExecutableUnit(units[0]);

    // can be anything else but a select???
    if (aqt.kind === "select") {
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, function (err, result) {
            if (err == null) {
                if (typeof result === "object" && result.denorm === true) {
                    callback(null, result["bindings"]);
                } else {
                    that.denormalizeBindingsList(result, queryEnv, function (result) {
                        callback(null, result);
                    });
                }
            } else {
                callback(err);
            }
        });
    } else if (aqt.kind === "ask") {
        aqt.projection = [{ token: "variable", kind: "*" }];
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, function (err, result) {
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
        that = this;
        this.executeSelect(aqt, queryEnv, defaultDataset, namedDataset, function (err, result) {
            if (err == null) {
                that.denormalizeBindingsList(result, queryEnv, function (result) {
                    if (result != null) {
                        const graph = new RDFModel.Graph();

                        // CONSTRUCT WHERE {} case
                        if (aqt.template == null) {
                            aqt.template = { triplesContext: aqt.pattern };
                        }
                        let blankIdCounter = 1;
                        const toClear = [];
                        for (let i = 0; i < result.length; i++) {
                            const bindings = result[i];
                            for (let j = 0; j < toClear.length; j++) delete toClear[j].valuetmp;

                            for (let j = 0; j < aqt.template.triplesContext.length; j++) {
                                // fresh IDs for blank nodes in the construct template
                                const components = ["subject", "predicate", "object"];
                                const tripleTemplate = aqt.template.triplesContext[j];
                                for (let p = 0; p < components.length; p++) {
                                    const component = components[p];
                                    if (tripleTemplate[component].token === "blank") {
                                        if (!tripleTemplate[component].valuetmp) {
                                            const blankId = "_:b" + blankIdCounter;
                                            blankIdCounter++;
                                            tripleTemplate[component].valuetmp = blankId;
                                            toClear.push(tripleTemplate[component]);
                                        }
                                    }
                                }
                                const s = RDFModel.buildRDFResource(tripleTemplate.subject, bindings, that, queryEnv);
                                const pred = RDFModel.buildRDFResource(
                                    tripleTemplate.predicate,
                                    bindings,
                                    that,
                                    queryEnv,
                                );
                                const o = RDFModel.buildRDFResource(tripleTemplate.object, bindings, that, queryEnv);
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

// Select queries

QueryEngine.prototype.executeSelect = function (unit, env, defaultDataset, namedDataset, callback) {
    if (unit.kind === "select" || unit.kind === "ask" || unit.kind === "construct" || unit.kind === "modify") {
        const projection = unit.projection;
        const dataset = unit.dataset;
        const modifier = unit.modifier;
        const limit = unit.limit;
        const offset = unit.offset;
        const order = unit.order;
        const that = this;

        // an unsupported feature met while evaluating an expression (see QueryFilters.runFilter) fails the query
        const reply = callback;
        callback = function (err, result) {
            if (err == null && env.unsupportedFeature != null) reply(env.unsupportedFeature);
            else reply(err, result);
        };

        if (defaultDataset != null || namedDataset != null) {
            dataset.implicit = defaultDataset || [];
            dataset.named = namedDataset || [];
        }

        const completeDataset = function (next) {
            if (dataset.implicit.length > 0 || dataset.named.length > 0) {
                next();
            } else if (that.unionDefaultGraph && unit.kind !== "modify") {
                // a query (not an update) without a dataset: the default graph is the merge of all graphs, and the
                // named graphs are all graphs of the store. As without FROM NAMED, GRAPH <iri> stays unrestricted
                // (store.graph() reads the default graph by its IRI).
                that.lexicon.registeredGraphs(true, function (uris) {
                    const graphs = uris.map(function (uri) {
                        return { token: "uri", prefix: null, suffix: null, value: uri };
                    });
                    dataset.implicit = [that.lexicon.defaultGraphUriTerm].concat(graphs);
                    dataset.named = graphs;
                    dataset.union = true;
                    next();
                });
            } else {
                dataset.implicit.push(that.lexicon.defaultGraphUriTerm);
                next();
            }
        };

        completeDataset(function () {
            that.normalizeDatasets(dataset.implicit.concat(dataset.named), env, function () {
                that.executeSelectUnit(projection, dataset, unit.pattern, env, function (err, result) {
                    if (err != null) {
                        callback(err);
                    } else if (result != null) {
                        // detect single group: aggregates (in SELECT or ORDER BY) or HAVING without GROUP BY
                        // (no group clause leaves `group` unset)
                        if (unit.group == null || unit.group === "") {
                            let foundUniqueGroup = unit.having != null;
                            for (let i = 0; i < unit.projection.length; i++) {
                                if (Aggregates.containsAggregate(unit.projection[i].expression)) {
                                    foundUniqueGroup = true;
                                }
                            }
                            for (let i = 0; order != null && i < order.length; i++) {
                                if (Aggregates.containsAggregate(order[i].expression)) {
                                    foundUniqueGroup = true;
                                }
                            }
                            if (foundUniqueGroup === true) {
                                unit.group = "singleGroup";
                            }
                        }
                        if (unit.group && unit.group != "") {
                            if (that.checkGroupSemantics(unit.group, projection)) {
                                const plan = Aggregates.planGroups(unit.group, projection, unit.having, order);
                                if (plan.ungroupedVariable != null) {
                                    return callback(
                                        new Error(
                                            "Variable ?" +
                                                plan.ungroupedVariable +
                                                " is neither grouped nor aggregated",
                                        ),
                                    );
                                }
                                that.groupSolution(result, unit.group, dataset, env, function (groupedBindings) {
                                    const scopes = [];
                                    Utils.eachSeries(
                                        groupedBindings,
                                        function (groupedBindingsGroup, k) {
                                            that.copyDenormalizedBindings(
                                                groupedBindingsGroup,
                                                env.outCache,
                                                function (denormGroup) {
                                                    const scope = that.groupScope(plan, denormGroup, dataset, env);
                                                    for (let h = 0; h < plan.having.length; h++) {
                                                        if (
                                                            QueryFilters.ebv(
                                                                QueryFilters.runFilter(
                                                                    plan.having[h],
                                                                    scope,
                                                                    that,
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
                                        function () {
                                            that.applyOrderBy(
                                                plan.order,
                                                scopes,
                                                dataset,
                                                env,
                                                function (orderedScopes) {
                                                    const aggregatedBindings = [];
                                                    for (let s = 0; s < orderedScopes.length; s++) {
                                                        const projected = {};
                                                        for (let p = 0; p < plan.projection.length; p++) {
                                                            projected[plan.projection[p].name] =
                                                                orderedScopes[s][plan.projection[p].name];
                                                        }
                                                        aggregatedBindings.push(projected);
                                                    }
                                                    const modifiedBindings = that.applyModifier(
                                                        modifier,
                                                        aggregatedBindings,
                                                    );
                                                    const limitedBindings = that.applyLimitOffset(
                                                        offset,
                                                        limit,
                                                        modifiedBindings,
                                                    );
                                                    callback(null, { bindings: limitedBindings, denorm: true });
                                                },
                                            );
                                        },
                                    );
                                });
                            } else {
                                callback(new Error("Incompatible Group and Projection variables"));
                            }
                        } else {
                            that.extendBindings(projection, result, dataset, env, function (extendedBindings) {
                                that.applyOrderBy(order, extendedBindings, dataset, env, function (orderedBindings) {
                                    const projectedBindings = that.projectBindings(projection, orderedBindings);
                                    const modifiedBindings = that.applyModifier(modifier, projectedBindings);
                                    const limitedBindings = that.applyLimitOffset(offset, limit, modifiedBindings);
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

module.exports = {
    QueryEngine: QueryEngine,
};
