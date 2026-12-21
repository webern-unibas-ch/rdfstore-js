"use strict";

const Utils = require("../utils");

const QueryEngineTerms = {};

QueryEngineTerms.normalizeTerm = function (term, env, shouldIndex, callback) {
    if (term.token === "uri") {
        const uri = Utils.lexicalFormBaseUri(term, env);
        if (uri == null) {
            callback(null);
        } else if (shouldIndex) {
            this.lexicon.registerUri(uri, callback);
        } else {
            this.lexicon.resolveUri(uri, callback);
        }
    } else if (term.token === "literal") {
        const lexicalFormLiteral = Utils.lexicalFormLiteral(term, env);
        if (shouldIndex) {
            this.lexicon.registerLiteral(lexicalFormLiteral, callback);
        } else {
            this.lexicon.resolveLiteral(lexicalFormLiteral, callback);
        }
    } else if (term.token === "blank") {
        const label = term.value;
        if (term.oid != null) {
            // a blank node of the store bound into an EXISTS pattern
            callback(term.oid);
        } else if (!shouldIndex) {
            // in a query pattern a blank node matches like a variable (see QueryPlan.variablesInBGP, withoutInternalVariables),
            // never a data blank node with the same label in env.blanks
            callback("blank:" + label);
        } else if (env.blanks[label] != null) {
            callback(env.blanks[label]);
        } else {
            this.lexicon.registerBlank((oid) => {
                env.blanks[label] = oid;
                callback(oid);
            });
        }
    } else if (term.token === "var") {
        callback(term.value);
    } else {
        callback(null);
    }
};

QueryEngineTerms.normalizeDatasets = function (datasets, outerEnv, callback) {
    Utils.eachSeries(
        datasets,
        (dataset, k) => {
            if (dataset.value === this.lexicon.defaultGraphUri) {
                dataset.oid = this.lexicon.defaultGraphOid;
                k();
            } else {
                this.normalizeTerm(dataset, outerEnv, false, (oid) => {
                    if (oid != null) {
                        dataset.oid = oid;
                    }
                    k();
                });
            }
        },
        () => {
            callback(true);
        },
    );
};

/**
 * Calls back with whether a graph IRI is a graph of the dataset: one of its named graphs if the query names
 * some (FROM NAMED, USING NAMED, the named graphs passed to execute), else any graph of the store. The store's
 * graphs are cached on the dataset, which belongs to one query or update operation.
 */
QueryEngineTerms.isDatasetGraph = function (graph, dataset, env, callback) {
    this.normalizeTerm(graph, env, false, (oid) => {
        if (oid == null || oid === -1) {
            callback(false);
        } else if (dataset.named != null && dataset.named.length > 0 && dataset.union !== true) {
            callback(dataset.named.some((named) => named.oid === oid));
        } else if (dataset.registeredGraphs != null) {
            callback(dataset.registeredGraphs.includes(oid));
        } else {
            this.lexicon.registeredGraphs(false, (graphs) => {
                dataset.registeredGraphs = graphs;
                callback(graphs.includes(oid));
            });
        }
    });
};

QueryEngineTerms.normalizeQuad = function (quad, queryEnv, shouldIndex, callback) {
    let subject = null;
    let predicate = null;
    let object = null;
    let graph = null;
    let error = false;

    Utils.seq(
        (k) => {
            if (quad.graph == null || quad.graph.value === this.lexicon.defaultGraphUri) {
                graph = 0; // default graph
                k();
            } else {
                // the graph is registered as a known graph only once a quad is added to it (_executeQuadInsert)
                this.normalizeTerm(quad.graph, queryEnv, shouldIndex, (oid) => {
                    if (oid != null) {
                        graph = oid;
                        k();
                    } else {
                        error = true;
                        k();
                    }
                });
            }
        },
        (k) => {
            if (error === false) {
                this.normalizeTerm(quad.subject, queryEnv, shouldIndex, (oid) => {
                    if (oid != null) {
                        subject = oid;
                        k();
                    } else {
                        error = true;
                        k();
                    }
                });
            } else {
                k();
            }
        },
        (k) => {
            if (error === false) {
                this.normalizeTerm(quad.predicate, queryEnv, shouldIndex, (oid) => {
                    if (oid != null) {
                        predicate = oid;
                        k();
                    } else {
                        error = true;
                        k();
                    }
                });
            } else {
                k();
            }
        },
        (k) => {
            if (error === false) {
                this.normalizeTerm(quad.object, queryEnv, shouldIndex, (oid) => {
                    if (oid != null) {
                        object = oid;
                        k();
                    } else {
                        error = true;
                        k();
                    }
                });
            } else {
                k();
            }
        },
    )(() => {
        if (error === true) {
            callback(null);
        } else {
            callback({
                subject: subject,
                predicate: predicate,
                object: object,
                graph: graph,
            });
        }
    });
};

