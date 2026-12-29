"use strict";

const { AbstractQueryTree } = require("../sparql/abstract_query_tree");
const GroupCheck = require("../sparql/group_check");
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
    // the filters in order, each over the solutions the ones before it keep, its EXISTS evaluated for those only
    Utils.eachSeries(
        filters,
        (filter, k) => {
            QueryFilters.preprocessExistentialFilters(
                filter.value,
                bindings,
                queryEngine,
                dataset,
                queryEnv,
                (err, filterEnv) => {
                    if (err != null) {
                        return k(err);
                    }
                    QueryFilters.run(
                        filter.value,
                        bindings,
                        nullifyErrors,
                        dataset,
                        filterEnv,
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
};

// The bindings an EXISTS pattern is evaluated with: those of the outer EXISTS it is nested in (env.existsBindings),
// and the solution's. In the pattern a blank node matches like a variable: a bound one keeps its OID, the one in the
// solution or, for a term (BIND, a SELECT expression, a group), the one of the store's blank node with its label; one
// from BNODE(), not in the store, gets -1 (matches nothing).
const existsBindings = function (denormBinding, solution, env) {
    const patternBindings = { ...env.existsBindings };
    for (const v in denormBinding) {
        const bound = denormBinding[v];
        if (bound?.token === "blank") {
            const oid = typeof solution[v] === "number" ? solution[v] : Terms.storeBlankOid(bound, env.outCache);
            patternBindings[v] = Terms.blank(bound.value, oid ?? -1);
        } else {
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
                // one copy of the algebra per solution, as bind changes it in place; inside GRAPH, an internal graph
                // variable is bound like the others
                const pattern = queryEngine.abstractQueryTree.bind(Utils.copyTree(call.pattern), patternBindings);
                // an EXISTS inside the pattern gets these bindings too
                const existsEnv = { ...env, existsBindings: patternBindings };
                queryEngine.executeSelectUnit([{ kind: "*" }], dataset, pattern, existsEnv, (err, result) => {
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

/**
 * Evaluates every EXISTS / NOT EXISTS of the expressions for each solution, so that the expressions can then be
 * evaluated synchronously on these solutions: calls back with a copy of env whose fresh Map existsResults holds the
 * results by the call's id (see existsResult), or with env itself for expressions without EXISTS. A fresh Map, as
 * inside an EXISTS pattern the same solution gets other results for each outer solution.
 */
QueryFilters.preprocessExistentialFilters = function (expressions, bindings, queryEngine, dataset, env, cb) {
    const calls = AbstractQueryTree.existsCalls(expressions);
    if (calls.length === 0) {
        return cb(null, env);
    }
    const exprEnv = { ...env, existsResults: new Map() };
    Utils.eachSeries(
        calls,
        (call, k) => {
            existsResults(call, bindings, queryEngine, dataset, env, (err, results) => {
                if (err != null) {
                    return k(err);
                }
                exprEnv.existsResults.set(call.id, results);
                k();
            });
        },
        (err) => (err == null ? cb(null, exprEnv) : cb(err)),
    );
};

// The value of an expression on each scope (a solution of terms), its EXISTS evaluated first: calls back with a term
// or an error per scope
QueryFilters.runFilterEach = function (expression, scopes, queryEngine, dataset, env, callback) {
    QueryFilters.preprocessExistentialFilters(expression, scopes, queryEngine, dataset, env, (err, exprEnv) => {
        if (err != null) {
            return callback(err);
        }
        callback(
            null,
            scopes.map((scope) => QueryFilters.runFilter(expression, scope, queryEngine, dataset, exprEnv)),
        );
    });
};

// The result of an EXISTS / NOT EXISTS call for a solution, as preprocessExistentialFilters computed it; throws if it
// has not, which runFilter turns into an expression error
const existsResult = function (call, bindings, env) {
    const result = env.existsResults?.get(call.id)?.[Terms.solutionKey(bindings)];
    if (result == null) {
        throw new Error("EXISTS not evaluated for this solution");
    }
    return result;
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

// The evaluation of each kind of expression, by expressionType
const EXPRESSIONS = {
    relationalexpression: (e, bindings, queryEngine, dataset, env) => {
        const op1 = QueryFilters.runFilter(e.op1, bindings, queryEngine, dataset, env);
        const op2 = QueryFilters.runFilter(e.op2, bindings, queryEngine, dataset, env);
        return QueryFilters.runRelationalFilter(e, op1, op2, bindings, queryEngine, dataset, env);
    },
    // the arguments written out, not spread: this runs for every expression of every solution
    conditionalor: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runOrFunction(e, bindings, queryEngine, dataset, env),
    conditionaland: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runAndFunction(e, bindings, queryEngine, dataset, env),
    additiveexpression: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runAddition(e.summand, e.summands, bindings, queryEngine, dataset, env),
    builtincall: (e, bindings, queryEngine, dataset, env) =>
        GroupCheck.isExistsCall(e)
            ? existsResult(e, bindings, env)
            : QueryFilters.runBuiltInCall(e.builtincall, e.args, bindings, queryEngine, dataset, env),
    multiplicativeexpression: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runMultiplication(e.factor, e.factors, bindings, queryEngine, dataset, env),
    unaryexpression: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runUnaryExpression(e.unaryexpression, e.expression, bindings, queryEngine, dataset, env),
    irireforfunction: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runIriRefOrFunction(e.iriref, e.args, bindings, queryEngine, dataset, env),
    regex: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runRegex(e.text, e.pattern, e.flags, bindings, queryEngine, dataset, env),
    custom: (e, bindings, queryEngine, dataset, env) =>
        QueryFilters.runCustomFunction(e.name, e.args, bindings, queryEngine, dataset, env),
    // a variable is looked up in the bindings; a constant has its IRI or datatype resolved
    // (QueryEngineTerms.resolveTerms)
    atomic: (e, bindings) => (e.primaryexpression === "var" ? bindings[e.value.value] : e.value),
};

QueryFilters.runExpression = function (filterExpr, bindings, queryEngine, dataset, env) {
    if (filterExpr.expressionType == null) {
        throw new Error("Cannot find bound expressions in a no expression token");
    }
    if (!Object.hasOwn(EXPRESSIONS, filterExpr.expressionType)) {
        throw new Error("Unknown filter expression type");
    }
    return EXPRESSIONS[filterExpr.expressionType](filterExpr, bindings, queryEngine, dataset, env);
};

module.exports = {
    QueryFilters: QueryFilters,
};
