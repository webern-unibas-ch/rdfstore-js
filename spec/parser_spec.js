const SparqlParser = require("../src/parser");

const { moduleNames } = require("./helpers/module_helper");
const { iri, NS, quad, variable } = require("./helpers/term_helper");

describe("SparqlParser", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(SparqlParser);

        expect(names).toEqual({ exported: ["parse", "StartRules", "SyntaxError"] });
    });

    describe("#parse()", () => {
        it("... should parse URIs with unescaped blank spaces", () => {
            const query = "SELECT * { ?s :p <http://prauw.cs.vu.nl/foaf/Jan Top.rdf> }";

            const result = SparqlParser.parse(query).units[0];
            const object = result.pattern.patterns[0].triplesContext[0].object;

            expect(object.value).toBe("http://prauw.cs.vu.nl/foaf/Jan Top.rdf");
        });

        it("... should parse a custom function", () => {
            const query = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(custom:hey(3,?date)) }";
            const result = SparqlParser.parse(query).units[0];
            expect(result.pattern.filters[0].value.token).toBe("expression");
            expect(result.pattern.filters[0].value.expressionType).toBe("custom");
            expect(result.pattern.filters[0].value.name).toBe("hey");
            expect(result.pattern.filters[0].value.args.length).toBe(2);
        });

        it("... should parse the isUri, isURI and ISURI functions", () => {
            expect(() => {
                const query1 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isURI(?x)) }";
                const query2 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isuri(?x)) }";
                const query3 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(ISURI(?x)) }";
                const queries = [query1, query2, query3];
                for (let i = 0; i < queries.length; i++) {
                    SparqlParser.parse(queries[i]);
                }
            }).not.toThrow();
        });

        it("... should parse HAVING clauses", () => {
            const query =
                "SELECT ?s (COUNT(?o) AS ?count) { ?s ?p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1) (?count < 10) ORDER BY ?count LIMIT 5";
            let result = SparqlParser.parse(query).units[0];
            expect(result.having.length).toBe(2);
            expect(result.having[0].operator).toBe(">");
            expect(result.having[0].op1.expressionType).toBe("aggregate");
            expect(result.order.length).toBe(1);
            expect(result.limit).toBe(5);

            result = SparqlParser.parse("SELECT (COUNT(*) AS ?c) { ?s ?p ?o } having (COUNT(*) > 1)").units[0];
            expect(result.having.length).toBe(1);
        });

        it("... should parse double literals", () => {
            const doubles = ["1e0", "1.5E2", ".5e-3", "2E+1"];
            for (let i = 0; i < doubles.length; i++) {
                const result = SparqlParser.parse("SELECT ?s { ?s ?p " + doubles[i] + " }").units[0];
                const object = result.pattern.patterns[0].triplesContext[0].object;
                expect(object.type).toBe("http://www.w3.org/2001/XMLSchema#double");
                expect(object.value).toBe(doubles[i]);
            }
        });

        // tag: the language tag in the query; lang: the language of the parsed literal
        describe("... should keep every subtag of a language tag, in lower case", () => {
            [
                { name: "for a script and a region", tag: "sr-Latn-RS", lang: "sr-latn-rs" },
                { name: "for a region and a variant of digits", tag: "de-CH-1901", lang: "de-ch-1901" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = 'SELECT ?s { ?s ?p "y"@' + testCase.tag + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object.value).toBe("y");
                    expect(object.lang).toBe(testCase.lang);
                });
            });
        });

        // path: the property path with whitespace; compact: the same path without it
        describe("... should ignore whitespace in a property path", () => {
            [
                { name: "for a sequence", path: ":p / :q", compact: ":p/:q" },
                { name: "for an alternative", path: ":p | :q", compact: ":p|:q" },
                { name: "for a sequence in brackets", path: "( :p / :q )", compact: "(:p/:q)" },
                { name: "for an alternative in brackets", path: "( :p | :q )", compact: "(:p|:q)" },
                { name: "for an inverse path", path: "^ :p", compact: "^:p" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse("SELECT * { ?s " + testCase.path + " ?o }").units[0];
                    const expected = SparqlParser.parse("SELECT * { ?s " + testCase.compact + " ?o }").units[0];
                    const predicate = result.pattern.patterns[0].triplesContext[0].predicate;

                    expect(predicate.token).toBe("path");
                    expect(result.pattern).toEqual(expected.pattern);
                });
            });
        });

        it("... should parse a triple pattern before another one and a FILTER without taking them for a path", () => {
            const query = "SELECT * { ?s :p ?o . ?o :q ?x FILTER(?x = :c) }";

            const result = SparqlParser.parse(query).units[0];
            const predicates = result.pattern.patterns[0].triplesContext.map((triple) => triple.predicate.token);

            expect(predicates).toEqual(["uri", "uri"]);
            expect(result.pattern.filters.length).toBe(1);
        });

        it("... should match keywords in any case", () => {
            const queries = [
                'Select Distinct ?s Where { ?s ?p ?o Optional { ?s ?q ?x } Filter(Regex(Str(?o), "a") && Bound(?s)) } Group By ?s Having (Count(?o) > 0) Order By Desc(?s) Limit 1 Offset 0',
                "prefix ex: <http://example/> Insert Data { ex:s ex:p ex:o }",
                "Ask { ?s ?p ?o Minus { ?s a ?c } }",
                "Construct { ?s ?p ?o } From Named <http://example/g> Where { Graph ?g { ?s ?p ?o } Bind(IsIri(?s) As ?i) }",
            ];
            for (let i = 0; i < queries.length; i++) {
                expect(() => {
                    SparqlParser.parse(queries[i]);
                }).not.toThrow();
            }
            // 'a' is the only case-sensitive keyword
            expect(() => {
                SparqlParser.parse("SELECT * { ?s A ?o }");
            }).toThrow();
        });

        describe("SPARQL 1.1 builtins", () => {
            // the parser itself: parseQueryString rejects builtins the store does not implement
            const firstCall = function (node) {
                if (node == null || typeof node !== "object") return null;
                if (node.expressionType === "builtincall" || node.expressionType === "aggregate") return node;
                for (const key in node) {
                    const found = firstCall(node[key]);
                    if (found != null) return found;
                }
                return null;
            };
            const parseFilter = function (expression) {
                return firstCall(SparqlParser.parse("SELECT * { ?s ?p ?o FILTER(" + expression + ") }"));
            };
            const expectBuiltins = function (names, args) {
                names.forEach((name) => {
                    const call = parseFilter(name + "(" + args.join(", ") + ")");

                    expect(call && call.builtincall).toBe(name.toLowerCase());
                    expect(call && call.args.length).toBe(args.length);
                });
            };

            it("... should parse RAND, NOW, UUID and STRUUID without arguments", () => {
                expectBuiltins(["RAND", "NOW", "UUID", "STRUUID"], []);
            });

            it("... should parse the builtins with one argument", () => {
                expectBuiltins(
                    ["STRLEN", "UCASE", "LCASE", "ENCODE_FOR_URI", "ABS", "CEIL", "FLOOR", "ROUND", "isNUMERIC"],
                    ["?o"],
                );
                expectBuiltins(["YEAR", "MONTH", "DAY", "HOURS", "MINUTES", "SECONDS", "TIMEZONE", "TZ"], ["?o"]);
                expectBuiltins(["MD5", "SHA1", "SHA256", "SHA384", "SHA512"], ["?o"]);
            });

            it("... should parse the builtins with two arguments", () => {
                expectBuiltins(["STRSTARTS", "STRENDS", "CONTAINS", "STRBEFORE", "STRAFTER"], ["?o", '"x"']);
                expectBuiltins(["STRLANG", "STRDT"], ["?o", "?t"]);
            });

            it("... should parse CONCAT with any number of arguments", () => {
                expectBuiltins(["CONCAT"], []);
                expectBuiltins(["CONCAT"], ["?o"]);
                expectBuiltins(["CONCAT"], ["?o", '"-"', "?s"]);
            });

            it("... should parse SUBSTR and REPLACE with and without their optional argument", () => {
                expectBuiltins(["SUBSTR"], ["?o", "1"]);
                expectBuiltins(["SUBSTR"], ["?o", "1", "2"]);
                expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"']);
                expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"', '"i"']);
            });

            it("... should match builtin names in any case", () => {
                expectBuiltins(["strlen", "isnumeric", "Encode_For_Uri"], ["?o"]);
                expectBuiltins(["StrStarts"], ["?o", '"x"']);
            });

            it("... should parse SAMPLE with and without DISTINCT", () => {
                const sample = firstCall(SparqlParser.parse("SELECT (SAMPLE(?o) AS ?v) { ?s ?p ?o }"));
                const distinct = firstCall(SparqlParser.parse("SELECT (sample(DISTINCT ?o) AS ?v) { ?s ?p ?o }"));

                expect(sample && sample.aggregateType).toBe("sample");
                expect(sample && sample.distinct).toBe(null);
                expect(distinct && distinct.aggregateType).toBe("sample");
                expect(distinct && distinct.distinct).toBe("DISTINCT");
            });

            it("... should parse a prefixed name that starts like a builtin as a function call", () => {
                const tree = SparqlParser.parse(
                    "PREFIX strlen: <http://example/> SELECT * { ?s ?p ?o FILTER(strlen:f(?o)) }",
                );

                expect(firstCall(tree)).toBe(null);
                expect(tree.units[0].pattern.filters[0].value.expressionType).toBe("irireforfunction");
            });
        });

        // DELETE WHERE takes a QuadPattern
        describe("... should reject a DELETE WHERE with more than triple patterns and GRAPH blocks", () => {
            [
                { name: "for a FILTER", query: "DELETE WHERE { ?s <http://example/p> ?o FILTER(?o > 1) }" },
                {
                    name: "for an OPTIONAL",
                    query: "DELETE WHERE { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => SparqlParser.parse(testCase.query);

                    expect(call).toThrowError(
                        SparqlParser.SyntaxError,
                        "DELETE WHERE takes only triple patterns and GRAPH blocks",
                    );
                });
            });
        });

        it("... should take the triple patterns of a nested group in DELETE WHERE", () => {
            const query = "DELETE WHERE { { <http://example/s> <http://example/p> ?o } }";

            const result = SparqlParser.parse(query).units[0];

            expect(result.delete).toEqual([
                quad(
                    jasmine.objectContaining(iri(NS.ex + "s")),
                    jasmine.objectContaining(iri(NS.ex + "p")),
                    variable("o"),
                ),
            ]);
        });

        // kinds: the kind of each operation
        describe("... should parse an update that ends in whitespace", () => {
            [
                {
                    name: "for INSERT DATA",
                    query: "INSERT DATA { <http://example/s> <http://example/p> <http://example/o> }\n",
                    kinds: ["insertdata"],
                },
                {
                    name: "for a semicolon and a comment after CREATE",
                    query: "CREATE SILENT GRAPH <http://example/g> ;\n# comment\n",
                    kinds: ["create"],
                },
                { name: "for DELETE WHERE", query: "DELETE WHERE { ?s ?p ?o }\n", kinds: ["modify"] },
                { name: "for CLEAR", query: "CLEAR DEFAULT\n", kinds: ["clear"] },
                { name: "for a tab after DROP", query: "DROP SILENT GRAPH <http://example/g>\t\n", kinds: ["drop"] },
                {
                    name: "for two operations",
                    query: "CREATE GRAPH <http://example/g> ;\nCLEAR SILENT GRAPH <http://example/g>\n\n",
                    kinds: ["create", "clear"],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query);
                    const kinds = result.units.map((unit) => unit.kind);

                    expect(kinds).toEqual(testCase.kinds);
                });
            });
        });

        describe("syntax errors", () => {
            // the error SparqlParser.parse throws, or null
            const syntaxError = function (query) {
                try {
                    SparqlParser.parse(query);
                    return null;
                } catch (e) {
                    return e;
                }
            };

            // start: the position the error reports
            describe("... should report the position of a syntax error", () => {
                [
                    {
                        name: "for an unknown keyword after the prologue, on its own line",
                        query: "PREFIX ex: <http://example/>\nSELEC ?s WHERE { ?s ?p ?o }",
                        start: { line: 2, column: 1 },
                    },
                    {
                        name: "for a missing closing brace, at the end of the input",
                        query: "SELECT ?s WHERE { ?s ?p ?o",
                        start: { line: 1, column: 27 },
                    },
                    {
                        name: "for a missing operand, at the closing parenthesis",
                        query: "SELECT ?s WHERE { ?s ?p ?o . FILTER(?o > ) }",
                        start: { line: 1, column: 42 },
                    },
                    {
                        name: "for a missing object, at the closing brace on a later line",
                        query: "SELECT ?s\nWHERE {\n  ?s ?p\n}",
                        start: { line: 4, column: 1 },
                    },
                    {
                        name: "for a missing object after a comment and an empty line",
                        query: "# comment\n\nSELECT ?s WHERE { ?s ?p }",
                        start: { offset: 35, line: 3, column: 25 },
                    },
                    {
                        // LENGTH is no SPARQL builtin
                        name: "for an unknown function, at its name",
                        query: "SELECT (LENGTH(?o) AS ?v) WHERE { ?s ?p ?o }",
                        start: { line: 1, column: 9 },
                    },
                    {
                        name: "for a builtin with too many arguments, at the extra comma",
                        query: "SELECT * WHERE { ?s ?p ?o FILTER(STRLEN(?o, 1)) }",
                        start: { line: 1, column: 43 },
                    },
                    {
                        name: "for a builtin without arguments called with one, at its parenthesis",
                        query: "SELECT * WHERE { ?s ?p ?o FILTER(RAND(?o)) }",
                        start: { line: 1, column: 38 },
                    },
                    {
                        name: "for an incomplete update, at the end of the input",
                        query: "INSERT DATA { <http://example/s> <http://example/p> ",
                        start: { line: 1, column: 53 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = syntaxError(testCase.query);

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            it("... should name the expected tokens, not the enclosing rule", () => {
                const error = syntaxError("SELECT ?s WHERE { ?s ?p ?o");

                expect(error && error.message).toContain('"}"');
                expect(error && error.message).not.toContain("QueryUnit");
            });

            it("... should name the expected terms for a missing object", () => {
                const error = syntaxError("SELECT ?s WHERE { ?s ?p }");

                expect(error && error.message).toContain("[93] Var");
                expect(error && error.message).toContain("[119] IRIref");
            });
        });
    });
});
