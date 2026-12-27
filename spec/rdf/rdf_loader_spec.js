const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const url = require("node:url");

const { JSONLDParser } = require("../../src/rdf/jsonld_parser");
const { N3Parser } = require("../../src/rdf/n3_parser");
const { NetworkTransport } = require("../../src/rdf/network_transport");
const RDFLoaderModule = require("../../src/rdf/rdf_loader");

const { createEngine, execute, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, literal, NS } = require("../helpers/term_helper");

const RDFLoader = RDFLoaderModule.RDFLoader;

const SOURCE = NS.ex + "data";
const GRAPH = iri(NS.ex + "g");

// the Accept header for the parsers a loader has by default
const DEFAULT_ACCEPT =
    "text/turtle,application/trig,application/n-quads,application/n-triples,text/n3,application/ld+json,application/json";

// a parser that gives the result for any data
const parserOf = (result) => ({
    parse: jasmine.createSpy("parse").and.callFake((data, graph, options, callback) => callback(null, result)),
});

// a network transport that answers every request with the response
const transportOf = (response) => ({
    load: jasmine.createSpy("load").and.callFake((uri, accept, callback) => callback(null, response)),
});

const turtleResponse = () => ({
    headers: { "content-type": "text/turtle; charset=utf-8" },
    data: "<http://example/s> <http://example/p> <http://example/o> .",
});

// a loader with the transport and, if given, only these parsers
const loaderWith = (transport, parsers) => {
    const loader = new RDFLoader();
    loader.networkTransport = transport;
    if (parsers != null) {
        loader.parsers = parsers;
    }
    return loader;
};

// the callback methods as promises
const loadPromise = (loader, uri, graph, options) =>
    new Promise((resolve, reject) => {
        loader.load(uri, graph, options, settle(resolve, reject));
    });

const loadFromFilePromise = (loader, parser, graph, uri, options) =>
    new Promise((resolve, reject) => {
        loader.loadFromFile(parser, graph, uri, options, settle(resolve, reject));
    });

const tryToParsePromise = (loader, parser, graph, input, options) =>
    new Promise((resolve, reject) => {
        loader.tryToParse(parser, graph, input, options, settle(resolve, reject));
    });

