const QueryFilters = require("../../src/query_filters/query_filters").QueryFilters;
const QueryFiltersStrings = require("../../src/query_filters/query_filters_strings");

const { engineWith, queryResults, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { errorTerm, iri, literal, NS } = require("../helpers/term_helper");

describe("QueryFiltersStrings", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryFiltersStrings);

        expect(names).toEqual({
            exported: [
                "runConcat",
                "runContains",
                "runEncodeForUri",
                "runLcase",
                "runReplace",
                "runStrAfter",
                "runStrBefore",
                "runStrEnds",
                "runStrlen",
                "runStrStarts",
                "runSubstr",
                "runUcase",
            ],
        });
    });

    describe("#runConcat()", () => {
        // ops: the evaluated arguments
        describe("... should return the concatenated strings", () => {
            [
                {
                    name: "for simple literals, as a simple literal",
                    ops: [literal("ab"), literal("c")],
                    expected: literal("abc"),
                },
                {
                    name: "for literals with the same language tag, with that tag",
                    ops: [literal("ab", null, "en"), literal("c", null, "en")],
                    expected: literal("abc", null, "en"),
                },
                {
                    name: "for xsd:string literals, as an xsd:string literal",
                    ops: [literal("ab", NS.xsd + "string"), literal("c", NS.xsd + "string")],
                    expected: literal("abc", NS.xsd + "string"),
                },
                {
                    name: "for a simple and an xsd:string literal, as a simple literal",
                    ops: [literal("ab"), literal("c", NS.xsd + "string")],
                    expected: literal("abc"),
                },
                {
                    name: "for literals with different language tags, as a simple literal",
                    ops: [literal("ab", null, "en"), literal("c", null, "fr")],
                    expected: literal("abc"),
                },
                {
                    name: "for one literal, of its kind",
                    ops: [literal("ab", null, "en")],
                    expected: literal("ab", null, "en"),
                },
                {
                    name: "for no arguments, as the empty simple literal",
                    ops: [],
                    expected: literal(""),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runConcat(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments, one of them no string literal
        describe("... should give an error", () => {
            [
                { name: "for an IRI", ops: [literal("a"), iri(NS.ex + "a")] },
                { name: "for a number", ops: [literal("1", NS.xsd + "integer"), literal("a")] },
                { name: "for an unbound variable", ops: [literal("a"), undefined] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runConcat(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should concatenate the strings of a solution", async () => {
                const engine = await engineWith(':a :p "ab"@en ; :q "c"@en');

                const results = await queryResults(engine, "SELECT (CONCAT(?x, ?y) AS ?v) { :a :p ?x ; :q ?y }");

                expect(results).toEqual([{ v: literal("abc", null, "en") }]);
            });

            it("... should give the empty string for CONCAT()", async () => {
                const engine = await engineWith(":a :p 1");

                const rows = await queryRows(engine, "SELECT ?v { :a :p ?o BIND(CONCAT() AS ?v) }", ["v"]);

                expect(rows).toEqual(["v="]);
            });
        });
    });

    describe("#runContains()", () => {
        // ops: the evaluated arguments, compatible ones (SPARQL 1.1, 17.4.3.1.2)
        describe("... should give the boolean literal true", () => {
            [
                { name: "for simple literals", ops: [literal("abc"), literal("b")] },
                {
                    name: "for xsd:string literals",
                    ops: [literal("abc", NS.xsd + "string"), literal("b", NS.xsd + "string")],
                },
                {
                    name: "for literals with the same language tag",
                    ops: [literal("abc", null, "en"), literal("b", null, "en")],
                },
                {
                    name: "for language tags differing in case",
                    ops: [literal("abc", null, "en"), literal("b", null, "EN")],
                },
                { name: "for a language-tagged and a simple literal", ops: [literal("abc", null, "en"), literal("b")] },
                { name: "for the empty string", ops: [literal("abc"), literal("")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runContains(testCase.ops);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give the boolean literal false for a string not in the first", () => {
            const result = QueryFilters.runContains([literal("abc"), literal("d")]);

            expect(result).toEqual(literal(false, NS.xsd + "boolean"));
        });

        // ops: the evaluated arguments, incompatible ones or no string literals
        describe("... should give an error", () => {
            [
                { name: "for a simple and a language-tagged literal", ops: [literal("abc"), literal("b", null, "en")] },
                {
                    name: "for literals with different language tags",
                    ops: [literal("abc", null, "en"), literal("b", null, "fr")],
                },
                { name: "for an IRI", ops: [iri(NS.ex + "abc"), literal("b")] },
                { name: "for a number", ops: [literal("abc"), literal("1", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined, literal("b")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runContains(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should keep the solutions whose string contains the other", async () => {
                const engine = await engineWith(':a :p "abc" . :b :p "xyz" . :c :p "bcd"@en');

                const rows = await queryRows(engine, 'SELECT ?s { ?s :p ?o FILTER(CONTAINS(?o, "bc")) } ORDER BY ?s', [
                    "s",
                ]);

                expect(rows).toEqual(["s=a", "s=c"]);
            });
        });
    });

    describe("#runEncodeForUri()", () => {
        // ops: the evaluated arguments
        describe("... should return the percent-encoded string as a simple literal", () => {
            [
                {
                    name: "for reserved characters and spaces",
                    ops: [literal("Los Angeles/?&=#")],
                    expected: literal("Los%20Angeles%2F%3F%26%3D%23"),
                },
                {
                    name: "for the characters encodeURIComponent keeps",
                    ops: [literal("!'()*")],
                    expected: literal("%21%27%28%29%2A"),
                },
                {
                    name: "for unreserved characters, unchanged",
                    ops: [literal("a-z_0.9~")],
                    expected: literal("a-z_0.9~"),
                },
                {
                    name: "for a character outside the BMP, as UTF-8",
                    ops: [literal("\u{1F600}")],
                    expected: literal("%F0%9F%98%80"),
                },
                {
                    name: "for a language-tagged literal",
                    ops: [literal("a b", null, "en")],
                    expected: literal("a%20b"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runEncodeForUri(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments
        describe("... should give an error", () => {
            [
                { name: "for an IRI", ops: [iri(NS.ex + "a")] },
                { name: "for a number", ops: [literal("1", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runEncodeForUri(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should encode the string of each solution", async () => {
                const engine = await engineWith(':a :p "a b"@en');

                const results = await queryResults(engine, "SELECT (ENCODE_FOR_URI(?o) AS ?v) { :a :p ?o }");

                expect(results).toEqual([{ v: literal("a%20b") }]);
            });
        });
    });

    describe("#runLcase()", () => {
        // ops: the evaluated arguments
        describe("... should return the string in lower case, of its kind", () => {
            [
                { name: "for a simple literal", ops: [literal("AbC")], expected: literal("abc") },
                {
                    name: "for an xsd:string literal",
                    ops: [literal("AbC", NS.xsd + "string")],
                    expected: literal("abc", NS.xsd + "string"),
                },
                {
                    name: "for a language-tagged literal",
                    ops: [literal("AbC", null, "en")],
                    expected: literal("abc", null, "en"),
                },
                {
                    name: "for a character outside the BMP",
                    ops: [literal("\u{10400}A")],
                    expected: literal("\u{10428}a"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runLcase(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments
        describe("... should give an error", () => {
            [
                { name: "for an IRI", ops: [iri(NS.ex + "A")] },
                { name: "for a number", ops: [literal("1", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runLcase(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should compare strings in lower case", async () => {
                const engine = await engineWith(':a :p "ABC" . :b :p "Abd"');

                const rows = await queryRows(engine, 'SELECT ?s { ?s :p ?o FILTER(LCASE(?o) = "abc") }', ["s"]);

                expect(rows).toEqual(["s=a"]);
            });
        });
    });

    describe("#runReplace()", () => {
        // ops: the evaluated arguments: string, pattern, replacement and flags
        describe("... should return the string with every match replaced", () => {
            [
                {
                    name: "for a plain replacement",
                    ops: [literal("a.b.c"), literal("[.]"), literal("-")],
                    expected: literal("a-b-c"),
                },
                {
                    name: "for $N, the match of group N",
                    ops: [literal("ab"), literal("(a)(b)"), literal("$2$1")],
                    expected: literal("ba"),
                },
                {
                    name: "for $0, the whole match",
                    ops: [literal("ab"), literal("b"), literal("[$0]")],
                    expected: literal("a[b]"),
                },
                {
                    name: "for an unmatched group, the empty string",
                    ops: [literal("ab"), literal("(x)?b"), literal("[$1]")],
                    expected: literal("a[]"),
                },
                {
                    name: "for digits after $ beyond the groups, the longest group number and the other digits",
                    ops: [literal("ab"), literal("(b)"), literal("$12")],
                    expected: literal("ab2"),
                },
                {
                    name: "for a group number beyond the groups, the empty string",
                    ops: [literal("ab"), literal("(b)"), literal("[$2]")],
                    expected: literal("a[]"),
                },
                {
                    name: "for \\$ and \\\\, a dollar sign and a backslash",
                    ops: [literal("ab"), literal("b"), literal("\\$\\\\")],
                    expected: literal("a$\\"),
                },
                {
                    name: "for the flag i, ignoring case",
                    ops: [literal("aBc"), literal("b"), literal("x"), literal("i")],
                    expected: literal("axc"),
                },
                {
                    name: "for flags of an unbound variable, without flags",
                    ops: [literal("aBc"), literal("b"), literal("x"), undefined],
                    expected: literal("aBc"),
                },
                {
                    name: "for a language-tagged literal, with its tag",
                    ops: [literal("ab", null, "en"), literal("b"), literal("c")],
                    expected: literal("ac", null, "en"),
                },
                {
                    name: "for an xsd:string pattern and replacement",
                    ops: [literal("ab"), literal("b", NS.xsd + "string"), literal("c", NS.xsd + "string")],
                    expected: literal("ac"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runReplace(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments: string, pattern, replacement and flags
        describe("... should give an error", () => {
            [
                {
                    name: "for a pattern that matches the empty string",
                    ops: [literal("ab"), literal("x*"), literal("-")],
                },
                { name: "for $ without a digit", ops: [literal("ab"), literal("b"), literal("$x")] },
                {
                    name: "for a backslash before another character",
                    ops: [literal("ab"), literal("b"), literal("\\n")],
                },
                { name: "for a language-tagged pattern", ops: [literal("ab"), literal("b", null, "en"), literal("c")] },
                {
                    name: "for a language-tagged replacement",
                    ops: [literal("ab"), literal("b"), literal("c", null, "en")],
                },
                {
                    name: "for flags that are no literal",
                    ops: [literal("ab"), literal("b"), literal("c"), iri(NS.ex + "i")],
                },
                { name: "for an IRI", ops: [iri(NS.ex + "ab"), literal("b"), literal("c")] },
                { name: "for a number", ops: [literal("1", NS.xsd + "integer"), literal("1"), literal("2")] },
                { name: "for an unbound variable", ops: [undefined, literal("b"), literal("c")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runReplace(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        it("... should throw for an invalid pattern", () => {
            const call = () => QueryFilters.runReplace([literal("ab"), literal("("), literal("c")]);

            expect(call).toThrowError(SyntaxError);
        });

        describe("via a query", () => {
            it("... should replace the matches in the string of each solution", async () => {
                const engine = await engineWith(':a :p "a-b-c"');

                const rows = await queryRows(engine, 'SELECT (REPLACE(?o, "-", "+") AS ?v) { :a :p ?o }', ["v"]);

                expect(rows).toEqual(["v=a+b+c"]);
            });

            it("... should leave the variable unbound for an invalid pattern", async () => {
                const engine = await engineWith(':a :p "ab"');

                const rows = await queryRows(engine, 'SELECT ?v { :a :p ?o BIND(REPLACE(?o, "(", "c") AS ?v) }', ["v"]);

                expect(rows).toEqual(["v=-"]);
            });
        });
    });

    describe("#runStrAfter()", () => {
        // ops: the evaluated arguments, compatible ones
        describe("... should return the string after the first match", () => {
            [
                { name: "for simple literals", ops: [literal("abcb"), literal("b")], expected: literal("cb") },
                {
                    name: "for a language-tagged literal, with its tag",
                    ops: [literal("abc", null, "en"), literal("b")],
                    expected: literal("c", null, "en"),
                },
                {
                    name: "for an xsd:string literal, as xsd:string",
                    ops: [literal("abc", NS.xsd + "string"), literal("b")],
                    expected: literal("c", NS.xsd + "string"),
                },
                {
                    name: "for the empty string, the whole string of its kind",
                    ops: [literal("abc", null, "en"), literal("")],
                    expected: literal("abc", null, "en"),
                },
                {
                    name: "for a string not in the first, the empty simple literal",
                    ops: [literal("abc", null, "en"), literal("x", null, "en")],
                    expected: literal(""),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrAfter(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        it("... should give an error for incompatible arguments", () => {
            const result = QueryFilters.runStrAfter([literal("abc", null, "en"), literal("b", null, "cy")]);

            expect(result).toEqual(errorTerm());
        });

        describe("via a query", () => {
            it("... should give the string after the match in each solution", async () => {
                const engine = await engineWith(':a :p "abc"@en');

                const results = await queryResults(engine, 'SELECT (STRAFTER(?o, "b") AS ?v) { :a :p ?o }');

                expect(results).toEqual([{ v: literal("c", null, "en") }]);
            });
        });
    });

    describe("#runStrBefore()", () => {
        // ops: the evaluated arguments, compatible ones
        describe("... should return the string before the first match", () => {
            [
                { name: "for simple literals", ops: [literal("abcb"), literal("b")], expected: literal("a") },
                {
                    name: "for a language-tagged literal, with its tag",
                    ops: [literal("abc", null, "en"), literal("b")],
                    expected: literal("a", null, "en"),
                },
                {
                    name: "for an xsd:string literal, as xsd:string",
                    ops: [literal("abc", NS.xsd + "string"), literal("b")],
                    expected: literal("a", NS.xsd + "string"),
                },
                {
                    name: "for the empty string, the empty string of its kind",
                    ops: [literal("abc", null, "en"), literal("")],
                    expected: literal("", null, "en"),
                },
                {
                    name: "for a string not in the first, the empty simple literal",
                    ops: [literal("abc", null, "en"), literal("x", null, "en")],
                    expected: literal(""),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrBefore(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        it("... should give an error for incompatible arguments", () => {
            const result = QueryFilters.runStrBefore([literal("abc", null, "en"), literal("b", null, "cy")]);

            expect(result).toEqual(errorTerm());
        });

        describe("via a query", () => {
            it("... should give the string before the match in each solution", async () => {
                const engine = await engineWith(':a :p "abc"@en');

                const results = await queryResults(engine, 'SELECT (STRBEFORE(?o, "b") AS ?v) { :a :p ?o }');

                expect(results).toEqual([{ v: literal("a", null, "en") }]);
            });
        });
    });

    describe("#runStrEnds()", () => {
        // ops: the evaluated arguments, compatible ones
        describe("... should give the boolean literal true", () => {
            [
                { name: "for a string ending with the other", ops: [literal("abc", null, "en"), literal("bc")] },
                { name: "for the empty string", ops: [literal("abc"), literal("")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrEnds(testCase.ops);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give the boolean literal false for a string not ending with the other", () => {
            const result = QueryFilters.runStrEnds([literal("abc"), literal("ab")]);

            expect(result).toEqual(literal(false, NS.xsd + "boolean"));
        });

        it("... should give an error for incompatible arguments", () => {
            const result = QueryFilters.runStrEnds([literal("abc"), literal("bc", null, "en")]);

            expect(result).toEqual(errorTerm());
        });

        describe("via a query", () => {
            it("... should keep the solutions whose string ends with the other", async () => {
                const engine = await engineWith(':a :p "abc" . :b :p "cab"');

                const rows = await queryRows(engine, 'SELECT ?s { ?s :p ?o FILTER(STRENDS(?o, "bc")) }', ["s"]);

                expect(rows).toEqual(["s=a"]);
            });
        });
    });

    describe("#runStrlen()", () => {
        // ops: the evaluated arguments
        describe("... should return the number of characters as an xsd:integer", () => {
            [
                { name: "for a simple literal", ops: [literal("abc")], expected: literal(3, NS.xsd + "integer") },
                {
                    name: "for a language-tagged literal",
                    ops: [literal("abc", null, "en")],
                    expected: literal(3, NS.xsd + "integer"),
                },
                { name: "for the empty string", ops: [literal("")], expected: literal(0, NS.xsd + "integer") },
                {
                    name: "for characters outside the BMP, one each",
                    ops: [literal("a\u{1F600}\u{1F600}")],
                    expected: literal(3, NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrlen(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments
        describe("... should give an error", () => {
            [
                { name: "for an IRI", ops: [iri(NS.ex + "a")] },
                { name: "for a number", ops: [literal("10", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrlen(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should give the length of the string of each solution", async () => {
                const engine = await engineWith(':a :p "abc" . :b :p ""');

                const rows = await queryRows(engine, "SELECT ?s (STRLEN(?o) AS ?n) { ?s :p ?o } ORDER BY ?s", [
                    "s",
                    "n",
                ]);

                expect(rows).toEqual(["s=a n=3^^integer", "s=b n=0^^integer"]);
            });
        });
    });

    describe("#runStrStarts()", () => {
        // ops: the evaluated arguments, compatible ones
        describe("... should give the boolean literal true", () => {
            [
                { name: "for a string starting with the other", ops: [literal("abc", null, "en"), literal("ab")] },
                { name: "for the empty string", ops: [literal("abc"), literal("")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runStrStarts(testCase.ops);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give the boolean literal false for a string not starting with the other", () => {
            const result = QueryFilters.runStrStarts([literal("abc"), literal("bc")]);

            expect(result).toEqual(literal(false, NS.xsd + "boolean"));
        });

        it("... should give an error for incompatible arguments", () => {
            const result = QueryFilters.runStrStarts([literal("abc"), literal("ab", null, "en")]);

            expect(result).toEqual(errorTerm());
        });

        describe("via a query", () => {
            it("... should keep the solutions whose string starts with the other", async () => {
                const engine = await engineWith(':a :p "abc" . :b :p "cab"');

                const rows = await queryRows(engine, 'SELECT ?s { ?s :p ?o FILTER(STRSTARTS(?o, "ab")) }', ["s"]);

                expect(rows).toEqual(["s=a"]);
            });
        });
    });

    describe("#runSubstr()", () => {
        // ops: the evaluated arguments: string, start and length; the cases of fn:substring (XPath Functions 3.1, 5.4.3)
        describe("... should return the characters from the rounded start, as many as the rounded length", () => {
            [
                {
                    name: "for a start without a length, up to the end",
                    ops: [literal("motor car"), literal("6", NS.xsd + "integer")],
                    expected: literal(" car"),
                },
                {
                    name: "for a start and a length",
                    ops: [literal("metadata"), literal("4", NS.xsd + "integer"), literal("3", NS.xsd + "integer")],
                    expected: literal("ada"),
                },
                {
                    name: "for decimals, rounded",
                    ops: [literal("12345"), literal("1.5", NS.xsd + "decimal"), literal("2.6", NS.xsd + "decimal")],
                    expected: literal("234"),
                },
                {
                    name: "for a start before the first character",
                    ops: [literal("12345"), literal("0", NS.xsd + "integer"), literal("3", NS.xsd + "integer")],
                    expected: literal("12"),
                },
                {
                    name: "for a negative length, none",
                    ops: [literal("12345"), literal("5", NS.xsd + "integer"), literal("-3", NS.xsd + "integer")],
                    expected: literal(""),
                },
                {
                    name: "for a negative start",
                    ops: [literal("12345"), literal("-3", NS.xsd + "integer"), literal("5", NS.xsd + "integer")],
                    expected: literal("1"),
                },
                {
                    name: "for a start of NaN, none",
                    ops: [literal("12345"), literal("NaN", NS.xsd + "double"), literal("3", NS.xsd + "integer")],
                    expected: literal(""),
                },
                {
                    name: "for an infinite length, up to the end",
                    ops: [literal("12345"), literal("-42", NS.xsd + "integer"), literal("INF", NS.xsd + "double")],
                    expected: literal("12345"),
                },
                {
                    name: "for a start of -INF and a length of INF, none",
                    ops: [literal("12345"), literal("-INF", NS.xsd + "double"), literal("INF", NS.xsd + "double")],
                    expected: literal(""),
                },
                {
                    name: "for characters outside the BMP, one each",
                    ops: [literal("a\u{1F600}b"), literal("2", NS.xsd + "integer"), literal("1", NS.xsd + "integer")],
                    expected: literal("\u{1F600}"),
                },
                {
                    name: "for a language-tagged literal, with its tag",
                    ops: [literal("abc", null, "en"), literal("2", NS.xsd + "integer")],
                    expected: literal("bc", null, "en"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSubstr(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments: string, start and length
        describe("... should give an error", () => {
            [
                { name: "for a start that is no number", ops: [literal("abc"), literal("1")] },
                {
                    name: "for a length that is no number",
                    ops: [literal("abc"), literal("1", NS.xsd + "integer"), literal("1")],
                },
                {
                    name: "for a length of an unbound variable",
                    ops: [literal("abc"), literal("1", NS.xsd + "integer"), undefined],
                },
                { name: "for an IRI", ops: [iri(NS.ex + "abc"), literal("1", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined, literal("1", NS.xsd + "integer")] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSubstr(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should give the substring of the string of each solution", async () => {
                const engine = await engineWith(':a :p "abcd"');

                const rows = await queryRows(engine, "SELECT (SUBSTR(?o, 2, 2) AS ?v) { :a :p ?o }", ["v"]);

                expect(rows).toEqual(["v=bc"]);
            });
        });
    });

    describe("#runUcase()", () => {
        // ops: the evaluated arguments
        describe("... should return the string in upper case, of its kind", () => {
            [
                { name: "for a simple literal", ops: [literal("aBc")], expected: literal("ABC") },
                {
                    name: "for an xsd:string literal",
                    ops: [literal("aBc", NS.xsd + "string")],
                    expected: literal("ABC", NS.xsd + "string"),
                },
                {
                    name: "for a language-tagged literal",
                    ops: [literal("aBc", null, "en")],
                    expected: literal("ABC", null, "en"),
                },
                {
                    name: "for a character outside the BMP",
                    ops: [literal("\u{10428}a")],
                    expected: literal("\u{10400}A"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runUcase(testCase.ops);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ops: the evaluated arguments
        describe("... should give an error", () => {
            [
                { name: "for an IRI", ops: [iri(NS.ex + "a")] },
                { name: "for a number", ops: [literal("1", NS.xsd + "integer")] },
                { name: "for an unbound variable", ops: [undefined] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runUcase(testCase.ops);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should give the string of each solution in upper case", async () => {
                const engine = await engineWith(':a :p "abc"@en');

                const results = await queryResults(engine, "SELECT (UCASE(?o) AS ?v) { :a :p ?o }");

                expect(results).toEqual([{ v: literal("ABC", null, "en") }]);
            });
        });
    });
});
