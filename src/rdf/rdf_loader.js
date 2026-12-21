"use strict";

/* global RDFXMLParser */ // optional, defined by a separately loaded RDF/XML parser
const NetworkTransport = require("./network_transport").NetworkTransport;
const RVN3Parser = require("./rvn3_parser").RVN3Parser;
const JSONLDParser = require("./jsonld_parser").JSONLDParser;
const Utils = require("../utils");

const RDFLoader = function (params) {
    // per store, replaced by Store#setNetworkTransport; undefined in a worker
    this.networkTransport = NetworkTransport;
    this.precedences = ["text/turtle", "text/n3", "application/ld+json", "application/json"];
    this.parsers = {
        "text/turtle": RVN3Parser.parser,
        "text/n3": RVN3Parser.parser,
        "application/ld+json": JSONLDParser.parser,
        "application/json": JSONLDParser.parser,
    };

    // Conditionally adding RDFXML parser
    if (typeof RDFXMLParser !== "undefined") {
        this.precedences.push("application/rdf+xml");
        this.parsers["application/rdf+xml"] = RDFXMLParser.parser;
    }

    if (params != null) {
        for (const mime in params["parsers"]) {
            this.parsers[mime] = params["parsers"][mime];
        }
    }

    if (params?.precedences != null) {
        this.precedences = params["precedences"];
        for (const mime in params["parsers"]) {
            if (!Utils.include(this.precedences, mime)) {
                this.precedences.push(mime);
            }
        }
    }

    this.acceptHeaderValue = "";
    for (let i = 0; i < this.precedences.length; i++) {
        if (i != 0) {
            this.acceptHeaderValue = this.acceptHeaderValue + "," + this.precedences[i];
        } else {
            this.acceptHeaderValue = this.acceptHeaderValue + this.precedences[i];
        }
    }
};

RDFLoader.prototype.registerParser = function (mediaType, parser) {
    this.parsers[mediaType] = parser;
    this.precedences.push(mediaType);
};

RDFLoader.prototype.unregisterParser = function (mediaType) {
    delete this.parsers[mediaType];
    const mediaTypes = [];
    for (const precedence of this.precedences) {
        if (precedence != mediaType) {
            mediaTypes.push(precedence);
        }
    }

    this.precedences = mediaTypes;
};

RDFLoader.prototype.setAcceptHeaderPrecedence = function (mediaTypes) {
    this.precedences = mediaTypes;
};

RDFLoader.prototype.load = function (uri, graph, callback) {
    if (this.networkTransport == null) {
        return callback(new Error("No network transport to load " + uri + ": set one with store.setNetworkTransport"));
    }
    this.networkTransport.load(uri, this.acceptHeaderValue, (err, results) => {
        if (err) {
            callback(err);
        } else {
            const headers = results?.headers || {};
            let mime = headers["Content-Type"] || headers["content-type"];
            const data = results?.data;
            if (mime != null) {
                mime = mime.split(";")[0];
                for (const m in this.parsers) {
                    if (m.includes("/")) {
                        const mimeParts = m.split("/");
                        if (mimeParts[1] === "*") {
                            if (mime.includes(mimeParts[0])) {
                                return this.tryToParse(this.parsers[m], graph, data, { documentURI: uri }, callback);
                            }
                        } else if (mime.includes(mimeParts[1])) {
                            // any media type containing the subtype matches: application/x-turtle,
                            // but also application/sparql-results+json for application/json
                            return this.tryToParse(this.parsers[m], graph, data, { documentURI: uri }, callback);
                        }
                    } else if (mime.includes(m)) {
                        return this.tryToParse(this.parsers[m], graph, data, { documentURI: uri }, callback);
                    }
                }
                callback(new Error("Unknown media type : " + mime));
            } else {
                callback(new Error("Unknown media type: no Content-Type header for " + uri));
            }
        }
    });
};

RDFLoader.prototype.loadFromFile = function (parser, graph, uri, options, callback) {
    try {
        const fs = require("node:fs");
        const url = require("node:url");
        const parseOptions = { documentURI: uri };
        for (const option in options) {
            parseOptions[option] = options[option];
        }
        // throws on an invalid file URL, which the catch reports
        fs.readFile(url.fileURLToPath(uri), (err, data) => {
            if (err) {
                callback(err);
            } else {
                data = data.toString("utf8");
                this.tryToParse(parser, graph, data, parseOptions, callback);
            }
        });
    } catch (e) {
        callback(e);
    }
};

RDFLoader.prototype.tryToParse = function (parser, graph, input, options, callback) {
    const done = Utils.once(callback);
    try {
        // no codepoint-escape pre-pass as for queries: the parsers decode escapes inside their tokens,
        // decoding them first turns e.g. an escaped quote into syntax
        parser.parse(input, graph, options, done);
    } catch (e) {
        // an exception from the caller's own callback is not a parse error: let it propagate
        if (done.called) throw e;
        done(Utils.toError(e));
    }
};

module.exports = {
    RDFLoader: RDFLoader,
};
