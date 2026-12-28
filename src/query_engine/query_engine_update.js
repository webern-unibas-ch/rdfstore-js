"use strict";

const { CallbacksBackend: Callbacks } = require("../graph_callbacks");
const QuadIndex = require("../storage/quad_index");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineUpdate = {};

// The syntax tree of an update with one operation, as the parser gives it for a request without PREFIX or BASE
const updateTree = function (unit) {
    const prologue = { token: "prologue", declarations: [] };
    return { token: "query", kind: "update", prologue: prologue, units: [unit], prologues: [prologue] };
};

// A new triple pattern ?s ?p ?o
const anyTriple = function () {
    return { subject: Terms.variable("s"), predicate: Terms.variable("p"), object: Terms.variable("o") };
};

// The syntax tree of DELETE { ?s ?p ?o } WHERE { ?s ?p ?o }, with WITH <graph> for a graph given as a term
const deleteAllTree = function (graph) {
    return updateTree({
        kind: "modify",
        with: graph,
        delete: [{ ...anyTriple(), graph: null }],
        insert: null,
        pattern: {
            token: "groupgraphpattern",
            patterns: [{ token: "basicgraphpattern", triplesContext: [anyTriple()] }],
            filters: [],
        },
    });
};

// Removes the triples of a graph, given as an IRI term, as CLEAR GRAPH does
QueryEngineUpdate.clearGraph = function (graph, callback) {
    this.executeTree(updateTree({ kind: "clear", token: "executableunit", destinyGraph: graph }), callback);
};

// Deletes quads given as terms (each with its graph term, null for the default graph), as DELETE DATA does
QueryEngineUpdate.deleteQuads = function (quads, callback) {
    this.executeTree(updateTree({ kind: "deletedata", token: "executableunit", quads: quads }), callback);
};

// Inserts quads given as terms (each with its graph term, null for the default graph), as INSERT DATA does
QueryEngineUpdate.insertQuads = function (quads, callback) {
    this.executeTree(updateTree({ kind: "insertdata", token: "executableunit", quads: quads }), callback);
};

// Loads the document at an IRI into a graph, both given as IRI terms (graph null: the default graph), as LOAD does;
// its relative IRIs resolve against the baseURI of the options of store.load, if given, else against the source
QueryEngineUpdate.loadInto = function (source, graph, options, callback) {
    const unit = { kind: "load", token: "executableunit", sourceGraph: source };
    if (graph != null) unit.destinyGraph = graph;
    // not SPARQL, and a string only: resolveTerms walks the objects of the tree
    if (options?.baseURI != null) unit.baseURI = options.baseURI;
    this.executeTree(updateTree(unit), callback);
};

// Runs the operations of an update, its IRIs resolved (QueryEngineTerms.resolveTerms)
QueryEngineUpdate.executeUpdate = function (syntaxTree, callback) {
    // the blank nodes of the request and the terms read from the lexicon
    const queryEnv = { blanks: {}, outCache: {} };

    // first the terms of stopped subscriptions and observed queries, inside this update and not alongside it
    this.callbacksBackend.releasePendingTerms(() => {
        this._executeUpdateUnits(syntaxTree.units, queryEnv, callback);
    });
};

