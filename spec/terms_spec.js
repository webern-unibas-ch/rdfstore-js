const Terms = require("../src/terms");

const { createEngine, engineWith, queryResults, queryRows } = require("./helpers/engine_helper");
const { moduleNames } = require("./helpers/module_helper");
const { blank, errorTerm, iri, literal, NS, variable } = require("./helpers/term_helper");

describe("Terms", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(Terms);

        expect(names).toEqual({
            exported: ["hashTerm", "lexicalForm", "resultTerm", "solutionKey", "termKey", "xmlSchema"],
        });
    });

    describe("#hashTerm()", () => {
        describe("... should give the same key", () => {
            [
                { name: "for equal IRIs", term: iri(NS.ex + "a"), other: iri(NS.ex + "a") },
                { name: "for equal blank nodes", term: blank("_:1"), other: blank("_:1") },
                {
                    name: "for equal literals with a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    other: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a literal with and without null fields",
                    term: literal("a"),
                    other: { token: "literal", value: "a", lang: null, type: null },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.hashTerm(testCase.term);
                    const otherKey = Terms.hashTerm(testCase.other);

                    expect(key).not.toBe("");
                    expect(key).toBe(otherKey);
                });
            });
        });

        describe("... should give different keys", () => {
            [
                { name: "for different IRIs", term: iri(NS.ex + "a"), other: iri(NS.ex + "b") },
                { name: "for different blank nodes", term: blank("_:1"), other: blank("_:2") },
                { name: "for different literals", term: literal("a"), other: literal("b") },
                { name: "for an IRI and a blank node of the same value", term: iri("_:1"), other: blank("_:1") },
                { name: "for an IRI and a literal of the same value", term: iri("a"), other: literal("a") },
                { name: "for a blank node and a literal of the same value", term: blank("_:1"), other: literal("_:1") },
                {
                    name: "for a language tag and a value that ends with it",
                    term: literal("chat", null, "en"),
                    other: literal("chaten"),
                },
                {
                    name: "for a literal with and without a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    other: literal("1"),
                },
                {
                    name: "for a literal with and without a language tag",
                    term: literal("a", null, "en"),
                    other: literal("a"),
                },
                {
                    name: "for a datatype and a language tag of the same text",
                    term: literal("a", "en"),
                    other: literal("a", null, "en"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.hashTerm(testCase.term);
                    const otherKey = Terms.hashTerm(testCase.other);

                    expect(key).not.toBe(otherKey);
                });
            });
        });

        describe("... should give an empty key", () => {
            [
                { name: "for a variable", term: variable("a") },
                { name: "for null", term: null },
                { name: "for undefined", term: undefined },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.hashTerm(testCase.term);

                    expect(key).toBe("");
                });
            });
        });
    });

    describe("#lexicalForm()", () => {
        // type: the XSD type of the computed value
        describe("... should give the lexical form of a computed value", () => {
            [
                { name: "for a number", value: 2.5, type: "decimal", expected: "2.5" },
                { name: "for infinity, INF", value: Number.POSITIVE_INFINITY, type: "double", expected: "INF" },
                { name: "for minus infinity, -INF", value: Number.NEGATIVE_INFINITY, type: "double", expected: "-INF" },
                { name: "for NaN, NaN", value: Number.NaN, type: "double", expected: "NaN" },
                {
                    name: "for an integer from 1e21, with all digits",
                    value: 1e21,
                    type: "integer",
                    expected: "1000000000000000000000",
                },
                {
                    name: "for a decimal below 1e-6, with all digits",
                    value: 1.5e-7,
                    type: "decimal",
                    expected: "0.00000015",
                },
                {
                    name: "for a negative decimal below 1e-6, with all digits",
                    value: -1.5e-7,
                    type: "decimal",
                    expected: "-0.00000015",
                },
                {
                    name: "for a double from 1e21, in exponent notation",
                    value: 1e21,
                    type: "double",
                    expected: "1e+21",
                },
                {
                    name: "for a float below 1e-6, in exponent notation",
                    value: 1.5e-7,
                    type: "float",
                    expected: "1.5e-7",
                },
                { name: "for a string, the string", value: "1e-7", type: "decimal", expected: "1e-7" },
                { name: "for a boolean", value: true, type: "boolean", expected: "true" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Terms.lexicalForm(testCase.value, NS.xsd + testCase.type);

                    expect(result).toBe(testCase.expected);
                });
            });
        });

        describe("via a query", () => {
            // rows: the expected results, in order
            describe("... should read a computed number back (ComputedLiteralForms)", () => {
                const data = ":b :p 2 . :c :p 3";
                [
                    {
                        name: "for an infinity, as infinity",
                        query: 'SELECT ?s ?x ?y { ?s :p ?v BIND(?v / "0"^^xsd:double AS ?x) BIND(?x + 1 AS ?y) FILTER(?x > 1) } ORDER BY ?s',
                        variables: ["s", "x", "y"],
                        rows: ["s=b x=INF^^double y=INF^^double", "s=c x=INF^^double y=INF^^double"],
                    },
                    {
                        name: "for a large integer, with its digits",
                        query: "SELECT ?x ?y { :b :p ?v BIND(10000000000 * 10000000000 * 10 AS ?x) BIND(?x + ?v AS ?y) }",
                        variables: ["x", "y"],
                        rows: ["x=1000000000000000000000^^integer y=1000000000000000000000^^integer"],
                    },
                    {
                        name: "for a decimal below 1e-6, with all its digits",
                        query: "SELECT ?x ?y ?z { BIND(0.0000001 * 1 AS ?x) BIND(-0.00000015 * 1 AS ?y) BIND(0.000000000123456789 * 1 AS ?z) }",
                        variables: ["x", "y", "z"],
                        rows: ["x=0.0000001^^decimal y=-0.00000015^^decimal z=0.000000000123456789^^decimal"],
                    },
                    {
                        name: "for an infinity from an aggregate",
                        query: 'SELECT (SUM(?v) / "0"^^xsd:double AS ?a) { ?s :p ?v } HAVING (?a > 1)',
                        variables: ["a"],
                        rows: ["a=INF^^double"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#resultTerm()", () => {
        describe("... should return a term with a lexical form unchanged", () => {
            [
                { name: "for a stored literal", term: literal("2", NS.xsd + "integer") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for the error", term: errorTerm() },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Terms.resultTerm(testCase.term);

                    expect(result).toBe(testCase.term);
                });
            });
        });

        it("... should return null for null", () => {
            const result = Terms.resultTerm(null);

            expect(result).toBe(null);
        });

        describe("... should give a copy of a computed literal with its lexical form", () => {
            [
                { name: "for a number", term: literal(1e21, NS.xsd + "integer"), value: "1000000000000000000000" },
                { name: "for a boolean", term: literal(true, NS.xsd + "boolean"), value: "true" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const computed = testCase.term.value;

                    const result = Terms.resultTerm(testCase.term);

                    expect(result).toEqual(literal(testCase.value, testCase.term.type));
                    expect(testCase.term.value).toBe(computed);
                });
            });
        });

        describe("via a query", () => {
            it("... should bind a computed number with its lexical form", async () => {
                const engine = await engineWith(":a :p 2");

                const results = await queryResults(engine, "SELECT ?v { :a :p ?o BIND(?o * 2 AS ?v) }");

                expect(results[0].v).toEqual(literal("4", NS.xsd + "integer"));
            });

            describe("... should bind a computed term without null fields, like a stored one", () => {
                [
                    {
                        name: "for a simple literal",
                        query: 'SELECT ?v { BIND("lit" AS ?v) }',
                        expected: literal("lit"),
                    },
                    {
                        name: "for a language-tagged literal",
                        query: 'SELECT ?v { BIND("lit"@de AS ?v) }',
                        expected: literal("lit", null, "de"),
                    },
                    {
                        name: "for a number",
                        query: "SELECT ?v { BIND(1 AS ?v) }",
                        expected: literal("1", NS.xsd + "integer"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await queryResults(engine, testCase.query);

                        expect(results).toEqual([{ v: testCase.expected }]);
                    });
                });
            });
        });
    });

    describe("#solutionKey()", () => {
        // solution, other: two solutions with the same key
        describe("... should give the same key", () => {
            [
                {
                    name: "for the variables in another order",
                    solution: { x: 1, y: literal("a") },
                    other: { y: literal("a"), x: 1 },
                },
                { name: "for an unbound variable and an absent one", solution: { x: 1, y: null }, other: { x: 1 } },
                {
                    name: "for a computed number and its stored form",
                    solution: { x: literal(Number.POSITIVE_INFINITY, NS.xsd + "double") },
                    other: { x: literal("INF", NS.xsd + "double") },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.solutionKey(testCase.solution);
                    const otherKey = Terms.solutionKey(testCase.other);

                    expect(key).toBe(otherKey);
                });
            });
        });

        // solution, other: two solutions with different keys
        describe("... should give different keys", () => {
            [
                { name: "for the same value of different variables", solution: { x: 1 }, other: { y: 1 } },
                {
                    name: "for the same texts split differently between two variables",
                    solution: { x: literal("ab"), y: literal("c") },
                    other: { x: literal("a"), y: literal("bc") },
                },
                { name: "for an OID and a literal of its text", solution: { x: 1 }, other: { x: literal("1") } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.solutionKey(testCase.solution);
                    const otherKey = Terms.solutionKey(testCase.other);

                    expect(key).not.toBe(otherKey);
                });
            });
        });
    });

    describe("#termKey()", () => {
        it("... should give an OID its digits", () => {
            const key = Terms.termKey(5);

            expect(key).toBe("5");
        });

        // value, other: a computed value and the stored term with its lexical form
        describe("... should give a computed value the key of its stored form", () => {
            [
                {
                    name: "for infinity",
                    value: literal(Number.POSITIVE_INFINITY, NS.xsd + "double"),
                    other: literal("INF", NS.xsd + "double"),
                },
                {
                    name: "for an integer from 1e21",
                    value: literal(1e21, NS.xsd + "integer"),
                    other: literal("1000000000000000000000", NS.xsd + "integer"),
                },
                {
                    name: "for a decimal below 1e-6",
                    value: literal(1.5e-7, NS.xsd + "decimal"),
                    other: literal("0.00000015", NS.xsd + "decimal"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.termKey(testCase.value);
                    const otherKey = Terms.termKey(testCase.other);

                    expect(key).toBe(otherKey);
                });
            });
        });

        // value, other: two values with different keys
        describe("... should give different keys", () => {
            [
                { name: "for an OID and a literal of its text", value: 1, other: literal("1") },
                {
                    name: "for literals that differ only in their language tag",
                    value: literal("a", null, "en"),
                    other: literal("a", null, "de"),
                },
                {
                    name: "for literals that differ only in their datatype",
                    value: literal("1", NS.xsd + "integer"),
                    other: literal("1", NS.xsd + "decimal"),
                },
                { name: "for two values that are no terms", value: "a", other: "b" },
                { name: "for a value that is no term and an unbound one", value: variable("a"), other: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.termKey(testCase.value);
                    const otherKey = Terms.termKey(testCase.other);

                    expect(key).not.toBe(otherKey);
                });
            });
        });
    });
});
