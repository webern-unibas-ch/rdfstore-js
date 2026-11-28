"use strict";

//imports
const AbstractQueryTree = require("./abstract_query_tree").AbstractQueryTree;
const NonSupportedSparqlFeatureError = require("./abstract_query_tree").NonSupportedSparqlFeatureError;
const Utils = require("./utils");
const QuadIndex = require("./quad_index");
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

// Update queries

QueryEngine.prototype.executeUpdate = function (syntaxTree, callback) {
    const prologue = syntaxTree.prologue;
    const units = syntaxTree.units;
    const that = this;

    // environment for the operation -> base ns, declared ns, etc.
    const queryEnv = { blanks: {}, outCache: {} };
    const prologues = syntaxTree.prologues || [prologue];
    this.registerNsInEnvironment(prologues[0], queryEnv);

    // first the terms of stopped subscriptions and observed queries, inside this update and not alongside it
    this.callbacksBackend.releasePendingTerms(function () {
        that._executeUpdateUnits(units, prologues, queryEnv, callback);
    });
};

// operations separated by ';' run one after the other; the first error stops the request
QueryEngine.prototype._executeUpdateUnits = function (units, prologues, queryEnv, callback) {
    const that = this;
    let lastResult;
    let index = 0;
    Utils.eachSeries(
        units,
        function (unit, k) {
            let aqt;
            if (index > 0) {
                // the declarations before this operation
                that.registerNsInEnvironment(prologues[index], queryEnv);
            }
            index++;
            try {
                aqt = that.abstractQueryTree.parseExecutableUnit(unit);
            } catch (e) {
                return k(e);
            }
            that._executeUpdateUnit(aqt, queryEnv, function (err, result) {
                lastResult = result;
                k(err);
            });
        },
        function (err) {
            if (err != null) callback(err);
            else callback(null, lastResult);
        },
    );
};

QueryEngine.prototype._executeUpdateUnit = function (aqt, queryEnv, callback) {
    const that = this;
    if (aqt.kind === "insertdata") {
        Utils.eachSeries(
            aqt.quads,
            function (quad, k) {
                that._executeQuadInsert(quad, queryEnv, k);
            },
            function (err) {
                if (err != null) callback(err);
                else callback(null, true);
            },
        );
    } else if (aqt.kind === "deletedata") {
        Utils.eachSeries(
            aqt.quads,
            function (quad, k) {
                that._executeQuadDelete(quad, queryEnv, null, k);
            },
            function (err) {
                if (err != null) callback(err);
                else callback(null, true);
            },
        );
    } else if (aqt.kind === "modify") {
        this._executeModifyQuery(aqt, queryEnv, callback);
    } else if (aqt.kind === "create") {
        callback(null, true);
    } else if (aqt.kind === "load") {
        // without INTO GRAPH, LOAD adds to the default graph (SPARQL 1.1 Update 3.1.4)
        let graph = { uri: this.lexicon.defaultGraphUri };
        if (aqt.destinyGraph != null) {
            graph = { uri: Utils.lexicalFormBaseUri(aqt.destinyGraph, queryEnv) };
        }
        this.rdfLoader.load(Utils.lexicalFormBaseUri(aqt.sourceGraph, queryEnv), graph, function (err, result) {
            if (err) {
                callback(err);
            } else {
                that.batchLoad(result, callback);
            }
        });
    } else if (aqt.kind === "drop") {
        this._executeClearGraph(aqt.destinyGraph, queryEnv, callback);
    } else if (aqt.kind === "clear") {
        this._executeClearGraph(aqt.destinyGraph, queryEnv, callback);
    } else {
        callback(new Error("not supported execution unit: " + aqt.kind));
    }
};

// Stores parsed quads; calls back (err) or (null, number of new quads).
QueryEngine.prototype.batchLoad = function (quads, callback) {
    const that = this;

    // check every quad first, so that a broken one does not leave the batch half stored
    const components = ["subject", "predicate", "object", "graph"];
    for (let q = 0; q < quads.length; q++) {
        for (let c = 0; c < components.length; c++) {
            if (quads[q][components[c]] == null || typeof quads[q][components[c]] !== "object") {
                return callback(new Error("Cannot load a quad without a " + components[c]));
            }
        }
    }
    // first the terms of stopped subscriptions and observed queries, inside this load and not alongside it
    this.callbacksBackend.releasePendingTerms(function () {
        that._batchLoadQuads(quads, callback);
    });
};

