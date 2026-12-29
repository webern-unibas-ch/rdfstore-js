"use strict";

const { QueryFilters } = require("../query_filters/query_filters");
const { QueryPlan } = require("../query_plan/query_plan");
const { NonSupportedSparqlFeatureError } = require("../sparql/abstract_query_tree");
const QuadIndex = require("../storage/quad_index");
const Terms = require("../terms");
const Utils = require("../utils");

const { PropertyPaths } = require("./property_paths");

const QueryEnginePatterns = {};

/**
 * Evaluates a pattern of the SPARQL algebra by its kind; a kind the engine doesn't know fails with a
 * NonSupportedSparqlFeatureError
 */
QueryEnginePatterns.executeSelectUnit = function (projection, dataset, pattern, env, callback) {
    switch (pattern.kind) {
        case "BGP":
            this.executeAndBGP(projection, dataset, pattern, env, callback);
            break;
        case "BGP_SCOPE":
            this.executeBGPScope(projection, dataset, pattern.value, env, callback);
            break;
        case "EMPTY_PATTERN":
            this.executeEMPTY_PATTERN(projection, dataset, pattern, env, callback);
            break;
        case "EXTEND":
            this.executeEXTEND(projection, dataset, pattern, env, callback);
            break;
        case "FILTER":
            this.executeFILTER(projection, dataset, pattern, env, callback);
            break;
        case "GRAPH":
            this.executeGRAPH(projection, dataset, pattern, env, callback);
            break;
        case "JOIN":
            this.executeJOIN(projection, dataset, pattern, env, callback);
            break;
        case "LEFT_JOIN":
            this.executeLEFT_JOIN(projection, dataset, pattern, env, callback);
            break;
        case "MINUS":
            this.executeMINUS(projection, dataset, pattern, env, callback);
            break;
        case "PATH":
            PropertyPaths.execute(this, dataset, pattern, env, {}, callback);
            break;
        case "SUBSELECT":
            this.executeSUBSELECT(projection, dataset, pattern, env, callback);
            break;
        case "UNION":
            this.executeUNION(projection, dataset, pattern.value, env, callback);
            break;
        case "VALUES":
            this.executeVALUES(projection, dataset, pattern, env, callback);
            break;
        default:
            callback(new NonSupportedSparqlFeatureError(pattern.kind));
    }
};

/**
 * The empty group has one solution without variables (its filters are a FILTER node around it, see DAWG
 * algebra/filter-nested-2). Under GRAPH, like for triple patterns (QueryPlan.executeBGPDatasets), a graph
 * variable takes each named graph of the dataset, and an IRI must be a graph of the dataset.
 */
QueryEnginePatterns.executeEMPTY_PATTERN = function (projection, dataset, pattern, env, callback) {
    const graph = pattern.graph;
    if (graph == null) {
        return callback(null, [{}]);
    }
    activeGraphs(this, graph, dataset, env, (graphs) => {
        callback(
            null,
            graphs.map((active) => (graph.token === "var" ? { [graph.value]: active.oid } : {})),
        );
    });
};

// The graphs, with their OIDs, that a pattern inside GRAPH matches: for a graph variable each named graph of the
// dataset, for an IRI that graph if it is a graph of the dataset (QueryEngine.isDatasetGraph)
const activeGraphs = function (engine, graph, dataset, env, callback) {
    if (graph.token === "var") {
        callback(Utils.distinctBy(dataset.named, (named) => named.oid));
    } else {
        engine.isDatasetGraph(graph, dataset, env, (inDataset, oid) => {
            callback(inDataset ? [{ ...graph, oid }] : []);
        });
    }
};

// Evaluates the inner pattern and passes its solutions to next; an error goes to the callback, and an inner pattern
// without solutions (null) gives none
const withInnerSolutions = function (engine, projection, dataset, inner, env, callback, next) {
    engine.executeSelectUnit(projection, dataset, inner, env, (err, results) => {
        if (err != null) {
            callback(err);
        } else if (results != null) {
            next(results);
        } else {
            callback(null, []);
        }
    });
};

