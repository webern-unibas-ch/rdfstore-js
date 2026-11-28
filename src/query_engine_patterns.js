"use strict";

const NonSupportedSparqlFeatureError = require("./abstract_query_tree").NonSupportedSparqlFeatureError;
const PropertyPaths = require("./property_paths").PropertyPaths;
const QuadIndex = require("./quad_index");
const QueryFilters = require("./query_filters").QueryFilters;
const QueryPlan = require("./query_plan").QueryPlan;
const Utils = require("./utils");

const QueryEnginePatterns = {};

/**
 * Here, all the constructions of the SPARQL algebra are handled
 */
QueryEnginePatterns.executeSelectUnit = function (projection, dataset, pattern, env, callback) {
    const that = this;
    if (pattern.kind === "BGP") {
        this.executeAndBGP(projection, dataset, pattern, env, callback);
    } else if (pattern.kind === "UNION") {
        this.executeUNION(projection, dataset, pattern.value, env, callback);
    } else if (pattern.kind === "JOIN") {
        this.executeJOIN(projection, dataset, pattern, env, callback);
    } else if (pattern.kind === "LEFT_JOIN") {
        this.executeLEFT_JOIN(projection, dataset, pattern, env, callback);
    } else if (pattern.kind === "FILTER") {
        // Some components may have the filter inside the unit
        this.executeSelectUnit(projection, dataset, pattern.value, env, function (err, results) {
            if (err != null) {
                callback(err);
            } else if (results != null) {
                QueryFilters.checkFilters(pattern, results, false, dataset, env, that, callback);
            } else {
                callback(null, []);
            }
        });
    } else if (pattern.kind === "EXTEND") {
        this.executeSelectUnit(projection, dataset, pattern.value, env, function (err, results) {
            if (err != null) {
                callback(err);
            } else if (results != null) {
                that.runBinds(pattern.binds, results, dataset, env, callback);
            } else {
                callback(null, []);
            }
        });
    } else if (pattern.kind === "GRAPH") {
        // GRAPH ?g: the patterns inside matched an internal variable, which becomes ?g here, as the join with
        // ?g -> graph of SPARQL 1.1 18.6 (a ?g bound inside to another value drops the solution)
        this.executeSelectUnit(projection, dataset, pattern.value, env, function (err, results) {
            if (err != null || results == null || pattern.internal == null) {
                callback(err, results);
            } else {
                const name = pattern.graph.value;
                const internal = pattern.internal.value;
                const solutions = [];
                for (let i = 0; i < results.length; i++) {
                    const solution = results[i];
                    const graph = solution[internal];
                    delete solution[internal];
                    if (graph == null) {
                        // not reached: every pattern inside GRAPH binds its graph
                        solutions.push(solution);
                    } else if (solution[name] == null) {
                        solution[name] = graph;
                        solutions.push(solution);
                    } else if (solution[name] === graph) {
                        solutions.push(solution);
                    }
                }
                callback(null, solutions);
            }
        });
    } else if (pattern.kind === "EMPTY_PATTERN") {
        // the empty group has one solution without variables (its filters are a FILTER node around it, see
        // DAWG algebra/filter-nested-2). Under GRAPH, like for triple patterns (QueryPlanDPSize.executeBGPDatasets),
        // a graph variable takes each named graph of the dataset, and an IRI must be a graph of the dataset.
        if (pattern.graph == null) {
            callback(null, [{}]);
        } else if (pattern.graph.token === "var") {
            const solutions = [];
            const seen = {};
            for (let i = 0; i < dataset.named.length; i++) {
                if (seen[dataset.named[i].oid] == null) {
                    seen[dataset.named[i].oid] = true;
                    const solution = {};
                    solution[pattern.graph.value] = dataset.named[i].oid;
                    solutions.push(solution);
                }
            }
            callback(null, solutions);
        } else {
            this.isDatasetGraph(pattern.graph, dataset, env, function (inDataset) {
                callback(null, inDataset ? [{}] : []);
            });
        }
    } else if (pattern.kind === "PATH") {
        PropertyPaths.execute(this, dataset, pattern, env, {}, callback);
    } else if (pattern.kind === "BGP_SCOPE") {
        this.executeBGPScope(projection, dataset, pattern.value, env, callback);
    } else {
        callback(new NonSupportedSparqlFeatureError(pattern.kind));
    }
};

