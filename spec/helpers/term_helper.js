"use strict";

// namespace IRIs by their usual prefix; ex is the ":" of the engine helpers, neg the vocabulary of the W3C negation
// tests, ns that of the SPARQL examples
const NS = Object.freeze({
    dc10: "http://purl.org/dc/elements/1.0/",
    dc11: "http://purl.org/dc/elements/1.1/",
    ex: "http://example/",
    foaf: "http://xmlns.com/foaf/0.1/",
    neg: "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#",
    ns: "http://example.org/ns#",
    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
});

/**
 * A blank node term, as the engine passes terms around without the lexicon.
 */
function blank(value) {
    return { token: "blank", value: value };
}

/**
 * An xsd:boolean literal term with the value true or false, as the engine computes it (ebvTrue, ebvFalse).
 */
function boolean(value) {
    return literal(value, NS.xsd + "boolean");
}

/**
 * The error value of an expression, as the engine computes it (ebvError).
 */
function errorTerm() {
    return literal(null, "https://github.com/antoniogarrote/js-tools/types#error");
}

/**
 * An xsd:integer literal term (its value as a string, "1").
 */
function integer(value) {
    return literal(value, NS.xsd + "integer");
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

module.exports = { blank, boolean, errorTerm, integer, iri, literal, NS, quad, unknownTerm, variable };
