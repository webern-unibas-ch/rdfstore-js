const QueryFilters = require("../../src/query_filters/query_filters").QueryFilters;

const TermHelper = require("./term_helper");

const { NS } = TermHelper;

describe("TermHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(TermHelper).sort();

        expect(names).toEqual([
            "NS",
            "blank",
            "errorTerm",
            "iri",
            "literal",
            "parsedBlank",
            "parsedIri",
            "parsedLiteral",
            "quad",
            "unknownTerm",
            "variable",
            "variableExpression",
        ]);
    });

    describe("NS", () => {
        it("... should not be changeable", () => {
            const frozen = Object.isFrozen(NS);

            expect(frozen).toBe(true);
        });

        it("... should name its prefixes in alphabetical order", () => {
            const names = Object.keys(NS);
            const sorted = [...names].sort();

            expect(names).toEqual(sorted);
        });

        it("... should give http://example/ for ex, the ':' of the engine helpers", () => {
            const ex = NS.ex;

            expect(ex).toBe("http://example/");
        });

        it("... should give namespace IRIs that end in '/' or '#'", () => {
            const iris = Object.values(NS);

            iris.forEach((iri) => {
                expect(iri).toMatch(/^https?:\/\/.*[/#]$/);
            });
        });
    });

    describe("#blank()", () => {
        it("... should give a blank node term without an OID", () => {
            const term = TermHelper.blank("b1");

            expect(term).toEqual({ token: "blank", value: "b1" });
        });

        it("... should give a blank node term with the OID it is given", () => {
            const term = TermHelper.blank("b1", 7);

            expect(term).toEqual({ token: "blank", value: "b1", oid: 7 });
        });

        it("... should keep an OID of 0", () => {
            const term = TermHelper.blank("b1", 0);

            expect(term).toEqual({ token: "blank", value: "b1", oid: 0 });
        });
    });

    describe("#errorTerm()", () => {
        it("... should give the error value the engine computes", () => {
            const term = TermHelper.errorTerm();

            expect(term).toEqual(QueryFilters.ebvError());
        });
    });

    describe("#iri()", () => {
        it("... should give an IRI term", () => {
            const term = TermHelper.iri(NS.ex + "a");

            expect(term).toEqual({ token: "uri", value: NS.ex + "a" });
        });
    });

    describe("#literal()", () => {
        // args: the arguments of the call; expected: the term, with type and lang only where given
        [
            {
                name: "... should give a plain literal for a value alone",
                args: ["a"],
                expected: { token: "literal", value: "a" },
            },
            {
                name: "... should give a literal with the value null",
                args: [null],
                expected: { token: "literal", value: null },
            },
            {
                name: "... should give a typed literal",
                args: ["1", NS.xsd + "integer"],
                expected: { token: "literal", value: "1", type: NS.xsd + "integer" },
            },
            {
                name: "... should give a literal with a language tag",
                args: ["a", null, "en"],
                expected: { token: "literal", value: "a", lang: "en" },
            },
            {
                name: "... should give a literal with type and language tag",
                args: ["a", NS.ex + "t", "en"],
                expected: { token: "literal", value: "a", type: NS.ex + "t", lang: "en" },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const term = TermHelper.literal(...testCase.args);

                expect(term).toEqual(testCase.expected);
            });
        });

        describe("... should leave out a type and language tag", () => {
            [
                { name: "for undefined", empty: undefined },
                { name: "for null", empty: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const term = TermHelper.literal("a", testCase.empty, testCase.empty);

                    expect(term).toEqual({ token: "literal", value: "a" });
                });
            });
        });
    });

    describe("#parsedBlank()", () => {
        it("... should give a blank node as the document parsers give it", () => {
            const term = TermHelper.parsedBlank("_:b0");

            expect(term).toEqual({ blank: "_:b0" });
        });
    });

    describe("#parsedIri()", () => {
        it("... should give an IRI as the SPARQL parser gives it", () => {
            const term = TermHelper.parsedIri(NS.ex + "a");

            expect(term).toEqual({ token: "uri", value: "http://example/a", prefix: null, suffix: null });
        });
    });

    describe("#parsedLiteral()", () => {
        it("... should give a literal in the string form of a custom parser", () => {
            const term = TermHelper.parsedLiteral('"a"@en');

            expect(term).toEqual({ literal: '"a"@en' });
        });
    });

    describe("#quad()", () => {
        const s = TermHelper.iri(NS.ex + "s");
        const p = TermHelper.iri(NS.ex + "p");
        const o = TermHelper.literal("o");
        const g = TermHelper.iri(NS.ex + "g");

        it("... should give a quad in the graph it is given", () => {
            const result = TermHelper.quad(s, p, o, g);

            expect(result).toEqual({ subject: s, predicate: p, object: o, graph: g });
        });

        it("... should give a quad in the default graph (null) without a graph", () => {
            const result = TermHelper.quad(s, p, o);

            expect(result).toEqual({ subject: s, predicate: p, object: o, graph: null });
        });
    });

    describe("#unknownTerm()", () => {
        it("... should give a term of an unknown kind", () => {
            const term = TermHelper.unknownTerm();

            expect(term).toEqual({ token: "unknown" });
        });
    });

    describe("#variable()", () => {
        it("... should give a variable as the parser gives it", () => {
            const term = TermHelper.variable("x");

            expect(term).toEqual({ token: "var", value: "x" });
        });
    });

    describe("#variableExpression()", () => {
        it("... should give a variable in an expression as the parser gives it", () => {
            const term = TermHelper.variableExpression("x");

            expect(term).toEqual({
                token: "expression",
                expressionType: "atomic",
                primaryexpression: "var",
                value: { token: "var", value: "x" },
            });
        });
    });
});