// Evaluates two sub-patterns one after the other; stops at the first error. With skipIfFirstEmpty
// (joins), the second one is not evaluated when the first has no solutions.
QueryEnginePatterns.executeSelectUnits = function (
    projection,
    dataset,
    setQuery1,
    setQuery2,
    env,
    skipIfFirstEmpty,
    callback,
) {
    const that = this;
    let set1, set2;
    Utils.seq(
        function (k) {
            that.executeSelectUnit(projection, dataset, setQuery1, env, function (err, result) {
                set1 = result;
                k(err);
            });
        },
        function (k) {
            if (skipIfFirstEmpty && set1 != null && set1.length === 0) {
                set2 = [];
                return k();
            }
            that.executeSelectUnit(projection, dataset, setQuery2, env, function (err, result) {
                set2 = result;
                k(err);
            });
        },
    )(function (err) {
        if (err != null) callback(err);
        else callback(null, set1, set2);
    });
};

QueryEnginePatterns.executeUNION = function (projection, dataset, patterns, env, callback) {
    if (patterns.length != 2) {
        return callback(new Error("SPARQL algebra UNION with more than two components"));
    }

    const that = this;
    this.executeSelectUnits(projection, dataset, patterns[0], patterns[1], env, false, function (err, set1, set2) {
        if (err != null) {
            callback(err);
        } else {
            QueryFilters.checkFilters(
                patterns,
                QueryPlan.unionBindings(set1, set2),
                false,
                dataset,
                env,
                that,
                callback,
            );
        }
    });
};

// The blank nodes of a basic graph pattern match like variables (see normalizeTerm), but are scoped to it:
// they are dropped from its solutions, like the internal variables of property path sequences (fresh:).
const withoutInternalVariables = function (results) {
    return results.map(function (result) {
        const solution = {};
        for (const name in result) {
            if (name.indexOf("blank:") !== 0 && name.indexOf("fresh:") !== 0) {
                solution[name] = result[name];
            }
        }
        return solution;
    });
};

// the distinct values of a variable in the solutions, or undefined if it is not a variable or unbound in some
const boundValues = function (term, solutions) {
    const name =
        term.token === "var" ? term.value : term.token === "blank" && term.oid == null ? "blank:" + term.value : null;
    if (name == null) {
        return undefined;
    }
    const values = new Map();
    for (let i = 0; i < solutions.length; i++) {
        const value = solutions[i][name];
        if (value == null) {
            return undefined;
        }
        values.set(typeof value === "number" ? value : JSON.stringify(value), value);
    }
    return Array.from(values.values());
};

/**
 * A basic graph pattern split around property paths (see AbstractQueryTree.translatePathExpressionsInBGP): the
 * parts are joined in order, and a path starts (or ends) only at the values the solutions so far bind its
 * variable to, instead of at every node. Its blank nodes and internal variables join the parts, and are dropped
 * at the end.
 */
QueryEnginePatterns.executeBGPScope = function (projection, dataset, parts, env, callback) {
    const that = this;
    let solutions = null;
    Utils.eachSeries(
        parts,
        function (part, k) {
            if (solutions != null && solutions.length === 0) {
                return k();
            }
            const join = function (err, results) {
                if (err == null) {
                    solutions = solutions == null ? results : QueryPlan.joinBindings(solutions, results);
                }
                k(err);
            };
            if (part.kind === "PATH") {
                const candidates =
                    solutions == null
                        ? {}
                        : { starts: boundValues(part.subject, solutions), ends: boundValues(part.object, solutions) };
                PropertyPaths.execute(that, dataset, part, env, candidates, join);
            } else {
                that.executeSelectUnit(projection, dataset, part, env, join);
            }
        },
        function (err) {
            if (err != null) {
                callback(err);
            } else {
                callback(null, withoutInternalVariables(solutions));
            }
        },
    );
};

