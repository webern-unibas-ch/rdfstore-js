"use strict";

const Terms = require("../terms");
const Utils = require("../utils");

const QueryEngineTerms = {};

// The OID of a blank node: the one it carries (a blank node of the store bound into an EXISTS pattern), with
// shouldIndex the one its label has in env.blanks or a new one, else a variable name of its own
const normalizeBlank = function (lexicon, term, env, shouldIndex, callback) {
    const label = term.value;
    if (term.oid != null) {
        callback(term.oid);
    } else if (!shouldIndex) {
        // in a query pattern a blank node matches like a variable (see QueryPlan.variablesInBGP, withoutInternalVariables),
        // never a data blank node with the same label in env.blanks
        callback("blank:" + label);
    } else if (env.blanks[label] != null) {
        callback(env.blanks[label]);
    } else {
        lexicon.registerBlank((oid) => {
            env.blanks[label] = oid;
            callback(oid);
        });
    }
};

QueryEngineTerms.normalizeTerm = function (term, env, shouldIndex, callback) {
    if (term.token === "uri") {
        if (shouldIndex) {
            this.lexicon.registerUri(term.value, callback);
        } else {
            this.lexicon.resolveUri(term.value, callback);
        }
    } else if (term.token === "literal") {
        const key = Terms.canonicalLiteralKey(term);
        if (shouldIndex) {
            this.lexicon.registerLiteral(key, callback);
        } else {
            this.lexicon.resolveLiteral(key, callback);
        }
    } else if (term.token === "blank") {
        normalizeBlank(this.lexicon, term, env, shouldIndex, callback);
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
 * some (FROM NAMED, USING NAMED, the named graphs passed to execute), else any graph of the store; if it is,
 * with its OID too. The store's graphs are cached on the dataset, which belongs to one query or update operation.
 */
QueryEngineTerms.isDatasetGraph = function (graph, dataset, env, callback) {
    this.normalizeTerm(graph, env, false, (oid) => {
        if (oid == null || oid === -1) {
            callback(false);
        } else if (dataset.named != null && dataset.named.length > 0 && dataset.union !== true) {
            callback(
                dataset.named.some((named) => named.oid === oid),
                oid,
            );
        } else if (dataset.registeredGraphs != null) {
            callback(dataset.registeredGraphs.includes(oid), oid);
        } else {
            this.lexicon.registeredGraphs(false, (graphs) => {
                dataset.registeredGraphs = graphs;
                callback(graphs.includes(oid), oid);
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
        const key = { subject: subject, predicate: predicate, object: object, graph: graph };
        if (error !== true) {
            callback(key);
        } else if (shouldIndex) {
            // releases the IRIs and literals registered before the term that failed; the others have no OID in key,
            // which the lexicon finds nothing for
            this.lexicon.release(quad, key, () => callback(null));
        } else {
            callback(null);
        }
    });
};

// What makes a quad to insert invalid, as an error message; null for a valid quad
const quadProblem = function (quad) {
    if (quad.predicate.token !== "uri") return "A predicate must be an IRI";
    const problem =
        Terms.termProblem(quad.subject) || Terms.termProblem(quad.predicate) || Terms.termProblem(quad.object);
    if (problem != null || quad.graph == null) return problem;
    return Terms.termProblem(quad.graph);
};

// The error of an invalid term in the quads of INSERT DATA, null if there is none. What enters the store is checked;
// DELETE DATA, CLEAR, DROP and LOAD are not: a loaded document may hold invalid IRIs, and store.delete has to remove
// them, while an invalid term to delete matches nothing anyway.
const insertDataError = function (unit) {
    for (const quad of unit.quads) {
        const problem = quadProblem(quad);
        if (problem != null) return new Error(problem);
    }
    return null;
};

// Resolves the IRIs of a syntax tree once where it enters the engine and rebuilds its IRIs and literals with
// Terms.iri and Terms.literal, so later stages see one form without null fields: a prefixed name or relative IRI
// becomes an absolute IRI, the datatype of a literal its IRI as a string. Each unit with the PREFIX and BASE
// declarations before it, after the default prefixes. A rebuilt term replaces the old one in its parent; blank nodes,
// variables and the other nodes stay the same objects, and a node the parser shares (the subject of an object
// list, the triples of CONSTRUCT WHERE) stays shared. Returns a SyntaxError for a prefix that is not declared
// (SPARQL 1.1 §4.1.1.1), an Error for an invalid term of INSERT DATA (insertDataError), null otherwise; the tree is
// then partly resolved.
QueryEngineTerms.resolveTerms = function (syntaxTree) {
    const prologues = syntaxTree.prologues || [syntaxTree.prologue];
    const env = {};
    // every node visited, mapped to the node that replaces it (itself, unless it is a rebuilt term): a shared term is
    // rebuilt once, and a shared container is walked once
    const replacements = new Map();
    let undeclared = null;
    // the absolute IRI of an IRI node; null for an undeclared prefix, which ends the walk
    const absoluteIri = (node) => {
        const uri = Utils.lexicalFormBaseUri(node, env);
        if (uri == null) undeclared = node.prefix;
        return uri;
    };
    const resolveLiteral = (node) => {
        const type = node.type != null && typeof node.type === "object" ? absoluteIri(node.type) : node.type;
        return Terms.literal(node.value, type, node.lang);
    };
    const resolveNode = (node) => {
        const known = replacements.get(node);
        if (known !== undefined) return known;
        let replacement = node;
        if (node.token === "uri") {
            replacement = Terms.iri(absoluteIri(node));
        } else if (node.token === "literal") {
            replacement = resolveLiteral(node);
        } else {
            resolveChildren(node);
        }
        replacements.set(node, replacement);
        return replacement;
    };
    // replaces the IRIs and literals among the children of a node that is no term
    const resolveChildren = (node) => {
        for (const key in node) {
            if (undeclared != null) return;
            const child = node[key];
            if (child != null && typeof child === "object") node[key] = resolveNode(child);
        }
    };
    let error = null;
    for (let i = 0; i < syntaxTree.units.length && error == null; i++) {
        const unit = syntaxTree.units[i];
        this.registerNsInEnvironment(prologues[i], env);
        resolveNode(unit);
        if (undeclared != null) {
            error = new SyntaxError('Undeclared prefix "' + undeclared + ':"');
        } else if (unit.kind === "insertdata") {
            error = insertDataError(unit);
        }
    }
    return error;
};

/**
 * The terms of a template triple or quad (CONSTRUCT, INSERT, DELETE) for one solution, in order; null if a variable is
 * unbound or newBlank gives no node. A variable gives its value, a missing term (a quad without graph) null. A blank
 * node of the template gets one new node per label and solution, as does a bound blank node that isNew says is in no
 * quad yet (one from BNODE()); fresh (a Map) keeps them for the solution, newBlank() makes them (null: none).
 */
QueryEngineTerms.templateTerms = function (terms, binding, fresh, newBlank, isNew) {
    if (terms.some((term) => term?.token === "var" && binding[term.value] == null)) return null;
    const instance = [];
    for (const term of terms) {
        const value = term?.token === "var" ? binding[term.value] : (term ?? null);
        const key = freshKey(term, value, isNew);
        if (key == null) {
            instance.push(value);
        } else {
            if (!fresh.has(key)) fresh.set(key, newBlank());
            const node = fresh.get(key);
            if (node == null) return null;
            instance.push(node);
        }
    }
    return instance;
};

// The key in templateTerms' fresh of a template term with its value that becomes a new blank node per solution, null
// for other terms: "t" and the label of a blank node of the template, "v" and the label of a new bound blank node
const freshKey = function (term, value, isNew) {
    if (term?.token === "blank") return "t" + term.value;
    return term?.token === "var" && value.token === "blank" && isNew(value) ? "v" + value.value : null;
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

// The denormalized solutions of a SELECT as the caller gets them: each value through Terms.outputTerm.
// Replaces the values in the solution objects, which belong to this query; the values themselves are not changed.
QueryEngineTerms.resultBindingsList = function (bindingsList) {
    for (const bindings of bindingsList) {
        for (const variable in bindings) {
            bindings[variable] = Terms.outputTerm(bindings[variable]);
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