QueryEngine.prototype._batchLoadQuads = function (quads, callback) {
    let counter = 0;
    const blanks = {};
    const that = this;
    const components = ["subject", "predicate", "object", "graph"];

    if (this.eventsOnBatchLoad) this.callbacksBackend.startGraphModification();

    // subject
    const registerComponent = function (quad, component, newQuad, k) {
        let maybeBlankOid;

        if (quad[component]["uri"] || quad[component].token === "uri") {
            const uriValue = quad[component].uri || quad[component].value;
            that.lexicon.registerUri(uriValue, function (oid) {
                const returnUriComponent = function () {
                    if (quad[component].uri != null) {
                        quad[component] = { token: "uri", value: quad[component].uri };
                        delete quad[component]["uri"];
                    }
                    newQuad[component] = oid;
                    k();
                };

                if (component === "graph") {
                    that.lexicon.registerGraph(oid, uriValue, function () {
                        returnUriComponent();
                    });
                } else {
                    returnUriComponent();
                }
            });
        } else if (quad[component]["literal"] || quad[component].token === "literal") {
            if (quad[component].literal != null) {
                quad[component] = that.lexicon.parseLiteral(quad[component].literal);
            }
            // the same key as for a literal in a query (lower-case language tag, hexBinary normalization)
            that.lexicon.registerLiteral(Utils.lexicalFormLiteral(quad[component], {}), function (oid) {
                newQuad[component] = oid;
                k();
            });
        } else {
            maybeBlankOid = blanks[quad[component].blank || quad[component].value];
            if (maybeBlankOid == null) {
                that.lexicon.registerBlank(function (maybeBlankOid) {
                    blanks[quad[component].blank || quad[component].value] = maybeBlankOid;

                    if (quad[component].token == null) {
                        quad[component].token = "blank";
                        quad[component].value = quad[component].blank;
                        delete quad[component]["blank"];
                    }
                    newQuad[component] = maybeBlankOid;
                    k();
                });
            } else {
                if (quad[component].token == null) {
                    quad[component].token = "blank";
                    quad[component].value = quad[component].blank;
                    delete quad[component]["blank"];
                }
                newQuad[component] = maybeBlankOid;
                k();
            }
        }
    };

    Utils.eachSeries(
        quads,
        function (quad, k) {
            const newQuad = {};
            Utils.eachSeries(
                components,
                function (component, kk) {
                    registerComponent(quad, component, newQuad, kk);
                },
                function () {
                    const originalQuad = quad;
                    quad = newQuad;
                    const key = new QuadIndex.NodeKey(quad);

                    that.backend.search(key, function (result) {
                        if (!result) {
                            that.backend.index(key, function (result) {
                                if (result) {
                                    if (that.eventsOnBatchLoad)
                                        that.callbacksBackend.nextGraphModification(Callbacks.added, [
                                            originalQuad,
                                            quad,
                                        ]);
                                    counter = counter + 1;
                                }
                                k();
                            });
                        } else {
                            // a duplicate: release the references registerComponent added
                            that.lexicon.release(originalQuad, quad, function () {
                                k();
                            });
                        }
                    });
                },
            );
        },
        function () {
            if (that.lexicon.updateAfterWrite != null) that.lexicon.updateAfterWrite();

            const exitFn = function () {
                callback(null, counter);
            };

            if (that.eventsOnBatchLoad) {
                that.callbacksBackend.endGraphModification(exitFn);
            } else {
                exitFn();
            }
        },
    );
};

// Low level operations for update queries

