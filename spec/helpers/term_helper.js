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
 * A blank node term, as the engine passes terms around without the lexicon, with the OID only when given (not null),
 * as a blank node of the store carries it.
 */
function blank(value, oid) {
    const term = { token: "blank", value: value };
    if (oid != null) {
        term.oid = oid;
    }
    return term;
}

/**
 * The error value of an expression, as the engine computes it (ebvError).
 */
function errorTerm() {
    return literal(null, "https://github.com/antoniogarrote/js-tools/types#error");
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
 * A blank node, as the document parsers (Turtle, N3, JSON-LD) give it, with its label ("_:b0").
 */
function parsedBlank(label) {
    return { blank: label };
}

/**
 * An IRI, as the SPARQL parser gives one written in full, with the prefix and suffix of a prefixed name as null.
 */
function parsedIri(value) {
    return { token: "uri", value: value, prefix: null, suffix: null };
}

/**
 * A literal in the string form a custom parser may give (Store.registerParser), with the quotes and the language tag
 * or datatype ('"a"@en'); the built-in document parsers give term objects.
 */
function parsedLiteral(lexical) {
    return { literal: lexical };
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

/**
 * A variable in an expression, as the parser gives it.
 */
function variableExpression(name) {
    return { token: "expression", expressionType: "atomic", primaryexpression: "var", value: variable(name) };
}

module.exports = {
    blank,
    errorTerm,
    iri,
    literal,
    NS,
    parsedBlank,
    parsedIri,
    parsedLiteral,
    quad,
    unknownTerm,
    variable,
    variableExpression,
};
