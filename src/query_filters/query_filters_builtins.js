"use strict";

const Terms = require("../terms");

const {
    QueryFilters,
    isStringLiteral,
    isUntaggedStringLiteral,
    regexFrom,
    xmlSchema,
} = require("./query_filters_base");

const QueryFiltersBuiltins = {};

// true or false as a boolean literal: whether the term has the given kind
const hasToken = (token) => (ops) => QueryFilters.ebvBoolean(ops[0].token === token);

// The builtins by name, each (ops, bindings, queryEngine, env) => term, ops being the evaluated arguments
const BUILTINS = {
    str: (ops) => {
        if (ops[0].token === "literal") {
            // lexical form literals
            return Terms.literal("" + ops[0].value);
        } else if (ops[0].token === "uri") {
            // codepoint URIs
            return Terms.literal(ops[0].value);
        }
        return QueryFilters.ebvFalse();
    },
    lang: (ops) => {
        if (ops[0].token !== "literal") {
            return QueryFilters.ebvError();
        }
        return Terms.literal("" + (ops[0].lang ?? ""));
    },
    datatype: (ops) => {
        const lit = ops[0];
        if (lit.token !== "literal") {
            return QueryFilters.ebvError();
        } else if (lit.type != null) {
            return typeof lit.type === "string" ? Terms.iri(lit.type) : lit.type;
        } else if (lit.lang == null) {
            return Terms.iri(xmlSchema + "string");
        }
        return QueryFilters.ebvError();
    },
    isliteral: hasToken("literal"),
    isblank: hasToken("blank"),
    isuri: hasToken("uri"),
    isiri: hasToken("uri"),
    sameterm: (ops, bindings, queryEngine, env) => {
        const res = QueryFilters.RDFTermEquality(ops[0], ops[1], queryEngine, env);
        return QueryFilters.ebvBoolean(QueryFilters.isEbvError(res) ? false : res);
    },
    langmatches: (ops) => {
        const [lang, langRange] = ops;
        if (lang.token !== "literal" || langRange.token !== "literal") {
            return QueryFilters.ebvError();
        } else if (langRange.value === "*" && lang.value != "") {
            return QueryFilters.ebvTrue();
        }
        // RFC 4647 basic filtering: the range equals the tag or is a prefix ending before a '-'
        const tag = lang.value.toLowerCase();
        const range = langRange.value.toLowerCase();
        return QueryFilters.ebvBoolean(tag === range || tag.startsWith(range + "-"));
    },
    // inside EXISTS also a variable of the outer solution (env.existsBindings), which the pattern's solutions lack:
    // SPARQL 1.1 leaves BOUND of it undefined, while the other expressions see its value, so rdfstore-js treats it as
    // bound too
    bound: (ops, bindings, queryEngine, env) => {
        const boundVar = ops[0].value;
        if (boundVar == null) {
            return QueryFilters.ebvError();
        }
        return QueryFilters.ebvBoolean(bindings[boundVar] != null || env.existsBindings?.[boundVar] != null);
    },
    // a new blank node per call; BNODE(str) gives the same one for the same string within a solution.
    // Its label never matches a blank node of the store (_:<oid>) or of a CONSTRUCT template (_:b<n>).
    bnode: (ops, bindings, queryEngine) => {
        if (ops.length === 0) {
            return Terms.blank("_:bnode" + ++queryEngine.bnodeCounter);
        }
        if (!isUntaggedStringLiteral(ops[0])) {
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
        return Terms.blank(labels.get(ops[0].value));
    },
    // the string functions (query_filters_strings.js), looked up when called: that module is copied onto QueryFilters
    // after this one
    strlen: (ops) => QueryFilters.runStrlen(ops),
    substr: (ops) => QueryFilters.runSubstr(ops),
    ucase: (ops) => QueryFilters.runUcase(ops),
    lcase: (ops) => QueryFilters.runLcase(ops),
    strstarts: (ops) => QueryFilters.runStrStarts(ops),
    strends: (ops) => QueryFilters.runStrEnds(ops),
    contains: (ops) => QueryFilters.runContains(ops),
    strbefore: (ops) => QueryFilters.runStrBefore(ops),
    strafter: (ops) => QueryFilters.runStrAfter(ops),
    encode_for_uri: (ops) => QueryFilters.runEncodeForUri(ops),
    concat: (ops) => QueryFilters.runConcat(ops),
    replace: (ops) => QueryFilters.runReplace(ops),
};

// EXISTS and NOT EXISTS don't get here: QueryFilters.runExpression reads their results
QueryFiltersBuiltins.runBuiltInCall = function (builtincall, args, bindings, queryEngine, dataset, env) {
    const ops = QueryFilters.runArguments(args, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(ops)) {
        return ops;
    }
    if (!Object.hasOwn(BUILTINS, builtincall)) {
        // unreachable: parseQueryString rejects the builtins not in BUILTINS (IMPLEMENTED_BUILTINS)
        throw new Error("Unknown builtin call " + builtincall);
    }
    return BUILTINS[builtincall](ops, bindings, queryEngine, env);
};

QueryFiltersBuiltins.runUnaryExpression = function (unaryexpression, expression, bindings, queryEngine, dataset, env) {
    const op = QueryFilters.runFilter(expression, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(op)) {
        return op;
    }

    if (unaryexpression === "!") {
        const res = QueryFilters.ebv(op);
        return QueryFilters.isEbvError(res) ? res : QueryFilters.ebvBoolean(!res);
    } else if (!QueryFilters.isNumeric(op)) {
        return QueryFilters.ebvError();
    }
    return unaryexpression === "+" ? op : { ...op, value: -op.value };
};

QueryFiltersBuiltins.runRegex = function (text, pattern, flags, bindings, queryEngine, dataset, env) {
    if (text == null || pattern == null) {
        return QueryFilters.ebvError();
    }
    const textTerm = QueryFilters.runFilter(text, bindings, queryEngine, dataset, env);
    const patternTerm = QueryFilters.runFilter(pattern, bindings, queryEngine, dataset, env);
    const flagsTerm = flags == null ? null : QueryFilters.runFilter(flags, bindings, queryEngine, dataset, env);

    // the text first: regexFrom throws for an invalid pattern
    if (!isStringLiteral(textTerm)) {
        return QueryFilters.ebvError();
    }
    const regex = regexFrom(patternTerm, flagsTerm);
    if (regex == null) {
        return QueryFilters.ebvError();
    }
    return QueryFilters.ebvBoolean(regex.exec(textTerm.value) != null);
};

module.exports = QueryFiltersBuiltins;
