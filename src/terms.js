"use strict";

const Utils = require("./utils");

// Terms across the layers: their objects in one form (no null fields, like a term of the lexicon), the lexical form
// of computed values, and the keys that tell terms and solutions apart (the lexicon; DISTINCT, GROUP BY, the
// DISTINCT aggregates, joins, property paths, EXISTS). The parser's form, with null fields, lasts until
// QueryEngineTerms.resolveTerms rebuilds the terms of the syntax tree.

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";
const xsdString = xmlSchema + "string";

// A blank node term with its label ("_:b0"), with an OID only when given (not null): a blank node of the store bound
// into an EXISTS pattern
const blank = function (label, oid) {
    return oid == null ? { token: "blank", value: label } : { token: "blank", value: label, oid: oid };
};

// An IRI term
const iri = function (value) {
    return { token: "uri", value: value };
};

// A literal term, with a datatype and a language tag only when given (not null). Its value may be a number or a
// boolean (a computed literal, see resultTerm) or null (the error literal of QueryFilters.ebvError). One object
// literal per case: fields added afterwards would cost a map transition per literal, and this runs per solution.
const literal = function (value, type, lang) {
    if (type != null) {
        return lang == null
            ? { token: "literal", value: value, type: type }
            : { token: "literal", value: value, type: type, lang: lang };
    }
    return lang == null ? { token: "literal", value: value } : { token: "literal", value: value, lang: lang };
};

// A variable of a pattern or template, with its name without "?" (the engine's own start with a namespace, "path:s")
const variable = function (name) {
    return { token: "var", value: name };
};

// A term without null or undefined fields, like a term from the lexicon (see outputTerm). A term from outside the
// engine (the result of a custom function) may carry null fields and gets a copy without them, since the term may be
// shared (a cached value). `value` stays even when null (the error literal). Runs for every result value: checks
// before it allocates.
const compactTerm = function (term) {
    if (term == null || (term.token !== "literal" && term.token !== "uri" && term.token !== "blank")) {
        return term;
    }
    let needsCopy = false;
    for (const p in term) {
        if (p !== "value" && term[p] == null) {
            needsCopy = true;
            break;
        }
    }
    if (!needsCopy) {
        return term;
    }
    const copy = {};
    for (const p in term) {
        if (p === "value" || term[p] != null) {
            copy[p] = term[p];
        }
    }
    return copy;
};

// The datatype that tells literals apart: none for xsd:string, as in RDF 1.1 a simple literal is an xsd:string
const canonicalType = function (type) {
    return type === xsdString ? null : type;
};

// A term as results and custom functions get it: compact (see compactTerm) and an xsd:string literal as a simple
// literal, so it has one form whether the value is stored or computed in the query (a cast, a BIND constant). Only
// xsd:string goes; a computed language tag keeps its case. Copies before it changes a field.
const outputTerm = function (term) {
    return term?.token === "literal" && term.type === xsdString
        ? literal(term.value, null, term.lang)
        : compactTerm(term);
};

// A literal in the one form of its RDF 1.1 term, as the lexicon stores it: without xsd:string, a language tag in
// lower case (tags are case-insensitive, the query grammar gives them in lower case) and no datatype beside it (a
// tagged literal is an rdf:langString), a hexBinary value in lower case. The literal itself when it has that form.
const canonicalLiteral = function (term) {
    const { value, type, lang } = term;
    const tag = lang == null ? null : lang.toLowerCase();
    const datatype = tag == null ? canonicalType(type ?? null) : null;
    const lexical = typeof value === "string" && datatype?.includes("hexBinary") ? value.toLowerCase() : value;
    if (tag === (lang ?? null) && datatype === (type ?? null) && lexical === value) {
        return term;
    }
    return literal(lexical, datatype, tag);
};

// The key of a literal's canonical form, the lexicon's key of the literal: its value, datatype and language tag as
// separate parts, so "chat"@en and "chaten" differ and "x" and "x"^^xsd:string are one key. Its datatype is an IRI
// (QueryEngineTerms.resolveTerms resolves those of a query). canonicalLiteralFromKey reads it back.
const canonicalLiteralKey = function (term) {
    const { value, type, lang } = canonicalLiteral(term);
    return JSON.stringify(["" + value, type ?? null, lang ?? null]);
};

