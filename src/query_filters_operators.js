"use strict";

const { QueryFilters, xmlSchema } = require("./query_filters_base");

const QueryFiltersOperators = {};

QueryFiltersOperators.runRelationalFilter = function (filterExpr, op1, op2, bindings, queryEngine, dataset, env) {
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
        throw new Error("Error applying relational filter, unknown operator");
    }
};

/*
 A logical-or that encounters an error on only one branch will return TRUE if the other branch is TRUE and an error if the other branch is FALSE.
 A logical-or or logical-and that encounters errors on both branches will produce either of the errors.
 */
QueryFiltersOperators.runOrFunction = function (filterExpr, bindings, queryEngine, dataset, env) {
    let acum = null;

    for (const operand of filterExpr.operands) {
        let ebv = QueryFilters.runFilter(operand, bindings, queryEngine, dataset, env);
        if (!QueryFilters.isEbvError(ebv)) {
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
        } else if (QueryFilters.isEbvError(acum)) {
            acum = QueryFilters.ebvError();
        }
    }

    return QueryFilters.ebvBoolean(acum);
};

/*
 A logical-and that encounters an error on only one branch will return an error if the other branch is TRUE and FALSE if the other branch is FALSE.
 A logical-or or logical-and that encounters errors on both branches will produce either of the errors.
 */
QueryFiltersOperators.runAndFunction = function (filterExpr, bindings, queryEngine, dataset, env) {
    let acum = null;

    for (const operand of filterExpr.operands) {
        let ebv = QueryFilters.runFilter(operand, bindings, queryEngine, dataset, env);

        if (!QueryFilters.isEbvError(ebv)) {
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
QueryFiltersOperators.comparisonKind = function (op1, op2) {
    const isString = function (op) {
        return QueryFilters.isSimpleLiteral(op) || QueryFilters.isXsdType("string", op);
    };
    if (QueryFilters.isNumeric(op1) && QueryFilters.isNumeric(op2)) {
        return "numeric";
    } else if (isString(op1) && isString(op2)) {
        return "string";
    }
    const types = ["boolean", "dateTime", "date"];
    for (const type of types) {
        if (QueryFilters.isXsdType(type, op1) && QueryFilters.isXsdType(type, op2)) {
            return type;
        }
    }
    return null;
};

// -1, 0 or 1; null if a value is NaN, which is unordered; an error if the values can't be compared or one has an
// invalid lexical form (effectiveTypeValue gives NaN for such a number or date, undefined for such a boolean)
QueryFiltersOperators.runCompare = function (op1, op2) {
    if (QueryFilters.isEbvError(op1) || QueryFilters.isEbvError(op2) || QueryFilters.comparisonKind(op1, op2) == null) {
        return QueryFilters.ebvError();
    }
    const isValid = function (op, value) {
        return (
            value !== undefined &&
            (!Number.isNaN(value) ||
                (QueryFilters.isNumeric(op) && (op.value === "NaN" || typeof op.value === "number")))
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
QueryFiltersOperators.isKnownLiteral = function (term) {
    return term.lang != null || !QueryFilters.isEbvError(QueryFilters.runCompare(term, term));
};

QueryFiltersOperators.runEqualityFunction = function (op1, op2, bindings, queryEngine, dataset, env) {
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

QueryFiltersOperators.runGtFunction = relationalFunction((comp) => comp > 0);

QueryFiltersOperators.runLtFunction = relationalFunction((comp) => comp < 0);

QueryFiltersOperators.runGtEqFunction = relationalFunction((comp) => comp >= 0);

QueryFiltersOperators.runLtEqFunction = relationalFunction((comp) => comp <= 0);

/**
 * Total gt function used when sorting bindings in the SORT BY clause.
 *
 * @todo
 * Some criteria are not clear
 */
QueryFiltersOperators.runTotalGtFunction = function (op1, op2) {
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

QueryFiltersOperators.runAddition = function (summand, summands, bindings, queryEngine, dataset, env) {
    const summandOp = QueryFilters.runFilter(summand, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(summandOp)) {
        return QueryFilters.ebvError();
    }

    // a non-numeric operand is a type error
    let acum = summandOp;
    if (QueryFilters.isNumeric(summandOp)) {
        for (const nextSummand of summands) {
            const nextSummandOp = QueryFilters.runFilter(nextSummand.expression, bindings, queryEngine, dataset, env);
            if (QueryFilters.isNumeric(nextSummandOp)) {
                if (nextSummand.operator === "+") {
                    acum = QueryFilters.runSumFunction(acum, nextSummandOp);
                } else if (nextSummand.operator === "-") {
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

QueryFiltersOperators.runSumFunction = function (suma, sumb) {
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

QueryFiltersOperators.runSubFunction = function (suma, sumb) {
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

QueryFiltersOperators.runMultiplication = function (factor, factors, bindings, queryEngine, dataset, env) {
    const factorOp = QueryFilters.runFilter(factor, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(factorOp)) {
        return factorOp;
    }

    // a non-numeric operand (or an error) is a type error
    let acum = factorOp;
    if (QueryFilters.isNumeric(factorOp)) {
        for (const nextFactor of factors) {
            const nextFactorOp = QueryFilters.runFilter(nextFactor.expression, bindings, queryEngine, dataset, env);
            if (QueryFilters.isNumeric(nextFactorOp)) {
                if (nextFactor.operator === "*") {
                    acum = QueryFilters.runMulFunction(acum, nextFactorOp);
                } else if (nextFactor.operator === "/") {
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

QueryFiltersOperators.runMulFunction = function (faca, facb) {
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
QueryFiltersOperators.runDivFunction = function (faca, facb) {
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

module.exports = QueryFiltersOperators;
