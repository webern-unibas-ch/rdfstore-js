"use strict";

const {
    QueryFilters,
    isStringLiteral,
    isUntaggedStringLiteral,
    regexFrom,
    xmlSchema,
} = require("./query_filters_base");

// The string functions of SPARQL 1.1 (17.4.3), each (ops) => term, ops being the evaluated arguments. A string
// counts its characters, not its UTF-16 code units: a character outside the BMP is one. REPLACE's pattern matches
// code units, as REGEX does (see regexFrom).
const QueryFiltersStrings = {};

// A literal with the value and the language tag or datatype of a string literal
const sameKind = (term, value) => {
    const result = { token: "literal", value: value };
    if (term.type != null) {
        result.type = term.type;
    }
    if (term.lang != null) {
        result.lang = term.lang;
    }
    return result;
};

// Whether two arguments are compatible (17.4.3.1.2): string literals, the second without a language tag or with
// that of the first
const areCompatible = (arg1, arg2) =>
    isStringLiteral(arg1) &&
    (isUntaggedStringLiteral(arg2) || (isStringLiteral(arg2) && arg1.lang?.toLowerCase() === arg2.lang.toLowerCase()));

// The function of a string literal and its value, an error for any other argument
const ofString = (fn) => (ops) => (isStringLiteral(ops[0]) ? fn(ops[0], ops[0].value) : QueryFilters.ebvError());

// The function of two compatible arguments and their values, an error for any other arguments
const ofCompatible = (fn) => (ops) =>
    areCompatible(ops[0], ops[1]) ? fn(ops[0], ops[0].value, ops[1].value) : QueryFilters.ebvError();

QueryFiltersStrings.runStrlen = ofString((str, value) => ({
    token: "literal",
    value: Array.from(value).length,
    type: xmlSchema + "integer",
}));

// fn:substring: the characters at the positions p (from 1) with round(start) <= p < round(start) + round(length),
// for numbers of any numeric type; NaN and INF - INF select none
QueryFiltersStrings.runSubstr = function (ops) {
    const [str, start, length] = ops;
    if (
        !isStringLiteral(str) ||
        !QueryFilters.isNumeric(start) ||
        (ops.length > 2 && !QueryFilters.isNumeric(length))
    ) {
        return QueryFilters.ebvError();
    }
    const first = Math.round(QueryFilters.numericValue(start.value));
    const end = ops.length > 2 ? first + Math.round(QueryFilters.numericValue(length.value)) : Number.POSITIVE_INFINITY;
    const chars = Array.from(str.value).filter((char, index) => index + 1 >= first && index + 1 < end);
    return sameKind(str, chars.join(""));
};

QueryFiltersStrings.runUcase = ofString((str, value) => sameKind(str, value.toUpperCase()));

QueryFiltersStrings.runLcase = ofString((str, value) => sameKind(str, value.toLowerCase()));

QueryFiltersStrings.runStrStarts = ofCompatible((str, value, part) => QueryFilters.ebvBoolean(value.startsWith(part)));

QueryFiltersStrings.runStrEnds = ofCompatible((str, value, part) => QueryFilters.ebvBoolean(value.endsWith(part)));

QueryFiltersStrings.runContains = ofCompatible((str, value, part) => QueryFilters.ebvBoolean(value.includes(part)));

// The part of the first string that pick(value, index, part) takes around the first match of the second, of the first
// string's kind; the empty simple literal if the second string is not in the first
const aroundMatch = (pick) =>
    ofCompatible((str, value, part) => {
        const index = value.indexOf(part);
        return index === -1 ? { token: "literal", value: "" } : sameKind(str, pick(value, index, part));
    });

QueryFiltersStrings.runStrBefore = aroundMatch((value, index) => value.slice(0, index));

QueryFiltersStrings.runStrAfter = aroundMatch((value, index, part) => value.slice(index + part.length));

// fn:encode-for-uri: percent-encodes all but the unreserved characters of RFC 3986, a simple literal;
// encodeURIComponent leaves !'()* as they are
QueryFiltersStrings.runEncodeForUri = ofString((str, value) => ({
    token: "literal",
    value: encodeURIComponent(value).replaceAll(
        /[!'()*]/g,
        (char) => "%" + char.codePointAt(0).toString(16).toUpperCase(),
    ),
}));

// the language tag or datatype the arguments share, else a simple literal; CONCAT() is the empty simple literal
QueryFiltersStrings.runConcat = function (ops) {
    if (!ops.every(isStringLiteral)) {
        return QueryFilters.ebvError();
    }
    const value = ops.map((op) => op.value).join("");
    const shared = ops.length > 0 && ops.every((op) => op.lang == ops[0].lang && op.type == ops[0].type);
    return shared ? sameKind(ops[0], value) : { token: "literal", value: value };
};

// a replacement string of fn:replace: characters, \\ and \$ for \ and $, and $N for the match of group N
const VALID_REPLACEMENT = /^(?:[^\\$]|\\[\\$]|\$\d)*$/;
const REPLACEMENT_TOKEN = /\\([\\$])|\$(\d+)/g;

// The replacement of a match, groups being the match and those of its groups: $N takes the longest run of digits
// that names a group, and an unmatched group gives the empty string
const replacementOf = (replacement, groups) =>
    replacement.replaceAll(REPLACEMENT_TOKEN, (token, escaped, digits) => {
        if (escaped != null) {
            return escaped;
        }
        let length = digits.length;
        while (length > 1 && Number(digits.slice(0, length)) >= groups.length) {
            length--;
        }
        return (groups[Number(digits.slice(0, length))] ?? "") + digits.slice(length);
    });

// fn:replace: every match of the pattern replaced, an error for a pattern that matches the empty string
QueryFiltersStrings.runReplace = function (ops) {
    const [str, pattern, replacement, flags] = ops;
    if (
        !isStringLiteral(str) ||
        !isUntaggedStringLiteral(pattern) ||
        !isUntaggedStringLiteral(replacement) ||
        !VALID_REPLACEMENT.test(replacement.value)
    ) {
        return QueryFilters.ebvError();
    }
    const regex = regexFrom(pattern, flags, true);
    if (regex == null || "".search(regex) !== -1) {
        return QueryFilters.ebvError();
    }
    const value = str.value.replace(regex, (...args) => {
        // the match and its groups: the arguments up to the offset, a number
        const groups = args.slice(
            0,
            args.findIndex((arg) => typeof arg === "number"),
        );
        return replacementOf(replacement.value, groups);
    });
    return sameKind(str, value);
};

module.exports = QueryFiltersStrings;