// The canonical form of a literal from its key (see canonicalLiteralKey), with its value as a string
const canonicalLiteralFromKey = function (key) {
    const [value, type, lang] = JSON.parse(key);
    return literal(value, type, lang);
};

// The literal of the string form a parser may give ('"v"', '"v"@lang', '"v"^^<type>', see Store.registerParser),
// as written (see canonicalLiteral): the value between the first and the last quote, so it may hold quotes, but a
// tag or a datatype may not.
const literalFromString = function (literalString) {
    let parts = literalString.lastIndexOf("@");
    const tag = literalString.substring(parts + 1);
    if (parts != -1 && literalString[parts - 1] === '"' && Utils.isLanguageTag(tag)) {
        const value = literalString.substring(1, parts - 1);
        return literal(value, null, tag);
    }

    parts = literalString.lastIndexOf("^^");
    if (
        parts != -1 &&
        literalString[parts - 1] === '"' &&
        literalString[parts + 2] === "<" &&
        literalString.endsWith(">")
    ) {
        const value = literalString.substring(1, parts - 1);
        const type = literalString.substring(parts + 3, literalString.length - 1);
        return literal(value, type);
    }

    return literal(literalString.substring(1, literalString.length - 1));
};

/**
 * The key of a term object.
 * @param term
 * @returns {string} the key; "" for null or a value that is no URI, blank node or literal
 */
const hashTerm = function (term) {
    if (term?.token === "uri") {
        return "u" + term.value;
    } else if (term?.token === "blank") {
        return "b" + term.value;
    } else if (term?.token === "literal") {
        // the key of the lexicon: one key per RDF 1.1 term
        return "l" + canonicalLiteralKey(term);
    }
    return "";
};

// The lexical form of a computed number: INF, -INF and NaN for infinite and undefined results, and no
// exponent notation (which JavaScript uses from 1e21 and below 1e-6) except for xsd:double and xsd:float.
const lexicalForm = function (value, type) {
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
const resultTerm = function (term) {
    if (term?.value == null || typeof term.value === "string") {
        return term;
    }
    const copy = Utils.copyTerm(term);
    copy.value = lexicalForm(term.value, term.type);
    return copy;
};

// A key for a value of a solution, the same for equal terms: an OID by its digits (a term object is never in the
// lexicon, and the key of a term starts with a letter), a term by its lexical form, so a computed 1 or INF has the key of the stored "1" or "INF"; "" for an unbound value.
// Any other value (a custom function's result that is no term) keeps a key of its own.
const termKey = function (value) {
    if (value == null) {
        return "";
    } else if (typeof value === "number") {
        return String(value);
    }
    return hashTerm(resultTerm(value)) || "x" + JSON.stringify(value);
};

// The OID of a blank node the query has read from the store (outCache: the terms read, by OID), or undefined: the
// lexicons label a blank node "_:" and its OID, BNODE() and CONSTRUCT templates use other labels (QueryFilters bnode)
const storeBlankOid = function (term, outCache) {
    const oid = Number(term.value.slice(2));
    const stored = outCache[oid];
    return stored?.token === "blank" && stored.value === term.value ? oid : undefined;
};

// A key for a whole solution: its bound variables with the keys of their values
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

// What makes a term invalid in a SPARQL query, as an error message; null for a valid term. Like the parser, it accepts
// an IRI with spaces and a relative IRI.
const termProblem = function (term) {
    if (term.token === "uri" && !Utils.isIri(term.value)) {
        return "Invalid IRI: " + term.value;
    } else if (term.lang != null && !Utils.isLanguageTag(term.lang)) {
        return "Invalid language tag: " + term.lang;
    } else if (term.type != null && !Utils.isIri(term.type)) {
        return "Invalid datatype IRI: " + term.type;
    }
    return null;
};

module.exports = {
    blank: blank,
    canonicalLiteral: canonicalLiteral,
    canonicalLiteralFromKey: canonicalLiteralFromKey,
    canonicalLiteralKey: canonicalLiteralKey,
    compactTerm: compactTerm,
    hashTerm: hashTerm,
    iri: iri,
    lexicalForm: lexicalForm,
    literal: literal,
    literalFromString: literalFromString,
    outputTerm: outputTerm,
    resultTerm: resultTerm,
    solutionKey: solutionKey,
    storeBlankOid: storeBlankOid,
    termKey: termKey,
    termProblem: termProblem,
    variable: variable,
    xmlSchema: xmlSchema,
};