QueryEnginePatterns.executeAndBGP = function (projection, dataset, pattern, env, callback) {
    const that = this;
    QueryPlan.executeAndBGPsDPSize(pattern.value, dataset, this, env, function (err, result) {
        if (err != null) {
            callback(err);
        } else if (result != null) {
            // a part of a BGP_SCOPE keeps them for the join with the other parts
            QueryFilters.checkFilters(
                pattern,
                pattern.scoped === true ? result : withoutInternalVariables(result),
                false,
                dataset,
                env,
                that,
                callback,
            );
        } else {
            callback(null, null);
        }
    });
};

// LeftJoin keeps a left solution if none of its merged solutions passes the OPTIONAL's filter
// (SPARQL 1.1 §18.5). checkFilters returns the failed merged solutions wrapped (__nullify__): each
// such left solution comes back once, with the right side's variables unbound.
const restoreFailedLeftSolutions = function (bindings, leftSolutions, set2) {
    const acum = [];
    const failed = [];
    // left solutions already represented in acum
    const kept = new Set();
    for (let i = 0; i < bindings.length; i++) {
        if (bindings[i]["__nullify__"] === true) {
            failed.push(bindings[i]["bindings"]);
        } else {
            acum.push(bindings[i]);
            kept.add(leftSolutions.get(bindings[i]) || bindings[i]);
        }
    }

    const rightVars = {};
    for (let i = 0; i < set2.length; i++) {
        for (const p in set2[i]) {
            rightVars[p] = true;
        }
    }
    for (let i = 0; i < failed.length; i++) {
        const merged = failed[i];
        // an unmatched left solution was not merged
        const left = leftSolutions.get(merged) || merged;
        if (kept.has(left)) {
            continue;
        }
        kept.add(left);
        const solution = {};
        for (const p in left) {
            solution[p] = left[p];
        }
        QueryPlan.augmentMissingBindings(solution, rightVars);
        acum.push(solution);
    }
    return acum;
};

QueryEnginePatterns.executeLEFT_JOIN = function (projection, dataset, patterns, env, callback) {
    const setQuery1 = patterns.lvalue;
    const setQuery2 = patterns.rvalue;
    const that = this;
    this.executeSelectUnits(projection, dataset, setQuery1, setQuery2, env, true, function (err, set1, set2) {
        if (err != null) {
            callback(err);
        } else {
            // merged solution -> the left solution it came from, only needed to undo a failed filter
            const leftSolutions = patterns.filter != null && patterns.filter.length > 0 ? new Map() : null;
            const result = QueryPlan.leftOuterJoinBindings(set1, set2, leftSolutions);
            if (leftSolutions == null) {
                callback(null, result);
            } else {
                QueryFilters.checkFilters(patterns, result, true, dataset, env, that, function (err, bindings) {
                    if (err != null) {
                        callback(err);
                    } else {
                        callback(null, restoreFailedLeftSolutions(bindings, leftSolutions, set2));
                    }
                });
            }
        }
    });
};

QueryEnginePatterns.executeJOIN = function (projection, dataset, patterns, env, callback) {
    const setQuery1 = patterns.lvalue;
    const setQuery2 = patterns.rvalue;
    const that = this;

    this.executeSelectUnits(projection, dataset, setQuery1, setQuery2, env, true, function (err, set1, set2) {
        if (err != null) {
            callback(err);
        } else if (set1.length === 0 || set2.length === 0) {
            callback(null, []);
        } else {
            QueryFilters.checkFilters(
                patterns,
                QueryPlan.joinBindings(set1, set2),
                false,
                dataset,
                env,
                that,
                callback,
            );
        }
    });
};

