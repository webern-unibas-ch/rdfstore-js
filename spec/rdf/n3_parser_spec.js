const fs = require("node:fs");
const path = require("node:path");

const { N3Parser } = require("../../src/rdf/n3_parser");

const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, literal, NS, parsedBlank, quad } = require("../helpers/term_helper");

// a term in the rdf: namespace, e.g. rdf("first")
const rdf = (name) => iri(NS.rdf + name);

const readData = (file) => fs.promises.readFile(path.resolve(__dirname, "..", "data", file), "utf8");

// the callback method of the parser for the media type as a promise: takes its arguments without the callback
const parsePromise = (mediaType, ...args) =>
    new Promise((resolve, reject) => {
        N3Parser.parsers[mediaType].parse(...args, settle(resolve, reject));
    });

describe("N3Parser", () => {
    // the labels of blank nodes are numbered across all documents
    beforeEach(() => {
        N3Parser.resetBlankNodeIds();
    });

    it("... should provide its functions", () => {
        const names = moduleNames(N3Parser);
        const mediaTypes = Object.keys(N3Parser.parsers);
        const parserNames = moduleNames(N3Parser.parsers["text/turtle"]);

        expect(names).toEqual({ exported: ["parsers", "resetBlankNodeIds"] });
        expect(mediaTypes).toEqual([
            "text/turtle",
            "application/trig",
            "application/n-quads",
            "application/n-triples",
            "text/n3",
        ]);
        expect(parserNames).toEqual({ exported: ["async", "parse"] });
    });

    describe("#parse()", () => {
        // in the tables: data is the document, triples the expected result, options those of the parser (default {})
        describe("documents and graphs", () => {
            it("... should parse N3 data with a provided graph", async () => {
                const data = await readData("sp2b_10k.n3");

                const triples = await parsePromise("text/turtle", data, NS.ex + "g", {});
                const graphs = new Set(triples.map((parsed) => parsed.graph.value));

                expect(triples.length).toBe(43);
                expect([...graphs]).toEqual([NS.ex + "g"]);
            });

            it("... should parse N3 data with comments", async () => {
                const data = await readData("with_comments.n3");

                const triples = await parsePromise("text/turtle", data, null, {});

                expect(triples.length).toBe(9);
            });

            // args: the arguments between the data and the callback; graph: that of the triple
            describe("... should put the triples into the graph", () => {
                [
                    {
                        name: "for an IRI",
                        args: [NS.ex + "g", {}],
                        graph: iri(NS.ex + "g"),
                    },
                    {
                        name: "for a term",
                        args: [iri(NS.ex + "g"), {}],
                        graph: iri(NS.ex + "g"),
                    },
                    { name: "for null", args: [null, {}], graph: null },
                    { name: "for options without a graph", args: [{}], graph: null },
                    { name: "for neither a graph nor options", args: [null, null], graph: null },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise("text/turtle", "<a> <b> <c>.", ...testCase.args);

                        expect(triples).toEqual([quad(iri("a"), iri("b"), iri("c"), testCase.graph)]);
                    });
                });
            });

            [
                {
                    name: "... should parse an empty string",
                    data: "",
                    triples: [],
                },
                {
                    name: "... should parse spaces",
                    data: " \t \n  ",
                    triples: [],
                },
                {
                    name: "... should parse a single triple",
                    data: "<a> <b> <c>.",
                    triples: [quad(iri("a"), iri("b"), iri("c"))],
                },
                {
                    name: "... should parse document triples",
                    data: "<#a> <#b> <#c>.",
                    triples: [quad(iri(NS.ex + "doc#a"), iri(NS.ex + "doc#b"), iri(NS.ex + "doc#c"))],
                    options: { baseURI: NS.ex + "doc" },
                },
                {
                    name: "... should parse triples",
                    data: "<a> <b> <c>.\n<d> <e> <f>.\n<g> <h> <i>.",
                    triples: [
                        quad(iri("a"), iri("b"), iri("c")),
                        quad(iri("d"), iri("e"), iri("f")),
                        quad(iri("g"), iri("h"), iri("i")),
                    ],
                },
                {
                    name: "... should prefer baseURI to baseIRI",
                    data: "<a> <b> <c>.",
                    triples: [quad(iri(NS.ex + "uri/a"), iri(NS.ex + "uri/b"), iri(NS.ex + "uri/c"))],
                    options: { baseURI: NS.ex + "uri/", baseIRI: NS.ex + "iri/" },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise("text/turtle", testCase.data, null, testCase.options ?? {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            it("... should leave the options of the caller as they are", async () => {
                const options = { baseURI: NS.ex + "uri/" };

                await parsePromise("text/turtle", "<a> <b> <c>.", null, options);

                expect(options).toEqual({ baseURI: NS.ex + "uri/" });
            });

            it("... should reject a syntax error after a triple", async () => {
                const err = await rejection(parsePromise("text/turtle", "<a> <b> <c>. bad", null, {}));

                expect(err).toEqual(jasmine.any(Error));
            });

            it("... should call back once for several syntax errors", async () => {
                const callback = jasmine.createSpy("callback");

                await new Promise((resolve) => {
                    callback.and.callFake(() => setImmediate(resolve));
                    N3Parser.parsers["text/turtle"].parse("bad worse . bad", null, {}, callback);
                });

                expect(callback).toHaveBeenCalledOnceWith(jasmine.any(Error));
            });
        });

        describe("literals and prefixes", () => {
            [
                {
                    name: "... should parse literals",
                    data: '<a> <b> "string".',
                    triples: [quad(iri("a"), iri("b"), literal("string", NS.xsd + "string"))],
                },
                {
                    name: "... should parse numeric literals",
                    data: "<a> <b> 3.0.",
                    triples: [quad(iri("a"), iri("b"), literal("3.0", NS.xsd + "decimal"))],
                },
                {
                    name: "... should parse literals with language tags",
                    data: '<a> <b> "string"@en.',
                    triples: [quad(iri("a"), iri("b"), literal("string", null, "en"))],
                },
                {
                    name: "... should parse literals with normalised language tags",
                    data: '<a> <b> "string"@EN.',
                    triples: [quad(iri("a"), iri("b"), literal("string", null, "en"))],
                },
                {
                    name: "... should parse a literal with a URI type",
                    data: '<a> <b> "string"^^<type>.',
                    triples: [quad(iri("a"), iri("b"), literal("string", "type"))],
                },
                {
                    name: "... should parse a literal with a QName type",
                    data: '@prefix x: <y#>. <a> <b> "string"^^x:z.',
                    triples: [quad(iri("a"), iri("b"), literal("string", "y#z"))],
                },
                {
                    name: "... should parse triples with SPARQL prefixes",
                    data: "PREFIX : <#>\nPrEfIX a: <a#> :x a:a a:b.",
                    triples: [quad(iri("#x"), iri("a#a"), iri("a#b"))],
                },
                {
                    name: "... should parse a literal typed as xsd:string with its type, as N3.js gives it (the lexicon key drops it)",
                    data: '<a> <b> "x"^^<http://www.w3.org/2001/XMLSchema#string>.',
                    triples: [quad(iri("a"), iri("b"), literal("x", NS.xsd + "string"))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise("text/turtle", testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });

        describe("shared subjects and predicates", () => {
            [
                {
                    name: "... should parse statements with shared subjects",
                    data: "<a> <b> <c>;\n<d> <e>.",
                    triples: [quad(iri("a"), iri("b"), iri("c")), quad(iri("a"), iri("d"), iri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and trailing statements",
                    data: "<a> <b> <c>;\n<d> <e>;\n.",
                    triples: [quad(iri("a"), iri("b"), iri("c")), quad(iri("a"), iri("d"), iri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and multiple semicolons",
                    data: "<a> <b> <c>;;\n<d> <e>.",
                    triples: [quad(iri("a"), iri("b"), iri("c")), quad(iri("a"), iri("d"), iri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and predicates",
                    data: "<a> <b> <c>, <d>.",
                    triples: [quad(iri("a"), iri("b"), iri("c")), quad(iri("a"), iri("b"), iri("d"))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise("text/turtle", testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });

        describe("blank nodes", () => {
            [
                {
                    name: "... should parse statements with named blank nodes",
                    data: "_:a <b> _:c.",
                    triples: [quad(parsedBlank("_:0_a"), iri("b"), parsedBlank("_:1_c"))],
                },
                {
                    name: "... should parse statements with empty blank nodes",
                    data: "[] <b> [].",
                    triples: [quad(parsedBlank("_:0"), iri("b"), parsedBlank("_:1"))],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the subject",
                    data: "[<a> <b>] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                        quad(parsedBlank("_:0"), iri("c"), iri("d")),
                    ],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the object",
                    data: "<a> <b> [<c> <d>].",
                    triples: [
                        quad(parsedBlank("_:0"), iri("c"), iri("d")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse statements with unnamed blank nodes with a string object",
                    data: '<a> <b> [<c> "x"].',
                    triples: [
                        quad(parsedBlank("_:0"), iri("c"), literal("x", NS.xsd + "string")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a blank node with several statements",
                    data: "<a> <b> [ <u> <v>; <w> <z> ].",
                    triples: [
                        quad(parsedBlank("_:0"), iri("u"), iri("v")),
                        quad(parsedBlank("_:0"), iri("w"), iri("z")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a blank node with several statements and a trailing semicolon",
                    data: "<a> <b> [ <u> <v>; <w> <z>; ].",
                    triples: [
                        quad(parsedBlank("_:0"), iri("u"), iri("v")),
                        quad(parsedBlank("_:0"), iri("w"), iri("z")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with nested blank nodes as subject",
                    data: "[<a> [<x> <y>]] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), iri("x"), iri("y")),
                        quad(parsedBlank("_:1"), iri("a"), parsedBlank("_:0")),
                        quad(parsedBlank("_:1"), iri("c"), iri("d")),
                    ],
                },
                {
                    name: "... should parse statements with nested blank nodes as object",
                    data: "<a> <b> [<c> [<d> <e>]].",
                    triples: [
                        quad(parsedBlank("_:0"), iri("d"), iri("e")),
                        quad(parsedBlank("_:1"), iri("c"), parsedBlank("_:0")),
                        quad(iri("a"), iri("b"), parsedBlank("_:1")),
                    ],
                },
                {
                    name: "... should give the same blank node for the same name",
                    data: "_:x <a> _:y. _:y <a> _:x.",
                    triples: [
                        quad(parsedBlank("_:0_x"), iri("a"), parsedBlank("_:1_y")),
                        quad(parsedBlank("_:1_y"), iri("a"), parsedBlank("_:0_x")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise("text/turtle", testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            // data: a triple whose object is the blank node; label: that of the object
            describe("... should label a blank node with a number and the end of its name", () => {
                [
                    { name: "for a name", data: "<a> <b> _:node.", label: "_:0_node" },
                    { name: "for a name with an underscore", data: "<a> <b> _:my_node.", label: "_:0_node" },
                    { name: "for a name ending with a number", data: "<a> <b> _:node1.", label: "_:0_node1" },
                    // the prefix N3.js adds to the name is kept
                    {
                        name: "for a name ending with an underscore",
                        data: "<a> <b> _:node_.",
                        label: jasmine.stringMatching(/^_:0_b\d+_node_$/),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise("text/turtle", testCase.data, null, {});

                        expect(triples).toEqual([quad(iri("a"), iri("b"), parsedBlank(testCase.label))]);
                    });
                });
            });

            // without a prefix, N3.js passes the names on as they are in the data
            describe("... should label a blank node named like a generated one with a number alone", () => {
                [
                    { name: "for b1", data: "<a> <b> _:b1." },
                    { name: "for n3-1", data: "<a> <b> _:n3-1." },
                    { name: "for 1", data: "<a> <b> _:1." },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise("text/turtle", testCase.data, null, { blankNodePrefix: "" });

                        expect(triples).toEqual([quad(iri("a"), iri("b"), parsedBlank("_:0"))]);
                    });
                });
            });

            it("... should keep the underscore at the start of a name", async () => {
                const triples = await parsePromise("text/turtle", "<a> <b> _:_node.", null, { blankNodePrefix: "" });

                expect(triples).toEqual([quad(iri("a"), iri("b"), parsedBlank("_:0__node"))]);
            });

            // without a prefix, N3.js gives the same name in two documents the same ID
            describe("... should give another blank node for the same name in another document", () => {
                [
                    { name: "with the prefix of N3.js", options: {} },
                    { name: "without a prefix", options: { blankNodePrefix: "" } },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        await parsePromise("text/turtle", "_:x <a> <b>.", null, testCase.options);

                        const triples = await parsePromise("text/turtle", "_:x <a> <b>.", null, testCase.options);

                        expect(triples).toEqual([quad(parsedBlank("_:1_x"), iri("a"), iri("b"))]);
                    });
                });
            });
        });

        describe("lists", () => {
            [
                {
                    name: "... should parse an empty list as subject",
                    data: "() <a> <b>.",
                    triples: [quad(rdf("nil"), iri("a"), iri("b"))],
                },
                {
                    name: "... should parse an empty list as object",
                    data: "<a> <b> ().",
                    triples: [quad(iri("a"), iri("b"), rdf("nil"))],
                },
                {
                    name: "... should parse a list with one element as object",
                    data: "<a> <b> (<x>).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a list with one element as subject",
                    data: "(<x>) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as subject",
                    data: "(<x> <y>) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), iri("y")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as object",
                    data: "<a> <b> (<x> <y>).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), iri("y")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse blank node statements with a list of several elements as object",
                    data: '("y") <a> <b>.',
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), literal("y", NS.xsd + "string")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a nested empty list",
                    data: "<a> <b> (<x> ()).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), rdf("nil")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse statements with a nested non-empty list",
                    data: "<a> <b> (<x> (<y>)).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:2"), rdf("first"), iri("y")),
                        quad(parsedBlank("_:1"), rdf("first"), parsedBlank("_:2")),
                        quad(parsedBlank("_:2"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(iri("a"), iri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with a list containing an empty node",
                    data: "([]) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedBlank("_:1")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing several empty nodes",
                    data: "([] [<x> <y>]) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedBlank("_:1")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:2")),
                        quad(parsedBlank("_:2"), rdf("first"), parsedBlank("_:3")),
                        quad(parsedBlank("_:3"), iri("x"), iri("y")),
                        quad(parsedBlank("_:2"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), iri("a"), iri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing an empty node that contains a list",
                    data: "[<a> (<b>)] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), iri("b")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:1"), iri("a"), parsedBlank("_:0")),
                        quad(parsedBlank("_:1"), iri("c"), iri("d")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise("text/turtle", testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });

        describe("formats", () => {
            // mediaType: that of the parser; data: the document; triples: the expected result, in the graph g of the load
            describe("... should put the triples of a named graph into its graph and the others into the graph of the load", () => {
                [
                    {
                        name: "for TriG",
                        mediaType: "application/trig",
                        data: "<http://example/s> <http://example/p> 1 . GRAPH <http://example/n> { <http://example/s> <http://example/p> 2 }",
                    },
                    {
                        name: "for N-Quads",
                        mediaType: "application/n-quads",
                        data: `<http://example/s> <http://example/p> "1"^^<http://www.w3.org/2001/XMLSchema#integer> .
<http://example/s> <http://example/p> "2"^^<http://www.w3.org/2001/XMLSchema#integer> <http://example/n> .`,
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise(testCase.mediaType, testCase.data, NS.ex + "g", {});

                        expect(triples).toEqual([
                            quad(
                                iri(NS.ex + "s"),
                                iri(NS.ex + "p"),
                                literal("1", NS.xsd + "integer"),
                                iri(NS.ex + "g"),
                            ),
                            quad(
                                iri(NS.ex + "s"),
                                iri(NS.ex + "p"),
                                literal("2", NS.xsd + "integer"),
                                iri(NS.ex + "n"),
                            ),
                        ]);
                    });
                });
            });

            it("... should parse N-Triples", async () => {
                const data = "<http://example/s> <http://example/p> <http://example/o> .";

                const triples = await parsePromise("application/n-triples", data, NS.ex + "g", {});

                expect(triples).toEqual([quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o"), iri(NS.ex + "g"))]);
            });

            it("... should give one blank node for a label in two graphs of a TriG document", async () => {
                const data =
                    "GRAPH <http://example/m> { _:x <http://example/p> 1 } GRAPH <http://example/n> { _:x <http://example/p> 2 }";

                const triples = await parsePromise("application/trig", data, null, {});
                const subjects = triples.map((parsed) => parsed.subject);

                expect(subjects).toEqual([parsedBlank("_:0_x"), parsedBlank("_:0_x")]);
            });

            // mediaType: that of the parser; data: a document in another format
            describe("... should pass on the syntax error of a document in another format", () => {
                [
                    {
                        name: "for TriG as Turtle",
                        mediaType: "text/turtle",
                        data: "GRAPH <http://example/n> { <http://example/s> <http://example/p> 1 }",
                    },
                    {
                        name: "for N-Quads as Turtle",
                        mediaType: "text/turtle",
                        data: "<http://example/s> <http://example/p> <http://example/o> <http://example/n> .",
                    },
                    {
                        name: "for TriG as N3",
                        mediaType: "text/n3",
                        data: "GRAPH <http://example/n> { <http://example/s> <http://example/p> 1 }",
                    },
                    {
                        name: "for TriG as N-Quads",
                        mediaType: "application/n-quads",
                        data: "GRAPH <http://example/n> { <http://example/s> <http://example/p> 1 }",
                    },
                    {
                        name: "for N-Quads as N-Triples",
                        mediaType: "application/n-triples",
                        data: "<http://example/s> <http://example/p> <http://example/o> <http://example/n> .",
                    },
                    {
                        name: "for Turtle as N-Triples",
                        mediaType: "application/n-triples",
                        data: "<http://example/s> <http://example/p> 1 .",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const err = await rejection(parsePromise(testCase.mediaType, testCase.data, null, {}));

                        expect(err).toEqual(jasmine.any(Error));
                    });
                });
            });

            it("... should read the format of the parser, not that of the options", async () => {
                const err = await rejection(
                    parsePromise("text/turtle", "?x <http://example/p> <http://example/o> .", null, {
                        format: "text/n3",
                    }),
                );

                expect(err).toEqual(jasmine.any(Error));
            });
        });

        describe("terms the store has no form for", () => {
            // mediaType: that of the parser; data: the document; message: that of the error
            describe("... should pass on the error", () => {
                [
                    {
                        name: "for a triple term in Turtle",
                        mediaType: "text/turtle",
                        data: "<http://example/s> <http://example/p> <<( <http://example/a> <http://example/b> <http://example/c> )>> .",
                        message: "Cannot load a triple term of RDF 1.2",
                    },
                    {
                        name: "for a reified triple in Turtle",
                        mediaType: "text/turtle",
                        data: "<< <http://example/a> <http://example/b> <http://example/c> >> <http://example/p> <http://example/o> .",
                        message: "Cannot load a triple term of RDF 1.2",
                    },
                    {
                        name: "for a triple term in N-Triples",
                        mediaType: "application/n-triples",
                        data: "<http://example/s> <http://example/p> <<( <http://example/a> <http://example/b> <http://example/c> )>> .",
                        message: "Cannot load a triple term of RDF 1.2",
                    },
                    {
                        name: "for a literal with a base direction",
                        mediaType: "text/turtle",
                        data: '<http://example/s> <http://example/p> "x"@en--ltr .',
                        message: "Cannot load a literal with a base direction: ltr",
                    },
                    {
                        name: "for a variable of N3",
                        mediaType: "text/n3",
                        data: "?x <http://example/p> <http://example/o> .",
                        message: "Cannot load the variable ?x",
                    },
                    {
                        name: "for a formula of N3",
                        mediaType: "text/n3",
                        data: "{ <http://example/a> <http://example/b> <http://example/c> } <http://example/p> <http://example/o> .",
                        message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                    },
                    {
                        name: "for a graph named by a blank node in TriG",
                        mediaType: "application/trig",
                        data: "GRAPH _:n { <http://example/s> <http://example/p> 1 }",
                        message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                    },
                    {
                        name: "for a graph named by a blank node in N-Quads",
                        mediaType: "application/n-quads",
                        data: "<http://example/s> <http://example/p> <http://example/o> _:n .",
                        message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const err = await rejection(parsePromise(testCase.mediaType, testCase.data, null, {}));

                        expect(err && err.message).toBe(testCase.message);
                    });
                });
            });

            it("... should call back once for several such terms", async () => {
                const callback = jasmine.createSpy("callback");
                const data = "?x <http://example/p> ?y . ?z <http://example/p> <http://example/o> .";

                await new Promise((resolve) => {
                    callback.and.callFake(() => setImmediate(resolve));
                    N3Parser.parsers["text/n3"].parse(data, null, {}, callback);
                });

                expect(callback).toHaveBeenCalledOnceWith(jasmine.any(Error));
            });
        });
    });

    describe("#resetBlankNodeIds()", () => {
        it("... should number the blank nodes of the next document from 0", async () => {
            await parsePromise("text/turtle", "_:x <a> _:y.", null, { blankNodePrefix: "" });

            N3Parser.resetBlankNodeIds();

            const triples = await parsePromise("text/turtle", "_:y <a> <b>.", null, { blankNodePrefix: "" });

            expect(triples).toEqual([quad(parsedBlank("_:0_y"), iri("a"), iri("b"))]);
        });
    });
});
