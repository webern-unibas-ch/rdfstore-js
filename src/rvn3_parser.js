"use strict";

const N3Parser = require("n3").Parser;
const Utils = require("./utils");
//var N3Parser = require('../node_modules/n3/lib/N3Parser');

// Add a wrapper around the N3.js parser
const RVN3Parser = {};
RVN3Parser.parser = {
    async: true,
    parse: function (data, graph, options, callback) {
        // Shift arguments if necessary
        if (!callback) {
            callback = options;
            options = graph;
            graph = null;
        }

        // Make sure graph is an object
        if (graph && typeof graph === "string") graph = { token: "uri", value: graph, prefix: null, suffix: null };
        if (options?.baseURI) {
            options.baseIRI = options.baseURI;
        }

        // Parse triples into array; after an error the parser must not report anything else
        const triples = [];
        const blankNodeMap = Object.create(null);
        const done = Utils.once(callback);
        new N3Parser(options).parse(data, (error, triple) => {
            if (error) done(error);
            else if (!triple) done(null, triples);
            else
                triples.push({
                    subject: convertEntity(triple.subject, blankNodeMap),
                    predicate: convertEntity(triple.predicate, blankNodeMap),
                    object: convertEntity(triple.object, blankNodeMap),
                    graph: graph,
                });
        });
    },

    resetBlankNodeIds: function () {
        blankNodeCounter = 0;
    },
};

// Add a blank node ID mapping system for backward compatibility
let blankNodeCounter = 0;

function blankNodeLabel(id) {
    const label = "_:" + blankNodeCounter++;
    if (!id.startsWith("_:") || id.length === 2) return label;

    const name = id.slice(2);
    if (/^(n3-\d+|b\d+|\d+)$/.test(name)) return label;

    const split = name.lastIndexOf("_");
    return label + "_" + (split > 0 && split < name.length - 1 ? name.slice(split + 1) : name);
}

function convertEntity(entity, blankNodeMap) {
    if (entity && typeof entity === "object" && entity.termType) {
        switch (entity.termType) {
            case "BlankNode":
                blankNodeMap[entity.id] ??= blankNodeLabel(entity.id);
                return { blank: blankNodeMap[entity.id] };

            case "NamedNode":
                return { token: "uri", value: entity.id, prefix: null, suffix: null };

            case "Literal":
                if (entity.language) {
                    return { literal: '"' + entity.value + '"@' + entity.language };
                } else if (entity.datatype && entity.datatype.id !== "http://www.w3.org/2001/XMLSchema#string") {
                    return { literal: '"' + entity.value + '"^^<' + entity.datatype.id + ">" };
                } else {
                    return { literal: '"' + entity.value + '"' };
                }

            default:
                return { token: "uri", value: entity.id || entity.value || entity, prefix: null, suffix: null };
        }
    }

    // Fallback for unexpected formats
    return { token: "uri", value: String(entity), prefix: null, suffix: null };
}

module.exports = {
    RVN3Parser: RVN3Parser,
};