QueryEngine.prototype._executeModifyQuery = function (aqt, queryEnv, callback) {
    const that = this;
    let querySuccess = true;
    let error = new Error("Error executing modify query");
    let solutions = null;
    let bindings = null;
    // blank nodes of deleted quads and of the insert template: released at the end unless a quad uses them
    const blanks = [];

    aqt.insert = aqt.insert == null ? [] : aqt.insert;
    aqt.delete = aqt.delete == null ? [] : aqt.delete;

    Utils.seq(
        function (k) {
            // select query

            const defaultGraph = [];
            let namedGraph = [];

            if (aqt.with != null) {
                defaultGraph.push(aqt.with);
            }

            if (aqt.using != null) {
                namedGraph = [];
                for (let i = 0; i < aqt.using.length; i++) {
                    const usingGraph = aqt.using[i];
                    if (usingGraph.kind === "named") {
                        namedGraph.push(usingGraph.uri);
                    } else {
                        defaultGraph.push(usingGraph.uri);
                    }
                }
            }

            aqt.dataset = {};
            aqt.projection = [{ token: "variable", kind: "*" }];

            that.executeSelect(aqt, queryEnv, defaultGraph, namedGraph, function (err, result) {
                if (err) {
                    error = err;
                    querySuccess = false;
                    return k();
                } else {
                    // keeps the OIDs in result: the data blank nodes of a solution are found by them
                    solutions = result;
                    that.copyDenormalizedBindings(result, queryEnv.outCache, function (result) {
                        bindings = result;
                        k();
                    });
                }
            });
        },
        function (k) {
            // delete query
            if (querySuccess) {
                that.instantiateTemplate(
                    aqt.delete,
                    solutions,
                    bindings,
                    aqt.with,
                    null,
                    queryEnv,
                    function (instances) {
                        Utils.eachSeries(
                            instances,
                            function (instance, kk) {
                                that._executeQuadDelete(instance.quad, instance.env, blanks, function () {
                                    kk();
                                });
                            },
                            function () {
                                k();
                            },
                        );
                    },
                );
            } else {
                k();
            }
        },
        function (k) {
            // insert query
            if (querySuccess) {
                that.instantiateTemplate(
                    aqt.insert,
                    solutions,
                    bindings,
                    aqt.with,
                    blanks,
                    queryEnv,
                    function (instances) {
                        Utils.eachSeries(
                            instances,
                            function (instance, kk) {
                                that._executeQuadInsert(instance.quad, instance.env, function () {
                                    kk();
                                });
                            },
                            function () {
                                k();
                            },
                        );
                    },
                );
            } else {
                k();
            }
        },
        function (k) {
            that._releaseBlanks(blanks, function () {
                k();
            });
        },
    )(function () {
        if (querySuccess) callback(null, true);
        else callback(error);
    });
};

/**
 * Builds the quads of an INSERT or DELETE template for every solution (SPARQL 1.1 Update 3.1.3) and calls back
 * with [{quad, env}]. A quad with an unbound variable is skipped. Each solution gets its own blank node map in
 * env: a data blank node it binds keeps its OID, and a blank node of the template or one from BNODE() becomes a
 * new blank node per solution, its OID added to newBlanks. Without newBlanks (DELETE) such a quad is skipped: a
 * DELETE template must not contain blank nodes, and a new blank node is in no quad.
 */
QueryEngine.prototype.instantiateTemplate = function (
    template,
    solutions,
    bindings,
    defaultGraph,
    newBlanks,
    queryEnv,
    callback,
) {
    const that = this;
    const components = ["subject", "predicate", "object", "graph"];
    const instances = [];
    let index = 0;
    Utils.eachSeries(
        bindings,
        function (binding, k) {
            const solution = solutions[index++];
            const env = {
                blanks: {},
                outCache: queryEnv.outCache,
                namespaces: queryEnv.namespaces,
                base: queryEnv.base,
            };
            for (const variable in solution) {
                if (
                    typeof solution[variable] === "number" &&
                    binding[variable] != null &&
                    binding[variable].token === "blank"
                ) {
                    env.blanks[binding[variable].value] = solution[variable];
                }
            }
            // template label or BNODE() label -> blank node of this solution, with the label the lexicon gives its OID
            const fresh = {};
            Utils.eachSeries(
                template,
                function (src, kk) {
                    const quad = {};
                    // [component, key in fresh]
                    const newTerms = [];
                    for (let c = 0; c < components.length; c++) {
                        const component = components[c];
                        const term = src[component];
                        if (component === "graph" && term == null) {
                            quad.graph = defaultGraph;
                        } else if (term.token === "var") {
                            const value = binding[term.value];
                            if (value == null) return kk();
                            if (value.token === "blank" && env.blanks[value.value] == null) {
                                if (newBlanks == null) return kk();
                                newTerms.push([component, "v" + value.value]);
                            }
                            quad[component] = value;
                        } else if (term.token === "blank") {
                            if (newBlanks == null) return kk();
                            newTerms.push([component, "t" + term.value]);
                            quad[component] = term;
                        } else {
                            quad[component] = term;
                        }
                    }
                    Utils.eachSeries(
                        newTerms,
                        function (newTerm, kkk) {
                            const component = newTerm[0],
                                key = newTerm[1];
                            if (fresh[key] != null) {
                                quad[component] = fresh[key];
                                return kkk();
                            }
                            that.lexicon.registerBlank(function (oid) {
                                fresh[key] = { token: "blank", value: "_:" + oid };
                                env.blanks[fresh[key].value] = oid;
                                newBlanks.push(oid);
                                quad[component] = fresh[key];
                                kkk();
                            });
                        },
                        function () {
                            instances.push({ quad: quad, env: env });
                            kk();
                        },
                    );
                },
                function () {
                    k();
                },
            );
        },
        function () {
            callback(instances);
        },
    );
};