describe("RDFLoader", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(RDFLoaderModule);

        expect(names).toEqual({
            exported: ["RDFLoader"],
            RDFLoader: {
                statics: [],
                methods: [
                    "load",
                    "loadFromFile",
                    "registerParser",
                    "setAcceptHeaderPrecedence",
                    "tryToParse",
                    "unregisterParser",
                ],
            },
        });
    });

    describe("#RDFLoader()", () => {
        it("... should use the default transport, the parsers of N3.js and the JSON-LD parser", () => {
            const loader = new RDFLoader();

            expect(loader.networkTransport).toBe(NetworkTransport);
            expect(loader.parsers).toEqual({
                "text/turtle": N3Parser.parsers["text/turtle"],
                "application/trig": N3Parser.parsers["application/trig"],
                "application/n-quads": N3Parser.parsers["application/n-quads"],
                "application/n-triples": N3Parser.parsers["application/n-triples"],
                "text/n3": N3Parser.parsers["text/n3"],
                "application/ld+json": JSONLDParser.parser,
                "application/json": JSONLDParser.parser,
            });
            expect(loader.precedences).toEqual([
                "text/turtle",
                "application/trig",
                "application/n-quads",
                "application/n-triples",
                "text/n3",
                "application/ld+json",
                "application/json",
            ]);
        });

        it("... should add the RDF/XML parser if one is loaded", () => {
            const parser = parserOf([]);
            globalThis.RDFXMLParser = { parser: parser };
            let loader;

            try {
                loader = new RDFLoader();
            } finally {
                delete globalThis.RDFXMLParser;
            }
            const accept = loader.precedences.join(",");

            expect(loader.parsers["application/rdf+xml"]).toBe(parser);
            expect(accept).toBe(DEFAULT_ACCEPT + ",application/rdf+xml");
        });

        it("... should add the given parsers to the default ones and replace those of the same media type", () => {
            const turtle = parserOf([]);
            const custom = parserOf([]);

            const loader = new RDFLoader({ parsers: { "text/turtle": turtle, "text/x-custom": custom } });

            expect(loader.parsers["text/turtle"]).toBe(turtle);
            expect(loader.parsers["text/x-custom"]).toBe(custom);
            expect(loader.parsers["text/n3"]).toBe(N3Parser.parsers["text/n3"]);
        });

        // precedences: those given to the loader; parsers: the media types of the parsers given to it
        describe("... should accept the given precedences, then the given parsers they don't name", () => {
            [
                {
                    name: "for precedences alone",
                    precedences: ["application/json", "text/n3"],
                    parsers: [],
                    accept: "application/json,text/n3",
                },
                {
                    name: "for a parser they name",
                    precedences: ["text/x-custom", "text/n3"],
                    parsers: ["text/x-custom"],
                    accept: "text/x-custom,text/n3",
                },
                {
                    name: "for a parser they don't name",
                    precedences: ["text/n3"],
                    parsers: ["text/x-custom"],
                    accept: "text/n3,text/x-custom",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const parsers = Object.fromEntries(testCase.parsers.map((type) => [type, parserOf([])]));

                    const loader = new RDFLoader({ precedences: testCase.precedences, parsers: parsers });
                    const accept = loader.precedences.join(",");

                    expect(accept).toBe(testCase.accept);
                });
            });
        });
    });

    describe("#load()", () => {
        it("... should request the URI with the Accept header of its parsers", async () => {
            const transport = transportOf(turtleResponse());
            const loader = loaderWith(transport);

            await loadPromise(loader, SOURCE, GRAPH, {});

            expect(transport.load).toHaveBeenCalledOnceWith(SOURCE, DEFAULT_ACCEPT, jasmine.any(Function));
        });

        // change: what is done to the loader before the request; accept: the Accept header of the request
        describe("... should request the URI with the Accept header of the media types at the time of the request", () => {
            [
                {
                    name: "for a parser registered after the loader was created",
                    change: (loader) => loader.registerParser("application/rdf+xml", parserOf([])),
                    accept: DEFAULT_ACCEPT + ",application/rdf+xml",
                },
                {
                    name: "for an unregistered parser",
                    change: (loader) => loader.unregisterParser("application/json"),
                    accept: "text/turtle,application/trig,application/n-quads,application/n-triples,text/n3,application/ld+json",
                },
                {
                    name: "for new precedences",
                    change: (loader) => loader.setAcceptHeaderPrecedence(["application/ld+json", "text/turtle"]),
                    accept: "application/ld+json,text/turtle",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const transport = transportOf(turtleResponse());
                    const loader = loaderWith(transport);
                    testCase.change(loader);

                    await loadPromise(loader, SOURCE, GRAPH, {});

                    expect(transport.load).toHaveBeenCalledOnceWith(SOURCE, testCase.accept, jasmine.any(Function));
                });
            });
        });

        it("... should pass the data, the graph and the URI as base IRI to the parser and give its result", async () => {
            const quads = [];
            const parser = parserOf(quads);
            const transport = transportOf({ headers: { "content-type": "text/x-custom" }, data: "the data" });
            const loader = loaderWith(transport, { "text/x-custom": parser });

            const result = await loadPromise(loader, SOURCE, GRAPH, {});

            expect(result).toBe(quads);
            expect(parser.parse).toHaveBeenCalledOnceWith(
                "the data",
                GRAPH,
                { baseURI: SOURCE },
                jasmine.any(Function),
            );
        });

        it("... should pass the URI the transport gives, as after a redirect, as base IRI to the parser", async () => {
            const parser = parserOf([]);
            const transport = transportOf({
                headers: { "content-type": "text/x-custom" },
                data: "the data",
                uri: NS.ex + "moved/data",
            });
            const loader = loaderWith(transport, { "text/x-custom": parser });

            await loadPromise(loader, SOURCE, GRAPH, {});

            expect(parser.parse).toHaveBeenCalledOnceWith(
                "the data",
                GRAPH,
                { baseURI: NS.ex + "moved/data" },
                jasmine.any(Function),
            );
        });

        it("... should pass the base IRI of the options instead of the URI the transport gives", async () => {
            const parser = parserOf([]);
            const transport = transportOf({
                headers: { "content-type": "text/x-custom" },
                data: "the data",
                uri: NS.ex + "moved/data",
            });
            const loader = loaderWith(transport, { "text/x-custom": parser });

            await loadPromise(loader, SOURCE, GRAPH, { baseURI: NS.ex + "base" });

            expect(parser.parse).toHaveBeenCalledOnceWith(
                "the data",
                GRAPH,
                { baseURI: NS.ex + "base" },
                jasmine.any(Function),
            );
        });

        it("... should pass the base IRI of the options instead of the URI", async () => {
            const parser = parserOf([]);
            const transport = transportOf({ headers: { "content-type": "text/x-custom" }, data: "the data" });
            const loader = loaderWith(transport, { "text/x-custom": parser });

            await loadPromise(loader, SOURCE, GRAPH, { baseURI: NS.ex + "base" });

            expect(parser.parse).toHaveBeenCalledOnceWith(
                "the data",
                GRAPH,
                { baseURI: NS.ex + "base" },
                jasmine.any(Function),
            );
        });

        // registered: the media types with a parser, in the order of registration; contentType: that of the response;
        // chosen: the media type whose parser gets the data
        describe("... should choose the parser", () => {
            [
                {
                    name: "for its media type",
                    registered: ["text/turtle", "text/n3"],
                    contentType: "text/n3",
                    chosen: "text/n3",
                },
                {
                    name: "for a media type with parameters, which don't count",
                    registered: ["text/n3", "text/turtle"],
                    contentType: "text/turtle; profile=n3",
                    chosen: "text/turtle",
                },
                {
                    name: "for its media type in another case",
                    registered: ["text/n3", "text/turtle"],
                    contentType: "Text/Turtle",
                    chosen: "text/turtle",
                },
                {
                    name: "for an alias of its media type",
                    registered: ["text/n3", "text/turtle"],
                    contentType: "application/x-turtle",
                    chosen: "text/turtle",
                },
                {
                    name: "for any subtype if registered with *",
                    registered: ["image/*", "text/*"],
                    contentType: "text/x-custom",
                    chosen: "text/*",
                },
                {
                    name: "for its subtype if registered as a name without a slash",
                    registered: ["n3", "turtle"],
                    contentType: "text/turtle",
                    chosen: "turtle",
                },
                {
                    name: "for its structured syntax suffix if registered as a name without a slash",
                    registered: ["xml", "json"],
                    contentType: "application/ld+json",
                    chosen: "json",
                },
                {
                    name: "registered first if several match without one matching exactly",
                    registered: ["text/*", "turtle"],
                    contentType: "text/turtle",
                    chosen: "text/*",
                },
                {
                    name: "that matches exactly over one registered with * before it",
                    registered: ["text/*", "text/turtle"],
                    contentType: "text/turtle",
                    chosen: "text/turtle",
                },
                {
                    name: "that matches exactly over one registered before it whose subtype it contains",
                    registered: ["text/n3", "text/n3-custom"],
                    contentType: "text/n3-custom",
                    chosen: "text/n3-custom",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const transport = transportOf({ headers: { "content-type": testCase.contentType }, data: "" });
                    // each parser gives its own media type
                    const parsers = Object.fromEntries(testCase.registered.map((type) => [type, parserOf(type)]));
                    const loader = loaderWith(transport, parsers);

                    const result = await loadPromise(loader, SOURCE, GRAPH, {});

                    expect(result).toBe(testCase.chosen);
                    expect(parsers[testCase.chosen].parse).toHaveBeenCalledOnceWith(
                        "",
                        GRAPH,
                        { baseURI: SOURCE },
                        jasmine.any(Function),
                    );
                });
            });
        });

        it("... should read the Content-Type header in its canonical case", async () => {
            const transport = transportOf({ headers: { "Content-Type": "text/turtle" }, data: "" });
            const loader = loaderWith(transport, { "text/turtle": parserOf("parsed") });

            const result = await loadPromise(loader, SOURCE, GRAPH, {});

            expect(result).toBe("parsed");
        });

        // contentType: that of the response; mediaType: in the message
        describe("... should reject a media type without a parser", () => {
            [
                { name: "for another media type", contentType: "text/html; charset=utf-8", mediaType: "text/html" },
                {
                    name: "for one whose subtype contains that of a parser",
                    contentType: "application/sparql-results+json",
                    mediaType: "application/sparql-results+json",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const transport = transportOf({ headers: { "content-type": testCase.contentType }, data: "" });
                    const loader = loaderWith(transport);

                    const err = await rejection(loadPromise(loader, SOURCE, GRAPH, {}));

                    expect(err && err.message).toBe("Unknown media type : " + testCase.mediaType);
                });
            });
        });

        describe("... should reject a response without Content-Type", () => {
            [
                { name: "for other headers", response: { headers: { "content-length": "0" }, data: "" } },
                { name: "for no headers", response: { data: "" } },
                { name: "for no response", response: undefined },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const loader = loaderWith(transportOf(testCase.response));

                    const err = await rejection(loadPromise(loader, SOURCE, GRAPH, {}));

                    expect(err && err.message).toBe(
                        "Unknown media type: no Content-Type header for http://example/data",
                    );
                });
            });
        });

        it("... should pass on the error of the transport", async () => {
            const error = new Error("unreachable");
            const loader = loaderWith({ load: (uri, accept, callback) => callback(error) });

            const err = await rejection(loadPromise(loader, SOURCE, GRAPH, {}));

            expect(err).toBe(error);
        });

        it("... should reject any URI without a transport", async () => {
            const loader = loaderWith(null);

            const err = await rejection(loadPromise(loader, SOURCE, GRAPH, {}));

            expect(err && err.message).toBe(
                "No network transport to load http://example/data: set one with store.setNetworkTransport",
            );
        });

        describe("via a query", () => {
            it("... should add the triples of a Turtle document to the graph INTO GRAPH names", async () => {
                const engine = await createEngine();
                engine.rdfLoader.networkTransport = transportOf(turtleResponse());

                await execute(engine, "LOAD <http://example/data> INTO GRAPH <http://example/g>");

                const rows = await queryRows(engine, "SELECT * { GRAPH :g { ?s ?p ?o } }", ["s", "p", "o"]);

                expect(rows).toEqual(["s=s p=p o=o"]);
            });

            // contentType, data: the response for http://base.example/d/doc
            describe("... should resolve the relative IRIs of the document against its URI", () => {
                [
                    { name: "for Turtle", contentType: "text/turtle", data: "<#a> <b> <c> ." },
                    {
                        name: "for JSON-LD",
                        contentType: "application/ld+json",
                        data: '{ "@id": "#a", "http://base.example/d/b": { "@id": "c" } }',
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        engine.rdfLoader.networkTransport = transportOf({
                            headers: { "content-type": testCase.contentType },
                            data: testCase.data,
                        });

                        await execute(engine, "LOAD <http://base.example/d/doc>");

                        const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "p", "o"]);

                        expect(rows).toEqual([
                            "s=http://base.example/d/doc#a p=http://base.example/d/b o=http://base.example/d/c",
                        ]);
                    });
                });
            });
        });
    });

    describe("#loadFromFile()", () => {
        const TEXT = '<s> <p> "Mü" .';
        let dir, fileUrl;

        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdfstore-"));
            const file = path.join(dir, "data.ttl");
            fs.writeFileSync(file, TEXT);
            fileUrl = url.pathToFileURL(file).href;
        });

        afterEach(() => {
            fs.rmSync(dir, { recursive: true, force: true });
        });

        it("... should pass the text of the file, the graph and the file URL as base IRI to the parser", async () => {
            const quads = [];
            const parser = parserOf(quads);

            const result = await loadFromFilePromise(new RDFLoader(), parser, GRAPH, fileUrl, {});

            expect(result).toBe(quads);
            expect(parser.parse).toHaveBeenCalledOnceWith(TEXT, GRAPH, { baseURI: fileUrl }, jasmine.any(Function));
        });

        it("... should pass the options to the parser, their base IRI instead of the file URL", async () => {
            const parser = parserOf([]);
            const options = { baseURI: NS.ex, other: 1 };

            await loadFromFilePromise(new RDFLoader(), parser, GRAPH, fileUrl, options);

            expect(parser.parse).toHaveBeenCalledOnceWith(
                TEXT,
                GRAPH,
                { baseURI: NS.ex, other: 1 },
                jasmine.any(Function),
            );
        });

        it("... should pass on the error of a missing file", async () => {
            const missing = fileUrl + ".missing";

            const err = await rejection(loadFromFilePromise(new RDFLoader(), parserOf([]), GRAPH, missing, {}));

            expect(err && err.code).toBe("ENOENT");
        });

        it("... should pass on the error of an invalid file URL", async () => {
            const err = await rejection(loadFromFilePromise(new RDFLoader(), parserOf([]), GRAPH, SOURCE, {}));

            expect(err && err.code).toBe("ERR_INVALID_URL_SCHEME");
        });
    });

    describe("#registerParser()", () => {
        it("... should replace the parser of a media type registered again and keep its place", () => {
            const loader = new RDFLoader();
            const parser = parserOf([]);

            loader.registerParser("text/n3", parser);
            const accept = loader.precedences.join(",");

            expect(loader.parsers["text/n3"]).toBe(parser);
            expect(accept).toBe(DEFAULT_ACCEPT);
        });

        it("... should add the parser and put its media type last", () => {
            const loader = new RDFLoader();
            const parser = parserOf([]);

            loader.registerParser("text/x-custom", parser);

            expect(loader.parsers["text/x-custom"]).toBe(parser);
            expect(loader.precedences).toEqual([
                "text/turtle",
                "application/trig",
                "application/n-quads",
                "application/n-triples",
                "text/n3",
                "application/ld+json",
                "application/json",
                "text/x-custom",
            ]);
        });

        it("... should replace the parser of the media type", () => {
            const loader = new RDFLoader();
            const parser = parserOf([]);

            loader.registerParser("text/turtle", parser);

            expect(loader.parsers["text/turtle"]).toBe(parser);
        });
    });

    describe("#setAcceptHeaderPrecedence()", () => {
        it("... should replace the precedences", () => {
            const loader = new RDFLoader();

            loader.setAcceptHeaderPrecedence(["application/json", "text/n3"]);

            expect(loader.precedences).toEqual(["application/json", "text/n3"]);
        });
    });

    describe("#tryToParse()", () => {
        it("... should pass the input, the graph and the options to the parser and give its result", async () => {
            const quads = [];
            const parser = parserOf(quads);
            const options = { baseURI: NS.ex };

            const result = await tryToParsePromise(new RDFLoader(), parser, GRAPH, "the data", options);

            expect(result).toBe(quads);
            expect(parser.parse).toHaveBeenCalledOnceWith("the data", GRAPH, options, jasmine.any(Function));
        });

        // the parsers decode \u escapes inside their tokens; decoded beforehand, " would end the string
        describe("... should keep an escaped quote a quote", () => {
            [
                {
                    name: "for Turtle",
                    mediaType: "text/turtle",
                    input: '<http://example/s> <http://example/p> "say \\u0022hi\\u0022" .',
                    object: literal('say "hi"', NS.xsd + "string"),
                },
                {
                    name: "for JSON-LD",
                    mediaType: "application/ld+json",
                    input: '{ "@id": "http://example/s", "http://example/p": "say \\u0022hi\\u0022" }',
                    object: literal('say "hi"', NS.xsd + "string"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const loader = new RDFLoader();
                    const parser = loader.parsers[testCase.mediaType];

                    const quads = await tryToParsePromise(loader, parser, GRAPH, testCase.input, {});
                    const objects = quads.map((parsed) => parsed.object);

                    expect(objects).toEqual([testCase.object]);
                });
            });
        });

        it("... should pass on the error the parser calls back with", async () => {
            const error = new Error("broken data");
            const parser = { parse: (data, graph, options, callback) => callback(error) };

            const err = await rejection(tryToParsePromise(new RDFLoader(), parser, GRAPH, "", {}));

            expect(err).toBe(error);
        });

        it("... should pass on an error the parser throws", async () => {
            const error = new Error("broken data");
            const parser = { parse: jasmine.createSpy("parse").and.throwError(error) };

            const err = await rejection(tryToParsePromise(new RDFLoader(), parser, GRAPH, "", {}));

            expect(err).toBe(error);
        });

        it("... should pass on a thrown value that is no error as an error", async () => {
            const parser = {
                parse: () => {
                    // eslint-disable-next-line no-throw-literal -- the non-Error throw is what this spec checks
                    throw "broken data";
                },
            };

            const err = await rejection(tryToParsePromise(new RDFLoader(), parser, GRAPH, "", {}));

            expect(err).toEqual(new Error("broken data"));
        });

        it("... should call back once if the parser reports an error after its result", () => {
            const parser = {
                parse: (data, graph, options, callback) => {
                    callback(null, []);
                    callback(new Error("too late"));
                },
            };
            const callback = jasmine.createSpy("callback");

            new RDFLoader().tryToParse(parser, GRAPH, "", {}, callback);

            expect(callback).toHaveBeenCalledOnceWith(null, []);
        });

        it("... should throw an exception of the callback instead of reporting it to the callback", () => {
            const error = new Error("from the callback");
            const callback = jasmine.createSpy("callback").and.throwError(error);
            const call = () => new RDFLoader().tryToParse(parserOf([]), GRAPH, "", {}, callback);

            expect(call).toThrow(error);
            expect(callback).toHaveBeenCalledOnceWith(null, []);
        });
    });

    describe("#unregisterParser()", () => {
        it("... should remove the parser and its media type", () => {
            const loader = new RDFLoader();

            loader.unregisterParser("text/n3");

            const mediaTypes = Object.keys(loader.parsers);

            expect(mediaTypes).toEqual([
                "text/turtle",
                "application/trig",
                "application/n-quads",
                "application/n-triples",
                "application/ld+json",
                "application/json",
            ]);
            expect(loader.precedences).toEqual([
                "text/turtle",
                "application/trig",
                "application/n-quads",
                "application/n-triples",
                "application/ld+json",
                "application/json",
            ]);
        });
    });
});
