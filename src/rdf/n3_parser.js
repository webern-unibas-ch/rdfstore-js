"use strict";

const { Parser } = require("n3");

const Terms = require("../terms");
const Utils = require("../utils");

const { RDFJSTerms } = require("./rdfjs_terms");

// the number of the next blank node label; counts across documents until resetBlankNodeIds, so that labels stay
// unique
let blankNodeCounter = 0;

// The part of an N3.js blank node id kept in its label: the end of the name after the last inner underscore,
// which drops the prefix N3.js adds (_:b0_name), or null for an id N3.js generated (_:n3-0) or a name like one.
function blankName(id) {
    const name = id.substring(2);
    if (/^(n3-\d+|b\d+|\d+)$/.test(name)) return null;
    const lastUnderscore = name.lastIndexOf("_");
    return lastUnderscore > 0 && lastUnderscore < name.length - 1 ? name.substring(lastUnderscore + 1) : name;
}

// the label of a blank node in the document of labels (by N3.js blank node id): a number, then the kept part of its
// name, if any (_:0_name, _:1)
function blankLabel(labels, id) {
    let label = labels.get(id);
    if (label === undefined) {
        const name = blankName(id);
        label = "_:" + blankNodeCounter++ + (name === null ? "" : "_" + name);
        labels.set(id, label);
    }
    return label;
}

// A parser for store.registerParser that reads the format (a media type N3.js knows) strictly: the quads of the
// default graph into the graph of the load, those of a named graph into the graph of its name (RDFJSTerms.quad).
// Calls back with the first error, a syntax error or a term the store has no form for.
function formatParser(format) {
    return {
        parse: function (data, graph, options, callback) {
            // Shift arguments if necessary
            if (!callback) {
                callback = options;
                options = graph;
                graph = null;
            }

            // Make sure graph is an object
            if (graph && typeof graph === "string") graph = Terms.iri(graph);
            // a copy, so the caller's options stay as they are; the format is the parser's
            const parserOptions = { ...options, baseIRI: options?.baseURI ?? options?.baseIRI, format: format };

            const quads = [];
            // the labels of this document's blank nodes, by N3.js blank node id
            const labels = new Map();
            const label = (term) => blankLabel(labels, term.id);
            // after an error the parser must not report anything else
            const done = Utils.once(callback);
            new Parser(parserOptions).parse(data, (error, quad) => {
                if (done.called) return;
                if (error) return done(error);
                if (!quad) return done(null, quads);
                try {
                    quads.push(RDFJSTerms.quad(quad, graph, label));
                } catch (e) {
                    done(e);
                }
            });
        },
    };
}

// a wrapper around the N3.js parser: one parser per media type
const N3Parser = {
    parsers: {
        "text/turtle": formatParser("text/turtle"),
        "application/trig": formatParser("application/trig"),
        "application/n-quads": formatParser("application/n-quads"),
        "application/n-triples": formatParser("application/n-triples"),
        "text/n3": formatParser("text/n3"),
    },

    // starts the numbering of blank node labels anew
    resetBlankNodeIds: function () {
        blankNodeCounter = 0;
    },
};

module.exports = {
    N3Parser: N3Parser,
};