QueryEngine.prototype._executeQuadInsert = function (quad, queryEnv, callback) {
    const that = this;
    let normalized;
    let error = false;
    let errorMessage = null;
    Utils.seq(
        function (k) {
            that.normalizeQuad(quad, queryEnv, true, function (result) {
                if (result != null) {
                    normalized = result;
                } else {
                    error = true;
                    errorMessage = "Error normalizing quad.";
                }
                k();
            });
        },
        function (k) {
            if (error === false) {
                const key = new QuadIndex.NodeKey(normalized);
                that.backend.search(key, function (found) {
                    if (found === true) {
                        // no quad added: release the references normalizeQuad registered
                        that.lexicon.release(quad, normalized, function () {
                            k();
                        });
                    } else {
                        that.backend.index(key, function () {
                            const announce = function () {
                                that.callbacksBackend.nextGraphModification(Callbacks.added, [quad, normalized]);
                                k();
                            };
                            if (quad.graph != null && quad.graph.token === "uri") {
                                const graphUri = Utils.lexicalFormBaseUri(quad.graph, queryEnv);
                                that.lexicon.registerGraph(normalized.graph, graphUri, announce);
                            } else {
                                announce();
                            }
                        });
                    }
                });
            } else {
                k();
            }
        },
    )(function () {
        if (error) {
            callback(new Error(errorMessage));
        } else {
            callback(null, true);
        }
    });
};

// Deletes a quad if the store has it. The OIDs of its blank nodes are added to deletedBlanks, to be released
// later with _releaseBlanks (null: released right away).
QueryEngine.prototype._executeQuadDelete = function (quad, queryEnv, deletedBlanks, callback) {
    const that = this;
    let normalized;
    let error = false;
    let found = false;
    let errorMessage, key;
    Utils.seq(
        function (k) {
            that.normalizeQuad(quad, queryEnv, true, function (result) {
                if (result != null) {
                    normalized = result;
                } else {
                    error = true;
                    errorMessage = "Error normalizing quad.";
                }
                k();
            });
        },
        function (k) {
            if (error === false) {
                key = new QuadIndex.NodeKey(normalized);
                that.backend.search(key, function (result) {
                    found = result === true;
                    if (found) {
                        that.backend.delete(key, function () {
                            k();
                        });
                    } else {
                        k();
                    }
                });
            } else {
                k();
            }
        },
        function (k) {
            if (error === false) {
                // the references normalizeQuad registered and, if the quad was removed, its own. Blank nodes are
                // left to _releaseBlanks, other quads may still use them
                that.lexicon.unregister(quad, key, function () {
                    if (!found) return k();
                    that.lexicon.release(quad, key, function () {
                        that.callbacksBackend.nextGraphModification(Callbacks["deleted"], [quad, normalized]);
                        k();
                    });
                });
            } else {
                k();
            }
        },
        function (k) {
            const blanks = error === false ? that._blankOids(quad, normalized) : [];
            if (deletedBlanks != null) {
                Array.prototype.push.apply(deletedBlanks, blanks);
                k();
            } else {
                that._releaseBlanks(blanks, function () {
                    k();
                });
            }
        },
    )(function () {
        if (error) {
            callback(new Error(errorMessage));
        } else {
            callback(null, true);
        }
    });
};