// Resolves the IRIs of a syntax tree in place, once where it enters the engine: a prefixed name or relative IRI
// becomes an absolute IRI ({token: "uri", prefix: null, suffix: null, value}), the datatype of a literal its IRI as a
// string. Each unit with the PREFIX and BASE declarations before it, after the default prefixes. Returns a SyntaxError
// for a prefix that is not declared (SPARQL 1.1 §4.1.1.1), null otherwise; the tree is then partly resolved. A node
// the tree shares (the first node of a collection in a CONSTRUCT template) is resolved again: an IRI with a scheme
// stays as it is.
QueryEngineTerms.resolveTerms = function (syntaxTree) {
    const prologues = syntaxTree.prologues || [syntaxTree.prologue];
    const env = {};
    let undeclared = null;
    const resolveNode = (node) => {
        if (node == null || typeof node !== "object") return;
        if (node.token === "uri") {
            const uri = Utils.lexicalFormBaseUri(node, env);
            if (uri == null) {
                undeclared = node.prefix;
                return;
            }
            node.value = uri;
            node.prefix = null;
            node.suffix = null;
            return;
        }
        for (const key in node) {
            if (undeclared != null) return;
            resolveNode(node[key]);
        }
        if (node.token === "literal" && node.type != null && typeof node.type === "object") {
            node.type = node.type.value;
        }
    };
    for (let i = 0; i < syntaxTree.units.length && undeclared == null; i++) {
        this.registerNsInEnvironment(prologues[i], env);
        resolveNode(syntaxTree.units[i]);
    }
    return undeclared == null ? null : new SyntaxError('Undeclared prefix "' + undeclared + ':"');
};

QueryEngineTerms.denormalizeBindingsList = function (bindingsList, env, callback) {
    const denormList = [];

    Utils.eachSeries(
        bindingsList,
        (bindings, k) => {
            this.denormalizeBindings(bindings, env, (denorm) => {
                denormList.push(denorm);
                k();
            });
        },
        () => {
            callback(denormList);
        },
    );
};

// The denormalized solutions of a SELECT as the caller gets them: each value through Utils.resultTerm.
// Replaces the values in the solution objects, which belong to this query; the values themselves are not changed.
QueryEngineTerms.resultBindingsList = function (bindingsList) {
    for (const bindings of bindingsList) {
        for (const variable in bindings) {
            bindings[variable] = Utils.resultTerm(bindings[variable]);
        }
    }
    return bindingsList;
};

/**
 * Receives a bindings map (var -> oid) and an out cache (oid -> value)
 * returns a bindings map (var -> value) storing in cache all the missing values for oids
 *
 * This is required just to save lookups when final results are generated.
 */
QueryEngineTerms.copyDenormalizedBindings = function (bindingsList, out, callback) {
    const denormList = [];
    Utils.eachSeries(
        bindingsList,
        (bindings, k) => {
            const denorm = {};
            const variables = Utils.keys(bindings);
            Utils.eachSeries(
                variables,
                (variable, kk) => {
                    const oid = bindings[variable];
                    if (oid == null) {
                        // this can be null, e.g. union different variables (check SPARQL recommendation examples UNION)
                        denorm[variable] = null;
                        kk();
                    } else if (typeof oid === "object") {
                        // the binding is already denormalized, this can happen for example because the value of the
                        // binding is the result of the aggregation of other bindings in a GROUP clause
                        denorm[variable] = oid;
                        kk();
                    } else {
                        const inOut = out[oid];
                        if (inOut != null) {
                            denorm[variable] = inOut;
                            kk();
                        } else {
                            this.lexicon.retrieve(oid, (val) => {
                                out[oid] = val;
                                denorm[variable] = val;
                                kk();
                            });
                        }
                    }
                },
                () => {
                    denormList.push(denorm);
                    k();
                },
            );
        },
        () => {
            callback(denormList);
        },
    );
};

QueryEngineTerms.denormalizeBindings = function (bindings, env, callback) {
    const variables = Utils.keys(bindings);
    const envOut = env.outCache;
    Utils.eachSeries(
        variables,
        (variable, k) => {
            const oid = bindings[variable];
            if (oid == null) {
                // this can be null, e.g. union different variables (check SPARQL recommendation examples UNION)
                bindings[variable] = null;
                k();
            } else if (typeof oid === "object") {
                // the binding is already denormalized, this can happen for example because the value of the
                // binding is the result a BIND(expression AS ?new_var) binding.
                k();
            } else if (envOut[oid] != null) {
                bindings[variable] = envOut[oid];
                k();
            } else {
                this.lexicon.retrieve(oid, (val) => {
                    bindings[variable] = val;
                    k();
                });
            }
        },
        () => {
            callback(bindings);
        },
    );
};

module.exports = QueryEngineTerms;