// Extends the solutions of the inner pattern with the BINDs of the pattern; inside EXISTS keeps those compatible with
// the outer values of their variables (joinOuterBindings)
QueryEnginePatterns.executeEXTEND = function (projection, dataset, pattern, env, callback) {
    withInnerSolutions(this, projection, dataset, pattern.value, env, callback, (results) => {
        this.runBinds(pattern.binds, results, dataset, env, (err, extended) => {
            if (err == null) {
                joinOuterBindings(this, pattern.outerBindings, extended, dataset, env, callback);
            } else {
                callback(err);
            }
        });
    });
};

// Keeps the solutions of the inner pattern that pass the filters of the pattern
QueryEnginePatterns.executeFILTER = function (projection, dataset, pattern, env, callback) {
    withInnerSolutions(this, projection, dataset, pattern.value, env, callback, (results) => {
        QueryFilters.checkFilters(pattern, results, false, dataset, env, this, callback);
    });
};

/**
 * GRAPH ?g: the patterns inside matched an internal variable, which becomes ?g here, as the join with ?g -> graph
 * of SPARQL 1.1 18.6 (a ?g bound inside to another value drops the solution). Every pattern inside GRAPH binds
 * the internal variable. The solutions of GRAPH <iri> stay as they are.
 */
QueryEnginePatterns.executeGRAPH = function (projection, dataset, pattern, env, callback) {
    this.executeSelectUnit(projection, dataset, pattern.value, env, (err, results) => {
        if (err != null || results == null || pattern.internal == null) {
            callback(err, results);
        } else {
            const name = pattern.graph.value;
            const internal = pattern.internal.value;
            const solutions = [];
            for (const solution of results) {
                const graph = solution[internal];
                delete solution[internal];
                if (solution[name] == null) {
                    solution[name] = graph;
                }
                if (solution[name] === graph) {
                    solutions.push(solution);
                }
            }
            callback(null, solutions);
        }
    });
};

/**
 * The solutions of a subquery, joined like those of a pattern (SPARQL 1.1 18.2.1). Inside GRAPH it is evaluated with
 * the active graph as its default graph (SPARQL 1.1 18.6), so its LIMIT and aggregates apply per graph: for GRAPH ?g
 * once per named graph of the dataset, each solution binding the internal graph variable, which executeGRAPH maps to
 * ?g; for GRAPH <iri> once, if the graph is in the dataset. Inside EXISTS, the subquery sees only the projected
 * variables of the outer solution (outerBindings, see AbstractQueryTree.bind), also in a nested EXISTS, and its
 * solutions must be compatible with them.
 */
QueryEnginePatterns.executeSUBSELECT = function (projection, dataset, pattern, env, callback) {
    const outer = pattern.outerBindings;
    const unitEnv = outer == null ? env : { ...env, existsBindings: outer };
    graphSolutions(this, dataset, pattern, unitEnv, (err, solutions) => {
        if (err == null) {
            joinOuterBindings(this, outer, solutions, dataset, env, callback);
        } else {
            callback(err);
        }
    });
};

/**
 * Inside EXISTS, the solutions of BIND or a subquery that are compatible with the outer values of the variables they
 * bind themselves (outerBindings, see AbstractQueryTree.bind)
 */
const joinOuterBindings = function (engine, outer, solutions, dataset, env, callback) {
    if (Object.keys(outer ?? {}).length === 0) {
        return callback(null, solutions);
    }
    outerSolution(engine, outer, dataset, env, (err, solution) => {
        callback(err, QueryPlan.joinBindings(solutions, [solution]));
    });
};

// The outer bindings of a pattern inside EXISTS (see AbstractQueryTree.bind) as a solution, the terms of the store as
// OIDs (executeVALUES)
const outerSolution = function (engine, outer, dataset, env, callback) {
    const variables = Object.keys(outer);
    const values = {
        kind: "VALUES",
        variables: variables.map((variable) => Terms.variable(variable)),
        rows: [variables.map((variable) => outer[variable])],
    };
    engine.executeVALUES(null, dataset, values, env, (err, solutions) => callback(err, solutions[0]));
};