// The OIDs of the blank nodes of a quad (subject or object; a predicate or graph name is never a blank node)
QueryEngine.prototype._blankOids = function (quad, normalized) {
    const oids = [];
    if (quad.subject.token === "blank") oids.push(normalized.subject);
    if (quad.object.token === "blank") oids.push(normalized.object);
    return oids;
};

// Removes the blank nodes with these OIDs from the lexicon if no quad uses them anymore.
QueryEngine.prototype._releaseBlanks = function (oids, callback) {
    const that = this;
    Utils.eachSeries(
        Array.from(new Set(oids)),
        function (oid, k) {
            that.backend.range(
                new QuadIndex.Pattern({ subject: oid, predicate: "p", object: "o", graph: "g" }),
                function (asSubject) {
                    if (asSubject != null && asSubject.length > 0) return k();
                    that.backend.range(
                        new QuadIndex.Pattern({ subject: "s", predicate: "p", object: oid, graph: "g" }),
                        function (asObject) {
                            if (asObject != null && asObject.length > 0) return k();
                            that.lexicon.unregisterBlank(oid, function () {
                                k();
                            });
                        },
                    );
                },
            );
        },
        function () {
            callback();
        },
    );
};

// Runs an update inside the update that is already in progress: unlike execute(), it neither starts
// nor ends a graph modification, so its changes are announced together with the surrounding update.
QueryEngine.prototype._executeNestedUpdate = function (queryString, callback) {
    let syntaxTree;
    try {
        syntaxTree = this.abstractQueryTree.parseQueryString(queryString);
    } catch (e) {
        return callback(Utils.toError(e));
    }
    this.executeUpdate(syntaxTree, callback);
};

QueryEngine.prototype._executeClearGraph = function (destinyGraph, queryEnv, callback) {
    const that = this;
    const finish = function (err) {
        if (err) callback(err);
        else callback(null, true);
    };
    if (destinyGraph === "default") {
        this._executeNestedUpdate("DELETE { ?s ?p ?o } WHERE { ?s ?p ?o }", finish);
    } else if (destinyGraph === "named") {
        that.lexicon.registeredGraphs(true, function (graphs) {
            if (graphs != null) {
                let foundErrorDeleting = null;
                Utils.eachSeries(
                    graphs,
                    function (graph, k) {
                        if (foundErrorDeleting == null) {
                            that._executeNestedUpdate(
                                "DELETE { GRAPH <" +
                                    graph +
                                    "> { ?s ?p ?o } } WHERE { GRAPH <" +
                                    graph +
                                    "> { ?s ?p ?o } }",
                                function (err) {
                                    if (!err) {
                                        that.lexicon.resolveUri(graph, function (oid) {
                                            if (oid != -1) {
                                                that.lexicon.knownGraphs.delete(oid, function () {
                                                    k();
                                                });
                                            } else {
                                                // its last quad took the IRI, and the known graph, out of the lexicon
                                                k();
                                            }
                                        });
                                    } else {
                                        foundErrorDeleting = err;
                                        k();
                                    }
                                },
                            );
                        } else {
                            k();
                        }
                    },
                    function () {
                        finish(foundErrorDeleting);
                    },
                );
            } else {
                finish(new Error("Error deleting named graphs"));
            }
        });
    } else if (destinyGraph === "all") {
        this._executeClearGraph("default", queryEnv, function (err) {
            if (!err) {
                that._executeClearGraph("named", queryEnv, finish);
            } else {
                finish(err);
            }
        });
    } else {
        // destinyGraph is an URI
        if (destinyGraph.token == "uri") {
            const graphUri = Utils.lexicalFormBaseUri(destinyGraph, queryEnv);
            if (graphUri != null) {
                this._executeNestedUpdate(
                    "DELETE { GRAPH <" + graphUri + "> { ?s ?p ?o } } WHERE { GRAPH <" + graphUri + "> { ?s ?p ?o } }",
                    finish,
                );
            } else {
                finish(new Error("wrong graph URI"));
            }
        } else {
            finish(new Error("wrong graph URI"));
        }
    }
};

module.exports = {
    QueryEngine: QueryEngine,
};
