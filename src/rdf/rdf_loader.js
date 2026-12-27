"use strict";

/* global RDFXMLParser */ // optional, defined by a separately loaded RDF/XML parser
const Utils = require("../utils");

const { JSONLDParser } = require("./jsonld_parser");
const { N3Parser } = require("./n3_parser");
const { NetworkTransport } = require("./network_transport");

const RDFLoader = function (params) {
    // per store, replaced by Store#setNetworkTransport; undefined in a worker
    this.networkTransport = NetworkTransport;
    this.precedences = [
        "text/turtle",
        "application/trig",
        "application/n-quads",
        "application/n-triples",
        "text/n3",
        "application/ld+json",
        "application/json",
    ];
    this.parsers = {
        ...N3Parser.parsers,
        "application/ld+json": JSONLDParser.parser,
        "application/json": JSONLDParser.parser,
    };

    // Conditionally adding RDFXML parser
    if (typeof RDFXMLParser !== "undefined") {
        this.precedences.push("application/rdf+xml");
        this.parsers["application/rdf+xml"] = RDFXMLParser.parser;
    }

    Object.assign(this.parsers, params?.parsers);

    if (params?.precedences != null) {
        this.precedences = params.precedences;
        for (const mime of Object.keys(params.parsers ?? {})) {
            if (!Utils.include(this.precedences, mime)) {
                this.precedences.push(mime);
            }
        }
    }
};

// the Accept header of a request: the media types in the order of precedences, as they are when it is sent
Object.defineProperty(RDFLoader.prototype, "acceptHeaderValue", {
    get: function () {
        return this.precedences.join(",");
    },
});

// other names of the media types of the built-in parsers
const MEDIA_TYPE_ALIASES = {
    "application/x-turtle": "text/turtle",
    "text/rdf+n3": "text/n3",
    "text/x-nquads": "application/n-quads",
};

// whether a parser registered as type/* or as a name without a slash reads the media type mime: its type, or its
// subtype or the suffix of its subtype after "+" (json for application/ld+json)
const matchesMediaType = function (registered, mime) {
    const [type, subtype = ""] = mime.split("/");
    if (registered.includes("/")) return registered === type + "/*";
    return subtype === registered || subtype.endsWith("+" + registered);
};

// The media type of the parser for the media type mime (lower case, without parameters): a parser registered for
// mime, else for the media type mime is an alias of, else the first one registered as type/* or as a name that
// matches it (matchesMediaType); undefined if none
const parserMediaType = function (parsers, mime) {
    const registered = Object.keys(parsers);
    const exact = (mediaType) => registered.find((candidate) => candidate.toLowerCase() === mediaType);
    return (
        exact(mime) ??
        (MEDIA_TYPE_ALIASES[mime] && exact(MEDIA_TYPE_ALIASES[mime])) ??
        registered.find((candidate) => matchesMediaType(candidate, mime))
    );
};

RDFLoader.prototype.registerParser = function (mediaType, parser) {
    this.parsers[mediaType] = parser;
    if (!this.precedences.includes(mediaType)) this.precedences.push(mediaType);
};

RDFLoader.prototype.unregisterParser = function (mediaType) {
    delete this.parsers[mediaType];
    this.precedences = this.precedences.filter((precedence) => precedence !== mediaType);
};

RDFLoader.prototype.setAcceptHeaderPrecedence = function (mediaTypes) {
    this.precedences = mediaTypes;
};

// Loads the document at uri with the network transport, parsed by the parser for its media type with options, whose
// baseURI defaults to uri
RDFLoader.prototype.load = function (uri, graph, options, callback) {
    if (this.networkTransport == null) {
        return callback(new Error("No network transport to load " + uri + ": set one with store.setNetworkTransport"));
    }
    this.networkTransport.load(uri, this.acceptHeaderValue, (err, results) => {
        if (err) return callback(err);
        const headers = results?.headers || {};
        const contentType = headers["Content-Type"] || headers["content-type"];
        if (contentType == null) {
            return callback(new Error("Unknown media type: no Content-Type header for " + uri));
        }
        const mime = contentType.split(";")[0].trim().toLowerCase();
        const mediaType = parserMediaType(this.parsers, mime);
        if (mediaType === undefined) return callback(new Error("Unknown media type : " + mime));
        const parseOptions = { ...options, baseURI: options?.baseURI ?? uri };
        this.tryToParse(this.parsers[mediaType], graph, results.data, parseOptions, callback);
    });
};

RDFLoader.prototype.loadFromFile = function (parser, graph, uri, options, callback) {
    try {
        const fs = require("node:fs");
        const url = require("node:url");
        const parseOptions = { ...options, baseURI: options?.baseURI ?? uri };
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
