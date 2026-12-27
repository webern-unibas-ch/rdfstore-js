"use strict";

const { Parser } = require("n3");

const Terms = require("../terms");
const Utils = require("../utils");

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
    if (!labels.has(id)) {
        const name = blankName(id);
        labels.set(id, "_:" + blankNodeCounter++ + (name === null ? "" : "_" + name));
    }
    return labels.get(id);
}

// a term of N3.js as a term of this library, a blank node labelled in the document of labels
function convertEntity(entity, labels) {
    switch (entity.termType) {
        case "BlankNode":
            return { blank: blankLabel(labels, entity.id) };
        case "NamedNode":
            return Terms.iri(entity.id);
        case "Literal":
            return entity.language
                ? Terms.literal(entity.value, null, entity.language)
                : Terms.literal(entity.value, entity.datatype.id);
        default:
            return Terms.iri(entity.id || entity.value || entity);
    }
}

// a wrapper around the N3.js parser
const N3Parser = {};
N3Parser.parser = {
    async: true,
    parse: function (data, graph, options, callback) {
        // Shift arguments if necessary
        if (!callback) {
            callback = options;
            options = graph;
            graph = null;
        }

        // Make sure graph is an object
        if (graph && typeof graph === "string") graph = Terms.iri(graph);
        // a copy, so the caller's options stay as they are
        const parserOptions = options?.baseURI ? { ...options, baseIRI: options.baseURI } : options;

        // Parse triples into array; after an error the parser must not report anything else
        const triples = [];
        // the labels of this document's blank nodes, by N3.js blank node id
        const labels = new Map();
        const done = Utils.once(callback);
        new Parser(parserOptions).parse(data, (error, triple) => {
            if (error) done(error);
            else if (!triple) done(null, triples);
            else
                triples.push({
                    subject: convertEntity(triple.subject, labels),
                    predicate: convertEntity(triple.predicate, labels),
                    object: convertEntity(triple.object, labels),
                    graph: graph,
                });
        });
    },

    // starts the numbering of blank node labels anew
    resetBlankNodeIds: function () {
        blankNodeCounter = 0;
    },
};

module.exports = {
    N3Parser: N3Parser,
};
