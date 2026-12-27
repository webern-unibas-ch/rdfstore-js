const { DataFactory } = require("n3");

const { RDFJSTerms } = require("../../src/rdf/rdfjs_terms");

const { moduleNames } = require("../helpers/module_helper");
const { thrown } = require("../helpers/promises_helper");
const { iri, literal, NS, parsedBlank, quad } = require("../helpers/term_helper");

const { blankNode, defaultGraph, literal: rdfjsLiteral, namedNode, quad: rdfjsQuad, variable } = DataFactory;

// the label of a blank node in these specs: its name after "_:L"
const blankLabel = (term) => "_:L" + term.value;

// an RDF 1.2 triple term
const tripleTerm = rdfjsQuad(namedNode(NS.ex + "a"), namedNode(NS.ex + "b"), namedNode(NS.ex + "c"));

describe("RDFJSTerms", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(RDFJSTerms);

        expect(names).toEqual({ exported: ["graph", "quad", "term"] });
    });

    describe("#graph()", () => {
        // term: the RDF/JS graph; graph: the graph of the load; expected: the graph of the quad
        [
            {
                name: "... should give the graph of the load for the default graph",
                term: defaultGraph(),
                graph: iri(NS.ex + "load"),
                expected: iri(NS.ex + "load"),
            },
            {
                name: "... should give null for the default graph without a graph of the load",
                term: defaultGraph(),
                graph: null,
                expected: null,
            },
            {
                name: "... should give the IRI of a named graph",
                term: namedNode(NS.ex + "g"),
                graph: iri(NS.ex + "load"),
                expected: iri(NS.ex + "g"),
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const graph = RDFJSTerms.graph(testCase.term, testCase.graph);

                expect(graph).toEqual(testCase.expected);
            });
        });

        // term: the RDF/JS graph; message: that of the error
        describe("... should throw", () => {
            [
                {
                    name: "for a graph named by a blank node",
                    term: blankNode("g"),
                    message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                },
                {
                    name: "for a graph named by another term",
                    term: variable("g"),
                    message: "Cannot load a graph named by a term of type Variable",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = thrown(() => RDFJSTerms.graph(testCase.term, null));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });
    });

    describe("#quad()", () => {
        it("... should give the quad with its terms, blank nodes labelled, in the graph of the load", () => {
            const rdfjs = rdfjsQuad(blankNode("s"), namedNode(NS.ex + "p"), rdfjsLiteral("1"), defaultGraph());

            const loaded = RDFJSTerms.quad(rdfjs, iri(NS.ex + "load"), blankLabel);

            expect(loaded).toEqual(
                quad(parsedBlank("_:Ls"), iri(NS.ex + "p"), literal("1", NS.xsd + "string"), iri(NS.ex + "load")),
            );
        });

        it("... should give the quad in its named graph", () => {
            const rdfjs = rdfjsQuad(
                namedNode(NS.ex + "s"),
                namedNode(NS.ex + "p"),
                namedNode(NS.ex + "o"),
                namedNode(NS.ex + "g"),
            );

            const loaded = RDFJSTerms.quad(rdfjs, iri(NS.ex + "load"), blankLabel);

            expect(loaded).toEqual(quad(iri(NS.ex + "s"), iri(NS.ex + "p"), iri(NS.ex + "o"), iri(NS.ex + "g")));
        });

        // rdfjs: the RDF/JS quad; message: that of the error
        describe("... should throw", () => {
            [
                {
                    name: "for a term the store has no form for",
                    rdfjs: rdfjsQuad(namedNode(NS.ex + "s"), namedNode(NS.ex + "p"), tripleTerm, defaultGraph()),
                    message: "Cannot load a triple term of RDF 1.2",
                },
                {
                    name: "for a graph named by a blank node",
                    rdfjs: rdfjsQuad(
                        namedNode(NS.ex + "s"),
                        namedNode(NS.ex + "p"),
                        namedNode(NS.ex + "o"),
                        blankNode("g"),
                    ),
                    message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = thrown(() => RDFJSTerms.quad(testCase.rdfjs, null, blankLabel));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });
    });

    describe("#term()", () => {
        // term: the RDF/JS term; expected: the term of this library
        [
            {
                name: "... should give the IRI of a named node",
                term: namedNode(NS.ex + "a"),
                expected: iri(NS.ex + "a"),
            },
            {
                name: "... should give a blank node with the label of blankLabel",
                term: blankNode("b"),
                expected: parsedBlank("_:Lb"),
            },
            {
                name: "... should give a literal with its datatype",
                term: rdfjsLiteral("1", namedNode(NS.xsd + "integer")),
                expected: literal("1", NS.xsd + "integer"),
            },
            {
                name: "... should give a literal with its language tag, without a datatype",
                term: rdfjsLiteral("x", "en"),
                expected: literal("x", null, "en"),
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const term = RDFJSTerms.term(testCase.term, blankLabel);

                expect(term).toEqual(testCase.expected);
            });
        });

        // term: the RDF/JS term; message: that of the error
        describe("... should throw", () => {
            [
                {
                    name: "for a literal with a base direction",
                    term: rdfjsLiteral("x", { language: "en", direction: "ltr" }),
                    message: "Cannot load a literal with a base direction: ltr",
                },
                {
                    name: "for a triple term",
                    term: tripleTerm,
                    message: "Cannot load a triple term of RDF 1.2",
                },
                {
                    name: "for a variable",
                    term: variable("x"),
                    message: "Cannot load the variable ?x",
                },
                {
                    name: "for a term of another type",
                    term: defaultGraph(),
                    message: "Cannot load a term of type DefaultGraph",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = thrown(() => RDFJSTerms.term(testCase.term, blankLabel));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });
    });
});
