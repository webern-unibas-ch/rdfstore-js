const JSONLDParser = require("../src/jsonld_parser").JSONLDParser;

const { moduleNames } = require("./helpers/module_helper");
const { rejection, settle } = require("./helpers/promises_helper");
const { iri, NS, parsedBlank, parsedLiteral, quad } = require("./helpers/term_helper");

// the callback method as a promise: takes its arguments without the callback
const parsePromise = (...args) =>
    new Promise((resolve, reject) => {
        JSONLDParser.parser.parse(...args, settle(resolve, reject));
    });

describe("JSONLDParser", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(JSONLDParser);
        const parserNames = moduleNames(JSONLDParser.parser);

        expect(names).toEqual({ exported: ["parser"] });
        expect(parserNames).toEqual({ exported: ["async", "parse"] });
    });

    describe("#parse()", () => {
        // in the tables: data is the document, triples the expected result, in any order
        describe("documents and graphs", () => {
            [
                {
                    name: "... should parse an object",
                    data: { "@id": NS.ex + "s", [NS.ex + "p"]: { "@id": NS.ex + "o" } },
                    triples: [quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o"))],
                },
                {
                    name: "... should parse a string",
                    data: '{ "@id": "http://example/s", "http://example/p": { "@id": "http://example/o" } }',
                    triples: [quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o"))],
                },
                {
                    name: "... should parse an empty object",
                    data: {},
                    triples: [],
                },
                {
                    name: "... should parse an empty array",
                    data: [],
                    triples: [],
                },
                {
                    name: "... should parse an array of objects with their own contexts",
                    data: [
                        {
                            "@context": { [NS.ex + "realization"]: { "@type": "@id" } },
                            "@id": NS.ex + "work",
                            [NS.ex + "realization"]: [NS.ex + "book", NS.ex + "ebook"],
                            [NS.ex + "type"]: NS.ex + "Work",
                        },
                        {
                            "@context": { [NS.ex + "type"]: { "@type": "@id" } },
                            "@id": NS.ex + "book",
                            [NS.ex + "type"]: NS.ex + "Book",
                        },
                    ],
                    triples: [
                        quad(iri(NS.ex + "book"), iri(NS.ex + "type"), iri(NS.ex + "Book")),
                        quad(iri(NS.ex + "work"), iri(NS.ex + "realization"), iri(NS.ex + "book")),
                        quad(iri(NS.ex + "work"), iri(NS.ex + "realization"), iri(NS.ex + "ebook")),
                        quad(
                            iri(NS.ex + "work"),
                            iri(NS.ex + "type"),
                            parsedLiteral(`"${NS.ex}Work"^^<${NS.xsd}string>`),
                        ),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(jasmine.arrayWithExactContents(testCase.triples));
                });
            });

            it("... should put every triple into the given graph", async () => {
                const data = { "@id": NS.ex + "s", [NS.ex + "p"]: [{ "@id": NS.ex + "o1" }, { "@id": NS.ex + "o2" }] };

                const triples = await parsePromise(data, iri(NS.ex + "g"), {});

                expect(triples).toEqual(
                    jasmine.arrayWithExactContents([
                        quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o1"), iri(NS.ex + "g")),
                        quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o2"), iri(NS.ex + "g")),
                    ]),
                );
            });
        });

        describe("contexts", () => {
            [
                {
                    name: "... should expand prefixes and coerce only the values with a type",
                    data: {
                        "@context": {
                            foaf: NS.foaf,
                            "foaf:homepage": { "@type": "@id" },
                        },
                        "@id": NS.ex + "s",
                        "@type": "foaf:Person",
                        "foaf:homepage": NS.ex + "home",
                        "foaf:name": "Manu Sporny",
                    },
                    triples: [
                        quad(iri(NS.ex + "s"), iri(NS.rdf + "type"), iri(NS.foaf + "Person")),
                        quad(iri(NS.ex + "s"), iri(NS.foaf + "homepage"), iri(NS.ex + "home")),
                        quad(
                            iri(NS.ex + "s"),
                            iri(NS.foaf + "name"),
                            parsedLiteral(`"Manu Sporny"^^<${NS.xsd}string>`),
                        ),
                    ],
                },
                {
                    name: "... should apply a context placed after the properties",
                    data: {
                        "@id": NS.ex + "s",
                        "foaf:homepage": NS.ex + "home",
                        "@context": {
                            foaf: NS.foaf,
                            "foaf:homepage": { "@type": "@id" },
                        },
                    },
                    triples: [quad(iri(NS.ex + "s"), iri(NS.foaf + "homepage"), iri(NS.ex + "home"))],
                },
                {
                    name: "... should expand terms and coerce their values",
                    data: {
                        "@context": {
                            xsd: NS.xsd,
                            age: { "@id": NS.foaf + "age", "@type": "xsd:integer" },
                            homepage: { "@id": NS.foaf + "homepage", "@type": "@id" },
                            Person: NS.foaf + "Person",
                        },
                        "@id": NS.ex + "s",
                        "@type": "Person",
                        age: "41",
                        homepage: NS.ex + "home",
                    },
                    triples: [
                        quad(iri(NS.ex + "s"), iri(NS.rdf + "type"), iri(NS.foaf + "Person")),
                        quad(iri(NS.ex + "s"), iri(NS.foaf + "age"), parsedLiteral(`"41"^^<${NS.xsd}integer>`)),
                        quad(iri(NS.ex + "s"), iri(NS.foaf + "homepage"), iri(NS.ex + "home")),
                    ],
                },
                {
                    name: "... should coerce the values of a compact IRI without its prefix",
                    data: {
                        "@context": { "foaf:homepage": { "@type": "@id" } },
                        "@id": NS.ex + "s",
                        "foaf:homepage": NS.ex + "home",
                    },
                    triples: [quad(iri(NS.ex + "s"), iri("foaf:homepage"), iri(NS.ex + "home"))],
                },
                {
                    name: "... should keep compact IRIs without a context",
                    data: { "@id": NS.ex + "s", "@type": "foaf:Person", "foaf:homepage": NS.ex + "home" },
                    triples: [
                        quad(iri(NS.ex + "s"), iri(NS.rdf + "type"), iri("foaf:Person")),
                        quad(
                            iri(NS.ex + "s"),
                            iri("foaf:homepage"),
                            parsedLiteral(`"${NS.ex}home"^^<${NS.xsd}string>`),
                        ),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(jasmine.arrayWithExactContents(testCase.triples));
                });
            });
        });

        describe("blank nodes and lists", () => {
            [
                {
                    name: "... should label the blank node of an object without @id",
                    data: { [NS.ex + "p"]: { "@id": NS.ex + "o" } },
                    triples: [quad(parsedBlank("_:b0"), iri(NS.ex + "p"), iri(NS.ex + "o"))],
                },
                {
                    name: "... should relabel blank nodes and keep their references",
                    data: [
                        { "@id": "_:alice", [NS.foaf + "knows"]: { "@id": "_:bob" } },
                        { "@id": "_:bob", [NS.foaf + "knows"]: { "@id": "_:alice" } },
                    ],
                    triples: [
                        quad(parsedBlank("_:b0"), iri(NS.foaf + "knows"), parsedBlank("_:b1")),
                        quad(parsedBlank("_:b1"), iri(NS.foaf + "knows"), parsedBlank("_:b0")),
                    ],
                },
                {
                    name: "... should parse a list",
                    data: { "@id": NS.ex + "s", [NS.ex + "p"]: { "@list": [{ "@id": NS.ex + "o" }] } },
                    triples: [
                        quad(parsedBlank("_:b0"), iri(NS.rdf + "first"), iri(NS.ex + "o")),
                        quad(parsedBlank("_:b0"), iri(NS.rdf + "rest"), iri(NS.rdf + "nil")),
                        quad(iri(NS.ex + "s"), iri(NS.ex + "p"), parsedBlank("_:b0")),
                    ],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const triples = await parsePromise(testCase.data, null, {});

                    expect(triples).toEqual(jasmine.arrayWithExactContents(testCase.triples));
                });
            });
        });

        // value: that of the property in the document; lexical: the literal of the triple
        describe("... should give the literal", () => {
            [
                { name: "for a string", value: "v", lexical: `"v"^^<${NS.xsd}string>` },
                { name: "for an integer", value: 1, lexical: `"1"^^<${NS.xsd}integer>` },
                { name: "for a double", value: 1.5, lexical: `"1.5E0"^^<${NS.xsd}double>` },
                { name: "for a boolean", value: true, lexical: `"true"^^<${NS.xsd}boolean>` },
                {
                    name: "for a value with a datatype",
                    value: { "@value": "2010-05-29T14:17:39+02:00", "@type": NS.xsd + "dateTime" },
                    lexical: `"2010-05-29T14:17:39+02:00"^^<${NS.xsd}dateTime>`,
                },
                {
                    name: "for a value with a language",
                    value: { "@value": "花澄", "@language": "ja" },
                    lexical: '"花澄"@ja',
                },
                {
                    name: "for a string with quotes, unescaped",
                    value: 'say "hi"',
                    lexical: `"say "hi""^^<${NS.xsd}string>`,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const data = { "@id": NS.ex + "s", [NS.ex + "p"]: testCase.value };

                    const triples = await parsePromise(data, null, {});

                    expect(triples).toEqual([
                        quad(iri(NS.ex + "s"), iri(NS.ex + "p"), parsedLiteral(testCase.lexical)),
                    ]);
                });
            });
        });

        it("... should pass on the error of a string that is not JSON", async () => {
            const err = await rejection(parsePromise("{", null, {}));

            expect(err).toEqual(jasmine.any(SyntaxError));
        });

        it("... should pass on the error of an invalid context", async () => {
            const data = { "@context": 5, "@id": NS.ex + "s" };

            const err = await rejection(parsePromise(data, null, {}));

            expect(err && err.message).toContain("@context must be an object");
        });

        // args: what the callback gets for the document
        describe("... should leave an exception of the callback uncaught, not as a rejection", () => {
            [
                { name: "for the triples", data: {}, args: [null, []] },
                { name: "for an error", data: { "@context": 5 }, args: [jasmine.any(Error)] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const thrown = new Error("thrown by the callback");
                    const callback = jasmine.createSpy("callback").and.throwError(thrown);
                    // Node calls it for an uncaught exception only, Jasmine's spy also for a rejection
                    const monitor = jasmine.createSpy("monitor");
                    process.on("uncaughtExceptionMonitor", monitor);

                    try {
                        await jasmine.spyOnGlobalErrorsAsync(
                            (globalErrorSpy) =>
                                new Promise((resolve) => {
                                    globalErrorSpy.and.callFake(resolve);
                                    JSONLDParser.parser.parse(testCase.data, null, {}, callback);
                                }),
                        );
                    } finally {
                        process.off("uncaughtExceptionMonitor", monitor);
                    }

                    expect(callback).toHaveBeenCalledOnceWith(...testCase.args);
                    expect(monitor).toHaveBeenCalledOnceWith(thrown, "uncaughtException");
                });
            });
        });
    });
});
