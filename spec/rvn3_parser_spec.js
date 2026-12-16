const fs = require("node:fs");
const path = require("node:path");

const RVN3Parser = require("../src/rvn3_parser").RVN3Parser;

const { rejection, settle } = require("./helpers/promises_helper");
const { NS } = require("./helpers/term_helper");

// terms and triples in the shape the parser gives them (not that of the engine, as in term_helper)
const uri = (value) => ({ token: "uri", value: value, prefix: null, suffix: null });

// a term in the rdf: namespace, e.g. rdf("first")
const rdf = (name) => uri(NS.rdf + name);

const blank = (label) => ({ blank: label });

const literal = (lexical) => ({ literal: lexical });

const triple = (subject, predicate, object, graph = null) => ({
    subject: subject,
    predicate: predicate,
    object: object,
    graph: graph,
});

const readData = (file) => fs.promises.readFile(path.resolve(__dirname, "data", file), "utf8");

// the callback method as a promise: takes its arguments without the callback
const parsePromise = (...args) =>
    new Promise((resolve, reject) => {
        RVN3Parser.parser.parse(...args, settle(resolve, reject));
    });

describe("RVN3Parser", () => {
    // the labels of blank nodes are numbered across all documents
    beforeEach(() => {
        RVN3Parser.parser.resetBlankNodeIds();
    });

    it("... should provide its functions", () => {
        const exported = Object.keys(RVN3Parser);
        const names = Object.keys(RVN3Parser.parser).sort();

        expect(exported).toEqual(["parser"]);
        expect(names).toEqual(["async", "parse", "resetBlankNodeIds"]);
    });

    describe("#parse()", () => {
        // in the tables: data is the document, triples the expected result, options those of the parser (default {})
        describe("documents and graphs", () => {
            it("... should parse N3 data with a provided graph", async () => {
                const data = await readData("sp2b_10k.n3");

                const triples = await parsePromise(data, "http://test.com/graph1", {});
                const graphs = new Set(triples.map((parsed) => parsed.graph.value));

                expect(triples.length).toBe(43);
                expect([...graphs]).toEqual(["http://test.com/graph1"]);
            });

            it("... should parse N3 data with comments", async () => {
                const data = await readData("with_comments.n3");

                const triples = await parsePromise(data, null, {});

                expect(triples.length).toBe(9);
            });

            // args: the arguments between the data and the callback; graph: that of the triple
            describe("... should put the triples into the graph", () => {
                [
                    {
                        name: "for an IRI",
                        args: ["http://example/g", {}],
                        graph: { token: "uri", value: "http://example/g", prefix: null, suffix: null },
                    },
                    {
                        name: "for a term",
                        args: [{ token: "uri", value: "http://example/g" }, {}],
                        graph: { token: "uri", value: "http://example/g" },
                    },
                    { name: "for null", args: [null, {}], graph: null },
                    { name: "for options without a graph", args: [{}], graph: null },
                    { name: "for neither a graph nor options", args: [null, null], graph: null },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise("<a> <b> <c>.", ...testCase.args);

                        expect(triples).toEqual([triple(uri("a"), uri("b"), uri("c"), testCase.graph)]);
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
                    triples: [triple(uri("a"), uri("b"), uri("c"))],
                },
                {
                    name: "... should parse document triples",
                    data: "<#a> <#b> <#c>.",
                    triples: [
                        triple(
                            uri("http://test.com/something#a"),
                            uri("http://test.com/something#b"),
                            uri("http://test.com/something#c"),
                        ),
                    ],
                    options: { baseURI: "http://test.com/something" },
                },
                {
                    name: "... should parse triples",
                    data: "<a> <b> <c>.\n<d> <e> <f>.\n<g> <h> <i>.",
                    triples: [
                        triple(uri("a"), uri("b"), uri("c")),
                        triple(uri("d"), uri("e"), uri("f")),
                        triple(uri("g"), uri("h"), uri("i")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, testCase.options ?? {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            it("... should prefer baseURI to baseIRI", async () => {
                const options = { baseURI: "http://example/uri/", baseIRI: "http://example/iri/" };

                const triples = await parsePromise("<a> <b> <c>.", null, options);

                expect(triples).toEqual([
                    triple(uri("http://example/uri/a"), uri("http://example/uri/b"), uri("http://example/uri/c")),
                ]);
            });

            it("... should give a variable of N3 as a URI", async () => {
                const triples = await parsePromise("?x <b> <c>.", null, { format: "text/n3" });

                expect(triples).toEqual([triple(uri("?x"), uri("b"), uri("c"))]);
            });

            it("... should reject a syntax error after a triple", async () => {
                const err = await rejection(parsePromise("<a> <b> <c>. bad", null, {}));

                expect(err && err.message).toBe('Unexpected "bad" on line 1.');
            });

            it("... should call back once for several syntax errors", async () => {
                const callback = jasmine.createSpy("callback");

                await new Promise((resolve) => {
                    callback.and.callFake(() => setImmediate(resolve));
                    RVN3Parser.parser.parse("bad worse . bad", null, {}, callback);
                });

                expect(callback).toHaveBeenCalledOnceWith(jasmine.any(Error));
            });
        });

        describe("literals and prefixes", () => {
            [
                {
                    name: "... should parse literals",
                    data: '<a> <b> "string".',
                    triples: [triple(uri("a"), uri("b"), literal('"string"'))],
                },
                {
                    name: "... should parse numeric literals",
                    data: "<a> <b> 3.0.",
                    triples: [triple(uri("a"), uri("b"), literal('"3.0"^^<http://www.w3.org/2001/XMLSchema#decimal>'))],
                },
                {
                    name: "... should parse literals with language tags",
                    data: '<a> <b> "string"@en.',
                    triples: [triple(uri("a"), uri("b"), literal('"string"@en'))],
                },
                {
                    name: "... should parse literals with normalised language tags",
                    data: '<a> <b> "string"@EN.',
                    triples: [triple(uri("a"), uri("b"), literal('"string"@en'))],
                },
                {
                    name: "... should parse a literal with a URI type",
                    data: '<a> <b> "string"^^<type>.',
                    triples: [triple(uri("a"), uri("b"), literal('"string"^^<type>'))],
                },
                {
                    name: "... should parse a literal with a QName type",
                    data: '@prefix x: <y#>. <a> <b> "string"^^x:z.',
                    triples: [triple(uri("a"), uri("b"), literal('"string"^^<y#z>'))],
                },
                {
                    name: "... should parse triples with SPARQL prefixes",
                    data: "PREFIX : <#>\nPrEfIX a: <a#> :x a:a a:b.",
                    triples: [triple(uri("#x"), uri("a#a"), uri("a#b"))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            it("... should parse a literal typed as xsd:string without its type", async () => {
                const triples = await parsePromise('<a> <b> "x"^^<' + NS.xsd + "string>.", null, {});

                expect(triples).toEqual([triple(uri("a"), uri("b"), literal('"x"'))]);
            });
        });

        describe("shared subjects and predicates", () => {
            [
                {
                    name: "... should parse statements with shared subjects",
                    data: "<a> <b> <c>;\n<d> <e>.",
                    triples: [triple(uri("a"), uri("b"), uri("c")), triple(uri("a"), uri("d"), uri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and trailing statements",
                    data: "<a> <b> <c>;\n<d> <e>;\n.",
                    triples: [triple(uri("a"), uri("b"), uri("c")), triple(uri("a"), uri("d"), uri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and multiple semicolons",
                    data: "<a> <b> <c>;;\n<d> <e>.",
                    triples: [triple(uri("a"), uri("b"), uri("c")), triple(uri("a"), uri("d"), uri("e"))],
                },
                {
                    name: "... should parse statements with shared subjects and predicates",
                    data: "<a> <b> <c>, <d>.",
                    triples: [triple(uri("a"), uri("b"), uri("c")), triple(uri("a"), uri("b"), uri("d"))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });

        describe("blank nodes", () => {
            [
                {
                    name: "... should parse statements with named blank nodes",
                    data: "_:a <b> _:c.",
                    triples: [triple(blank("_:0_a"), uri("b"), blank("_:1_c"))],
                },
                {
                    name: "... should parse statements with empty blank nodes",
                    data: "[] <b> [].",
                    triples: [triple(blank("_:0"), uri("b"), blank("_:1"))],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the subject",
                    data: "[<a> <b>] <c> <d>.",
                    triples: [triple(blank("_:0"), uri("a"), uri("b")), triple(blank("_:0"), uri("c"), uri("d"))],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the object",
                    data: "<a> <b> [<c> <d>].",
                    triples: [triple(blank("_:0"), uri("c"), uri("d")), triple(uri("a"), uri("b"), blank("_:0"))],
                },
                {
                    name: "... should parse statements with unnamed blank nodes with a string object",
                    data: '<a> <b> [<c> "x"].',
                    triples: [triple(blank("_:0"), uri("c"), literal('"x"')), triple(uri("a"), uri("b"), blank("_:0"))],
                },
                {
                    name: "... should parse a blank node with several statements",
                    data: "<a> <b> [ <u> <v>; <w> <z> ].",
                    triples: [
                        triple(blank("_:0"), uri("u"), uri("v")),
                        triple(blank("_:0"), uri("w"), uri("z")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse a blank node with several statements and a trailing semicolon",
                    data: "<a> <b> [ <u> <v>; <w> <z>; ].",
                    triples: [
                        triple(blank("_:0"), uri("u"), uri("v")),
                        triple(blank("_:0"), uri("w"), uri("z")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with nested blank nodes as subject",
                    data: "[<a> [<x> <y>]] <c> <d>.",
                    triples: [
                        triple(blank("_:0"), uri("x"), uri("y")),
                        triple(blank("_:1"), uri("a"), blank("_:0")),
                        triple(blank("_:1"), uri("c"), uri("d")),
                    ],
                },
                {
                    name: "... should parse statements with nested blank nodes as object",
                    data: "<a> <b> [<c> [<d> <e>]].",
                    triples: [
                        triple(blank("_:0"), uri("d"), uri("e")),
                        triple(blank("_:1"), uri("c"), blank("_:0")),
                        triple(uri("a"), uri("b"), blank("_:1")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            // data: a triple whose object is the blank node; label: that of the object
            describe("... should label a blank node with a number and the end of its name", () => {
                [
                    { name: "for a name", data: "<a> <b> _:node.", label: "_:0_node" },
                    { name: "for a name with an underscore", data: "<a> <b> _:my_node.", label: "_:0_node" },
                    // the prefix N3.js adds to the name is kept
                    {
                        name: "for a name ending with an underscore",
                        data: "<a> <b> _:node_.",
                        label: jasmine.stringMatching(/^_:0_b\d+_node_$/),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const triples = await parsePromise(testCase.data, null, {});

                        expect(triples).toEqual([triple(uri("a"), uri("b"), blank(testCase.label))]);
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
                        const triples = await parsePromise(testCase.data, null, { blankNodePrefix: "" });

                        expect(triples).toEqual([triple(uri("a"), uri("b"), blank("_:0"))]);
                    });
                });
            });

            it("... should keep the underscore at the start of a name", async () => {
                const triples = await parsePromise("<a> <b> _:_node.", null, { blankNodePrefix: "" });

                expect(triples).toEqual([triple(uri("a"), uri("b"), blank("_:0__node"))]);
            });

            it("... should give the same blank node for the same name", async () => {
                const triples = await parsePromise("_:x <a> _:y. _:y <a> _:x.", null, {});

                expect(triples).toEqual([
                    triple(blank("_:0_x"), uri("a"), blank("_:1_y")),
                    triple(blank("_:1_y"), uri("a"), blank("_:0_x")),
                ]);
            });

            it("... should give another blank node for the same name in another document", async () => {
                await parsePromise("_:x <a> <b>.", null, {});

                const triples = await parsePromise("_:x <a> <b>.", null, {});

                expect(triples).toEqual([triple(blank("_:1_x"), uri("a"), uri("b"))]);
            });
        });

        describe("lists", () => {
            [
                {
                    name: "... should parse an empty list as subject",
                    data: "() <a> <b>.",
                    triples: [triple(rdf("nil"), uri("a"), uri("b"))],
                },
                {
                    name: "... should parse an empty list as object",
                    data: "<a> <b> ().",
                    triples: [triple(uri("a"), uri("b"), rdf("nil"))],
                },
                {
                    name: "... should parse a list with one element as object",
                    data: "<a> <b> (<x>).",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), rdf("nil")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse a list with one element as subject",
                    data: "(<x>) <a> <b>.",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), rdf("nil")),
                        triple(blank("_:0"), uri("a"), uri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as subject",
                    data: "(<x> <y>) <a> <b>.",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), blank("_:1")),
                        triple(blank("_:1"), rdf("first"), uri("y")),
                        triple(blank("_:1"), rdf("rest"), rdf("nil")),
                        triple(blank("_:0"), uri("a"), uri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as object",
                    data: "<a> <b> (<x> <y>).",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), blank("_:1")),
                        triple(blank("_:1"), rdf("first"), uri("y")),
                        triple(blank("_:1"), rdf("rest"), rdf("nil")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse blank node statements with a list of several elements as object",
                    data: '("y") <a> <b>.',
                    triples: [
                        triple(blank("_:0"), rdf("first"), literal('"y"')),
                        triple(blank("_:0"), rdf("rest"), rdf("nil")),
                        triple(blank("_:0"), uri("a"), uri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a nested empty list",
                    data: "<a> <b> (<x> ()).",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), blank("_:1")),
                        triple(blank("_:1"), rdf("first"), rdf("nil")),
                        triple(blank("_:1"), rdf("rest"), rdf("nil")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse statements with a nested non-empty list",
                    data: "<a> <b> (<x> (<y>)).",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("x")),
                        triple(blank("_:0"), rdf("rest"), blank("_:1")),
                        triple(blank("_:2"), rdf("first"), uri("y")),
                        triple(blank("_:1"), rdf("first"), blank("_:2")),
                        triple(blank("_:2"), rdf("rest"), rdf("nil")),
                        triple(blank("_:1"), rdf("rest"), rdf("nil")),
                        triple(uri("a"), uri("b"), blank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with a list containing an empty node",
                    data: "([]) <a> <b>.",
                    triples: [
                        triple(blank("_:0"), rdf("first"), blank("_:1")),
                        triple(blank("_:0"), rdf("rest"), rdf("nil")),
                        triple(blank("_:0"), uri("a"), uri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing several empty nodes",
                    data: "([] [<x> <y>]) <a> <b>.",
                    triples: [
                        triple(blank("_:0"), rdf("first"), blank("_:1")),
                        triple(blank("_:0"), rdf("rest"), blank("_:2")),
                        triple(blank("_:2"), rdf("first"), blank("_:3")),
                        triple(blank("_:3"), uri("x"), uri("y")),
                        triple(blank("_:2"), rdf("rest"), rdf("nil")),
                        triple(blank("_:0"), uri("a"), uri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing an empty node that contains a list",
                    data: "[<a> (<b>)] <c> <d>.",
                    triples: [
                        triple(blank("_:0"), rdf("first"), uri("b")),
                        triple(blank("_:0"), rdf("rest"), rdf("nil")),
                        triple(blank("_:1"), uri("a"), blank("_:0")),
                        triple(blank("_:1"), uri("c"), uri("d")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });
    });

    describe("#resetBlankNodeIds()", () => {
        it("... should start the numbers of the blank nodes at 0 again", async () => {
            await parsePromise("[] <a> [].", null, {});

            RVN3Parser.parser.resetBlankNodeIds();

            const triples = await parsePromise("[] <a> <b>.", null, {});

            expect(triples).toEqual([triple(blank("_:0"), uri("a"), uri("b"))]);
        });

        // without a prefix, N3.js gives the same name in two documents the same ID
        it("... should forget the blank nodes of earlier documents", async () => {
            await parsePromise("_:x <a> _:y.", null, { blankNodePrefix: "" });

            RVN3Parser.parser.resetBlankNodeIds();

            const triples = await parsePromise("_:y <a> <b>.", null, { blankNodePrefix: "" });

            expect(triples).toEqual([triple(blank("_:0_y"), uri("a"), uri("b"))]);
        });
    });
});