QueryEnginePatterns.rangeQuery = function (quad, queryEnv, callback) {
    const that = this;
    that.normalizeQuad(quad, queryEnv, false, function (key) {
        if (key != null) {
            that.backend.range(new QuadIndex.Pattern(key), function (quads) {
                if (quads == null || quads.length == 0) {
                    callback([]);
                } else {
                    callback(quads);
                }
            });
        } else {
            callback(null);
        }
    });
};

QueryEnginePatterns.runBinds = function (binds, bindings, dataset, env, callback) {
    const that = this;
    const originalBindings = bindings;
    if (binds != null && binds.length > 0) {
        that.copyDenormalizedBindings(bindings, env.outCache, function (denormBindings) {
            // IRIs and literals to replace by their OID
            const terms = [];
            for (let i = 0; i < bindings.length; i++) {
                for (let j = 0; j < binds.length; j++) {
                    const bind = binds[j];
                    const thisDenormBindings = denormBindings[i];
                    const ebv = QueryFilters.runFilter(bind.expression, thisDenormBindings, that, dataset, env);
                    // SPARQL 1.1 Extend: if the expression raises an error, the variable stays unbound;
                    // otherwise the following BINDs see it
                    if (!QueryFilters.isEbvError(ebv)) {
                        // null for an unbound variable (BIND(?unbound AS ?y))
                        const term = QueryFilters.resultTerm(ebv);
                        originalBindings[i][bind.as.value] = term;
                        thisDenormBindings[bind.as.value] = term;
                        if (term != null && term.token === "blank") {
                            // a blank node of the store can only come from a variable of the solution: it takes
                            // that OID (a new one from BNODE() has none)
                            for (const v in originalBindings[i]) {
                                const bound = thisDenormBindings[v];
                                if (
                                    typeof originalBindings[i][v] === "number" &&
                                    bound != null &&
                                    bound.token === "blank" &&
                                    bound.value === term.value
                                ) {
                                    originalBindings[i][bind.as.value] = originalBindings[i][v];
                                    break;
                                }
                            }
                        } else if (term != null && (term.token === "uri" || term.token === "literal")) {
                            terms.push({ solution: originalBindings[i], variable: bind.as.value, term: term });
                        }
                    }
                }
            }
            // An IRI, literal or blank node of the store gets its OID, like a term matched by a triple pattern, so such a
            // term object in a solution is never in the lexicon: joins (areCompatibleBindings), GROUP BY and
            // DISTINCT can then compare OIDs and term objects as they are.
            // lexical form -> OID or -1, for values that repeat (e.g. a constant)
            const oids = new Map();
            Utils.eachSeries(
                terms,
                function (entry, k) {
                    const key =
                        entry.term.token === "uri"
                            ? "u" + entry.term.value
                            : "l" + Utils.lexicalFormLiteral(entry.term, env);
                    const replace = function (oid) {
                        if (oid != null && oid !== -1) {
                            entry.solution[entry.variable] = oid;
                        }
                        k();
                    };
                    if (oids.has(key)) {
                        replace(oids.get(key));
                    } else {
                        that.normalizeTerm(entry.term, env, false, function (oid) {
                            oids.set(key, oid);
                            replace(oid);
                        });
                    }
                },
                function () {
                    callback(null, bindings);
                },
            );
        });
    } else {
        callback(null, bindings);
    }
};

QueryEnginePatterns.computeCosts = function (quads, env, callback) {
    for (let i = 0; i < quads.length; i++) {
        quads[i]["_cost"] = this.quadCost(quads[i], env);
    }

    callback(quads);
};

QueryEnginePatterns.quadCost = function (quad, env) {
    return 1;
};

module.exports = QueryEnginePatterns;
