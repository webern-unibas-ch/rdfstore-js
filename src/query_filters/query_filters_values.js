"use strict";

const { QueryFilters, booleanValue, dateValue, xmlSchema } = require("./query_filters_base");
const Utils = require("../utils");

const QueryFiltersValues = {};

QueryFiltersValues.isRDFTerm = function (val) {
    return val != null && (val.token == "literal" || val.token == "uri" || val.token == "blank");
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
QueryFiltersValues.RDFTermEquality = function (v1, v2, queryEngine, env) {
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

QueryFiltersValues.isInteger = function (val) {
    return (
        val?.token === "literal" &&
        (val.type == xmlSchema + "integer" ||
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
            val.type == xmlSchema + "positiveInteger")
    );
};

QueryFiltersValues.isFloat = function (val) {
    return val?.token === "literal" && val.type == xmlSchema + "float";
};

QueryFiltersValues.isDecimal = function (val) {
    return val?.token === "literal" && val.type == xmlSchema + "decimal";
};

QueryFiltersValues.isDouble = function (val) {
    return val?.token === "literal" && val.type == xmlSchema + "double";
};

QueryFiltersValues.isNumeric = function (val) {
    return (
        val?.token === "literal" &&
        (val.type == xmlSchema + "integer" ||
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
            val.type == xmlSchema + "positiveInteger")
    );
};

QueryFiltersValues.isSimpleLiteral = function (val) {
    return val?.token == "literal" && val.type == null && val.lang == null;
};

QueryFiltersValues.isXsdType = function (type, val) {
    if (val?.token == "literal") {
        return val.type == xmlSchema + "" + type;
    } else {
        return false;
    }
};

QueryFiltersValues.ebv = function (term) {
    if (term == null || QueryFilters.isEbvError(term)) {
        return QueryFilters.ebvError();
    } else if (term.token === "literal") {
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
            // the value of a valid lexical form, false for an invalid one (SPARQL 1.1, 17.2.2)
            return booleanValue(term.value) === true;
        } else if (term.type === xmlSchema + "string") {
            return term.value != "";
        } else if (term.type == null) {
            return term.value != "";
        } else {
            return QueryFilters.ebvError();
        }
    } else if (term.token === "uri" || term.token === "blank") {
        // an IRI or blank node has no effective boolean value
        return QueryFilters.ebvError();
    } else {
        return term.value === true;
    }
};

QueryFiltersValues.effectiveBooleanValue = QueryFiltersValues.ebv;

QueryFiltersValues.ebvTrue = function () {
    const val = { token: "literal", type: xmlSchema + "boolean", value: true };
    return val;
};

QueryFiltersValues.ebvFalse = function () {
    const val = { token: "literal", type: xmlSchema + "boolean", value: false };
    return val;
};

QueryFiltersValues.ebvError = function () {
    const val = { token: "literal", type: "https://github.com/antoniogarrote/js-tools/types#error", value: null };
    return val;
};

QueryFiltersValues.isEbvError = function (term) {
    if (typeof term == "object" && term != null) {
        return term.type === "https://github.com/antoniogarrote/js-tools/types#error";
    } else {
        return false;
    }
};

QueryFiltersValues.ebvBoolean = function (bool) {
    if (QueryFilters.isEbvError(bool)) {
        return bool;
    } else if (bool === true) {
        return QueryFilters.ebvTrue();
    } else {
        return QueryFilters.ebvFalse();
    }
};

/**
 * Transforms a JS object representing a [typed] literal in a javascript
 * value that can be used in javascript operations and functions
 */
// The number of a numeric literal: its lexical form, or the number of a computed literal.
QueryFiltersValues.numericValue = function (value) {
    if (value === "INF" || value === "+INF") {
        return Number.POSITIVE_INFINITY;
    } else if (value === "-INF") {
        return Number.NEGATIVE_INFINITY;
    }
    return typeof value === "number" ? value : Number.parseFloat(value);
};

// The lexical form of a computed number: INF, -INF and NaN for infinite and undefined results, and no
// exponent notation (which JavaScript uses from 1e21 and below 1e-6) except for xsd:double and xsd:float.
QueryFiltersValues.lexicalForm = function (value, type) {
    if (value === Number.POSITIVE_INFINITY) {
        return "INF";
    } else if (value === Number.NEGATIVE_INFINITY) {
        return "-INF";
    }
    let lexical = "" + value;
    if (
        typeof value === "number" &&
        lexical.includes("e") &&
        type !== xmlSchema + "double" &&
        type !== xmlSchema + "float"
    ) {
        lexical = Number.isInteger(value) ? BigInt(value).toString() : smallDecimal(lexical);
    }
    return lexical;
};

// The decimal form of a number below 1e-6 from its exponent notation, with the same digits: "1.5e-7" is "0.00000015".
// A number with a fraction is below 2^53 in magnitude, far below 1e21, so its exponent is negative.
const smallDecimal = function (lexical) {
    const [mantissa, exponent] = lexical.split("e");
    const sign = mantissa.startsWith("-") ? "-" : "";
    const digits = mantissa.replace("-", "").replace(".", "");
    return sign + "0." + "0".repeat(-Number(exponent) - 1) + digits;
};

// A computed literal as a value of a solution: expressions compute literals with a number or boolean
// value, while stored literals carry their lexical form as a string.
QueryFiltersValues.resultTerm = function (term) {
    if (term?.value == null || typeof term.value === "string") {
        return term;
    }
    const copy = Utils.copyTerm(term);
    copy.value = QueryFilters.lexicalForm(term.value, term.type);
    return copy;
};

QueryFiltersValues.effectiveTypeValue = function (val) {
    if (val.token == "literal") {
        if (QueryFilters.isNumeric(val)) {
            return QueryFilters.numericValue(val.value);
        } else if (val.type == xmlSchema + "date" || val.type == xmlSchema + "dateTime") {
            return dateValue(val.value, val.type);
        } else if (val.type == xmlSchema + "boolean") {
            return booleanValue(val.value) ?? undefined;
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
        throw new Error("value not supported in operations yet");
    }
};

module.exports = QueryFiltersValues;
