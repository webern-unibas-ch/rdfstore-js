"use strict";

const Utils = require("./utils");

const QueryFilters = {};

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";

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
        function (err, preProcessedFilters) {
            if (err != null) {
                return callback(err);
            }
            Utils.eachSeries(
                preProcessedFilters,
                function (filter, k) {
                    QueryFilters.run(
                        filter.value,
                        bindings,
                        nullifyErrors,
                        dataset,
                        queryEnv,
                        queryEngine,
                        function (err, filteredBindings) {
                            if (err != null) {
                                return k(err);
                            }
                            const acum = [];
                            for (let i = 0; i < filteredBindings.length; i++) {
                                const filteredBinding = filteredBindings[i];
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
                function (err) {
                    if (err != null) {
                        callback(err);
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
        function (filter, k) {
            if (
                filter.value.expressionType === "builtincall" &&
                (filter.value.builtincall === "exists" || filter.value.builtincall === "notexists")
            ) {
                const builtincall = filter.value.builtincall;
                const args = filter.value.args;

                const bindingsResults = {};
                const solutionsWithOids = bindings;
                queryEngine.copyDenormalizedBindings(bindings, env.outCache, function (denormBindings) {
                    let index = 0;
                    Utils.eachSeries(
                        denormBindings,
                        function (bindings, kk) {
                            const solution = solutionsWithOids[index++];
                            let ast;
                            // inside GRAPH, the active graph of this solution (see AbstractQueryTree.setExistsGraph)
                            let graph = filter.value.graph;
                            if (graph != null && graph.token === "var" && bindings[graph.value] != null) {
                                graph = bindings[graph.value];
                            }
                            try {
                                // this runs after a nextTick, so an error in the pattern (e.g. a BIND to a variable in scope) must not throw
                                ast = queryEngine.abstractQueryTree.parseSelect(
                                    { pattern: Utils.clone(args[0], true) },
                                    graph,
                                );
                                // in the pattern a blank node matches like a variable: a bound one keeps its OID, and
                                // one from BNODE(), not in the store, gets -1 (matches nothing)
                                const patternBindings = {};
                                for (const v in bindings) {
                                    let bound = bindings[v];
                                    if (bound != null && bound.token === "blank") {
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
                            queryEngine.executeSelectUnit([{ kind: "*" }], dataset, ast, env, function (err, result) {
                                if (err != null) {
                                    return kk(err);
                                }
                                let success = null;
                                if (builtincall === "exists") {
                                    success = QueryFilters.ebvBoolean(result.length !== 0);
                                } else {
                                    success = QueryFilters.ebvBoolean(result.length === 0);
                                }
                                let bindingsKey = [];
                                for (const p in bindings) {
                                    bindingsKey.push(JSON.stringify(bindings[p]));
                                }
                                bindingsKey = bindingsKey.sort().join("");
                                bindingsResults[bindingsKey] = success;
                                kk();
                            });
                        },
                        function (err) {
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
                const operands = Utils.map(filter.value.operands, function (operand) {
                    return { value: operand };
                });
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    function (err, preprocessedOperands) {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.operands = preprocessedOperands.map(function (operand) {
                            return operand.value;
                        });
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "multiplicativeexpression") {
                const operands = Utils.map(filter.value.factors, function (operand) {
                    return { value: operand };
                });
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    function (err, preprocessedOperands) {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.factors = preprocessedOperands.map(function (operand) {
                            return operand.value;
                        });
                        preProcessedFilters.push(filter);
                        k();
                    },
                );
            } else if (filter.value.expressionType === "additiveexpression") {
                const operands = Utils.map(filter.value.summands, function (operand) {
                    return { value: operand };
                });
                QueryFilters.preprocessExistentialFilters(
                    operands,
                    bindings,
                    queryEngine,
                    dataset,
                    env,
                    function (err, preprocessedOperands) {
                        if (err != null) {
                            return k(err);
                        }
                        filter.value.summands = preprocessedOperands.map(function (operand) {
                            return operand.value;
                        });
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
                    function (err, preprocessedOperands) {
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
                    const operands = Utils.map(filter.value.args, function (operand) {
                        return { value: operand };
                    });
                    QueryFilters.preprocessExistentialFilters(
                        operands,
                        bindings,
                        queryEngine,
                        dataset,
                        env,
                        function (err, preprocessedOperands) {
                            if (err != null) {
                                return k(err);
                            }
                            filter.value.args = preprocessedOperands.map(function (operand) {
                                return operand.value;
                            });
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
        function (err) {
            cb(err, preProcessedFilters);
        },
    );
};

QueryFilters.run = function (filterExpr, bindings, nullifyFilters, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, function (denormBindings) {
        const filteredBindings = [];
        for (let i = 0; i < bindings.length; i++) {
            const thisDenormBindings = denormBindings[i];
            // ebv can be directly a RDFTerm (e.g. atomic expression in filter)
            // this additional call to ebv will return -> true/false/error
            const ebv = QueryFilters.ebv(
                QueryFilters.runFilter(filterExpr, thisDenormBindings, queryEngine, dataset, env),
            );
            if (QueryFilters.isEbvError(ebv)) {
                // error
                if (nullifyFilters) {
                    const thisBindings = { __nullify__: true, bindings: bindings[i] };
                    filteredBindings.push(thisBindings);
                }
            } else if (ebv === true) {
                // true
                filteredBindings.push(bindings[i]);
            } else {
                // false
                if (nullifyFilters) {
                    const thisBindings = { __nullify__: true, bindings: bindings[i] };
                    filteredBindings.push(thisBindings);
                }
            }
        }
        callback(null, filteredBindings);
    });
};

QueryFilters.collect = function (filterExpr, bindings, dataset, env, queryEngine, callback) {
    queryEngine.copyDenormalizedBindings(bindings, env.outCache, function (denormBindings) {
        const filteredBindings = [];
        for (let i = 0; i < denormBindings.length; i++) {
            const thisDenormBindings = denormBindings[i];
            const ebv = QueryFilters.runFilter(filterExpr, thisDenormBindings, queryEngine, dataset, env);
            filteredBindings.push({ binding: bindings[i], value: ebv });
        }
        return callback(filteredBindings);
    });
};

// A key for a whole solution, for COUNT(DISTINCT *)
const solutionKey = function (bindings) {
    const names = Object.keys(bindings).sort();
    const key = [];
    for (let i = 0; i < names.length; i++) {
        if (bindings[names[i]] != null) {
            key.push(names[i], Utils.hashTerm(bindings[names[i]]));
        }
    }
    return JSON.stringify(key);
};

// The value of an aggregate's expression for one solution; null if it is unbound or an error, which aggregates skip
const aggregateValue = function (aggregator, bindings, queryEngine, dataset, env) {
    const ebv = QueryFilters.runFilter(aggregator.expression.expression, bindings, queryEngine, dataset, env);
    return QueryFilters.isEbvError(ebv) ? null : ebv;
};

// @todo add more aggregation functions here
QueryFilters.runAggregator = function (aggregator, bindingsGroup, queryEngine, dataset, env) {
    if (bindingsGroup == null || bindingsGroup.length === 0) {
        // an aggregate without GROUP BY over no solutions: SPARQL 1.1 defines 0 for COUNT, SUM, AVG and "" for GROUP_CONCAT
        const aggregateType = aggregator.expression != null ? aggregator.expression.aggregateType : null;
        if (aggregateType === "count" || aggregateType === "sum" || aggregateType === "avg") {
            return { token: "literal", type: xmlSchema + "integer", value: "0" };
        } else if (aggregateType === "group_concat") {
            return { token: "literal", value: "" };
        }
        // MIN, MAX and anything else stay unbound, like an unmatched OPTIONAL variable
        return null;
    } else if (aggregator.token === "variable" && aggregator.kind == "var") {
        return bindingsGroup[0][aggregator.value.value];
    } else if (aggregator.token === "variable" && aggregator.kind === "aliased") {
        if (aggregator.expression.expressionType === "aggregate") {
            const aggregateType = aggregator.expression.aggregateType;
            const isDistinct = aggregator.expression.distinct != null && aggregator.expression.distinct != "";
            if (aggregateType === "max" || aggregateType === "min") {
                // SPARQL defines MIN and MAX by the ORDER BY order, which also orders values that < can't compare
                const sign = aggregateType === "max" ? 1 : -1;
                let best = null;
                for (let i = 0; i < bindingsGroup.length; i++) {
                    const ebv = aggregateValue(aggregator, bindingsGroup[i], queryEngine, dataset, env);
                    if (
                        ebv != null &&
                        (best === null ||
                            sign *
                                queryEngine.compareFilteredBindings(
                                    { value: [ebv] },
                                    { value: [best] },
                                    [{ direction: "ASC" }],
                                    env,
                                ) >
                                0)
                    ) {
                        best = ebv;
                    }
                }

                return best === null ? QueryFilters.ebvError() : best;
            } else if (aggregateType === "count") {
                const distinct = {};
                let count = 0;
                if (aggregator.expression.expression === "*") {
                    if (isDistinct) {
                        for (let i = 0; i < bindingsGroup.length; i++) {
                            const key = solutionKey(bindingsGroup[i]);
                            if (distinct[key] == null) {
                                distinct[key] = true;
                                count++;
                            }
                        }
                    } else {
                        count = bindingsGroup.length;
                    }
                } else {
                    for (let i = 0; i < bindingsGroup.length; i++) {
                        const ebv = aggregateValue(aggregator, bindingsGroup[i], queryEngine, dataset, env);
                        if (ebv != null) {
                            if (isDistinct) {
                                const key = Utils.hashTerm(ebv);
                                if (distinct[key] == null) {
                                    distinct[key] = true;
                                    count++;
                                }
                            } else {
                                count++;
                            }
                        }
                    }
                }

                return { token: "literal", type: xmlSchema + "integer", value: "" + count };
            } else if (aggregateType === "sum" || aggregateType === "avg") {
                const distinct = {};
                let aggregated = { token: "literal", type: xmlSchema + "integer", value: "0" };
                let count = 0;
                for (let i = 0; i < bindingsGroup.length; i++) {
                    const ebv = aggregateValue(aggregator, bindingsGroup[i], queryEngine, dataset, env);
                    if (ebv == null) {
                        continue;
                    } else if (!QueryFilters.isNumeric(ebv)) {
                        // a value that is no number makes the aggregate a type error
                        return QueryFilters.ebvError();
                    }
                    if (isDistinct) {
                        const key = Utils.hashTerm(ebv);
                        if (distinct[key] != null) {
                            continue;
                        }
                        distinct[key] = true;
                    }
                    aggregated = QueryFilters.runSumFunction(aggregated, ebv);
                    count++;
                }

                if (aggregateType === "sum" || count === 0) {
                    // AVG of no values is 0, as for an empty group
                    return QueryFilters.resultTerm(aggregated);
                }
                return QueryFilters.resultTerm(
                    QueryFilters.runDivFunction(aggregated, {
                        token: "literal",
                        type: xmlSchema + "integer",
                        value: "" + count,
                    }),
                );
            } else if (aggregateType === "group_concat") {
                const distinct = {};
                const values = [];
                const separator = aggregator.expression.separator != null ? aggregator.expression.separator : " ";
                for (let i = 0; i < bindingsGroup.length; i++) {
                    const ebv = aggregateValue(aggregator, bindingsGroup[i], queryEngine, dataset, env);
                    if (ebv != null && ebv.token === "literal") {
                        if (isDistinct) {
                            const key = Utils.hashTerm(ebv);
                            if (distinct[key] == null) {
                                distinct[key] = true;
                                values.push(ebv.value);
                            }
                        } else {
                            values.push(ebv.value);
                        }
                    }
                }

                return { token: "literal", value: values.join(separator) };
            }
        }
    }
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
                // numeric, literal, etc...
                if (typeof filterExpr.value != "object") {
                    return filterExpr.value;
                } else {
                    if (filterExpr.value.type == null || typeof filterExpr.value.type != "object") {
                        return filterExpr.value;
                    } else {
                        // type can be parsed as a hash using namespaces

                        filterExpr.value.type = Utils.lexicalFormBaseUri(filterExpr.value.type, env);
                        return filterExpr.value;
                    }
                }
            }
        } else {
            throw "Unknown filter expression type";
        }
    } else {
        throw "Cannot find bound expressions in a no expression token";
    }
};

QueryFilters.isRDFTerm = function (val) {
    if (val == null) {
        return false;
    }
    if (
        (val.token && val.token == "literal") ||
        (val.token && val.token == "uri") ||
        (val.token && val.token == "blank")
    ) {
        return true;
    } else {
        return false;
    }
};

/*
 17.4.1.7 RDFterm-equal

 xsd:boolean   RDF term term1 = RDF term term2

 Returns TRUE if term1 and term2 are the same RDF term as defined in Resource Description Framework (RDF):
 Concepts and Abstract Syntax [CONCEPTS]; produces a type error if the arguments are both literal but are not
 the same RDF term *; returns FALSE otherwise. term1 and term2 are the same if any of the following is true:

 term1 and term2 are equivalent IRIs as defined in 6.4 RDF URI References of [CONCEPTS].
 term1 and term2 are equivalent literals as defined in 6.5.1 Literal Equality of [CONCEPTS].
 term1 and term2 are the same blank node as described in 6.6 Blank Nodes of [CONCEPTS].

 * Two different literals that both have a known value (isKnownLiteral) are different values, so FALSE.
 */
QueryFilters.RDFTermEquality = function (v1, v2, queryEngine, env) {
    if (v1.token === "literal" && v2.token === "literal") {
        if (v1.lang == v2.lang && v1.type == v2.type && v1.value == v2.value) {
            return true;
        }
        return QueryFilters.isKnownLiteral(v1) && QueryFilters.isKnownLiteral(v2) ? false : QueryFilters.ebvError();
    } else if (v1.token === "uri" && v2.token === "uri") {
        return Utils.lexicalFormBaseUri(v1, env) == Utils.lexicalFormBaseUri(v2, env);
    } else if (v1.token === "blank" && v2.token === "blank") {
        return v1.value == v2.value;
    } else {
        return false;
    }
};

QueryFilters.isInteger = function (val) {
    if (val == null) {
        return false;
    }
    if (val.token === "literal") {
        if (
            val.type == xmlSchema + "integer" ||
            val.type == xmlSchema + "decimal" ||
            val.type == xmlSchema + "double" ||
            val.type == xmlSchema + "nonPositiveInteger" ||
            val.type == xmlSchema + "negativeInteger" ||
            val.type == xmlSchema + "long" ||
            val.type == xmlSchema + "int" ||
            val.type == xmlSchema + "short" ||
            val.type == xmlSchema + "byte" ||
            val.type == xmlSchema + "nonNegativeInteger" ||
            val.type == xmlSchema + "unsignedLong" ||
            val.type == xmlSchema + "unsignedInt" ||
            val.type == xmlSchema + "unsignedShort" ||
            val.type == xmlSchema + "unsignedByte" ||
            val.type == xmlSchema + "positiveInteger"
        ) {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isFloat = function (val) {
    if (val == null) {
        return false;
    }
    if (val.token === "literal") {
        if (val.type == xmlSchema + "float") {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isDecimal = function (val) {
    if (val == null) {
        return false;
    }
    if (val.token === "literal") {
        if (val.type == xmlSchema + "decimal") {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isDouble = function (val) {
    if (val == null) {
        return false;
    }
    if (val.token === "literal") {
        if (val.type == xmlSchema + "double") {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isNumeric = function (val) {
    if (val == null) {
        return false;
    }
    if (val.token === "literal") {
        if (
            val.type == xmlSchema + "integer" ||
            val.type == xmlSchema + "decimal" ||
            val.type == xmlSchema + "float" ||
            val.type == xmlSchema + "double" ||
            val.type == xmlSchema + "nonPositiveInteger" ||
            val.type == xmlSchema + "negativeInteger" ||
            val.type == xmlSchema + "long" ||
            val.type == xmlSchema + "int" ||
            val.type == xmlSchema + "short" ||
            val.type == xmlSchema + "byte" ||
            val.type == xmlSchema + "nonNegativeInteger" ||
            val.type == xmlSchema + "unsignedLong" ||
            val.type == xmlSchema + "unsignedInt" ||
            val.type == xmlSchema + "unsignedShort" ||
            val.type == xmlSchema + "unsignedByte" ||
            val.type == xmlSchema + "positiveInteger"
        ) {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isSimpleLiteral = function (val) {
    if (val && val.token == "literal") {
        if (val.type == null && val.lang == null) {
            return true;
        } else {
            return false;
        }
    } else {
        return false;
    }
};

QueryFilters.isXsdType = function (type, val) {
    if (val && val.token == "literal") {
        return val.type == xmlSchema + "" + type;
    } else {
        return false;
    }
};

QueryFilters.ebv = function (term) {
    if (term == null || QueryFilters.isEbvError(term)) {
        return QueryFilters.ebvError();
    } else {
        if (term.token && term.token === "literal") {
            if (
                term.type == xmlSchema + "integer" ||
                term.type == xmlSchema + "decimal" ||
                term.type == xmlSchema + "double" ||
                term.type == xmlSchema + "nonPositiveInteger" ||
                term.type == xmlSchema + "negativeInteger" ||
                term.type == xmlSchema + "long" ||
                term.type == xmlSchema + "int" ||
                term.type == xmlSchema + "short" ||
                term.type == xmlSchema + "byte" ||
                term.type == xmlSchema + "nonNegativeInteger" ||
                term.type == xmlSchema + "unsignedLong" ||
                term.type == xmlSchema + "unsignedInt" ||
                term.type == xmlSchema + "unsignedShort" ||
                term.type == xmlSchema + "unsignedByte" ||
                term.type == xmlSchema + "positiveInteger"
            ) {
                const tmp = Number.parseFloat(term.value);
                if (Number.isNaN(tmp)) {
                    return false;
                } else {
                    return tmp != 0;
                }
            } else if (term.type === xmlSchema + "boolean") {
                return term.value === "true" || term.value === true || term.value === "True";
            } else if (term.type === xmlSchema + "string") {
                return term.value != "";
            } else if (QueryFilters.isEbvError(term)) {
                return term;
            } else if (term.type == null) {
                if (term.value != "") {
                    return true;
                } else {
                    return false;
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (term.token === "uri" || term.token === "blank") {
            // an IRI or blank node has no effective boolean value
            return QueryFilters.ebvError();
        } else {
            return term.value === true;
        }
    }
};

QueryFilters.effectiveBooleanValue = QueryFilters.ebv;

QueryFilters.ebvTrue = function () {
    const val = { token: "literal", type: xmlSchema + "boolean", value: true };
    return val;
};

QueryFilters.ebvFalse = function () {
    const val = { token: "literal", type: xmlSchema + "boolean", value: false };
    return val;
};

QueryFilters.ebvError = function () {
    const val = { token: "literal", type: "https://github.com/antoniogarrote/js-tools/types#error", value: null };
    return val;
};

QueryFilters.isEbvError = function (term) {
    if (typeof term == "object" && term != null) {
        return term.type === "https://github.com/antoniogarrote/js-tools/types#error";
    } else {
        return false;
    }
};

QueryFilters.ebvBoolean = function (bool) {
    if (QueryFilters.isEbvError(bool)) {
        return bool;
    } else {
        if (bool === true) {
            return QueryFilters.ebvTrue();
        } else {
            return QueryFilters.ebvFalse();
        }
    }
};

QueryFilters.runRelationalFilter = function (filterExpr, op1, op2, bindings, queryEngine, dataset, env) {
    const operator = filterExpr.operator;
    if (operator === "=") {
        return QueryFilters.runEqualityFunction(op1, op2, bindings, queryEngine, dataset, env);
    } else if (operator === "!=") {
        const res = QueryFilters.runEqualityFunction(op1, op2, bindings, queryEngine, dataset, env);
        if (QueryFilters.isEbvError(res)) {
            return res;
        } else {
            res.value = !res.value;
            return res;
        }
    } else if (operator === "<") {
        return QueryFilters.runLtFunction(op1, op2, bindings);
    } else if (operator === ">") {
        return QueryFilters.runGtFunction(op1, op2, bindings);
    } else if (operator === "<=") {
        return QueryFilters.runLtEqFunction(op1, op2, bindings);
    } else if (operator === ">=") {
        return QueryFilters.runGtEqFunction(op1, op2, bindings);
    } else {
        throw "Error applying relational filter, unknown operator";
    }
};

/**
 * Transforms a JS object representing a [typed] literal in a javascript
 * value that can be used in javascript operations and functions
 */
// The number of a numeric literal: its lexical form, or the number of a computed literal.
QueryFilters.numericValue = function (value) {
    if (value === "INF" || value === "+INF") {
        return Number.POSITIVE_INFINITY;
    } else if (value === "-INF") {
        return Number.NEGATIVE_INFINITY;
    }
    return typeof value === "number" ? value : Number.parseFloat(value);
};

// The lexical form of a computed number: INF, -INF and NaN for infinite and undefined results, and no
// exponent notation (which JavaScript uses from 1e21 and below 1e-6) except for xsd:double and xsd:float.
QueryFilters.lexicalForm = function (value, type) {
    if (value === Number.POSITIVE_INFINITY) {
        return "INF";
    } else if (value === Number.NEGATIVE_INFINITY) {
        return "-INF";
    }
    let lexical = "" + value;
    if (
        typeof value === "number" &&
        lexical.indexOf("e") !== -1 &&
        type !== xmlSchema + "double" &&
        type !== xmlSchema + "float"
    ) {
        lexical = Number.isInteger(value) ? BigInt(value).toString() : smallDecimal(lexical);
    }
    return lexical;
};

// The decimal form of a number below 1e-6 from its exponent notation, with the same digits: "1.5e-7" is "0.00000015".
// Any number with a fraction is below 2^53, so its exponent is negative.
const smallDecimal = function (lexical) {
    const [mantissa, exponent] = lexical.split("e");
    const sign = mantissa[0] === "-" ? "-" : "";
    const digits = mantissa.replace("-", "").replace(".", "");
    return sign + "0." + "0".repeat(-Number(exponent) - 1) + digits;
};

// A computed literal as a value of a solution: expressions compute literals with a number or boolean
// value, while stored literals carry their lexical form as a string.
QueryFilters.resultTerm = function (term) {
    if (term == null || term.value == null || typeof term.value === "string") {
        return term;
    }
    const copy = Utils.clone(term);
    copy.value = QueryFilters.lexicalForm(term.value, term.type);
    return copy;
};

QueryFilters.effectiveTypeValue = function (val) {
    if (val.token == "literal") {
        if (QueryFilters.isNumeric(val)) {
            return QueryFilters.numericValue(val.value);
        } else if (val.type == xmlSchema + "date" || val.type == xmlSchema + "dateTime") {
            return dateValue(val.value, val.type);
        } else if (val.type == xmlSchema + "boolean") {
            return val.value === true ||
                val.value === "true" ||
                val.value === "1" ||
                val.value === 1 ||
                val.value === true
                ? true
                : val.value === false ||
                    val.value === "false" ||
                    val.value === "0" ||
                    val.value === 0 ||
                    val.value === false
                  ? false
                  : undefined;
        } else if (val.type == xmlSchema + "string") {
            return val.value === null || val.value === undefined ? undefined : "" + val.value;
        } else if (val.type == null) {
            // plain literal -> just manipulate the string
            return val.value;
        } else {
            return val.value;
        }
    } else {
        // @todo
        throw "value not supported in operations yet";
    }
};

/*
 A logical-or that encounters an error on only one branch will return TRUE if the other branch is TRUE and an error if the other branch is FALSE.
 A logical-or or logical-and that encounters errors on both branches will produce either of the errors.
 */
QueryFilters.runOrFunction = function (filterExpr, bindings, queryEngine, dataset, env) {
    let acum = null;

    for (let i = 0; i < filterExpr.operands.length; i++) {
        let ebv = QueryFilters.runFilter(filterExpr.operands[i], bindings, queryEngine, dataset, env);
        if (QueryFilters.isEbvError(ebv) == false) {
            ebv = QueryFilters.ebv(ebv);
        }
        if (acum == null) {
            acum = ebv;
        } else if (QueryFilters.isEbvError(ebv)) {
            if (QueryFilters.isEbvError(acum)) {
                acum = QueryFilters.ebvError();
            } else if (acum === true) {
                acum = true;
            } else {
                acum = QueryFilters.ebvError();
            }
        } else if (ebv === true) {
            acum = true;
        } else {
            if (QueryFilters.isEbvError(acum)) {
                acum = QueryFilters.ebvError();
            }
        }
    }

    return QueryFilters.ebvBoolean(acum);
};

/*
 A logical-and that encounters an error on only one branch will return an error if the other branch is TRUE and FALSE if the other branch is FALSE.
 A logical-or or logical-and that encounters errors on both branches will produce either of the errors.
 */
QueryFilters.runAndFunction = function (filterExpr, bindings, queryEngine, dataset, env) {
    let acum = null;

    for (let i = 0; i < filterExpr.operands.length; i++) {
        let ebv = QueryFilters.runFilter(filterExpr.operands[i], bindings, queryEngine, dataset, env);

        if (QueryFilters.isEbvError(ebv) == false) {
            ebv = QueryFilters.ebv(ebv);
        }

        if (acum == null) {
            acum = ebv;
        } else if (QueryFilters.isEbvError(ebv)) {
            if (QueryFilters.isEbvError(acum)) {
                acum = QueryFilters.ebvError();
            } else if (acum === true) {
                acum = QueryFilters.ebvError();
            } else {
                acum = false;
            }
        } else if (ebv === true) {
            if (QueryFilters.isEbvError(acum)) {
                acum = QueryFilters.ebvError();
            }
        } else {
            acum = false;
        }
    }

    return QueryFilters.ebvBoolean(acum);
};

// The kind of value by which two terms compare (SPARQL operator mapping), or null if they can't be compared.
// Simple literals and xsd:string compare as strings, as RDF 1.1 makes them the same.
QueryFilters.comparisonKind = function (op1, op2) {
    const isString = function (op) {
        return QueryFilters.isSimpleLiteral(op) || QueryFilters.isXsdType("string", op);
    };
    if (QueryFilters.isNumeric(op1) && QueryFilters.isNumeric(op2)) {
        return "numeric";
    } else if (isString(op1) && isString(op2)) {
        return "string";
    }
    const types = ["boolean", "dateTime", "date"];
    for (let i = 0; i < types.length; i++) {
        if (QueryFilters.isXsdType(types[i], op1) && QueryFilters.isXsdType(types[i], op2)) {
            return types[i];
        }
    }
    return null;
};

// -1, 0 or 1; null if a value is NaN, which is unordered; an error if the values can't be compared or one has an
// invalid lexical form (effectiveTypeValue gives NaN for such a number or date, undefined for such a boolean)
QueryFilters.runCompare = function (op1, op2) {
    if (QueryFilters.isEbvError(op1) || QueryFilters.isEbvError(op2) || QueryFilters.comparisonKind(op1, op2) == null) {
        return QueryFilters.ebvError();
    }
    const isValid = function (op, value) {
        return (
            value !== undefined &&
            (value === value || (QueryFilters.isNumeric(op) && (op.value === "NaN" || typeof op.value === "number")))
        );
    };
    const v1 = QueryFilters.effectiveTypeValue(op1);
    const v2 = QueryFilters.effectiveTypeValue(op2);
    if (!isValid(op1, v1) || !isValid(op2, v2)) {
        return QueryFilters.ebvError();
    } else if (v1 < v2) {
        return -1;
    } else if (v1 > v2) {
        return 1;
    } else if (v1 === v2) {
        return 0;
    }
    return null;
};

// A literal whose value is known: a (language-tagged) string, or a valid value of a type in comparisonKind.
// Two different known literals are different values; with an unknown type they might still be equal.
QueryFilters.isKnownLiteral = function (term) {
    return term.lang != null || !QueryFilters.isEbvError(QueryFilters.runCompare(term, term));
};

QueryFilters.runEqualityFunction = function (op1, op2, bindings, queryEngine, dataset, env) {
    if (!QueryFilters.isRDFTerm(op1) || !QueryFilters.isRDFTerm(op2)) {
        // an error or an unbound variable
        return QueryFilters.ebvError();
    }
    const comp = QueryFilters.runCompare(op1, op2);
    if (comp === null) {
        return QueryFilters.ebvFalse();
    } else if (!QueryFilters.isEbvError(comp)) {
        return QueryFilters.ebvBoolean(comp === 0);
    }
    return QueryFilters.ebvBoolean(QueryFilters.RDFTermEquality(op1, op2, queryEngine, env));
};

const relationalFunction = function (test) {
    return function (op1, op2) {
        const comp = QueryFilters.runCompare(op1, op2);
        if (QueryFilters.isEbvError(comp)) {
            return comp;
        }
        return QueryFilters.ebvBoolean(comp != null && test(comp));
    };
};

QueryFilters.runGtFunction = relationalFunction(function (comp) {
    return comp > 0;
});
QueryFilters.runLtFunction = relationalFunction(function (comp) {
    return comp < 0;
});
QueryFilters.runGtEqFunction = relationalFunction(function (comp) {
    return comp >= 0;
});
QueryFilters.runLtEqFunction = relationalFunction(function (comp) {
    return comp <= 0;
});

/**
 * Total gt function used when sorting bindings in the SORT BY clause.
 *
 * @todo
 * Some criteria are not clear
 */
QueryFilters.runTotalGtFunction = function (op1, op2) {
    if (QueryFilters.isEbvError(op1) || QueryFilters.isEbvError(op2)) {
        return QueryFilters.ebvError();
    }

    const comp = QueryFilters.runCompare(op1, op2);
    if (typeof comp === "number") {
        return QueryFilters.ebvBoolean(comp > 0);
    } else if (op1.token && op1.token === "uri" && op2.token && op2.token === "uri") {
        return QueryFilters.ebvBoolean(op1.value > op2.value);
    } else if (op1.token && op1.token === "literal" && op2.token && op2.token === "literal") {
        // one of the literals must have type/lang and the othe may not have them
        return QueryFilters.ebvBoolean("" + op1.value + op1.type + op1.lang > "" + op2.value + op2.type + op2.lang);
    } else if (op1.token && op1.token === "blank" && op2.token && op2.token === "blank") {
        return QueryFilters.ebvBoolean(op1.value > op2.value);
    } else if (op1.value && op2.value) {
        return QueryFilters.ebvBoolean(op1.value > op2.value);
    } else {
        return QueryFilters.ebvTrue();
    }
};

QueryFilters.runAddition = function (summand, summands, bindings, queryEngine, dataset, env) {
    const summandOp = QueryFilters.runFilter(summand, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(summandOp)) {
        return QueryFilters.ebvError();
    }

    // a non-numeric operand is a type error
    let acum = summandOp;
    if (QueryFilters.isNumeric(summandOp)) {
        for (let i = 0; i < summands.length; i++) {
            const nextSummandOp = QueryFilters.runFilter(summands[i].expression, bindings, queryEngine, dataset, env);
            if (QueryFilters.isNumeric(nextSummandOp)) {
                if (summands[i].operator === "+") {
                    acum = QueryFilters.runSumFunction(acum, nextSummandOp);
                } else if (summands[i].operator === "-") {
                    acum = QueryFilters.runSubFunction(acum, nextSummandOp);
                }
            } else {
                return QueryFilters.ebvError();
            }
        }
        return acum;
    } else {
        return QueryFilters.ebvError();
    }
};

QueryFilters.runSumFunction = function (suma, sumb) {
    if (QueryFilters.isEbvError(suma) || QueryFilters.isEbvError(sumb)) {
        return QueryFilters.ebvError();
    }
    const val = QueryFilters.effectiveTypeValue(suma) + QueryFilters.effectiveTypeValue(sumb);

    if (QueryFilters.isDouble(suma) || QueryFilters.isDouble(sumb)) {
        return { token: "literal", type: xmlSchema + "double", value: val };
    } else if (QueryFilters.isFloat(suma) || QueryFilters.isFloat(sumb)) {
        return { token: "literal", type: xmlSchema + "float", value: val };
    } else if (QueryFilters.isDecimal(suma) || QueryFilters.isDecimal(sumb)) {
        return { token: "literal", type: xmlSchema + "decimal", value: val };
    } else {
        return { token: "literal", type: xmlSchema + "integer", value: val };
    }
};

QueryFilters.runSubFunction = function (suma, sumb) {
    if (QueryFilters.isEbvError(suma) || QueryFilters.isEbvError(sumb)) {
        return QueryFilters.ebvError();
    }
    const val = QueryFilters.effectiveTypeValue(suma) - QueryFilters.effectiveTypeValue(sumb);

    if (QueryFilters.isDouble(suma) || QueryFilters.isDouble(sumb)) {
        return { token: "literal", type: xmlSchema + "double", value: val };
    } else if (QueryFilters.isFloat(suma) || QueryFilters.isFloat(sumb)) {
        return { token: "literal", type: xmlSchema + "float", value: val };
    } else if (QueryFilters.isDecimal(suma) || QueryFilters.isDecimal(sumb)) {
        return { token: "literal", type: xmlSchema + "decimal", value: val };
    } else {
        return { token: "literal", type: xmlSchema + "integer", value: val };
    }
};

QueryFilters.runMultiplication = function (factor, factors, bindings, queryEngine, dataset, env) {
    const factorOp = QueryFilters.runFilter(factor, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(factorOp)) {
        return factorOp;
    }

    // a non-numeric operand (or an error) is a type error
    let acum = factorOp;
    if (QueryFilters.isNumeric(factorOp)) {
        for (let i = 0; i < factors.length; i++) {
            const nextFactorOp = QueryFilters.runFilter(factors[i].expression, bindings, queryEngine, dataset, env);
            if (QueryFilters.isNumeric(nextFactorOp)) {
                if (factors[i].operator === "*") {
                    acum = QueryFilters.runMulFunction(acum, nextFactorOp);
                } else if (factors[i].operator === "/") {
                    acum = QueryFilters.runDivFunction(acum, nextFactorOp);
                }
            } else {
                return QueryFilters.ebvError();
            }
        }
        return acum;
    } else {
        return QueryFilters.ebvError();
    }
};

QueryFilters.runMulFunction = function (faca, facb) {
    if (QueryFilters.isEbvError(faca) || QueryFilters.isEbvError(facb)) {
        return QueryFilters.ebvError();
    }
    const val = QueryFilters.effectiveTypeValue(faca) * QueryFilters.effectiveTypeValue(facb);

    if (QueryFilters.isDouble(faca) || QueryFilters.isDouble(facb)) {
        return { token: "literal", type: xmlSchema + "double", value: val };
    } else if (QueryFilters.isFloat(faca) || QueryFilters.isFloat(facb)) {
        return { token: "literal", type: xmlSchema + "float", value: val };
    } else if (QueryFilters.isDecimal(faca) || QueryFilters.isDecimal(facb)) {
        return { token: "literal", type: xmlSchema + "decimal", value: val };
    } else {
        return { token: "literal", type: xmlSchema + "integer", value: val };
    }
};

// op:numeric-divide: integer / integer is a decimal, and dividing a decimal or integer by zero is an error
// (a float or double gives INF or NaN)
QueryFilters.runDivFunction = function (faca, facb) {
    if (QueryFilters.isEbvError(faca) || QueryFilters.isEbvError(facb)) {
        return QueryFilters.ebvError();
    }
    const divisor = QueryFilters.effectiveTypeValue(facb);
    const val = QueryFilters.effectiveTypeValue(faca) / divisor;

    if (QueryFilters.isDouble(faca) || QueryFilters.isDouble(facb)) {
        return { token: "literal", type: xmlSchema + "double", value: val };
    } else if (QueryFilters.isFloat(faca) || QueryFilters.isFloat(facb)) {
        return { token: "literal", type: xmlSchema + "float", value: val };
    } else if (divisor == 0) {
        return QueryFilters.ebvError();
    } else {
        return { token: "literal", type: xmlSchema + "decimal", value: val };
    }
};

// The values of a call's arguments, or the first argument's expression error; a bare variable stays as it is.
QueryFilters.runArguments = function (args, bindings, queryEngine, dataset, env) {
    const ops = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i].token === "var") {
            ops.push(args[i]);
        } else {
            const op = QueryFilters.runFilter(args[i], bindings, queryEngine, dataset, env);
            if (QueryFilters.isEbvError(op)) {
                return op;
            }
            ops.push(op);
        }
    }
    return ops;
};

// The arguments a custom function gets: copies, so that changing one leaves the solution's values alone.
const customFunctionArguments = function (ops) {
    return ops.map(function (op) {
        const term = Utils.resultTerm(op);
        return term === op && term != null && typeof term === "object" ? Object.assign({}, term) : term;
    });
};

// A custom:name call. parseQueryString rejects unregistered names before the query runs; a name missing here
// all the same (a tree parsed without customFns) is an expression error, like an unknown IRI function.
QueryFilters.runCustomFunction = function (name, args, bindings, queryEngine, dataset, env) {
    const ops = QueryFilters.runArguments(args, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(ops)) {
        return ops;
    }
    // own properties only: custom:toString must not reach Object.prototype.toString
    const fn = Object.hasOwn(queryEngine.customFns, name) ? queryEngine.customFns[name] : null;
    if (fn == null) {
        return QueryFilters.ebvError();
    }
    return fn(QueryFilters, customFunctionArguments(ops));
};

QueryFilters.runBuiltInCall = function (builtincall, args, bindings, queryEngine, dataset, env) {
    if (builtincall === "notexists" || builtincall === "exists") {
        // args hast to be the boolean value preprocessed already so we can keep this function sync
        let bindingsKey = [];
        for (const p in bindings) {
            bindingsKey.push(JSON.stringify(bindings[p]));
        }
        bindingsKey = bindingsKey.sort().join("");

        return args[bindingsKey];
    } else {
        const ops = QueryFilters.runArguments(args, bindings, queryEngine, dataset, env);
        if (QueryFilters.isEbvError(ops)) {
            return ops;
        }

        if (builtincall === "str") {
            if (ops[0].token === "literal") {
                // lexical form literals
                return { token: "literal", value: "" + ops[0].value };
            } else if (ops[0].token === "uri") {
                // codepoint URIs
                return { token: "literal", value: ops[0].value };
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "lang") {
            if (ops[0].token === "literal") {
                if (ops[0].lang != null) {
                    return { token: "literal", value: "" + ops[0].lang };
                } else {
                    return { token: "literal", value: "" };
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "datatype") {
            if (ops[0].token === "literal") {
                const lit = ops[0];
                if (lit.type != null) {
                    if (typeof lit.type === "string") {
                        return { token: "uri", value: lit.type, prefix: null, suffix: null };
                    } else {
                        return lit.type;
                    }
                } else if (lit.lang == null) {
                    return {
                        token: "uri",
                        value: "http://www.w3.org/2001/XMLSchema#string",
                        prefix: null,
                        suffix: null,
                    };
                } else {
                    return QueryFilters.ebvError();
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "isliteral") {
            if (ops[0].token === "literal") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "isblank") {
            if (ops[0].token === "blank") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "isuri" || builtincall === "isiri") {
            if (ops[0].token === "uri") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "sameterm") {
            const op1 = ops[0];
            const op2 = ops[1];
            let res = QueryFilters.RDFTermEquality(op1, op2, queryEngine, env);
            if (QueryFilters.isEbvError(res)) {
                res = false;
            }
            return QueryFilters.ebvBoolean(res);
        } else if (builtincall === "langmatches") {
            const lang = ops[0];
            const langRange = ops[1];

            if (lang.token === "literal" && langRange.token === "literal") {
                if (langRange.value === "*" && lang.value != "") {
                    return QueryFilters.ebvTrue();
                } else {
                    // RFC 4647 basic filtering: the range equals the tag or is a prefix ending before a '-'
                    const tag = lang.value.toLowerCase();
                    const range = langRange.value.toLowerCase();
                    return QueryFilters.ebvBoolean(tag === range || tag.indexOf(range + "-") === 0);
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "bound") {
            const boundVar = ops[0].value;
            if (boundVar == null) {
                return QueryFilters.ebvError();
            } else if (bindings[boundVar] != null) {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "bnode") {
            // a new blank node per call; BNODE(str) gives the same one for the same string within a solution.
            // Its label never matches a blank node of the store (_:<oid>) or of a CONSTRUCT template (_:b<n>).
            if (ops.length === 0) {
                return { token: "blank", value: "_:bnode" + ++queryEngine.bnodeCounter };
            }
            if (!QueryFilters.isSimpleLiteral(ops[0]) && !QueryFilters.isXsdType("string", ops[0])) {
                return QueryFilters.ebvError();
            }
            let labels = queryEngine.bnodeLabels.get(bindings);
            if (labels == null) {
                labels = new Map();
                queryEngine.bnodeLabels.set(bindings, labels);
            }
            if (!labels.has(ops[0].value)) {
                labels.set(ops[0].value, "_:bnode" + ++queryEngine.bnodeCounter);
            }
            return { token: "blank", value: labels.get(ops[0].value) };
        } else {
            // unreachable: parseQueryString rejects the builtins not handled above (IMPLEMENTED_BUILTINS)
            throw new Error("Unknown builtin call " + builtincall);
        }
    }
};

QueryFilters.runUnaryExpression = function (unaryexpression, expression, bindings, queryEngine, dataset, env) {
    const op = QueryFilters.runFilter(expression, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(op)) {
        return op;
    }

    if (unaryexpression === "!") {
        const res = QueryFilters.ebv(op);
        if (QueryFilters.isEbvError(res)) {
            return res;
        } else {
            return QueryFilters.ebvBoolean(!res);
        }
    } else if (unaryexpression === "+") {
        if (QueryFilters.isNumeric(op)) {
            return op;
        } else {
            return QueryFilters.ebvError();
        }
    } else if (unaryexpression === "-") {
        if (QueryFilters.isNumeric(op)) {
            const clone = {};
            for (const p in op) {
                clone[p] = op[p];
            }
            clone.value = -clone.value;
            return clone;
        } else {
            return QueryFilters.ebvError();
        }
    }
};

QueryFilters.runRegex = function (text, pattern, flags, bindings, queryEngine, dataset, env) {
    if (text != null) {
        text = QueryFilters.runFilter(text, bindings, queryEngine, dataset, env);
    } else {
        return QueryFilters.ebvError();
    }

    if (pattern != null) {
        pattern = QueryFilters.runFilter(pattern, bindings, queryEngine, dataset, env);
    } else {
        return QueryFilters.ebvError();
    }

    if (flags != null) {
        flags = QueryFilters.runFilter(flags, bindings, queryEngine, dataset, env);
    }

    if (pattern != null && pattern.token === "literal" && (flags == null || flags.token === "literal")) {
        pattern = pattern.value;
        flags = flags == null ? null : flags.value;
    } else {
        return QueryFilters.ebvError();
    }

    if (text != null && text.token == "var") {
        if (bindings[text.value] != null) {
            text = bindings[text.value];
        } else {
            return QueryFilters.ebvError();
        }
    } else if (text != null && text.token === "literal") {
        if (text.type == null || QueryFilters.isXsdType("string", text)) {
            text = text.value;
        } else {
            return QueryFilters.ebvError();
        }
    } else {
        return QueryFilters.ebvError();
    }

    let regex;
    if (flags == null) {
        regex = new RegExp(pattern);
    } else {
        regex = new RegExp(pattern, flags.toLowerCase());
    }
    if (regex.exec(text)) {
        return QueryFilters.ebvTrue();
    } else {
        return QueryFilters.ebvFalse();
    }
};

const INTEGER_TYPES = new Set(
    [
        "integer",
        "nonPositiveInteger",
        "negativeInteger",
        "long",
        "int",
        "short",
        "byte",
        "nonNegativeInteger",
        "unsignedLong",
        "unsignedInt",
        "unsignedShort",
        "unsignedByte",
        "positiveInteger",
    ].map(function (name) {
        return xmlSchema + name;
    }),
);
const NUMERIC_TYPES = new Set([...INTEGER_TYPES, xmlSchema + "decimal", xmlSchema + "float", xmlSchema + "double"]);
const CAST_TYPES = new Set([
    ...NUMERIC_TYPES,
    xmlSchema + "string",
    xmlSchema + "boolean",
    xmlSchema + "dateTime",
    xmlSchema + "date",
]);

// The XSD constructor functions (xsd:integer(?x), …). Each cast builds a new literal: the argument may be a shared
// term (a cached value of a variable or a node of the query) and stays unchanged.
QueryFilters.runXsdCast = function (fun, from) {
    if (from == null || QueryFilters.isEbvError(from)) {
        return QueryFilters.ebvError();
    } else if (from.token === "literal" && from.lang != null) {
        // SPARQL 1.1 (17.5) casts simple literals and typed ones, not language-tagged literals: use STR() first
        return QueryFilters.ebvError();
    } else if (fun === xmlSchema + "string") {
        return castToString(fun, from);
    } else if (from.token !== "literal") {
        return QueryFilters.ebvError();
    } else if (fun === xmlSchema + "boolean") {
        return castToBoolean(from);
    } else if (fun === xmlSchema + "dateTime" || fun === xmlSchema + "date") {
        return castToDate(fun, from);
    } else {
        return castToNumber(fun, from);
    }
};

// true or false for a boolean value or lexical form (true, false, 1, 0), null for any other
const booleanValue = function (value) {
    const lexical = typeof value === "string" ? value.trim() : value;
    if (lexical === true || lexical === "true" || lexical === "1" || lexical === 1) {
        return true;
    } else if (lexical === false || lexical === "false" || lexical === "0" || lexical === 0) {
        return false;
    }
    return null;
};

// the lexical forms of the numeric types, without the whitespace XSD allows around them
const INTEGER_LEXICAL = /^[+-]?\d+$/;
const DECIMAL_LEXICAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const DOUBLE_LEXICAL = /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/;

const numericLexical = function (type) {
    if (INTEGER_TYPES.has(type)) {
        return INTEGER_LEXICAL;
    }
    return type === xmlSchema + "decimal" ? DECIMAL_LEXICAL : DOUBLE_LEXICAL;
};

const signedRange = function (bits) {
    const bound = 2n ** BigInt(bits - 1);
    return [-bound, bound - 1n];
};
const unsignedRange = function (bits) {
    return [0n, 2n ** BigInt(bits) - 1n];
};
// [min, max] of the integer types with a bounded range, null for no bound
const INTEGER_RANGES = new Map(
    [
        ["byte", signedRange(8)],
        ["short", signedRange(16)],
        ["int", signedRange(32)],
        ["long", signedRange(64)],
        ["unsignedByte", unsignedRange(8)],
        ["unsignedShort", unsignedRange(16)],
        ["unsignedInt", unsignedRange(32)],
        ["unsignedLong", unsignedRange(64)],
        ["nonNegativeInteger", [0n, null]],
        ["positiveInteger", [1n, null]],
        ["nonPositiveInteger", [null, 0n]],
        ["negativeInteger", [null, -1n]],
    ].map(function (entry) {
        return [xmlSchema + entry[0], entry[1]];
    }),
);

// A computed number as it is, a lexical form trimmed; null for a lexical form that isn't valid for the type.
const numericSourceValue = function (value, type) {
    if (typeof value === "number") {
        return value;
    }
    const lexical = ("" + value).trim();
    return numericLexical(type).test(lexical) ? lexical : null;
};

// A string or a numeric literal cast to a numeric type. The value of a string must have the lexical form of the
// target type, the value of a numeric literal that of its own type.
const castToNumber = function (fun, from) {
    let sourceType;
    if (from.type === xmlSchema + "boolean") {
        const bool = booleanValue(from.value);
        if (bool == null) {
            return QueryFilters.ebvError();
        }
        const bit = bool ? 1 : 0;
        return { token: "literal", value: INTEGER_TYPES.has(fun) ? "" + bit : bit, type: fun };
    } else if (from.type == null || from.type === xmlSchema + "string") {
        sourceType = fun;
    } else if (NUMERIC_TYPES.has(from.type)) {
        sourceType = from.type;
    } else {
        return QueryFilters.ebvError();
    }
    const value = numericSourceValue(from.value, sourceType);
    if (value == null) {
        return QueryFilters.ebvError();
    }
    if (INTEGER_TYPES.has(fun)) {
        return castToInteger(fun, sourceType, value);
    }
    const number = QueryFilters.numericValue(value);
    if (fun === xmlSchema + "decimal" && !Number.isFinite(number)) {
        return QueryFilters.ebvError();
    }
    return { token: "literal", value: number, type: fun };
};

// Exact with BigInt, also beyond 2^53; the value is the canonical lexical form, checked against the range of the type.
const castToInteger = function (fun, sourceType, value) {
    let integer;
    if (typeof value === "number" || sourceType === xmlSchema + "float" || sourceType === xmlSchema + "double") {
        const number = QueryFilters.numericValue(value);
        if (!Number.isFinite(number)) {
            return QueryFilters.ebvError();
        }
        integer = BigInt(Math.trunc(number));
    } else if (sourceType === xmlSchema + "decimal") {
        // the digits before the point: "-.5" truncates to 0
        const whole = value.split(".")[0];
        integer = /\d/.test(whole) ? BigInt(whole) : 0n;
    } else {
        integer = BigInt(value);
    }
    const range = INTEGER_RANGES.get(fun);
    if (range != null && ((range[0] != null && integer < range[0]) || (range[1] != null && integer > range[1]))) {
        return QueryFilters.ebvError();
    }
    return { token: "literal", value: integer.toString(), type: fun };
};

// The digits without their trailing zeros; linear in the length, also for long runs of zeros inside
const trimTrailingZeros = function (digits) {
    let end = digits.length;
    while (end > 0 && digits[end - 1] === "0") {
        end--;
    }
    return digits.slice(0, end);
};

// The canonical form of an integer or decimal lexical form, as XPath casts it to xsd:string: "01" is "1", "1.50" is
// "1.5", and a decimal without a fraction is written as an integer ("1.0" is "1")
const canonicalDecimal = function (lexical) {
    const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(lexical);
    const whole = (match[2] || "0").replace(/^0+(?=\d)/, "");
    const fraction = trimTrailingZeros(match[3] || "");
    const sign = match[1] === "-" && (whole !== "0" || fraction !== "") ? "-" : "";
    return sign + whole + (fraction === "" ? "" : "." + fraction);
};

const castToString = function (fun, from) {
    if (from.token === "uri") {
        // an evaluated IRI: a constant of the query is resolved already (runIriRefOrFunction)
        return { token: "literal", value: from.value, type: fun };
    } else if (from.token !== "literal") {
        return QueryFilters.ebvError();
    }
    let value;
    if (from.type === xmlSchema + "boolean") {
        const bool = booleanValue(from.value);
        value = bool == null ? null : "" + bool;
    } else if (NUMERIC_TYPES.has(from.type)) {
        value = numericSourceValue(from.value, from.type);
        if (typeof value === "number") {
            // a computed number in its XSD form: INF, not Infinity, and no exponent for an integer or a decimal
            value = QueryFilters.lexicalForm(value, from.type);
        } else if (value != null && from.type !== xmlSchema + "float" && from.type !== xmlSchema + "double") {
            value = canonicalDecimal(value);
        }
    } else if (from.type === xmlSchema + "dateTime" || from.type === xmlSchema + "date") {
        const lexical = ("" + from.value).trim();
        value = Number.isNaN(dateValue(lexical, from.type)) ? null : lexical;
    } else if (from.type == null || from.type === xmlSchema + "string") {
        value = "" + from.value;
    }
    return value == null ? QueryFilters.ebvError() : { token: "literal", value: value, type: fun };
};

const castToBoolean = function (from) {
    let bool = null;
    if (from.type == null || from.type === xmlSchema + "string" || from.type === xmlSchema + "boolean") {
        bool = booleanValue(from.value);
    } else if (NUMERIC_TYPES.has(from.type)) {
        const value = numericSourceValue(from.value, from.type);
        if (value != null) {
            const number = QueryFilters.numericValue(value);
            bool = number !== 0 && !Number.isNaN(number);
        }
    }
    if (bool == null) {
        return QueryFilters.ebvError();
    }
    return bool ? QueryFilters.ebvTrue() : QueryFilters.ebvFalse();
};

// The milliseconds of a date or dateTime, NaN if the lexical form isn't valid for the type: a date has no time.
const dateValue = function (value, type) {
    const lexical = ("" + value).trim();
    const parts = Utils.splitISO8601(lexical);
    return parts == null || (parts.time != null) !== (type === xmlSchema + "dateTime")
        ? Number.NaN
        : Utils.parseISO8601(lexical);
};

// The XSD date of a day after another one (milliseconds of its start): "-0044-03-16" for the day after -0044-03-15
const nextDate = function (start) {
    const day = new Date(start + 24 * 60 * 60 * 1000);
    const year = day.getUTCFullYear();
    const pad = function (number, digits) {
        return String(number).padStart(digits, "0");
    };
    return (
        (year < 0 ? "-" : "") +
        pad(Math.abs(year), 4) +
        "-" +
        pad(day.getUTCMonth() + 1, 2) +
        "-" +
        pad(day.getUTCDate(), 2)
    );
};

// Keeps the lexical form and its time zone: a date becomes the dateTime of its start, a dateTime its date. A string
// must have the lexical form of the target type, a date or dateTime that of its own type.
const castToDate = function (fun, from) {
    const fromString = from.type == null || from.type === xmlSchema + "string";
    if (!fromString && from.type !== xmlSchema + "dateTime" && from.type !== xmlSchema + "date") {
        return QueryFilters.ebvError();
    }
    const lexical = ("" + from.value).trim();
    if (Number.isNaN(dateValue(lexical, fromString ? fun : from.type))) {
        return QueryFilters.ebvError();
    }
    const parts = Utils.splitISO8601(lexical);
    let date = parts.date;
    let time = parts.time || "T00:00:00";
    if (time.startsWith("T24")) {
        // 24:00:00 is the start of the next day
        date = nextDate(Utils.parseISO8601(parts.date + "T00:00:00Z"));
        time = "T00:00:00";
    }
    const value = date + (fun === xmlSchema + "dateTime" ? time : "") + (parts.zone || "");
    return { token: "literal", value: value, type: fun };
};

QueryFilters.runIriRefOrFunction = function (iriref, args, bindings, queryEngine, dataset, env) {
    if (args == null) {
        // an IRI of the query, possibly prefixed or relative
        return { token: "uri", value: Utils.lexicalFormBaseUri(iriref, env) };
    } else {
        const ops = [];
        for (let i = 0; i < args.length; i++) {
            ops.push(QueryFilters.runFilter(args[i], bindings, queryEngine, dataset, env));
        }

        const fun = Utils.lexicalFormBaseUri(iriref, env);

        if (CAST_TYPES.has(fun)) {
            return ops.length === 1 ? QueryFilters.runXsdCast(fun, ops[0]) : QueryFilters.ebvError();
        } else if (queryEngine.customFns[fun] != null) {
            return queryEngine.customFns[fun](QueryFilters, customFunctionArguments(ops));
        } else {
            // unknown function
            return QueryFilters.ebvError();
        }
    }
};

module.exports = {
    QueryFilters: QueryFilters,
};
