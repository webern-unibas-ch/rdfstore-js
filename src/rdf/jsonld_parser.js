"use strict";

const jsonld = require("jsonld");

const { RDFJSTerms } = require("./rdfjs_terms");

// the label of a blank node of jsonld.js, whose value is the label without "_:"
const blankLabel = (term) => "_:" + term.value;

// The quads of the document, relative IRIs resolved against base: the quads of a named graph in its graph, the others
// in the graph of the load (RDFJSTerms.quad). Rejects for a term the store has no form for.
const toQuads = async function (input, graph, base) {
    const quads = await jsonld.toRDF(input, base == null ? {} : { base: base });
    return quads.map((quad) => RDFJSTerms.quad(quad, graph, blankLabel));
};

// exports
exports.JSONLDParser = {};
const JSONLDParser = exports.JSONLDParser;

JSONLDParser.parser = {
    async: true,

    parse: function (data, graph, options, callback) {
        try {
            if (typeof data === "string") {
                data = JSON.parse(data);
            }
        } catch (error) {
            return callback(error);
        }
        // call back outside the promise chain, so an exception in the callback is not turned into a rejection
        toQuads(data, graph, options?.baseURI).then(
            (quads) => {
                queueMicrotask(() => {
                    callback(null, quads);
                });
            },
            (error) => {
                queueMicrotask(() => {
                    callback(error);
                });
            },
        );
    },
};

module.exports = {
    JSONLDParser: JSONLDParser,
};
