const fs = require("node:fs");
const path = require("node:path");

const RVN3Parser = require("../../src/rdf/rvn3_parser").RVN3Parser;

const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, NS, parsedBlank, parsedIri, parsedLiteral, quad } = require("../helpers/term_helper");

// a term in the rdf: namespace, e.g. rdf("first")
const rdf = (name) => parsedIri(NS.rdf + name);

const readData = (file) => fs.promises.readFile(path.resolve(__dirname, "..", "data", file), "utf8");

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
        const names = moduleNames(RVN3Parser);
        const parserNames = moduleNames(RVN3Parser.parser);

        expect(names).toEqual({ exported: ["parser"] });
        expect(parserNames).toEqual({ exported: ["async", "parse", "resetBlankNodeIds"] });
    });

    describe("#parse()", () => {
        // in the tables: data is the document, triples the expected result, options those of the parser (default {})
        describe("documents and graphs", () => {
            it("... should parse N3 data with a provided graph", async () => {
                const data = await readData("sp2b_10k.n3");

                const triples = await parsePromise(data, NS.ex + "g", {});
                const graphs = new Set(triples.map((parsed) => parsed.graph.value));

                expect(triples.length).toBe(43);
                expect([...graphs]).toEqual([NS.ex + "g"]);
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
                        args: [NS.ex + "g", {}],
                        graph: parsedIri(NS.ex + "g"),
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
                        const triples = await parsePromise("<a> <b> <c>.", ...testCase.args);

                        expect(triples).toEqual([quad(parsedIri("a"), parsedIri("b"), parsedIri("c"), testCase.graph)]);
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
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedIri("c"))],
                },
                {
                    name: "... should parse document triples",
                    data: "<#a> <#b> <#c>.",
                    triples: [quad(parsedIri(NS.ex + "doc#a"), parsedIri(NS.ex + "doc#b"), parsedIri(NS.ex + "doc#c"))],
                    options: { baseURI: NS.ex + "doc" },
                },
                {
                    name: "... should parse triples",
                    data: "<a> <b> <c>.\n<d> <e> <f>.\n<g> <h> <i>.",
                    triples: [
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("c")),
                        quad(parsedIri("d"), parsedIri("e"), parsedIri("f")),
                        quad(parsedIri("g"), parsedIri("h"), parsedIri("i")),
                    ],
                },
                {
                    name: "... should prefer baseURI to baseIRI",
                    data: "<a> <b> <c>.",
                    triples: [quad(parsedIri(NS.ex + "uri/a"), parsedIri(NS.ex + "uri/b"), parsedIri(NS.ex + "uri/c"))],
                    options: { baseURI: NS.ex + "uri/", baseIRI: NS.ex + "iri/" },
                },
                {
                    name: "... should give a variable of N3 as a URI",
                    data: "?x <b> <c>.",
                    triples: [quad(parsedIri("?x"), parsedIri("b"), parsedIri("c"))],
                    options: { format: "text/n3" },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, testCase.options ?? {});

                    expect(triples).toEqual(testCase.triples);
                });
            });

            it("... should reject a syntax error after a triple", async () => {
                const err = await rejection(parsePromise("<a> <b> <c>. bad", null, {}));

                expect(err).toEqual(jasmine.any(Error));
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
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"string"'))],
                },
                {
                    name: "... should parse numeric literals",
                    data: "<a> <b> 3.0.",
                    triples: [
                        quad(
                            parsedIri("a"),
                            parsedIri("b"),
                            parsedLiteral('"3.0"^^<http://www.w3.org/2001/XMLSchema#decimal>'),
                        ),
                    ],
                },
                {
                    name: "... should parse literals with language tags",
                    data: '<a> <b> "string"@en.',
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"string"@en'))],
                },
                {
                    name: "... should parse literals with normalised language tags",
                    data: '<a> <b> "string"@EN.',
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"string"@en'))],
                },
                {
                    name: "... should parse a literal with a URI type",
                    data: '<a> <b> "string"^^<type>.',
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"string"^^<type>'))],
                },
                {
                    name: "... should parse a literal with a QName type",
                    data: '@prefix x: <y#>. <a> <b> "string"^^x:z.',
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"string"^^<y#z>'))],
                },
                {
                    name: "... should parse triples with SPARQL prefixes",
                    data: "PREFIX : <#>\nPrEfIX a: <a#> :x a:a a:b.",
                    triples: [quad(parsedIri("#x"), parsedIri("a#a"), parsedIri("a#b"))],
                },
                {
                    name: "... should parse a literal typed as xsd:string without its type",
                    data: '<a> <b> "x"^^<http://www.w3.org/2001/XMLSchema#string>.',
                    triples: [quad(parsedIri("a"), parsedIri("b"), parsedLiteral('"x"'))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(testCase.triples);
                });
            });
        });

        describe("shared subjects and predicates", () => {
            [
                {
                    name: "... should parse statements with shared subjects",
                    data: "<a> <b> <c>;\n<d> <e>.",
                    triples: [
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("c")),
                        quad(parsedIri("a"), parsedIri("d"), parsedIri("e")),
                    ],
                },
                {
                    name: "... should parse statements with shared subjects and trailing statements",
                    data: "<a> <b> <c>;\n<d> <e>;\n.",
                    triples: [
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("c")),
                        quad(parsedIri("a"), parsedIri("d"), parsedIri("e")),
                    ],
                },
                {
                    name: "... should parse statements with shared subjects and multiple semicolons",
                    data: "<a> <b> <c>;;\n<d> <e>.",
                    triples: [
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("c")),
                        quad(parsedIri("a"), parsedIri("d"), parsedIri("e")),
                    ],
                },
                {
                    name: "... should parse statements with shared subjects and predicates",
                    data: "<a> <b> <c>, <d>.",
                    triples: [
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("c")),
                        quad(parsedIri("a"), parsedIri("b"), parsedIri("d")),
                    ],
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
                    triples: [quad(parsedBlank("_:0_a"), parsedIri("b"), parsedBlank("_:1_c"))],
                },
                {
                    name: "... should parse statements with empty blank nodes",
                    data: "[] <b> [].",
                    triples: [quad(parsedBlank("_:0"), parsedIri("b"), parsedBlank("_:1"))],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the subject",
                    data: "[<a> <b>] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                        quad(parsedBlank("_:0"), parsedIri("c"), parsedIri("d")),
                    ],
                },
                {
                    name: "... should parse statements with unnamed blank nodes in the object",
                    data: "<a> <b> [<c> <d>].",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("c"), parsedIri("d")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse statements with unnamed blank nodes with a string object",
                    data: '<a> <b> [<c> "x"].',
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("c"), parsedLiteral('"x"')),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a blank node with several statements",
                    data: "<a> <b> [ <u> <v>; <w> <z> ].",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("u"), parsedIri("v")),
                        quad(parsedBlank("_:0"), parsedIri("w"), parsedIri("z")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a blank node with several statements and a trailing semicolon",
                    data: "<a> <b> [ <u> <v>; <w> <z>; ].",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("u"), parsedIri("v")),
                        quad(parsedBlank("_:0"), parsedIri("w"), parsedIri("z")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with nested blank nodes as subject",
                    data: "[<a> [<x> <y>]] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("x"), parsedIri("y")),
                        quad(parsedBlank("_:1"), parsedIri("a"), parsedBlank("_:0")),
                        quad(parsedBlank("_:1"), parsedIri("c"), parsedIri("d")),
                    ],
                },
                {
                    name: "... should parse statements with nested blank nodes as object",
                    data: "<a> <b> [<c> [<d> <e>]].",
                    triples: [
                        quad(parsedBlank("_:0"), parsedIri("d"), parsedIri("e")),
                        quad(parsedBlank("_:1"), parsedIri("c"), parsedBlank("_:0")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:1")),
                    ],
                },
                {
                    name: "... should give the same blank node for the same name",
                    data: "_:x <a> _:y. _:y <a> _:x.",
                    triples: [
                        quad(parsedBlank("_:0_x"), parsedIri("a"), parsedBlank("_:1_y")),
                        quad(parsedBlank("_:1_y"), parsedIri("a"), parsedBlank("_:0_x")),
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

                        expect(triples).toEqual([quad(parsedIri("a"), parsedIri("b"), parsedBlank(testCase.label))]);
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

                        expect(triples).toEqual([quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0"))]);
                    });
                });
            });

            it("... should keep the underscore at the start of a name", async () => {
                const triples = await parsePromise("<a> <b> _:_node.", null, { blankNodePrefix: "" });

                expect(triples).toEqual([quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0__node"))]);
            });

            it("... should give another blank node for the same name in another document", async () => {
                await parsePromise("_:x <a> <b>.", null, {});

                const triples = await parsePromise("_:x <a> <b>.", null, {});

                expect(triples).toEqual([quad(parsedBlank("_:1_x"), parsedIri("a"), parsedIri("b"))]);
            });
        });

        describe("lists", () => {
            [
                {
                    name: "... should parse an empty list as subject",
                    data: "() <a> <b>.",
                    triples: [quad(rdf("nil"), parsedIri("a"), parsedIri("b"))],
                },
                {
                    name: "... should parse an empty list as object",
                    data: "<a> <b> ().",
                    triples: [quad(parsedIri("a"), parsedIri("b"), rdf("nil"))],
                },
                {
                    name: "... should parse a list with one element as object",
                    data: "<a> <b> (<x>).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a list with one element as subject",
                    data: "(<x>) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as subject",
                    data: "(<x> <y>) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), parsedIri("y")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list of several elements as object",
                    data: "<a> <b> (<x> <y>).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), parsedIri("y")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse blank node statements with a list of several elements as object",
                    data: '("y") <a> <b>.',
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedLiteral('"y"')),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a nested empty list",
                    data: "<a> <b> (<x> ()).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:1"), rdf("first"), rdf("nil")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse statements with a nested non-empty list",
                    data: "<a> <b> (<x> (<y>)).",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("x")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:1")),
                        quad(parsedBlank("_:2"), rdf("first"), parsedIri("y")),
                        quad(parsedBlank("_:1"), rdf("first"), parsedBlank("_:2")),
                        quad(parsedBlank("_:2"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:1"), rdf("rest"), rdf("nil")),
                        quad(parsedIri("a"), parsedIri("b"), parsedBlank("_:0")),
                    ],
                },
                {
                    name: "... should parse a statement with a list containing an empty node",
                    data: "([]) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedBlank("_:1")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing several empty nodes",
                    data: "([] [<x> <y>]) <a> <b>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedBlank("_:1")),
                        quad(parsedBlank("_:0"), rdf("rest"), parsedBlank("_:2")),
                        quad(parsedBlank("_:2"), rdf("first"), parsedBlank("_:3")),
                        quad(parsedBlank("_:3"), parsedIri("x"), parsedIri("y")),
                        quad(parsedBlank("_:2"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:0"), parsedIri("a"), parsedIri("b")),
                    ],
                },
                {
                    name: "... should parse statements with a list containing an empty node that contains a list",
                    data: "[<a> (<b>)] <c> <d>.",
                    triples: [
                        quad(parsedBlank("_:0"), rdf("first"), parsedIri("b")),
                        quad(parsedBlank("_:0"), rdf("rest"), rdf("nil")),
                        quad(parsedBlank("_:1"), parsedIri("a"), parsedBlank("_:0")),
                        quad(parsedBlank("_:1"), parsedIri("c"), parsedIri("d")),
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
        // without a prefix, N3.js gives the same name in two documents the same ID
        it("... should forget the earlier blank nodes and number new ones from 0", async () => {
            await parsePromise("_:x <a> _:y.", null, { blankNodePrefix: "" });

            RVN3Parser.parser.resetBlankNodeIds();

            const triples = await parsePromise("_:y <a> <b>.", null, { blankNodePrefix: "" });

            expect(triples).toEqual([quad(parsedBlank("_:0_y"), parsedIri("a"), parsedIri("b"))]);
        });
    });
});
