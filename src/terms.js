"use strict";

const Utils = require("./utils");

// Terms across the layers: their objects in one form (no null fields, like a term of the lexicon), the lexical form
// of computed values, and the keys that tell terms and solutions apart (the lexicon; DISTINCT, GROUP BY, the
// DISTINCT aggregates, joins, property paths, EXISTS). The parser's form, with null fields, stays in the syntax tree.

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";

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

// A term as SELECT results and custom functions get it: no null or undefined field, like a term from the
// lexicon. Terms of the syntax tree carry null fields and get a copy without them, since the term may be shared (a
// node of the query or a cached value). `value` stays even when null (the error literal). Runs for every result
// value: checks before it allocates.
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

// The lexicon key of a literal; its datatype is an IRI (QueryEngineTerms.resolveTerms resolves those of a query)
const literalLexiconKey = function (term) {
    const { value, lang, type } = term;
    if (type != null) {
        // normalization: hexBinary values in lower case
        return '"' + (type.includes("hexBinary") ? value.toLowerCase() : value) + '"^^<' + type + ">";
    } else if (lang != null) {
        // language tags are case-insensitive: one term per tag, in lower case like the query grammar
        return '"' + value + '"@' + lang.toLowerCase();
    }
    return '"' + value + '"';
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
        // value, datatype and language tag as separate parts: "chat"@en and "chaten" differ
        return "l" + JSON.stringify(["" + term.value, term.type || "", term.lang || ""]);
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

module.exports = {
    blank: blank,
    compactTerm: compactTerm,
    hashTerm: hashTerm,
    iri: iri,
    lexicalForm: lexicalForm,
    literal: literal,
    literalLexiconKey: literalLexiconKey,
    resultTerm: resultTerm,
    solutionKey: solutionKey,
    termKey: termKey,
    variable: variable,
    xmlSchema: xmlSchema,
};
