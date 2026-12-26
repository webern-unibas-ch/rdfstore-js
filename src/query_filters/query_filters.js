"use strict";

const { AbstractQueryTree } = require("../sparql/abstract_query_tree");
const Terms = require("../terms");
const Utils = require("../utils");

const { QueryFilters } = require("./query_filters_base");

// the functions of each concern live in their own module; a name may be defined only once across them
Object.assign(
    QueryFilters,
    require("./query_filters_aggregates"),
    require("./query_filters_builtins"),
    require("./query_filters_functions"),
    require("./query_filters_operators"),
    require("./query_filters_strings"),
    require("./query_filters_values"),
);

QueryFilters.checkFilters = function (pattern, bindings, nullifyErrors, dataset, queryEnv, queryEngine, callback) {
    let filters = [];
    if (pattern.filter && typeof pattern.filter !== "function") filters = pattern.filter;
    const nullified = [];
    if (filters == null || filters.length === 0 || pattern.length != null) {
        return callback(null, bindings);
    }
    QueryFilters.preprocessExistentialFilters(
        filters,
        bindings,
        queryEngine,
        dataset,
        queryEnv,
        (err, preProcessedFilters) => {
            if (err != null) {
                return callback(err);
            }
            Utils.eachSeries(
                preProcessedFilters,
                (filter, k) => {
                    QueryFilters.run(
                        filter.value,
                        bindings,
                        nullifyErrors,
                        dataset,
                        queryEnv,
                        queryEngine,
                        (runErr, filteredBindings) => {
                            if (runErr != null) {
                                return k(runErr);
                            }
                            const acum = [];
                            for (const filteredBinding of filteredBindings) {
                                if (filteredBinding["__nullify__"] != null) {
                                    nullified.push(filteredBinding);
                                } else {
                                    acum.push(filteredBinding);
                                }
                            }
                            bindings = acum;
                            k();
                        },
                    );
                },
                (filtersErr) => {
                    if (filtersErr != null) {
                        callback(filtersErr);
                    } else {
                        callback(null, bindings.concat(nullified));
                    }
                },
            );
        },
    );
};

// The bindings an EXISTS pattern is evaluated with: those of the outer EXISTS it is nested in (env.existsBindings),
// and the solution's. In the pattern a blank node matches like a variable: a bound one keeps its OID, and one from
// BNODE(), not in the store, gets -1 (matches nothing).
const existsBindings = function (denormBinding, solution, env) {
    const patternBindings = { ...env.existsBindings };
    for (const v in denormBinding) {
        const bound = denormBinding[v];
        if (bound?.token === "blank") {
            patternBindings[v] = Terms.blank(bound.value, typeof solution[v] === "number" ? solution[v] : -1);
        } else if (bound != null) {
            patternBindings[v] = bound;
        }
    }
    return patternBindings;
};

// The result of an EXISTS / NOT EXISTS call for each solution, by Terms.solutionKey of the solution's terms
const existsResults = function (call, bindings, queryEngine, dataset, env, callback) {
    const results = {};
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        Utils.eachSeries(
            [...denormBindings.entries()],
            ([index, denormBinding], k) => {
                const patternBindings = existsBindings(denormBinding, bindings[index], env);
                // inside GRAPH, the active graph of this solution (see AbstractQueryTree.setExistsGraph)
                const graph =
                    call.graph?.token === "var" ? (patternBindings[call.graph.value] ?? call.graph) : call.graph;
                let pattern;
                try {
                    // this runs after a nextTick, so an error in the pattern (e.g. a BIND to a variable in scope) must
                    // not throw; a deep copy per solution: bind changes the nodes of the parsed pattern in place
                    pattern = queryEngine.abstractQueryTree.parseSelect(
                        { pattern: Utils.copyTree(call.args[0]) },
                        graph,
                    );
                    queryEngine.abstractQueryTree.bind(pattern.pattern, patternBindings);
                } catch (e) {
                    return k(Utils.toError(e));
                }
                // an EXISTS inside the pattern gets these bindings too
                const existsEnv = { ...env, existsBindings: patternBindings };
                queryEngine.executeSelectUnit([{ kind: "*" }], dataset, pattern.pattern, existsEnv, (err, result) => {
                    if (err != null) {
                        return k(err);
                    }
                    const found = result.length !== 0;
                    results[Terms.solutionKey(denormBinding)] = QueryFilters.ebvBoolean(
                        call.builtincall === "exists" ? found : !found,
                    );
                    k();
                });
            },
            (err) => callback(err, results),
        );
    });
};