// The solutions of a subquery over the dataset, or inside GRAPH over each active graph (executeSUBSELECT)
const graphSolutions = function (engine, dataset, pattern, env, callback) {
    const graph = pattern.graph;
    if (graph == null) {
        return subselectSolutions(engine, pattern.unit, dataset, env, callback);
    }
    activeGraphs(engine, graph, dataset, env, (graphs) => {
        const solutions = [];
        Utils.eachSeries(
            graphs,
            (active, k) => {
                subselectSolutions(engine, pattern.unit, { ...dataset, implicit: [active] }, env, (err, results) => {
                    if (err == null) {
                        for (const solution of results) {
                            if (graph.token === "var") {
                                solution[graph.value] = active.oid;
                            }
                            solutions.push(solution);
                        }
                    }
                    k(err);
                });
            },
            (err) => (err == null ? callback(null, solutions) : callback(err)),
        );
    });
};

// The solutions of a subquery over a dataset, as those of a pattern (solutionsWithOids)
const subselectSolutions = function (engine, unit, dataset, env, callback) {
    engine.selectSolutions(unit, dataset, env, (err, result) => {
        if (err == null) {
            solutionsWithOids(engine, result, env, callback);
        } else {
            callback(err);
        }
    });
};

/**
 * The rows of a subquery (selectSolutions) as solutions of a pattern: without unbound variables, and with the terms of
 * the store as their OIDs, as a triple pattern binds them. Computed and grouped values come as terms, which get the
 * OIDs of the store from replaceTermsByOids; a blank node from BNODE() stays a term, as BIND leaves it.
 */
const solutionsWithOids = function (engine, result, env, callback) {
    const entries = [];
    const rows = result.denorm === true ? result.bindings : result;
    const solutions = rows.map((row) => {
        const solution = {};
        for (const [variable, value] of Object.entries(row)) {
            if (value != null) {
                solution[variable] = value;
                if (typeof value === "object") {
                    entries.push({ solution: solution, variable: variable, term: value });
                }
            }
        }
        return solution;
    });
    engine.replaceTermsByOids(entries, env, () => {
        callback(null, solutions);
    });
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
    let set1, set2;
    Utils.seq(
        (k) => {
            this.executeSelectUnit(projection, dataset, setQuery1, env, (err, result) => {
                set1 = result;
                k(err);
            });
        },
        (k) => {
            if (skipIfFirstEmpty && set1?.length === 0) {
                set2 = [];
                return k();
            }
            this.executeSelectUnit(projection, dataset, setQuery2, env, (err, result) => {
                set2 = result;
                k(err);
            });
        },
    )((err) => {
        if (err != null) callback(err);
        else callback(null, set1, set2);
    });
};

QueryEnginePatterns.executeUNION = function (projection, dataset, patterns, env, callback) {
    if (patterns.length != 2) {
        return callback(new Error("SPARQL algebra UNION with more than two components"));
    }

    this.executeSelectUnits(projection, dataset, patterns[0], patterns[1], env, false, (err, set1, set2) => {
        if (err != null) {
            callback(err);
        } else {
            QueryFilters.checkFilters(
                patterns,
                QueryPlan.unionBindings(set1, set2),
                false,
                dataset,
                env,
                this,
                callback,
            );
        }
    });
};

// The blank nodes of a basic graph pattern match like variables (see normalizeTerm), but are scoped to it:
// they are dropped from its solutions, like the internal variables of property path sequences (fresh:).
const withoutInternalVariables = function (results) {
    return results.map((result) => {
        const solution = {};
        for (const name in result) {
            if (!name.startsWith("blank:") && !name.startsWith("fresh:")) {
                solution[name] = result[name];
            }
        }
        return solution;
    });
};

