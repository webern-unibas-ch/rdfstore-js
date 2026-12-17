"use strict";

const Utils = require("../utils");

// The QueryFilters object, which query_filters.js fills with its own functions and those of the query_filters_*
// modules, and the helpers several of these modules share. The modules call each other through QueryFilters, so
// a module works only once query_filters.js has filled it: require query_filters.js, never a module alone.
const QueryFilters = {};

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";

// A key for a whole solution, for COUNT(DISTINCT *) and the results of EXISTS per solution
const solutionKey = function (bindings) {
    const names = Object.keys(bindings).sort();
    const key = [];
    for (const name of names) {
        if (bindings[name] != null) {
            key.push(name, Utils.hashTerm(bindings[name]));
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

module.exports = {
    QueryFilters: QueryFilters,
    booleanValue: booleanValue,
    dateValue: dateValue,
    solutionKey: solutionKey,
    xmlSchema: xmlSchema,
};
