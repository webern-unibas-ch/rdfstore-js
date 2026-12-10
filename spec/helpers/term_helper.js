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
 * A literal term, as the engine passes terms around without the lexicon; type and lang may be undefined.
 */
function literal(value, type, lang) {
    return { token: "literal", value: value, type: type, lang: lang };
}

module.exports = { blank, EX, FOAF, iri, literal, XSD };
