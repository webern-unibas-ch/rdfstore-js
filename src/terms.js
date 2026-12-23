"use strict";

const Utils = require("./utils");

// Terms as solutions hold them, across the layers: the lexical form of computed values, and the keys that tell
// terms and solutions apart (DISTINCT, GROUP BY, the DISTINCT aggregates, joins, property paths, EXISTS).

const xmlSchema = "http://www.w3.org/2001/XMLSchema#";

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
// value, while stored literals carry their lexical form as a string. (Utils.resultTerm is another step: it drops
// the null fields of a term for the caller.)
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
    hashTerm: hashTerm,
    lexicalForm: lexicalForm,
    resultTerm: resultTerm,
    solutionKey: solutionKey,
    termKey: termKey,
    xmlSchema: xmlSchema,
};
