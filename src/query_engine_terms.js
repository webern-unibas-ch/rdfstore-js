"use strict";

const Utils = require("./utils");

const QueryEngineTerms = {};

QueryEngineTerms.normalizeTerm = function (term, env, shouldIndex, callback) {
    if (term.token === "uri") {
        const uri = Utils.lexicalFormBaseUri(term, env);
        if (uri == null) {
            callback(null);
        } else {
            if (shouldIndex) {
                this.lexicon.registerUri(uri, callback);
            } else {
                this.lexicon.resolveUri(uri, callback);
            }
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
            // in a query pattern a blank node matches like a variable (see QueryPlanDPSize.variablesInBGP, withoutInternalVariables),
            // never a data blank node with the same label in env.blanks
            callback("blank:" + label);
        } else if (env.blanks[label] != null) {
            callback(env.blanks[label]);
        } else {
            this.lexicon.registerBlank(function (oid) {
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
    const that = this;
    Utils.eachSeries(
        datasets,
        function (dataset, k) {
            if (dataset.value === that.lexicon.defaultGraphUri) {
                dataset.oid = that.lexicon.defaultGraphOid;
                k();
            } else {
                that.normalizeTerm(dataset, outerEnv, false, function (oid) {
                    if (oid != null) {
                        dataset.oid = oid;
                    }
                    k();
                });
            }
        },
        function () {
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
    const that = this;
    this.normalizeTerm(graph, env, false, function (oid) {
        if (oid == null || oid === -1) {
            callback(false);
        } else if (dataset.named != null && dataset.named.length > 0 && dataset.union !== true) {
            callback(
                dataset.named.some(function (named) {
                    return named.oid === oid;
                }),
            );
        } else if (dataset.registeredGraphs != null) {
            callback(dataset.registeredGraphs.indexOf(oid) !== -1);
        } else {
            that.lexicon.registeredGraphs(false, function (graphs) {
                dataset.registeredGraphs = graphs;
                callback(graphs.indexOf(oid) !== -1);
            });
        }
    });
};

QueryEngineTerms.normalizeQuad = function (quad, queryEnv, shouldIndex, callback) {
    let subject = null;
    let predicate = null;
    let object = null;
    let graph = null;
    const that = this;
    let error = false;

    Utils.seq(
        function (k) {
            if (quad.graph == null || quad.graph.value === that.lexicon.defaultGraphUri) {
                graph = 0; // default graph
                k();
            } else {
                // the graph is registered as a known graph only once a quad is added to it (_executeQuadInsert)
                that.normalizeTerm(quad.graph, queryEnv, shouldIndex, function (oid) {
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
        function (k) {
            if (error === false) {
                that.normalizeTerm(quad.subject, queryEnv, shouldIndex, function (oid) {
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
        function (k) {
            if (error === false) {
                that.normalizeTerm(quad.predicate, queryEnv, shouldIndex, function (oid) {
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
        function (k) {
            if (error === false) {
                that.normalizeTerm(quad.object, queryEnv, shouldIndex, function (oid) {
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
    )(function () {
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

QueryEngineTerms.denormalizeBindingsList = function (bindingsList, env, callback) {
    const that = this;
    const denormList = [];

    Utils.eachSeries(
        bindingsList,
        function (bindings, k) {
            that.denormalizeBindings(bindings, env, function (denorm) {
                denormList.push(denorm);
                k();
            });
        },
        function () {
            callback(denormList);
        },
    );
};

// The denormalized solutions of a SELECT as the caller gets them: each value through Utils.resultTerm.
// Replaces the values in the solution objects, which belong to this query; the values themselves are not changed.
QueryEngineTerms.resultBindingsList = function (bindingsList) {
    for (let i = 0; i < bindingsList.length; i++) {
        const bindings = bindingsList[i];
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
    const that = this;
    const denormList = [];
    Utils.eachSeries(
        bindingsList,
        function (bindings, k) {
            const denorm = {};
            const variables = Utils.keys(bindings);
            Utils.eachSeries(
                variables,
                function (variable, kk) {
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
                            that.lexicon.retrieve(oid, function (val) {
                                out[oid] = val;
                                denorm[variable] = val;
                                kk();
                            });
                        }
                    }
                },
                function () {
                    denormList.push(denorm);
                    k();
                },
            );
        },
        function () {
            callback(denormList);
        },
    );
};

QueryEngineTerms.denormalizeBindings = function (bindings, env, callback) {
    const variables = Utils.keys(bindings);
    const envOut = env.outCache;
    const that = this;
    Utils.eachSeries(
        variables,
        function (variable, k) {
            const oid = bindings[variable];
            if (oid == null) {
                // this can be null, e.g. union different variables (check SPARQL recommendation examples UNION)
                bindings[variable] = null;
                k();
            } else if (typeof oid === "object") {
                // the binding is already denormalized, this can happen for example because the value of the
                // binding is the result a BIND(expression AS ?new_var) binding.
                k();
            } else {
                if (envOut[oid] != null) {
                    bindings[variable] = envOut[oid];
                    k();
                } else {
                    that.lexicon.retrieve(oid, function (val) {
                        bindings[variable] = val;
                        k();
                    });
                }
            }
        },
        function () {
            callback(bindings);
        },
    );
};

module.exports = QueryEngineTerms;