// Evaluates every EXISTS / NOT EXISTS of the filters for each solution, so that the filters can run synchronously:
// each call gets its results as args, which runBuiltInCall reads
QueryFilters.preprocessExistentialFilters = function (filters, bindings, queryEngine, dataset, env, cb) {
    const calls = filters.flatMap((filter) => AbstractQueryTree.existsCalls(filter.value));
    Utils.eachSeries(
        calls,
        (call, k) => {
            existsResults(call, bindings, queryEngine, dataset, env, (err, results) => {
                if (err != null) {
                    return k(err);
                }
                call.args = results;
                k();
            });
        },
        (err) => cb(err, filters),
    );
};

QueryFilters.run = function (filterExpr, bindings, nullifyFilters, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        const filteredBindings = [];
        for (const [i, binding] of bindings.entries()) {
            const thisDenormBindings = denormBindings[i];
            // ebv can be directly a RDFTerm (e.g. atomic expression in filter)
            // this additional call to ebv will return -> true/false/error
            const ebv = QueryFilters.ebv(
                QueryFilters.runFilter(filterExpr, thisDenormBindings, queryEngine, dataset, env),
            );
            if (ebv === true) {
                filteredBindings.push(binding);
            } else if (nullifyFilters) {
                // false or an error: keep the solution, marked for nullifying
                const thisBindings = { __nullify__: true, bindings: binding };
                filteredBindings.push(thisBindings);
            }
        }
        callback(null, filteredBindings);
    });
};

QueryFilters.collect = function (filterExpr, bindings, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        const filteredBindings = [];
        for (const [i, thisDenormBindings] of denormBindings.entries()) {
            const ebv = QueryFilters.runFilter(filterExpr, thisDenormBindings, queryEngine, dataset, env);
            filteredBindings.push({ binding: bindings[i], value: ebv });
        }
        return callback(filteredBindings);
    });
};

// Evaluates an expression; every sub-expression goes through here as well. An exception while evaluating
// (e.g. a builtin applied to an unbound variable, or a failing custom function) is an expression error, as
// in SPARQL, so || and && can still decide. Unsupported builtins never get here: parseQueryString rejects them.
QueryFilters.runFilter = function (filterExpr, bindings, queryEngine, dataset, env) {
    try {
        return QueryFilters.runExpression(filterExpr, bindings, queryEngine, dataset, env);
    } catch (e) {
        return QueryFilters.ebvError();
    }
};

QueryFilters.runExpression = function (filterExpr, bindings, queryEngine, dataset, env) {
    if (filterExpr.expressionType != null) {
        const expressionType = filterExpr.expressionType;
        if (expressionType == "relationalexpression") {
            const op1 = QueryFilters.runFilter(filterExpr.op1, bindings, queryEngine, dataset, env);
            const op2 = QueryFilters.runFilter(filterExpr.op2, bindings, queryEngine, dataset, env);
            return QueryFilters.runRelationalFilter(filterExpr, op1, op2, bindings, queryEngine, dataset, env);
        } else if (expressionType == "conditionalor") {
            return QueryFilters.runOrFunction(filterExpr, bindings, queryEngine, dataset, env);
        } else if (expressionType == "conditionaland") {
            return QueryFilters.runAndFunction(filterExpr, bindings, queryEngine, dataset, env);
        } else if (expressionType == "additiveexpression") {
            return QueryFilters.runAddition(
                filterExpr.summand,
                filterExpr.summands,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "builtincall") {
            return QueryFilters.runBuiltInCall(
                filterExpr.builtincall,
                filterExpr.args,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "multiplicativeexpression") {
            return QueryFilters.runMultiplication(
                filterExpr.factor,
                filterExpr.factors,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "unaryexpression") {
            return QueryFilters.runUnaryExpression(
                filterExpr.unaryexpression,
                filterExpr.expression,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "irireforfunction") {
            return QueryFilters.runIriRefOrFunction(
                filterExpr.iriref,
                filterExpr.args,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "regex") {
            return QueryFilters.runRegex(
                filterExpr.text,
                filterExpr.pattern,
                filterExpr.flags,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "custom") {
            return QueryFilters.runCustomFunction(
                filterExpr.name,
                filterExpr.args,
                bindings,
                queryEngine,
                dataset,
                env,
            );
        } else if (expressionType == "atomic") {
            if (filterExpr.primaryexpression == "var") {
                // lookup the var in the bindings
                return bindings[filterExpr.value.value];
            } else {
                // a constant, its IRI or datatype resolved (QueryEngineTerms.resolveTerms)
                return filterExpr.value;
            }
        } else {
            throw new Error("Unknown filter expression type");
        }
    } else {
        throw new Error("Cannot find bound expressions in a no expression token");
    }
};

module.exports = {
    QueryFilters: QueryFilters,
};