// operations separated by ';' run one after the other; the first error stops the request. A request without operations
// succeeds like any other update.
QueryEngineUpdate._executeUpdateUnits = function (units, queryEnv, callback) {
    let lastResult = true;
    Utils.eachSeries(
        units,
        (unit, k) => {
            let aqt;
            try {
                aqt = this.abstractQueryTree.parseExecutableUnit(unit);
            } catch (e) {
                return k(e);
            }
            this._executeUpdateUnit(aqt, queryEnv, (err, result) => {
                lastResult = result;
                k(err);
            });
        },
        (err) => {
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
            (err) => {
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
            (err) => {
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
        const graph = aqt.destinyGraph ?? Terms.iri(this.lexicon.defaultGraphUri);
        const options = aqt.baseURI == null ? {} : { baseURI: aqt.baseURI };
        this.rdfLoader.load(aqt.sourceGraph.value, graph, options, (err, result) => {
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

// the terms of a quad
const QUAD_COMPONENTS = ["subject", "predicate", "object", "graph"];

// What makes a quad of a parser unfit to store, or null: no object, a missing term, a graph that is no IRI
const quadProblem = function (quad) {
    if (quad == null || typeof quad !== "object") return "Cannot load a quad that is no object";
    for (const component of QUAD_COMPONENTS) {
        if (quad[component] == null || typeof quad[component] !== "object") {
            return "Cannot load a quad without a " + component;
        }
    }
    const iri = quad.graph.token === "uri" ? quad.graph.value : quad.graph.uri;
    if (typeof iri !== "string") return "Cannot load a quad whose graph is no IRI";
    return null;
};

// Stores parsed quads; calls back (err) or (null, number of new quads).
QueryEngineUpdate.batchLoad = function (quads, callback) {
    if (!Array.isArray(quads)) return callback(new Error("A parser must call back with a list of quads"));
    // check every quad first, so that a broken one does not leave the batch half stored
    for (const quad of quads) {
        const problem = quadProblem(quad);
        if (problem !== null) return callback(new Error(problem));
    }
    // first the terms of stopped subscriptions and observed queries, inside this load and not alongside it
    this.callbacksBackend.releasePendingTerms(() => {
        this._batchLoadQuads(quads, callback);
    });
};

QueryEngineUpdate._batchLoadQuads = function (quads, callback) {
    let counter = 0;
    const blanks = {};

    if (this.eventsOnBatchLoad) this.callbacksBackend.startGraphModification();

    // subject
    const registerComponent = (quad, component, newQuad, k) => {
        let maybeBlankOid;

        if (quad[component]["uri"] || quad[component].token === "uri") {
            const uriValue = quad[component].uri || quad[component].value;
            this.lexicon.registerUri(uriValue, (oid) => {
                const returnUriComponent = function () {
                    if (quad[component].uri != null) {
                        quad[component] = Terms.iri(quad[component].uri);
                    }
                    newQuad[component] = oid;
                    k();
                };

                if (component === "graph") {
                    this.lexicon.registerGraph(oid, uriValue, () => {
                        returnUriComponent();
                    });
                } else {
                    returnUriComponent();
                }
            });
        } else if (quad[component]["literal"] || quad[component].token === "literal") {
            // the literal as the lexicon gives it back, also for the events of the load
            quad[component] = Terms.canonicalLiteral(
                quad[component].literal == null ? quad[component] : Terms.literalFromString(quad[component].literal),
            );
            this.lexicon.registerLiteral(Terms.canonicalLiteralKey(quad[component]), (oid) => {
                newQuad[component] = oid;
                k();
            });
        } else {
            maybeBlankOid = blanks[quad[component].blank || quad[component].value];
            if (maybeBlankOid == null) {
                this.lexicon.registerBlank((blankOid) => {
                    blanks[quad[component].blank || quad[component].value] = blankOid;

                    if (quad[component].token == null) {
                        quad[component].token = "blank";
                        quad[component].value = quad[component].blank;
                        delete quad[component]["blank"];
                    }
                    newQuad[component] = blankOid;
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
                QUAD_COMPONENTS,
                (component, kk) => {
                    registerComponent(quad, component, newQuad, kk);
                },
                () => {
                    const originalQuad = quad;
                    quad = newQuad;
                    const key = new QuadIndex.NodeKey(quad);

                    this.backend.search(key, (result) => {
                        if (!result) {
                            this.backend.index(key, (indexed) => {
                                if (indexed) {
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
                            this.lexicon.release(originalQuad, quad, () => {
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

            // the dataset of WHERE: the USING and USING NAMED graphs if there are any, else the WITH graph
            // (SPARQL 1.1 Update 3.1.3); WITH still names the graph of the templates
            const defaultGraph = [];
            const namedGraph = [];

            if (aqt.using == null) {
                if (aqt.with != null) defaultGraph.push(aqt.with);
            } else {
                for (const usingGraph of aqt.using) {
                    if (usingGraph.kind === "named") {
                        namedGraph.push(usingGraph.uri);
                    } else {
                        defaultGraph.push(usingGraph.uri);
                    }
                }
            }

            aqt.dataset = {};

            this.executeSelect(aqt, queryEnv, defaultGraph, namedGraph, (err, result) => {
                if (err) {
                    error = err;
                    querySuccess = false;
                    return k();
                } else {
                    // keeps the OIDs in result: the data blank nodes of a solution are found by them
                    solutions = result;
                    this.copyDenormalizedBindings(result, queryEnv.outCache, (denormBindings) => {
                        bindings = denormBindings;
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
                            this._executeQuadDelete(instance.quad, instance.env, blanks, () => {
                                kk();
                            });
                        },
                        () => {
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
                            this._executeQuadInsert(instance.quad, instance.env, () => {
                                kk();
                            });
                        },
                        () => {
                            k();
                        },
                    );
                });
            } else {
                k();
            }
        },
        (k) => {
            this._releaseBlanks(blanks, () => {
                k();
            });
        },
    )(() => {
        if (querySuccess) callback(null, true);
        else callback(error);
    });
};

/**
 * Builds the quads of an INSERT or DELETE template for every solution (SPARQL 1.1 Update 3.1.3) and calls back
 * with [{quad, env}]. A quad with an unbound variable is skipped. Each solution gets its own blank node map in
 * env: a data blank node it binds keeps its OID, and a blank node of the template or one from BNODE() becomes a
 * new blank node per solution, its OID added to newBlanks. Without newBlanks (DELETE) such a quad is skipped: a
 * new blank node is in no quad. The parser rejects blank nodes in a DELETE template, but BNODE() can give one.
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
    const instances = [];
    let index = 0;
    Utils.eachSeries(
        bindings,
        (binding, k) => {
            const solution = solutions[index++];
            const env = {
                blanks: {},
                outCache: queryEnv.outCache,
            };
            for (const variable in solution) {
                if (typeof solution[variable] === "number" && binding[variable]?.token === "blank") {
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
                    for (const component of QUAD_COMPONENTS) {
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
                            this.lexicon.registerBlank((oid) => {
                                fresh[key] = Terms.blank("_:" + oid);
                                env.blanks[fresh[key].value] = oid;
                                newBlanks.push(oid);
                                quad[component] = fresh[key];
                                kkk();
                            });
                        },
                        () => {
                            instances.push({ quad: quad, env: env });
                            kk();
                        },
                    );
                },
                () => {
                    k();
                },
            );
        },
        () => {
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
            this.normalizeQuad(quad, queryEnv, true, (result) => {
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
                        this.lexicon.release(quad, normalized, () => {
                            k();
                        });
                    } else {
                        this.backend.index(key, () => {
                            const announce = () => {
                                this.callbacksBackend.nextGraphModification(Callbacks.added, [quad, normalized]);
                                k();
                            };
                            if (quad.graph?.token === "uri") {
                                this.lexicon.registerGraph(normalized.graph, quad.graph.value, announce);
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
    )(() => {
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
            this.normalizeQuad(quad, queryEnv, true, (result) => {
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
                        this.backend.delete(key, () => {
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
                this._releaseBlanks(blanks, () => {
                    k();
                });
            }
        },
    )(() => {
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
                            this.lexicon.unregisterBlank(oid, () => {
                                k();
                            });
                        },
                    );
                },
            );
        },
        () => {
            callback();
        },
    );
};

// Deletes the triples of a graph, given as a term (null: the default graph), inside the update that is already in
// progress: unlike execute(), it neither starts nor ends a graph modification, so its changes are announced together
// with the surrounding update.
QueryEngineUpdate._deleteGraphTriples = function (graph, callback) {
    this.executeUpdate(deleteAllTree(graph), callback);
};

QueryEngineUpdate._executeClearGraph = function (destinyGraph, queryEnv, callback) {
    const finish = function (err) {
        if (err) callback(err);
        else callback(null, true);
    };
    if (destinyGraph === "default") {
        this._deleteGraphTriples(null, finish);
    } else if (destinyGraph === "named") {
        this.lexicon.registeredGraphs(true, (graphs) => {
            if (graphs != null) {
                let foundErrorDeleting = null;
                Utils.eachSeries(
                    graphs,
                    (graph, k) => {
                        if (foundErrorDeleting == null) {
                            this._deleteGraphTriples(Terms.iri(graph), (err) => {
                                if (!err) {
                                    this.lexicon.resolveUri(graph, (oid) => {
                                        if (oid != -1) {
                                            this.lexicon.knownGraphs.delete(oid, () => {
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
                            });
                        } else {
                            k();
                        }
                    },
                    () => {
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
    } else if (destinyGraph.token == "uri") {
        const graphUri = destinyGraph.value;
        if (graphUri != null) {
            this._deleteGraphTriples(Terms.iri(graphUri), finish);
        } else {
            finish(new Error("wrong graph URI"));
        }
    } else {
        finish(new Error("wrong graph URI"));
    }
};

module.exports = QueryEngineUpdate;