// the distinct values of a variable in the solutions, or undefined if it is not a variable or unbound in some
const boundValues = function (term, solutions) {
    let name;
    if (term.token === "var") {
        name = term.value;
    } else if (term.token === "blank" && term.oid == null) {
        name = "blank:" + term.value;
    } else {
        return undefined;
    }
    const values = new Map();
    for (const solution of solutions) {
        const value = solution[name];
        if (value == null) {
            return undefined;
        }
        values.set(Terms.termKey(value), value);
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
    let solutions = null;
    Utils.eachSeries(
        parts,
        (part, k) => {
            if (solutions?.length === 0) {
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
                PropertyPaths.execute(this, dataset, part, env, candidates, join);
            } else {
                this.executeSelectUnit(projection, dataset, part, env, join);
            }
        },
        (err) => {
            if (err != null) {
                callback(err);
            } else {
                callback(null, withoutInternalVariables(solutions));
            }
        },
    );
};

QueryEnginePatterns.executeAndBGP = function (projection, dataset, pattern, env, callback) {
    QueryPlan.executeAndBGPsDPSize(pattern.value, dataset, this, env, (err, result) => {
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
                this,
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
    for (const binding of bindings) {
        if (binding["__nullify__"] === true) {
            failed.push(binding["bindings"]);
        } else {
            acum.push(binding);
            kept.add(leftSolutions.get(binding) || binding);
        }
    }

    const rightVars = QueryPlan.variablesOf(set2);
    for (const merged of failed) {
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
    this.executeSelectUnits(projection, dataset, setQuery1, setQuery2, env, true, (err, set1, set2) => {
        if (err != null) {
            callback(err);
        } else {
            // merged solution -> the left solution it came from, only needed to undo a failed filter
            const leftSolutions = patterns.filter != null && patterns.filter.length > 0 ? new Map() : null;
            const result = QueryPlan.leftOuterJoinBindings(set1, set2, leftSolutions);
            if (leftSolutions == null) {
                callback(null, result);
            } else {
                QueryFilters.checkFilters(patterns, result, true, dataset, env, this, (filterErr, bindings) => {
                    if (filterErr != null) {
                        callback(filterErr);
                    } else {
                        callback(null, restoreFailedLeftSolutions(bindings, leftSolutions, set2));
                    }
                });
            }
        }
    });
};

/**
 * The solutions of the left pattern but those that match one of the right pattern (QueryPlan.minusBindings). Inside
 * EXISTS both sides are compared with the outer values they lack (outerBindings and rightOuterBindings, see
 * AbstractQueryTree.bind); the left solutions are passed on without them.
 */
QueryEnginePatterns.executeMINUS = function (projection, dataset, pattern, env, callback) {
    this.executeSelectUnits(projection, dataset, pattern.lvalue, pattern.rvalue, env, true, (err, set1, set2) => {
        if (err != null) {
            callback(err);
        } else if (pattern.outerBindings == null) {
            callback(null, QueryPlan.minusBindings(set1, set2, pattern.internal?.value));
        } else {
            outerSolution(this, pattern.outerBindings, dataset, env, (outerErr, outer) => {
                const right = Object.fromEntries(
                    Object.keys(pattern.rightOuterBindings).map((variable) => [variable, outer[variable]]),
                );
                const left = set1.map((solution) => ({ ...solution, ...outer }));
                const rightSolutions = set2.map((solution) => ({ ...solution, ...right }));
                const kept = new Set(QueryPlan.minusBindings(left, rightSolutions, pattern.internal?.value));
                callback(
                    outerErr,
                    set1.filter((solution, i) => kept.has(left[i])),
                );
            });
        }
    });
};

QueryEnginePatterns.executeJOIN = function (projection, dataset, patterns, env, callback) {
    const setQuery1 = patterns.lvalue;
    const setQuery2 = patterns.rvalue;

    this.executeSelectUnits(projection, dataset, setQuery1, setQuery2, env, true, (err, set1, set2) => {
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
                this,
                callback,
            );
        }
    });
};

QueryEnginePatterns.rangeQuery = function (quad, queryEnv, callback) {
    this.normalizeQuad(quad, queryEnv, false, (key) => {
        if (key != null) {
            this.backend.range(new QuadIndex.Pattern(key), (quads) => {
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

// Extends each solution by the values of the BINDs, in order; their terms get the OIDs of the store
// (replaceTermsByOids)
QueryEnginePatterns.runBinds = function (binds, bindings, dataset, env, callback) {
    if (binds == null) {
        return callback(null, bindings);
    }
    this.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        // the computed terms, to replace by their OID
        const terms = [];
        // one BIND after the other over all solutions, so that its EXISTS see the values of the BINDs before it
        Utils.eachSeries(
            binds,
            (bind, k) => {
                QueryFilters.runFilterEach(bind.expression, denormBindings, this, dataset, env, (err, values) => {
                    if (err != null) {
                        return k(err);
                    }
                    for (const [index, solution] of bindings.entries()) {
                        // SPARQL 1.1 Extend: if the expression raises an error, the variable stays unbound;
                        // otherwise the following BINDs see it
                        if (!QueryFilters.isEbvError(values[index])) {
                            // null for an unbound variable (BIND(?unbound AS ?y))
                            const term = Terms.resultTerm(values[index]);
                            solution[bind.as.value] = term;
                            denormBindings[index][bind.as.value] = term;
                            if (term != null) {
                                terms.push({ solution: solution, variable: bind.as.value, term: term });
                            }
                        }
                    }
                    k();
                });
            },
            (err) => {
                if (err != null) {
                    return callback(err);
                }
                this.replaceTermsByOids(terms, env, () => {
                    callback(null, bindings);
                });
            },
        );
    });
};

/**
 * Replaces the terms of the store in solutions by their OIDs, like a term matched by a triple pattern, so that a term
 * object in a solution is never in the lexicon: joins (areCompatibleBindings), GROUP BY and DISTINCT can then compare
 * OIDs and term objects as they are. entries: { solution, variable, term } for each term of a solution. An IRI or a
 * literal gets the OID the lexicon has for it. A blank node gets the OID it carries (one EXISTS bound into its
 * pattern), or else the one of the blank node with its label that the query has read from the store; others (from
 * BNODE(), also with the OID -1) stay terms.
 */
QueryEnginePatterns.replaceTermsByOids = function (entries, env, callback) {
    // Terms.hashTerm key -> OID or -1, for values that repeat (e.g. a constant)
    const oids = new Map();
    Utils.eachSeries(
        entries,
        (entry, k) => {
            const term = entry.term;
            const replace = function (oid) {
                if (oid != null && oid !== -1) {
                    entry.solution[entry.variable] = oid;
                }
                k();
            };
            if (term.token === "blank") {
                return replace(term.oid ?? Terms.storeBlankOid(term, env.outCache));
            } else if (term.token !== "uri" && term.token !== "literal") {
                return k();
            }
            const key = Terms.hashTerm(term);
            if (oids.has(key)) {
                replace(oids.get(key));
            } else {
                this.normalizeTerm(term, env, false, (oid) => {
                    oids.set(key, oid);
                    replace(oid);
                });
            }
        },
        () => callback(),
    );
};

/**
 * The solutions of a VALUES block (QueryPlan.valuesBindings, SPARQL 1.1 18.2.2.6). Terms of the store get their OID
 * (replaceTermsByOids), also a blank node of the store that EXISTS bound into the block; other terms stay term
 * objects, as BIND leaves them.
 */
QueryEnginePatterns.executeVALUES = function (projection, dataset, pattern, env, callback) {
    const solutions = QueryPlan.valuesBindings(pattern);
    const entries = [];
    for (const solution of solutions) {
        for (const [variable, term] of Object.entries(solution)) {
            entries.push({ solution: solution, variable: variable, term: term });
        }
    }
    this.replaceTermsByOids(entries, env, () => {
        callback(null, solutions);
    });
};

QueryEnginePatterns.computeCosts = function (quads, env, callback) {
    for (const quad of quads) {
        quad["_cost"] = this.quadCost(quad, env);
    }

    callback(quads);
};

QueryEnginePatterns.quadCost = function (quad, env) {
    return 1;
};

module.exports = QueryEnginePatterns;
