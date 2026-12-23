"use strict";

const Utils = require("../utils");

// The QueryFilters object, which query_filters.js fills with its own functions and those of the query_filters_*
// modules, and the helpers several of these modules share. The modules call each other through QueryFilters, so
// a module works only once query_filters.js has filled it: require query_filters.js, never a module alone.
const QueryFilters = {};

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";

// A key for a value of a solution, the same for equal terms: an OID as it is (a term object is never in the lexicon),
// a term by its lexical form, so a computed 1 or INF has the key of the stored "1" or "INF"
const termKey = function (value) {
    return typeof value === "number" ? value : Utils.hashTerm(QueryFilters.resultTerm(value));
};

// A key for a whole solution, for DISTINCT, COUNT(DISTINCT *) and the results of EXISTS per solution
const solutionKey = function (bindings) {
    const names = Object.keys(bindings).sort();
    const key = [];
    for (const name of names) {
        if (bindings[name] != null) {
            key.push(name, termKey(bindings[name]));
        }
    }
    return JSON.stringify(key);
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

// The milliseconds of a date or dateTime, NaN if the lexical form isn't valid for the type: a date has no time.
const dateValue = function (value, type) {
    const lexical = ("" + value).trim();
    const parts = Utils.splitISO8601(lexical);
    return parts == null || (parts.time != null) !== (type === xmlSchema + "dateTime")
        ? Number.NaN
        : Utils.parseISO8601(lexical);
};

// A string literal: simple, xsd:string or language-tagged, as REGEX and the string functions take it (SPARQL 1.1, 17.4.3)
const isStringLiteral = function (term) {
    return term?.token === "literal" && (term.type == null || term.type === xmlSchema + "string");
};

// A simple or xsd:string literal, the same in RDF 1.1: a string literal without a language tag
const isUntaggedStringLiteral = function (term) {
    return isStringLiteral(term) && term.lang == null;
};

// The regular expression of a pattern and its flags, both evaluated; null if either is no literal. Flags of an
// unbound variable count as none. global adds the flag g, to find every match. Throws for an invalid pattern or flag.
// Without the flag u the pattern matches UTF-16 code units: u would reject XPath escapes such as \-.
const regexFrom = function (pattern, flags, global = false) {
    if (pattern?.token !== "literal" || (flags != null && flags.token !== "literal")) {
        return null;
    }
    return new RegExp(pattern.value, (flags?.value.toLowerCase() ?? "") + (global ? "g" : ""));
};

module.exports = {
    QueryFilters: QueryFilters,
    booleanValue: booleanValue,
    dateValue: dateValue,
    isStringLiteral: isStringLiteral,
    isUntaggedStringLiteral: isUntaggedStringLiteral,
    regexFrom: regexFrom,
    solutionKey: solutionKey,
    termKey: termKey,
    xmlSchema: xmlSchema,
};
