"use strict";

const { QueryFilters, solutionKey } = require("./query_filters_base");
const Utils = require("../utils");

// the functions of each concern live in their own module; a name may be defined only once across them
Object.assign(
    QueryFilters,
    require("./query_filters_aggregates"),
    require("./query_filters_builtins"),
    require("./query_filters_functions"),
    require("./query_filters_operators"),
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

QueryFilters.preprocessExistentialFilters = function (filters, bindings, queryEngine, dataset, env, cb) {
    const preProcessedFilters = [];
    Utils.eachSeries(
        filters,
        (filter, k) => {
            if (
                filter.value.expressionType === "builtincall" &&
                (filter.value.builtincall === "exists" || filter.value.builtincall === "notexists")
            ) {
                const builtincall = filter.value.builtincall;
                const args = filter.value.args;

                const bindingsResults = {};
                const solutionsWithOids = bindings;
                queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
                    let index = 0;
                    Utils.eachSeries(
                        denormBindings,
                        (denormBinding, kk) => {
                            const solution = solutionsWithOids[index++];
                            let ast;
                            // inside GRAPH, the active graph of this solution (see AbstractQueryTree.setExistsGraph)
                            let graph = filter.value.graph;
                            if (graph?.token === "var" && denormBinding[graph.value] != null) {
                                graph = denormBinding[graph.value];
                            }
                            try {
                                // this runs after a nextTick, so an error in the pattern (e.g. a BIND to a variable in scope) must not throw
                                // a deep copy per solution: bind below changes the nodes of the parsed pattern in place
                                ast = queryEngine.abstractQueryTree.parseSelect(
                                    { pattern: Utils.copyTree(args[0]) },
                                    graph,
                                );
                                // in the pattern a blank node matches like a variable: a bound one keeps its OID, and
                                // one from BNODE(), not in the store, gets -1 (matches nothing)
                                const patternBindings = {};
                                for (const v in denormBinding) {
                                    let bound = denormBinding[v];
                                    if (bound?.token === "blank") {
                                        bound = {
                                            token: "blank",
                                            value: bound.value,
                                            oid: typeof solution[v] === "number" ? solution[v] : -1,
                                        };
                                    }
                                    patternBindings[v] = bound;
                                }
                                ast = queryEngine.abstractQueryTree.bind(ast.pattern, patternBindings);
                            } catch (e) {
                                return kk(Utils.toError(e));
                            }
                            queryEngine.executeSelectUnit([{ kind: "*" }], dataset, ast, env, (err, result) => {
                                if (err != null) {
                                    return kk(err);
                                }
                                let success = null;
                                if (builtincall === "exists") {
                                    success = QueryFilters.ebvBoolean(result.length !== 0);
                                } else {
                                    success = QueryFilters.ebvBoolean(result.length === 0);
                                }
                                bindingsResults[solutionKey(denormBinding)] = success;
                                kk();
                            });
                        },
                        (err) => {
                            if (err != null) {
                                return k(err);
                            }
                            filter.value.origArgs = filter.value.args;
                            filter.value.args = bindingsResults;
                            preProcessedFilters.push(filter);
                            k();
                        },
                    );
                });
            } else if (
                filter.value.expressionType === "conditionalor" ||
                filter.value.expressionType === "conditionaland"
            ) {
                const operands = Utils.map(filter.value.operands, (operand) => ({ value: operand }));
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    (err, preprocessedOperands) => {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.operands = preprocessedOperands.map((operand) => operand.value);
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "multiplicativeexpression") {
                const operands = Utils.map(filter.value.factors, (operand) => ({ value: operand }));
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    (err, preprocessedOperands) => {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.factors = preprocessedOperands.map((operand) => operand.value);
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "additiveexpression") {
                const operands = Utils.map(filter.value.summands, (operand) => ({ value: operand }));
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    (err, preprocessedOperands) => {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.summands = preprocessedOperands.map((operand) => operand.value);
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "relationalexpression") {
                const operands = [{ value: filter.value.op1 }, { value: filter.value.op2 }];
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    (err, preprocessedOperands) => {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.op1 = preprocessedOperands[0].value;
                        filter.value.op2 = preprocessedOperands[1].value;
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "irireforfunction" || filter.value.expressionType === "custom") {
                if (filter.value.args != null) {
                    const operands = Utils.map(filter.value.args, (operand) => ({ value: operand }));
                    QueryFilters.preprocessExistentialFilters(
                        operands,
                        bindings,
                        queryEngine,
                        dataset,
                        env,
                        (err, preprocessedOperands) => {
                            if (err != null) {
                                return k(err);
                            }
                            filter.value.args = preprocessedOperands.map((operand) => operand.value);
                            preProcessedFilters.push(filter);
                            k();
                        },
                    );
                } else {
                    preProcessedFilters.push(filter);
                    k();
                }
            } else {
                preProcessedFilters.push(filter);
                k();
            }
        },
        (err) => {
            cb(err, preProcessedFilters);
        },
    );
};

QueryFilters.run = function (filterExpr, bindings, nullifyFilters, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        const filteredBindings = [];
        for (let i = 0; i < bindings.length; i++) {
            const thisDenormBindings = denormBindings[i];
            // ebv can be directly a RDFTerm (e.g. atomic expression in filter)
            // this additional call to ebv will return -> true/false/error
            const ebv = QueryFilters.ebv(
                QueryFilters.runFilter(filterExpr, thisDenormBindings, queryEngine, dataset, env),
            );
            if (ebv === true) {
                filteredBindings.push(bindings[i]);
            } else if (nullifyFilters) {
                // false or an error: keep the solution, marked for nullifying
                const thisBindings = { __nullify__: true, bindings: bindings[i] };
                filteredBindings.push(thisBindings);
            }
        }
        callback(null, filteredBindings);
    });
};

QueryFilters.collect = function (filterExpr, bindings, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, (denormBindings) => {
        const filteredBindings = [];
        for (let i = 0; i < denormBindings.length; i++) {
            const thisDenormBindings = denormBindings[i];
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
            } else if (typeof filterExpr.value != "object") {
                // numeric, literal, etc...
                return filterExpr.value;
            } else if (filterExpr.value.type == null || typeof filterExpr.value.type != "object") {
                return filterExpr.value;
            } else {
                // type can be parsed as a hash using namespaces
                filterExpr.value.type = Utils.lexicalFormBaseUri(filterExpr.value.type, env);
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
