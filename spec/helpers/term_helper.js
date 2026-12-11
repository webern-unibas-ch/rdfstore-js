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
 * An xsd:integer literal term (its value as a string, "1").
 */
function integer(value) {
    return literal(value, XSD + "integer");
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
 * A quad of terms, as the engine passes them around without the lexicon; without a graph it is in the default graph.
 */
function quad(subject, predicate, object, graph) {
    return { subject: subject, predicate: predicate, object: object, graph: graph ?? null };
}

/**
 * A term of no kind the engine knows (no IRI, literal, blank node or variable): the engine normalizes it to null.
 */
function unknownTerm() {
    return { token: "unknown" };
}

/**
 * A variable, as the parser gives it in a pattern or template.
 */
function variable(name) {
    return { token: "var", value: name };
}

module.exports = { blank, EX, FOAF, integer, iri, literal, quad, unknownTerm, variable, XSD };
