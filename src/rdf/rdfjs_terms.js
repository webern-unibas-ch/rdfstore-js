"use strict";

const Terms = require("../terms");

// RDF/JS terms and quads, as the document parsers (N3.js, jsonld.js) give them, as terms of this library. The
// functions throw an Error for a term the store has no form for, which the parser passes on to its callback.
const RDFJSTerms = {};

// The graph of a quad whose graph is the RDF/JS term: the graph of the load for the default graph, the IRI of a named
// graph. Throws for a graph named by a blank node, which the store can't hold.
RDFJSTerms.graph = function (term, graph) {
    switch (term.termType) {
        case "DefaultGraph":
            return graph;
        case "NamedNode":
            return Terms.iri(term.value);
        case "BlankNode":
            throw new Error("Cannot load a graph named by a blank node: the store names graphs by IRIs");
        default:
            throw new Error("Cannot load a graph named by a term of type " + term.termType);
    }
};

// The quad of an RDF/JS quad, its graph by RDFJSTerms.graph and its blank nodes labelled by blankLabel(term)
RDFJSTerms.quad = function (quad, graph, blankLabel) {
    return {
        subject: RDFJSTerms.term(quad.subject, blankLabel),
        predicate: RDFJSTerms.term(quad.predicate, blankLabel),
        object: RDFJSTerms.term(quad.object, blankLabel),
        graph: RDFJSTerms.graph(quad.graph, graph),
    };
};

// The term of an RDF/JS IRI, blank node (labelled by blankLabel(term)) or literal. Throws for the other terms (an RDF
// 1.2 triple term, a variable of N3) and for a literal with a base direction (RDF 1.2), which the store has no form
// for.
RDFJSTerms.term = function (term, blankLabel) {
    switch (term.termType) {
        case "NamedNode":
            return Terms.iri(term.value);
        case "BlankNode":
            return { blank: blankLabel(term) };
        case "Literal":
            if (!term.language) return Terms.literal(term.value, term.datatype.value);
            // only a literal with a language tag has a base direction
            if (term.direction) throw new Error("Cannot load a literal with a base direction: " + term.direction);
            return Terms.literal(term.value, null, term.language);
        case "Quad":
            throw new Error("Cannot load a triple term of RDF 1.2");
        case "Variable":
            throw new Error("Cannot load the variable ?" + term.value);
        default:
            throw new Error("Cannot load a term of type " + term.termType);
    }
};

module.exports = {
    RDFJSTerms: RDFJSTerms,
};
