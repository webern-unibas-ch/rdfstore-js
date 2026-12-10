"use strict";

// namespace IRIs: the example data and queries (":" in the engine helpers), FOAF, XML Schema datatypes
const EX = "http://example/";
const FOAF = "http://xmlns.com/foaf/0.1/";
const XSD = "http://www.w3.org/2001/XMLSchema#";

/**
 * A blank node term, as the engine passes terms around without the lexicon.
 */
function blank(value) {
    return { token: "blank", value: value };
}

/**
 * An IRI term, as the engine passes terms around without the lexicon.
 */
function iri(value) {
    return { token: "uri", value: value };
}

/**
 * A literal term, as the engine passes terms around without the lexicon, with type and lang only when given
 * (not null), as in engine results: toEqual counts a key whose value is undefined.
 */
function literal(value, type, lang) {
    const term = { token: "literal", value: value };
    if (type != null) {
        term.type = type;
    }
    if (lang != null) {
        term.lang = lang;
    }
    return term;
}

/**
 * A term of no kind the engine knows (no IRI, literal, blank node or variable): the engine normalizes it to null.
 */
function unknownTerm() {
    return { token: "unknown" };
}

module.exports = { blank, EX, FOAF, iri, literal, unknownTerm, XSD };
