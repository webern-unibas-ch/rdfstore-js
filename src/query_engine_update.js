"use strict";

const Callbacks = require("./graph_callbacks").CallbacksBackend;
const QuadIndex = require("./quad_index");
const Utils = require("./utils");

const QueryEngineUpdate = {};

QueryEngineUpdate.executeUpdate = function (syntaxTree, callback) {
    const prologue = syntaxTree.prologue;
    const units = syntaxTree.units;

    // environment for the operation -> base ns, declared ns, etc.
    const queryEnv = { blanks: {}, outCache: {} };
    const prologues = syntaxTree.prologues || [prologue];
    this.registerNsInEnvironment(prologues[0], queryEnv);

    // first the terms of stopped subscriptions and observed queries, inside this update and not alongside it
    this.callbacksBackend.releasePendingTerms(() => {
        this._executeUpdateUnits(units, prologues, queryEnv, callback);
    });
};

// operations separated by ';' run one after the other; the first error stops the request
QueryEngineUpdate._executeUpdateUnits = function (units, prologues, queryEnv, callback) {
    let lastResult;
    let index = 0;
    Utils.eachSeries(
        units,
        (unit, k) => {
            let aqt;
            if (index > 0) {
                // the declarations before this operation
                this.registerNsInEnvironment(prologues[index], queryEnv);
            }
            index++;
            try {
                aqt = this.abstractQueryTree.parseExecutableUnit(unit);
            } catch (e) {
                return k(e);
            }
            this._executeUpdateUnit(aqt, queryEnv, function (err, result) {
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

QueryEngineUpdate._executeUpdateUnit = function (aqt, queryEnv, callback) {
    if (aqt.kind === "insertdata") {
        Utils.eachSeries(
            aqt.quads,
            (quad, k) => {
                this._executeQuadInsert(quad, queryEnv, k);
            },
            function (err) {
                if (err != null) callback(err);
                else callback(null, true);
            },
        );
    } else if (aqt.kind === "deletedata") {
        Utils.eachSeries(
            aqt.quads,
            (quad, k) => {
                this._executeQuadDelete(quad, queryEnv, null, k);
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
        this.rdfLoader.load(Utils.lexicalFormBaseUri(aqt.sourceGraph, queryEnv), graph, (err, result) => {
            if (err) {
                callback(err);
            } else {
                this.batchLoad(result, callback);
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
QueryEngineUpdate.batchLoad = function (quads, callback) {
    // check every quad first, so that a broken one does not leave the batch half stored
    const components = ["subject", "predicate", "object", "graph"];
    for (const quad of quads) {
        for (const component of components) {
            if (quad[component] == null || typeof quad[component] !== "object") {
                return callback(new Error("Cannot load a quad without a " + component));
            }
        }
    }
    // first the terms of stopped subscriptions and observed queries, inside this load and not alongside it
    this.callbacksBackend.releasePendingTerms(() => {
        this._batchLoadQuads(quads, callback);
    });
};

QueryEngineUpdate._batchLoadQuads = function (quads, callback) {
    let counter = 0;
    const blanks = {};
    const components = ["subject", "predicate", "object", "graph"];

    if (this.eventsOnBatchLoad) this.callbacksBackend.startGraphModification();

    // subject
    const registerComponent = (quad, component, newQuad, k) => {
        let maybeBlankOid;

        if (quad[component]["uri"] || quad[component].token === "uri") {
            const uriValue = quad[component].uri || quad[component].value;
            this.lexicon.registerUri(uriValue, (oid) => {
                const returnUriComponent = function () {
                    if (quad[component].uri != null) {
                        quad[component] = { token: "uri", value: quad[component].uri };
                        delete quad[component]["uri"];
                    }
                    newQuad[component] = oid;
                    k();
                };

                if (component === "graph") {
                    this.lexicon.registerGraph(oid, uriValue, function () {
                        returnUriComponent();
                    });
                } else {
                    returnUriComponent();
                }
            });
        } else if (quad[component]["literal"] || quad[component].token === "literal") {
            if (quad[component].literal != null) {
                quad[component] = this.lexicon.parseLiteral(quad[component].literal);
            }
            // the same key as for a literal in a query (lower-case language tag, hexBinary normalization)
            this.lexicon.registerLiteral(Utils.lexicalFormLiteral(quad[component], {}), function (oid) {
                newQuad[component] = oid;
                k();
            });
        } else {
            maybeBlankOid = blanks[quad[component].blank || quad[component].value];
            if (maybeBlankOid == null) {
                this.lexicon.registerBlank(function (maybeBlankOid) {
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
        (quad, k) => {
            const newQuad = {};
            Utils.eachSeries(
                components,
                function (component, kk) {
                    registerComponent(quad, component, newQuad, kk);
                },
                () => {
                    const originalQuad = quad;
                    quad = newQuad;
                    const key = new QuadIndex.NodeKey(quad);

                    this.backend.search(key, (result) => {
                        if (!result) {
                            this.backend.index(key, (result) => {
                                if (result) {
                                    if (this.eventsOnBatchLoad)
                                        this.callbacksBackend.nextGraphModification(Callbacks.added, [
                                            originalQuad,
                                            quad,
                                        ]);
                                    counter = counter + 1;
                                }
                                k();
                            });
                        } else {
                            // a duplicate: release the references registerComponent added
                            this.lexicon.release(originalQuad, quad, function () {
                                k();
                            });
                        }
                    });
                },
            );
        },
        () => {
            if (this.lexicon.updateAfterWrite != null) this.lexicon.updateAfterWrite();

            const exitFn = function () {
                callback(null, counter);
            };

            if (this.eventsOnBatchLoad) {
                this.callbacksBackend.endGraphModification(exitFn);
            } else {
                exitFn();
            }
        },
    );
};

// Low level operations for update queries

QueryEngineUpdate._executeModifyQuery = function (aqt, queryEnv, callback) {
    let querySuccess = true;
    let error = new Error("Error executing modify query");
    let solutions = null;
    let bindings = null;
    // blank nodes of deleted quads and of the insert template: released at the end unless a quad uses them
    const blanks = [];

    aqt.insert = aqt.insert == null ? [] : aqt.insert;
    aqt.delete = aqt.delete == null ? [] : aqt.delete;

    Utils.seq(
        (k) => {
            // select query

            const defaultGraph = [];
            let namedGraph = [];

            if (aqt.with != null) {
                defaultGraph.push(aqt.with);
            }

            if (aqt.using != null) {
                namedGraph = [];
                for (const usingGraph of aqt.using) {
                    if (usingGraph.kind === "named") {
                        namedGraph.push(usingGraph.uri);
                    } else {
                        defaultGraph.push(usingGraph.uri);
                    }
                }
            }

            aqt.dataset = {};
            aqt.projection = [{ token: "variable", kind: "*" }];

            this.executeSelect(aqt, queryEnv, defaultGraph, namedGraph, (err, result) => {
                if (err) {
                    error = err;
                    querySuccess = false;
                    return k();
                } else {
                    // keeps the OIDs in result: the data blank nodes of a solution are found by them
                    solutions = result;
                    this.copyDenormalizedBindings(result, queryEnv.outCache, function (result) {
                        bindings = result;
                        k();
                    });
                }
            });
        },
        (k) => {
            // delete query
            if (querySuccess) {
                this.instantiateTemplate(aqt.delete, solutions, bindings, aqt.with, null, queryEnv, (instances) => {
                    Utils.eachSeries(
                        instances,
                        (instance, kk) => {
                            this._executeQuadDelete(instance.quad, instance.env, blanks, function () {
                                kk();
                            });
                        },
                        function () {
                            k();
                        },
                    );
                });
            } else {
                k();
            }
        },
        (k) => {
            // insert query
            if (querySuccess) {
                this.instantiateTemplate(aqt.insert, solutions, bindings, aqt.with, blanks, queryEnv, (instances) => {
                    Utils.eachSeries(
                        instances,
                        (instance, kk) => {
                            this._executeQuadInsert(instance.quad, instance.env, function () {
                                kk();
                            });
                        },
                        function () {
                            k();
                        },
                    );
                });
            } else {
                k();
            }
        },
        (k) => {
            this._releaseBlanks(blanks, function () {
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
QueryEngineUpdate.instantiateTemplate = function (
    template,
    solutions,
    bindings,
    defaultGraph,
    newBlanks,
    queryEnv,
    callback,
) {
    const components = ["subject", "predicate", "object", "graph"];
    const instances = [];
    let index = 0;
    Utils.eachSeries(
        bindings,
        (binding, k) => {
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
                (src, kk) => {
                    const quad = {};
                    // [component, key in fresh]
                    const newTerms = [];
                    for (const component of components) {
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
                        (newTerm, kkk) => {
                            const component = newTerm[0],
                                key = newTerm[1];
                            if (fresh[key] != null) {
                                quad[component] = fresh[key];
                                return kkk();
                            }
                            this.lexicon.registerBlank(function (oid) {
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

QueryEngineUpdate._executeQuadInsert = function (quad, queryEnv, callback) {
    let normalized;
    let error = false;
    let errorMessage = null;
    Utils.seq(
        (k) => {
            this.normalizeQuad(quad, queryEnv, true, function (result) {
                if (result != null) {
                    normalized = result;
                } else {
                    error = true;
                    errorMessage = "Error normalizing quad.";
                }
                k();
            });
        },
        (k) => {
            if (error === false) {
                const key = new QuadIndex.NodeKey(normalized);
                this.backend.search(key, (found) => {
                    if (found === true) {
                        // no quad added: release the references normalizeQuad registered
                        this.lexicon.release(quad, normalized, function () {
                            k();
                        });
                    } else {
                        this.backend.index(key, () => {
                            const announce = () => {
                                this.callbacksBackend.nextGraphModification(Callbacks.added, [quad, normalized]);
                                k();
                            };
                            if (quad.graph != null && quad.graph.token === "uri") {
                                const graphUri = Utils.lexicalFormBaseUri(quad.graph, queryEnv);
                                this.lexicon.registerGraph(normalized.graph, graphUri, announce);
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
QueryEngineUpdate._executeQuadDelete = function (quad, queryEnv, deletedBlanks, callback) {
    let normalized;
    let error = false;
    let found = false;
    let errorMessage, key;
    Utils.seq(
        (k) => {
            this.normalizeQuad(quad, queryEnv, true, function (result) {
                if (result != null) {
                    normalized = result;
                } else {
                    error = true;
                    errorMessage = "Error normalizing quad.";
                }
                k();
            });
        },
        (k) => {
            if (error === false) {
                key = new QuadIndex.NodeKey(normalized);
                this.backend.search(key, (result) => {
                    found = result === true;
                    if (found) {
                        this.backend.delete(key, function () {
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
        (k) => {
            if (error === false) {
                // the references normalizeQuad registered and, if the quad was removed, its own. Blank nodes are
                // left to _releaseBlanks, other quads may still use them
                this.lexicon.unregister(quad, key, () => {
                    if (!found) return k();
                    this.lexicon.release(quad, key, () => {
                        this.callbacksBackend.nextGraphModification(Callbacks["deleted"], [quad, normalized]);
                        k();
                    });
                });
            } else {
                k();
            }
        },
        (k) => {
            const blanks = error === false ? this._blankOids(quad, normalized) : [];
            if (deletedBlanks != null) {
                Array.prototype.push.apply(deletedBlanks, blanks);
                k();
            } else {
                this._releaseBlanks(blanks, function () {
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
QueryEngineUpdate._blankOids = function (quad, normalized) {
    const oids = [];
    if (quad.subject.token === "blank") oids.push(normalized.subject);
    if (quad.object.token === "blank") oids.push(normalized.object);
    return oids;
};

// Removes the blank nodes with these OIDs from the lexicon if no quad uses them anymore.
QueryEngineUpdate._releaseBlanks = function (oids, callback) {
    Utils.eachSeries(
        Array.from(new Set(oids)),
        (oid, k) => {
            this.backend.range(
                new QuadIndex.Pattern({ subject: oid, predicate: "p", object: "o", graph: "g" }),
                (asSubject) => {
                    if (asSubject != null && asSubject.length > 0) return k();
                    this.backend.range(
                        new QuadIndex.Pattern({ subject: "s", predicate: "p", object: oid, graph: "g" }),
                        (asObject) => {
                            if (asObject != null && asObject.length > 0) return k();
                            this.lexicon.unregisterBlank(oid, function () {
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
QueryEngineUpdate._executeNestedUpdate = function (queryString, callback) {
    let syntaxTree;
    try {
        syntaxTree = this.abstractQueryTree.parseQueryString(queryString, this.customFns);
    } catch (e) {
        return callback(Utils.toError(e));
    }
    this.executeUpdate(syntaxTree, callback);
};

QueryEngineUpdate._executeClearGraph = function (destinyGraph, queryEnv, callback) {
    const finish = function (err) {
        if (err) callback(err);
        else callback(null, true);
    };
    if (destinyGraph === "default") {
        this._executeNestedUpdate("DELETE { ?s ?p ?o } WHERE { ?s ?p ?o }", finish);
    } else if (destinyGraph === "named") {
        this.lexicon.registeredGraphs(true, (graphs) => {
            if (graphs != null) {
                let foundErrorDeleting = null;
                Utils.eachSeries(
                    graphs,
                    (graph, k) => {
                        if (foundErrorDeleting == null) {
                            this._executeNestedUpdate(
                                "DELETE { GRAPH <" +
                                    graph +
                                    "> { ?s ?p ?o } } WHERE { GRAPH <" +
                                    graph +
                                    "> { ?s ?p ?o } }",
                                (err) => {
                                    if (!err) {
                                        this.lexicon.resolveUri(graph, (oid) => {
                                            if (oid != -1) {
                                                this.lexicon.knownGraphs.delete(oid, function () {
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
        this._executeClearGraph("default", queryEnv, (err) => {
            if (!err) {
                this._executeClearGraph("named", queryEnv, finish);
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

module.exports = QueryEngineUpdate;
