const Terms = require("../src/terms");

const { createEngine, engineWith, queryResults, queryRows } = require("./helpers/engine_helper");
const { moduleNames } = require("./helpers/module_helper");
const { blank, errorTerm, iri, literal, NS, variable } = require("./helpers/term_helper");

describe("Terms", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(Terms);

        expect(names).toEqual({
            exported: [
                "blank",
                "canonicalLiteral",
                "canonicalLiteralFromKey",
                "canonicalLiteralKey",
                "compactTerm",
                "hashTerm",
                "iri",
                "lexicalForm",
                "literal",
                "literalFromString",
                "outputTerm",
                "resultTerm",
                "solutionKey",
                "storeBlankOid",
                "termKey",
                "termProblem",
                "variable",
                "xmlSchema",
            ],
        });
    });

    describe("#blank()", () => {
        // oid: the argument after the label
        describe("... should give a blank node term with its label", () => {
            [
                { name: "without an OID", oid: undefined, expected: blank("_:b1") },
                { name: "for a null OID, without it", oid: null, expected: blank("_:b1") },
                { name: "with an OID given", oid: 5, expected: blank("_:b1", 5) },
                { name: "with the OID -1 of a blank node not in the store", oid: -1, expected: blank("_:b1", -1) },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const term = Terms.blank("_:b1", testCase.oid);

                    expect(term).toEqual(testCase.expected);
                });
            });
        });
    });

    describe("#canonicalLiteral()", () => {
        // term: a literal; canonical: the form of its RDF 1.1 term
        describe("... should give the canonical form of a literal", () => {
            [
                { name: "without xsd:string", term: literal("a", NS.xsd + "string"), canonical: literal("a") },
                {
                    name: "with the language tag in lower case",
                    term: literal("a", null, "EN-us"),
                    canonical: literal("a", null, "en-us"),
                },
                {
                    name: "with a language tag and no datatype beside it",
                    term: literal("a", NS.xsd + "string", "en"),
                    canonical: literal("a", null, "en"),
                },
                {
                    name: "with a hexBinary value in lower case",
                    term: literal("AB", NS.xsd + "hexBinary"),
                    canonical: literal("ab", NS.xsd + "hexBinary"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const before = { ...testCase.term };

                    const canonical = Terms.canonicalLiteral(testCase.term);

                    expect(canonical).toEqual(testCase.canonical);
                    expect(testCase.term).toEqual(before);
                });
            });
        });

        describe("... should return a literal in its canonical form", () => {
            [
                { name: "for a simple literal", term: literal("a") },
                { name: "for a language tag in lower case", term: literal("a", null, "en") },
                { name: "for a datatype", term: literal("A", NS.xsd + "integer") },
                {
                    name: "for a literal with null fields",
                    term: { token: "literal", value: "a", lang: null, type: null },
                },
                { name: "for a computed number", term: literal(1, NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const canonical = Terms.canonicalLiteral(testCase.term);

                    expect(canonical).toBe(testCase.term);
                });
            });
        });
    });

    describe("#canonicalLiteralFromKey()", () => {
        // term: the literal whose key is read back; read: its canonical form, read back
        describe("... should read back the canonical form of a literal from its key", () => {
            [
                { name: "for a simple literal", term: literal("a b"), read: literal("a b") },
                { name: "for an empty literal", term: literal(""), read: literal("") },
                { name: "for a language tag", term: literal("a", null, "en"), read: literal("a", null, "en") },
                {
                    name: "for a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    read: literal("1", NS.xsd + "integer"),
                },
                { name: "for a quote in the value", term: literal('a"@en'), read: literal('a"@en') },
                {
                    name: "for a quote in the language tag",
                    term: literal("x", null, 'en y"'),
                    read: literal("x", null, 'en y"'),
                },
                {
                    name: "for a quote in the datatype",
                    term: literal("v", 'http://example/a"^^<http://example/b'),
                    read: literal("v", 'http://example/a"^^<http://example/b'),
                },
                {
                    name: "for xsd:string, as a simple literal",
                    term: literal("a", NS.xsd + "string"),
                    read: literal("a"),
                },
                {
                    name: "for a computed number, with its value as a string",
                    term: literal(1, NS.xsd + "integer"),
                    read: literal("1", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.canonicalLiteralKey(testCase.term);

                    const read = Terms.canonicalLiteralFromKey(key);

                    expect(read).toEqual(testCase.read);
                });
            });
        });
    });

    describe("#canonicalLiteralKey()", () => {
        // term: a literal; key: value, datatype and language tag of its canonical form
        describe("... should give value, datatype and language tag apart", () => {
            [
                { name: "for a simple literal", term: literal("A"), key: '["A",null,null]' },
                {
                    name: "for a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    key: '["1","' + NS.xsd + 'integer",null]',
                },
                {
                    name: "for a language tag, in lower case",
                    term: literal("A", null, "EN-us"),
                    key: '["A",null,"en-us"]',
                },
                { name: "for xsd:string, without it", term: literal("AB", NS.xsd + "string"), key: '["AB",null,null]' },
                {
                    name: "for a language tag beside a datatype, without the datatype",
                    term: literal("A", NS.xsd + "string", "en"),
                    key: '["A",null,"en"]',
                },
                {
                    name: "for a hexBinary value, in lower case",
                    term: literal("AB", NS.xsd + "hexBinary"),
                    key: '["ab","' + NS.xsd + 'hexBinary",null]',
                },
                {
                    name: "for a computed number, as its string",
                    term: literal(1, NS.xsd + "integer"),
                    key: '["1","' + NS.xsd + 'integer",null]',
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.canonicalLiteralKey(testCase.term);

                    expect(key).toBe(testCase.key);
                });
            });
        });

        // term and other: literals that are different RDF terms
        describe("... should give different literals different keys", () => {
            [
                {
                    name: "for a quote in the language tag and the value",
                    term: literal("x", null, 'en y"'),
                    other: literal('x"@en y'),
                },
                {
                    name: "for a quote in the datatype and the value",
                    term: literal("v", 'http://example/a"^^<http://example/b'),
                    other: literal('v"^^<http://example/a', NS.ex + "b"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Terms.canonicalLiteralKey(testCase.term);
                    const otherKey = Terms.canonicalLiteralKey(testCase.other);

                    expect(key).not.toBe(otherKey);
                });
            });
        });
    });

    describe("#compactTerm()", () => {
        // term: with null or undefined fields, as the parser and computed terms have them
        describe("... should copy a term without its null and undefined fields", () => {
            [
                {
                    name: "for a plain literal",
                    term: { token: "literal", value: "x", lang: null, type: null },
                    result: literal("x"),
                },
                {
                    name: "for a literal with a language",
                    term: { token: "literal", value: "x", lang: "de", type: null },
                    result: literal("x", null, "de"),
                },
                {
                    name: "for a literal with a datatype",
                    term: { token: "literal", value: "1", lang: null, type: NS.xsd + "integer" },
                    result: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a literal with an undefined language",
                    term: { token: "literal", value: "x", lang: undefined },
                    result: literal("x"),
                },
                {
                    name: "for a literal with a null value, which stays",
                    term: { token: "literal", value: null, lang: null, type: NS.xsd + "integer" },
                    result: literal(null, NS.xsd + "integer"),
                },
                {
                    name: "for an IRI",
                    term: { token: "uri", value: NS.ex + "a", prefix: null, suffix: null },
                    result: iri(NS.ex + "a"),
                },
                {
                    name: "for a blank node",
                    term: { token: "blank", value: "_:b1", label: null },
                    result: blank("_:b1"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const before = { ...testCase.term };

                    const result = Terms.compactTerm(testCase.term);

                    expect(result).toEqual(testCase.result);
                    expect(testCase.term).toEqual(before);
                });
            });
        });

        describe("... should return the same value", () => {
            [
                { name: "for a plain literal", term: literal("x") },
                { name: "for the error literal with its null value", term: errorTerm() },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for a blank node", term: blank("_:b1") },
                { name: "for another token with a null field", term: { token: "var", value: "a", lang: null } },
                { name: "for null", term: null },
                { name: "for undefined", term: undefined },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Terms.compactTerm(testCase.term);

                    expect(result).toBe(testCase.term);
                });
            });
        });

        describe("via a query", () => {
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

    describe("#hashTerm()", () => {
        describe("... should give the same key", () => {
            [
                {
                    name: "for a simple literal and its xsd:string form",
                    term: literal("a"),
                    other: literal("a", NS.xsd + "string"),
                },
                {
                    name: "for language tags in different case",
                    term: literal("a", null, "en"),
                    other: literal("a", null, "EN"),
                },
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

    describe("#iri()", () => {
        it("... should give an IRI term", () => {
            const term = Terms.iri(NS.ex + "a");

            expect(term).toEqual(iri(NS.ex + "a"));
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
                        query: 'SELECT (SUM(?v) / "0"^^xsd:double AS ?a) { ?s :p ?v } HAVING (SUM(?v) / "0"^^xsd:double > 1)',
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

    describe("#literal()", () => {
        // type, lang: the arguments after the value
        describe("... should give a literal term with the fields given", () => {
            [
                { name: "for a plain literal", value: "a", type: undefined, lang: undefined, expected: literal("a") },
                {
                    name: "for a datatype",
                    value: "1",
                    type: NS.xsd + "integer",
                    lang: undefined,
                    expected: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a language tag",
                    value: "a",
                    type: null,
                    lang: "en",
                    expected: literal("a", null, "en"),
                },
                {
                    name: "for a null datatype and language tag, without them",
                    value: "a",
                    type: null,
                    lang: null,
                    expected: literal("a"),
                },
                {
                    name: "for a computed number, as it is",
                    value: 2.5,
                    type: NS.xsd + "decimal",
                    lang: undefined,
                    expected: literal(2.5, NS.xsd + "decimal"),
                },
                {
                    name: "for the error literal, with its null value",
                    value: null,
                    type: "https://github.com/antoniogarrote/js-tools/types#error",
                    lang: undefined,
                    expected: errorTerm(),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const term = Terms.literal(testCase.value, testCase.type, testCase.lang);

                    expect(term).toEqual(testCase.expected);
                });
            });
        });
    });

    describe("#literalFromString()", () => {
        // literal: the string form a parser may give; term: the parsed term
        describe("... should parse a literal", () => {
            [
                { name: "for a simple literal", literal: '"a b"', term: literal("a b") },
                { name: "for an empty literal", literal: '""', term: literal("") },
                { name: "for a language tag", literal: '"a"@en', term: literal("a", null, "en") },
                { name: "for a tag with digits", literal: '"a"@es-419', term: literal("a", null, "es-419") },
                { name: "for several subtags", literal: '"a"@de-ch-1901', term: literal("a", null, "de-ch-1901") },
                {
                    name: "for a tag in upper case, as written",
                    literal: '"a"@EN-GB',
                    term: literal("a", null, "EN-GB"),
                },
                { name: "for a datatype", literal: '"a"^^<http://example/t>', term: literal("a", NS.ex + "t") },
                { name: "for a datatype with @", literal: '"a"^^<http://b@c>', term: literal("a", "http://b@c") },
                { name: "for @ in the value", literal: '"a@en"', term: literal("a@en") },
                { name: "for @ in the value and a tag", literal: '"a@b"@en', term: literal("a@b", null, "en") },
                { name: "for a value that ends like a tag", literal: '"a"@en"', term: literal('a"@en') },
                {
                    name: "for a value that ends like a tag, with a datatype",
                    literal: '"a"@en"^^<http://example/t>',
                    term: literal('a"@en', NS.ex + "t"),
                },
                { name: "for ^^ in the value", literal: '"a^^b"', term: literal("a^^b") },
                {
                    name: "for ^^ in the value and a datatype",
                    literal: '"a^^b"^^<http://example/t>',
                    term: literal("a^^b", NS.ex + "t"),
                },
                { name: "for a value that ends like a datatype", literal: '"a"^^<b>"', term: literal('a"^^<b>') },
                {
                    name: "for a value that ends like a datatype, with a language tag",
                    literal: '"a"^^<b>"@en',
                    term: literal('a"^^<b>', null, "en"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const term = Terms.literalFromString(testCase.literal);

                    expect(term).toEqual(testCase.term);
                });
            });
        });

        it("... should give no language for a tag that ends with a hyphen", () => {
            const term = Terms.literalFromString('"a"@en-');

            expect(term.lang).toBe(undefined);
        });
    });

    describe("#outputTerm()", () => {
        // term: an xsd:string literal, in the engine's form or the parser's with null fields
        describe("... should give an xsd:string literal as a simple literal", () => {
            [
                {
                    name: "for a computed xsd:string",
                    term: literal("x", NS.xsd + "string"),
                    result: literal("x"),
                },
                {
                    name: "for an xsd:string with null fields",
                    term: { token: "literal", value: "x", lang: null, type: NS.xsd + "string" },
                    result: literal("x"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const before = { ...testCase.term };

                    const result = Terms.outputTerm(testCase.term);

                    expect(result).toEqual(testCase.result);
                    expect(testCase.term).toEqual(before);
                });
            });
        });

        it("... should copy a term without its null fields", () => {
            const term = { token: "literal", value: "1", lang: null, type: NS.xsd + "integer" };

            const result = Terms.outputTerm(term);

            expect(result).toEqual(literal("1", NS.xsd + "integer"));
        });

        describe("... should return the same value", () => {
            [
                { name: "for a simple literal", term: literal("x") },
                { name: "for a literal with another datatype", term: literal("1", NS.xsd + "integer") },
                { name: "for a language-tagged literal, its tag in any case", term: literal("x", null, "EN") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for a blank node", term: blank("_:b1") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Terms.outputTerm(testCase.term);

                    expect(result).toBe(testCase.term);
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

    describe("#storeBlankOid()", () => {
        // the query has read the blank node _:7 of the store (OID 7) and the IRI with OID 8
        const outCache = { 7: blank("_:7"), 8: iri(NS.ex + "a") };

        it("... should give the OID of a blank node the query has read from the store", () => {
            const result = Terms.storeBlankOid(blank("_:7"), outCache);

            expect(result).toBe(7);
        });

        // term: a blank node whose label names no blank node read from the store
        describe("... should give undefined for another blank node", () => {
            [
                { name: "for a label of an OID not read", term: blank("_:9") },
                { name: "for a label of an OID that is no blank node", term: blank("_:8") },
                { name: "for a label of BNODE()", term: blank("_:bnode1") },
                { name: "for a label with leading zeros", term: blank("_:07") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Terms.storeBlankOid(testCase.term, outCache);

                    expect(result).toBe(undefined);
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

    describe("#termProblem()", () => {
        describe("... should give null for a valid term", () => {
            [
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for an IRI with a space", term: iri(NS.ex + "a b") },
                { name: "for a relative IRI", term: iri("a") },
                { name: "for a blank node", term: blank("b0") },
                { name: "for a simple literal", term: literal('a" > b') },
                { name: "for a literal with a language tag", term: literal("a", null, "en-US") },
                { name: "for a literal with a datatype", term: literal("1", NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const problem = Terms.termProblem(testCase.term);

                    expect(problem).toBe(null);
                });
            });
        });

        // message: the problem of the term
        describe("... should give the problem of an invalid term", () => {
            [
                {
                    name: "for an IRI with an angle bracket",
                    term: iri("http://example/a>b"),
                    message: "Invalid IRI: http://example/a>b",
                },
                {
                    name: "for a language tag with a space",
                    term: literal("a", null, "en us"),
                    message: "Invalid language tag: en us",
                },
                { name: "for an empty language tag", term: literal("a", null, ""), message: "Invalid language tag: " },
                {
                    name: "for a datatype with a brace",
                    term: literal("1", "http://example/{t}"),
                    message: "Invalid datatype IRI: http://example/{t}",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const problem = Terms.termProblem(testCase.term);

                    expect(problem).toBe(testCase.message);
                });
            });
        });
    });

    describe("#variable()", () => {
        it("... should give a variable with its name", () => {
            const term = Terms.variable("s");

            expect(term).toEqual(variable("s"));
        });
    });
});
