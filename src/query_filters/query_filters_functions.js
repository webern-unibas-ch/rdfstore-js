"use strict";

const { QueryFilters, booleanValue, dateValue, xmlSchema } = require("./query_filters_base");
const Terms = require("../terms");
const Utils = require("../utils");

const QueryFiltersFunctions = {};

// The values of a call's arguments, or the first argument's expression error; a bare variable stays as it is.
QueryFiltersFunctions.runArguments = function (args, bindings, queryEngine, dataset, env) {
    const ops = [];
    for (const arg of args) {
        if (arg.token === "var") {
            ops.push(arg);
        } else {
            const op = QueryFilters.runFilter(arg, bindings, queryEngine, dataset, env);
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
    return ops.map((op) => {
        const term = Utils.resultTerm(op);
        return term === op && term != null && typeof term === "object" ? { ...term } : term;
    });
};

// The result of a custom function as the engine takes it: a literal datatype given as a term ({ token: "uri", value })
// becomes its IRI, as the engine's terms carry it.
const customFunctionResult = function (result) {
    const type = result?.token === "literal" ? result.type : null;
    return type != null && typeof type === "object" ? { ...result, type: type.value } : result;
};

// A custom:name call. parseQueryString rejects unregistered names before the query runs; a name missing here
// all the same (a tree parsed without customFns) is an expression error, like an unknown IRI function.
QueryFiltersFunctions.runCustomFunction = function (name, args, bindings, queryEngine, dataset, env) {
    const ops = QueryFilters.runArguments(args, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(ops)) {
        return ops;
    }
    // own properties only: custom:toString must not reach Object.prototype.toString
    const fn = Object.hasOwn(queryEngine.customFns, name) ? queryEngine.customFns[name] : null;
    if (fn == null) {
        return QueryFilters.ebvError();
    }
    return customFunctionResult(fn(QueryFilters, customFunctionArguments(ops)));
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
    ].map((name) => xmlSchema + name),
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
QueryFiltersFunctions.runXsdCast = function (fun, from) {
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
    ].map((entry) => [xmlSchema + entry[0], entry[1]]),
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

// The digits without their trailing zeros, in linear time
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
            value = Terms.lexicalForm(value, from.type);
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

QueryFiltersFunctions.runIriRefOrFunction = function (iriref, args, bindings, queryEngine, dataset, env) {
    if (args == null) {
        // an IRI of the query
        return { token: "uri", value: iriref.value };
    } else {
        const ops = [];
        for (const arg of args) {
            ops.push(QueryFilters.runFilter(arg, bindings, queryEngine, dataset, env));
        }

        const fun = iriref.value;

        if (CAST_TYPES.has(fun)) {
            return ops.length === 1 ? QueryFilters.runXsdCast(fun, ops[0]) : QueryFilters.ebvError();
        } else if (queryEngine.customFns[fun] != null) {
            return customFunctionResult(queryEngine.customFns[fun](QueryFilters, customFunctionArguments(ops)));
        } else {
            // unknown function
            return QueryFilters.ebvError();
        }
    }
};

module.exports = QueryFiltersFunctions;
