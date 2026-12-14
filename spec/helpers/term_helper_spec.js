const QueryFilters = require("../../src/query_filters").QueryFilters;
const TermHelper = require("./term_helper");

describe("TermHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(TermHelper).sort();

        expect(names).toEqual(["NS", "blank", "errorTerm", "iri", "literal", "quad", "unknownTerm", "variable"]);
    });

    describe("NS", () => {
        it("... should not be changeable", () => {
            const frozen = Object.isFrozen(TermHelper.NS);

            expect(frozen).toBe(true);
        });

        it("... should name its prefixes in alphabetical order", () => {
            const names = Object.keys(TermHelper.NS);
            const sorted = [...names].sort();

            expect(names).toEqual(sorted);
        });

        it("... should give http://example/ for ex, the ':' of the engine helpers", () => {
            const ex = TermHelper.NS.ex;

            expect(ex).toBe("http://example/");
        });

        it("... should give namespace IRIs that end in '/' or '#'", () => {
            const iris = Object.values(TermHelper.NS);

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
            const term = TermHelper.iri("http://example/a");

            expect(term).toEqual({ token: "uri", value: "http://example/a" });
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
                args: ["1", "http://www.w3.org/2001/XMLSchema#integer"],
                expected: { token: "literal", value: "1", type: "http://www.w3.org/2001/XMLSchema#integer" },
            },
            {
                name: "... should give a literal with a language tag",
                args: ["a", null, "en"],
                expected: { token: "literal", value: "a", lang: "en" },
            },
            {
                name: "... should give a literal with type and language tag",
                args: ["a", "http://example/t", "en"],
                expected: { token: "literal", value: "a", type: "http://example/t", lang: "en" },
            },
            {
                name: "... should leave out a type and language tag given as undefined",
                args: ["a", undefined, undefined],
                expected: { token: "literal", value: "a" },
            },
            {
                name: "... should leave out a type and language tag given as null",
                args: ["a", null, null],
                expected: { token: "literal", value: "a" },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const term = TermHelper.literal(...testCase.args);
                const keys = Object.keys(term);
                const expectedKeys = Object.keys(testCase.expected);

                expect(term).toEqual(testCase.expected);
                expect(keys).toEqual(expectedKeys);
            });
        });
    });

    describe("#quad()", () => {
        const s = TermHelper.iri("http://example/s");
        const p = TermHelper.iri("http://example/p");
        const o = TermHelper.literal("o");
        const g = TermHelper.iri("http://example/g");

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
});
