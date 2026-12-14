const fs = require("node:fs");

const AbstractQueryTree = require("../src/abstract_query_tree").AbstractQueryTree;
const SparqlParserError = require("../src/abstract_query_tree").SparqlParserError;
const NonSupportedSparqlFeatureError = require("../src/abstract_query_tree").NonSupportedSparqlFeatureError;
const SparqlParser = require("../src/parser");

const { createEngine, execute } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

const aqt = new AbstractQueryTree();

// parses a SELECT query and rewrites it into SPARQL algebra
const parseSelect = function (query) {
    return aqt.parseExecutableUnit(aqt.parseQueryString(query).units[0]);
};

describe("AbstractQueryTree", () => {
    it("... should provide its functions", () => {
        const exported = Object.keys(require("../src/abstract_query_tree")).sort();
        const statics = Object.keys(AbstractQueryTree).sort();
        // the methods first, then the internal ones ("_"), each in alphabetical order
        const methods = Object.keys(AbstractQueryTree.prototype).sort(
            (a, b) => Number(a.startsWith("_")) - Number(b.startsWith("_")) || a.localeCompare(b),
        );

        expect(exported).toEqual(["AbstractQueryTree", "NonSupportedSparqlFeatureError", "SparqlParserError"]);
        expect(statics).toEqual([
            "inScopeVariables",
            "normalizePath",
            "pathLinks",
            "setExistsGraph",
            "translatePathExpressionsInBGP",
        ]);
        expect(methods).toEqual([
            "bind",
            "build",
            "collectBasicTriples",
            "parseExecutableUnit",
            "parseInsertData",
            "parseQueryString",
            "parseSelect",
            "_bindFilter",
            "_bindTripleContext",
            "_buildGroupGraphPattern",
        ]);
    });

    describe("#NonSupportedSparqlFeatureError()", () => {
        it("should give its errors their own constructor and the stack of where they are created", () => {
            const createErrors = function () {
                return [new SparqlParserError("broken"), new NonSupportedSparqlFeatureError("VALUES")];
            };
            const [parserError, featureError] = createErrors();
            expect(parserError.constructor).toBe(SparqlParserError);
            expect(featureError.constructor).toBe(NonSupportedSparqlFeatureError);
            expect(featureError instanceof Error).toBe(true);
            expect(featureError.feature).toBe("VALUES");
            expect(featureError.message).toBe("SPARQL feature VALUES non supported");
            [parserError, featureError].forEach((error) => {
                expect(error.stack).toContain(error.name + ": " + error.message);
                expect(error.stack).toContain("createErrors");
            });
        });
    });

    describe("#SparqlParserError()", () => {
        it("should create a SparqlParserError", () => {
            const error = new SparqlParserError("Error parsing graph pattern");
            expect(error instanceof Error).toBe(true);
            expect(error.name).toBe("SparqlParserError");
            expect(error.message).toBe("Error parsing graph pattern");
            expect(new SparqlParserError().message).toBe("Error parsing SPARQL query");
        });
    });

    describe("#bind()", () => {
        it("should bind variables in a query", () => {
            const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }";
            let result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.filter.length).toBe(1);
            expect(result.pattern.filter[0].token).toBe("filter");
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.kind).toBe("BGP");

            result = aqt.bind(result, { v1: { token: "uri", value: "http://test.com/somevalue" } });
            expect(result.pattern.filter[0].value.op1.value.value).toBe("http://test.com/somevalue");
            expect(result.pattern.lvalue.value[0].object.value).toBe("http://test.com/somevalue");
        });

        it("should bind variables in a query with complex filter expressions", () => {
            const query =
                "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3 && (?v1+?v1) < (5*?v1) && STR(?v1)) } }";
            let result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.filter.length).toBe(1);
            expect(result.pattern.filter[0].token).toBe("filter");
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.kind).toBe("BGP");

            result = aqt.bind(result, { v1: { token: "uri", value: "http://test.com/somevalue" } });
            expect(result.pattern.filter[0].value.operands[0].op1.value.value).toBe("http://test.com/somevalue");
            expect(result.pattern.filter[0].value.operands[1].op1.summand.value.value).toBe(
                "http://test.com/somevalue",
            );
            expect(result.pattern.filter[0].value.operands[1].op1.summands[0].expression.value.value).toBe(
                "http://test.com/somevalue",
            );
            expect(result.pattern.filter[0].value.operands[1].op2.factors[0].expression.value.value).toBe(
                "http://test.com/somevalue",
            );
            expect(result.pattern.filter[0].value.operands[2].args[0].value.value).toBe("http://test.com/somevalue");
        });
    });

    describe("#build()", () => {
        it("should parse 'SELECT * { ?s ?p ?o }'", () => {
            const query = "SELECT * { ?s ?p ?o }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("BGP");
            expect(result.pattern.value.length).toBe(1);
        });

        it("should parse 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", () => {
            const query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("BGP");
            expect(result.pattern.value.length).toBe(2);
        });

        it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }'", () => {
            const query = "SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("UNION");
            expect(result.pattern.value.length).toBe(2);
            expect(result.pattern.value[0].kind).toBe("BGP");
            expect(result.pattern.value[0].value.length).toBe(1);
            expect(result.pattern.value[1].kind).toBe("BGP");
            expect(result.pattern.value[1].value.length).toBe(1);
        });

        it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } UNION {?s :p3 ?v3 } }'", () => {
            const query = "SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } UNION {?s :p3 ?v3 } }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("UNION");
            expect(result.pattern.value.length).toBe(2);

            expect(result.pattern.value[0].kind).toBe("UNION");
            expect(result.pattern.value[0].value.length).toBe(2);

            expect(result.pattern.value[1].kind).toBe("BGP");
            expect(result.pattern.value[1].value.length).toBe(1);
            expect(result.pattern.value[1].value[0].object.value).toBe("v3");
            expect(result.pattern.value[1].value[0].object.token).toBe("var");

            expect(result.pattern.value[0].value[0].kind).toBe("BGP");
            expect(result.pattern.value[0].value[0].value.length).toBe(1);
            expect(result.pattern.value[0].value[0].value[0].object.value).toBe("v1");
            expect(result.pattern.value[0].value[1].kind).toBe("BGP");
            expect(result.pattern.value[0].value[1].value.length).toBe(1);
            expect(result.pattern.value[0].value[1].value[0].object.value).toBe("v2");
        });
    });

    describe("#collectBasicTriples()", () => {
        it("should collect the triples of 'SELECT * { ?s ?p ?o }'", () => {
            const query = "SELECT * { ?s ?p ?o }";
            const parsed = parseSelect(query);
            const patterns = aqt.collectBasicTriples(parsed);
            expect(patterns.length).toBe(1);
        });

        it("should collect the triples of 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", () => {
            const query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
            const parsed = parseSelect(query);
            const patterns = aqt.collectBasicTriples(parsed);
            expect(patterns.length).toBe(2);
        });

        it("should collect the triples of a complex expression", () => {
            const query =
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                 SELECT ?nameX ?nameY ?nickY\
                 WHERE\
                 { ?x foaf:knows ?y ;\
                   foaf:name ?nameX .\
                   ?y foaf:name ?nameY .\
                   OPTIONAL { ?y foaf:nick ?nickY }  }";
            const parsed = parseSelect(query);
            const patterns = aqt.collectBasicTriples(parsed);
            expect(patterns.length).toBe(4);
        });

        it("should collect the basic triples of 'SELECT * { GRAPH ?g { ?s ?p ?o } }'", () => {
            const query =
                "PREFIX : <http://example/>\
                 SELECT * { GRAPH ?g { ?s ?p ?o } }";
            const parsed = parseSelect(query);
            const patterns = aqt.collectBasicTriples(parsed);
            expect(patterns.length).toBe(1);
            expect(patterns[0].graph != null).toBe(true);
        });

        it("should collect the basic triples of 'SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }'", () => {
            const query =
                "PREFIX : <http://example/>\
                 SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }";
            const parsed = parseSelect(query);
            const patterns = aqt.collectBasicTriples(parsed);
            expect(patterns.length).toBe(1);
            expect(patterns[0].graph.value).toBe("http://test.com/graph1");
        });
    });

    describe("#parseQueryString()", () => {
        it("should parse a custom function", () => {
            const query = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(custom:hey(3,?date)) }";
            const result = parseSelect(query);
            expect(result.pattern.filter[0].value.token).toBe("expression");
            expect(result.pattern.filter[0].value.expressionType).toBe("custom");
            expect(result.pattern.filter[0].value.name).toBe("hey");
            expect(result.pattern.filter[0].value.args.length).toBe(2);
        });

        it("should parse the isUri, isURI and ISURI functions", () => {
            expect(() => {
                const query1 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isURI(?x)) }";
                const query2 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isuri(?x)) }";
                const query3 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(ISURI(?x)) }";
                const queries = [query1, query2, query3];
                for (let i = 0; i < queries.length; i++) {
                    aqt.parseQueryString(queries[i]);
                }
            }).not.toThrow();
        });

        it("should parse HAVING clauses", () => {
            const query =
                "SELECT ?s (COUNT(?o) AS ?count) { ?s ?p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1) (?count < 10) ORDER BY ?count LIMIT 5";
            let result = parseSelect(query);
            expect(result.having.length).toBe(2);
            expect(result.having[0].operator).toBe(">");
            expect(result.having[0].op1.expressionType).toBe("aggregate");
            expect(result.order.length).toBe(1);
            expect(result.limit).toBe(5);

            result = parseSelect("SELECT (COUNT(*) AS ?c) { ?s ?p ?o } having (COUNT(*) > 1)");
            expect(result.having.length).toBe(1);
        });

        describe("via a query", () => {
            describe("should reject an unimplemented function as unsupported, also without solutions", () => {
                // the first function of the query, in a pattern without solutions on an empty store
                const expectUnsupported = async function (query, name) {
                    const engine = await createEngine();

                    const err = await rejection(execute(engine, query));

                    expect(err && err.name)
                        .withContext(query)
                        .toBe("NonSupportedSparqlFeatureError");
                    expect(err && err.message)
                        .withContext(query)
                        .toBe(name + " is not supported");
                };

                it("for each unimplemented builtin", async () => {
                    const calls = {
                        COALESCE: "COALESCE(?o)",
                        IF: "IF(?o, 1, 2)",
                        IRI: "IRI(?o)",
                        URI: "URI(?o)",
                        RAND: "RAND()",
                        NOW: "NOW()",
                        UUID: "UUID()",
                        STRUUID: "STRUUID()",
                        STRLEN: "STRLEN(?o)",
                        UCASE: "UCASE(?o)",
                        LCASE: "LCASE(?o)",
                        ENCODE_FOR_URI: "ENCODE_FOR_URI(?o)",
                        ABS: "ABS(?o)",
                        CEIL: "CEIL(?o)",
                        FLOOR: "FLOOR(?o)",
                        ROUND: "ROUND(?o)",
                        YEAR: "YEAR(?o)",
                        MONTH: "MONTH(?o)",
                        DAY: "DAY(?o)",
                        HOURS: "HOURS(?o)",
                        MINUTES: "MINUTES(?o)",
                        SECONDS: "SECONDS(?o)",
                        TIMEZONE: "TIMEZONE(?o)",
                        TZ: "TZ(?o)",
                        MD5: "MD5(?o)",
                        SHA1: "SHA1(?o)",
                        SHA256: "SHA256(?o)",
                        SHA384: "SHA384(?o)",
                        SHA512: "SHA512(?o)",
                        ISNUMERIC: "isNUMERIC(?o)",
                        STRSTARTS: 'STRSTARTS(?o, "x")',
                        STRENDS: 'STRENDS(?o, "x")',
                        CONTAINS: 'CONTAINS(?o, "x")',
                        STRBEFORE: 'STRBEFORE(?o, "x")',
                        STRAFTER: 'STRAFTER(?o, "x")',
                        STRLANG: 'STRLANG(?o, "en")',
                        STRDT: "STRDT(?o, <http://example/t>)",
                        CONCAT: 'CONCAT(?o, "x")',
                        SUBSTR: "SUBSTR(?o, 1)",
                        REPLACE: 'REPLACE(?o, "a", "b")',
                    };
                    for (const name of Object.keys(calls)) {
                        await expectUnsupported("SELECT * { ?s ?p ?o FILTER(" + calls[name] + ") }", name);
                    }
                });

                [
                    { name: "for SAMPLE", query: "SELECT (SAMPLE(?o) AS ?v) { ?s ?p ?o }", builtin: "SAMPLE" },
                    { name: "in a BIND", query: "SELECT * { ?s ?p ?o BIND(STRLEN(?o) AS ?v) }", builtin: "STRLEN" },
                    {
                        name: "in a projected expression",
                        query: "SELECT (UCASE(?o) AS ?v) { ?s ?p ?o }",
                        builtin: "UCASE",
                    },
                    { name: "in ORDER BY", query: "SELECT * { ?s ?p ?o } ORDER BY LCASE(?o)", builtin: "LCASE" },
                    {
                        name: "in GROUP BY",
                        query: "SELECT ?v { ?s ?p ?o } GROUP BY (STRLEN(?o) AS ?v)",
                        builtin: "STRLEN",
                    },
                    {
                        name: "in HAVING",
                        query: "SELECT ?s { ?s ?p ?o } GROUP BY ?s HAVING (SAMPLE(?o) = 1)",
                        builtin: "SAMPLE",
                    },
                    {
                        name: "inside EXISTS",
                        query: 'SELECT * { ?s ?p ?o FILTER EXISTS { ?s ?p ?x FILTER(CONTAINS(?x, "a")) } }',
                        builtin: "CONTAINS",
                    },
                    {
                        name: "inside OPTIONAL",
                        query: "SELECT * { ?s ?p ?o OPTIONAL { ?s ?q ?x FILTER(ABS(?x) > 1) } }",
                        builtin: "ABS",
                    },
                    {
                        name: "in the WHERE of an update",
                        query: 'DELETE { ?s ?p ?o } WHERE { ?s ?p ?o FILTER(STRSTARTS(?o, "x")) }',
                        builtin: "STRSTARTS",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        await expectUnsupported(testCase.query, testCase.builtin);
                    });
                });
            });
        });
    });

    describe("#translatePathExpressionsInBGP()", () => {
        it("should parse a simple path expression", () => {
            const query = "SELECT * { ?s :p1/:p2/:p3 ?v1 }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("BGP");
            expect(result.pattern.value.length).toBe(3);
            expect(result.pattern.value[0].subject.value).toBe("s");
            expect(result.pattern.value[0].object.value.indexOf("fresh:")).toBe(0);
            expect(result.pattern.value[0].predicate.suffix).toBe("p1");
            expect(result.pattern.value[0].object.value).toBe(result.pattern.value[1].subject.value);
            expect(result.pattern.value[1].object.value).toBe(result.pattern.value[2].subject.value);
            expect(result.pattern.value[1].predicate.suffix).toBe("p2");
            expect(result.pattern.value[2].object.value).toBe("v1");
            expect(result.pattern.value[2].predicate.suffix).toBe("p3");
        });
    });

    describe("#_buildGroupGraphPattern()", () => {
        it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } }'", () => {
            const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.filter).toBe(true);
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.lvalue.value.length).toBe(1);
            expect(result.pattern.rvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.value.length).toBe(1);
        });

        it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }'", () => {
            const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.lvalue.kind).toBe("LEFT_JOIN");
            expect(result.pattern.lvalue.lvalue.kind).toBe("BGP");
            expect(result.pattern.lvalue.rvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.kind).toBe("BGP");
        });

        it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }'", () => {
            const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.filter.length).toBe(1);
            expect(result.pattern.filter[0].token).toBe("filter");
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.kind).toBe("BGP");
        });

        it("should parse 'SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }'", () => {
            const query = "SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.lvalue.kind).toBe("UNION");
            expect(result.pattern.rvalue.kind).toBe("BGP");
        });

        it("should parse a complex expression", () => {
            const query =
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                 SELECT ?nameX ?nameY ?nickY\
                 WHERE\
                 { ?x foaf:knows ?y ;\
                   foaf:name ?nameX .\
                   ?y foaf:name ?nameY .\
                   OPTIONAL { ?y foaf:nick ?nickY }  }";
            const result = parseSelect(query);
            expect(result.pattern.kind).toBe("LEFT_JOIN");
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue.kind).toBe("BGP");
        });

        describe("via a query", () => {
            it("should reject a BIND variable that is already in scope (BindScope)", async () => {
                // the variable of a BIND must not be in scope of the patterns before it (W3C syntax-BINDscope1-8)
                const w3c = function (n) {
                    return fs.readFileSync(__dirname + "/w3c/syntax-query/syntax-BINDscope" + n + ".rq").toString();
                };
                const prefixes = "PREFIX : <http://example/> ";
                const data = [];
                for (let i = 0; i < 150; i++) {
                    data.push(":s" + i + " :p " + i);
                }
                // [query, expected error name or null, expected result]
                const cases = [
                    [w3c(1), null],
                    [w3c(2), null],
                    [w3c(3), null],
                    [w3c(4), null],
                    [w3c(5), null],
                    [w3c(6), "SparqlParserError"],
                    [w3c(7), "SparqlParserError"],
                    [w3c(8), "SparqlParserError"],
                    [prefixes + "SELECT * { ?s :p ?o OPTIONAL { ?s :q ?x } BIND(1 AS ?x) }", "SparqlParserError"],
                    [prefixes + "SELECT * { BIND(1 AS ?x) BIND(2 AS ?x) }", "SparqlParserError"],
                    // EXISTS builds its pattern per solution, after a nextTick
                    [prefixes + "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s :p ?z BIND(1 AS ?z) } }", "SparqlParserError"],
                    [prefixes + "INSERT { :n :p ?o } WHERE { ?s :p ?o BIND(1 AS ?o) }", "SparqlParserError"],
                    [prefixes + "SELECT * { GRAPH ?g { ?s :p ?o } BIND(1 AS ?g) }", "SparqlParserError"],
                    [prefixes + "SELECT * { GRAPH ?g { SELECT ?s { ?s :p ?o } } }", "NonSupportedSparqlFeatureError"],
                    // likewise the variable of a SELECT expression
                    [prefixes + "SELECT (1 AS ?s) { ?s :p ?o }", "SparqlParserError"],
                    [prefixes + "SELECT (1 AS ?x) (2 AS ?x) {}", "SparqlParserError"],
                    [prefixes + "SELECT (?o AS ?g) { GRAPH ?g { ?s :p ?o } }", "SparqlParserError"],
                    [prefixes + "SELECT (COUNT(?o) AS ?o) { ?s :p ?o }", "SparqlParserError"],
                    [prefixes + "SELECT ?s (STR(?o) AS ?k) (?k AS ?m) { ?s :p ?o } LIMIT 1", null],
                    [prefixes + "SELECT (COUNT(?o) AS ?k) { ?s :p ?o } GROUP BY (STR(?s) AS ?k)", "SparqlParserError"],
                    [prefixes + "SELECT (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (STR(?o) AS ?o)", "SparqlParserError"],
                    [prefixes + "SELECT ?k (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY (STR(?s) AS ?k) LIMIT 1", null],
                    // DELETE WHERE takes a QuadPattern (a nested group is accepted)
                    [prefixes + "DELETE WHERE { ?s :p ?o FILTER(?o > 1) }", "SyntaxError"],
                    [prefixes + "DELETE WHERE { ?s :p ?o OPTIONAL { ?s :q ?x } }", "SyntaxError"],
                    [prefixes + "DELETE WHERE { { :s0 :p ?o } }", null],
                    [prefixes + "ASK { :s0 :p ?o }", null, false],
                    [prefixes + "ASK { :n :p ?o }", null, false],
                    [prefixes + "SELECT * { ?s :p{2} ?o FILTER(true) }", "NonSupportedSparqlFeatureError"],
                ];
                const engine = await createEngine();

                await execute(engine, prefixes + "INSERT DATA { " + data.join(" . ") + " }");

                for (const testCase of cases) {
                    let err = null;
                    const result = await execute(engine, testCase[0]).catch((e) => {
                        err = e;
                    });
                    if (testCase[1] == null) {
                        expect(err).withContext(testCase[0]).toBe(null);
                    } else {
                        expect(err != null && err.name)
                            .withContext(testCase[0])
                            .toBe(testCase[1]);
                    }
                    if (testCase.length > 2) {
                        expect(result).withContext(testCase[0]).toBe(testCase[2]);
                    }
                }
            });
        });
    });

    it("should parse URIs with unescaped blank spaces", () => {
        const query =
            "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 <http://prauw.cs.vu.nl/foaf/Jan Top.rdf> FILTER(?v1<3 && (?v1+?v1) < (5*?v1) && STR(?v1)) } }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.filter.length).toBe(1);
        expect(result.pattern.filter[0].token).toBe("filter");
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");

        result = aqt.bind(result, { v1: { token: "uri", value: "http://test.com/somevalue" } });
        expect(result.pattern.filter[0].value.operands[0].op1.value.value).toBe("http://test.com/somevalue");
        expect(result.pattern.filter[0].value.operands[1].op1.summand.value.value).toBe("http://test.com/somevalue");
        expect(result.pattern.filter[0].value.operands[1].op1.summands[0].expression.value.value).toBe(
            "http://test.com/somevalue",
        );
        expect(result.pattern.filter[0].value.operands[1].op2.factors[0].expression.value.value).toBe(
            "http://test.com/somevalue",
        );
        expect(result.pattern.filter[0].value.operands[2].args[0].value.value).toBe("http://test.com/somevalue");
    });

    it("should parse double literals", () => {
        const doubles = ["1e0", "1.5E2", ".5e-3", "2E+1"];
        for (let i = 0; i < doubles.length; i++) {
            const result = parseSelect("SELECT ?s { ?s ?p " + doubles[i] + " }");
            const object = result.pattern.value[0].object;
            expect(object.type).toBe("http://www.w3.org/2001/XMLSchema#double");
            expect(object.value).toBe(doubles[i]);
        }
    });

    it("should match keywords in any case", () => {
        const queries = [
            'Select Distinct ?s Where { ?s ?p ?o Optional { ?s ?q ?x } Filter(Regex(Str(?o), "a") && Bound(?s)) } Group By ?s Having (Count(?o) > 0) Order By Desc(?s) Limit 1 Offset 0',
            "prefix ex: <http://example/> Insert Data { ex:s ex:p ex:o }",
            "Ask { ?s ?p ?o Minus { ?s a ?c } }",
            "Construct { ?s ?p ?o } From Named <http://example/g> Where { Graph ?g { ?s ?p ?o } Bind(IsIri(?s) As ?i) }",
        ];
        for (let i = 0; i < queries.length; i++) {
            expect(() => {
                aqt.parseQueryString(queries[i]);
            }).not.toThrow();
        }
        // 'a' is the only case-sensitive keyword
        expect(() => {
            aqt.parseQueryString("SELECT * { ?s A ?o }");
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

        it("should parse RAND, NOW, UUID and STRUUID without arguments", () => {
            expectBuiltins(["RAND", "NOW", "UUID", "STRUUID"], []);
        });

        it("should parse the builtins with one argument", () => {
            expectBuiltins(
                ["STRLEN", "UCASE", "LCASE", "ENCODE_FOR_URI", "ABS", "CEIL", "FLOOR", "ROUND", "isNUMERIC"],
                ["?o"],
            );
            expectBuiltins(["YEAR", "MONTH", "DAY", "HOURS", "MINUTES", "SECONDS", "TIMEZONE", "TZ"], ["?o"]);
            expectBuiltins(["MD5", "SHA1", "SHA256", "SHA384", "SHA512"], ["?o"]);
        });

        it("should parse the builtins with two arguments", () => {
            expectBuiltins(["STRSTARTS", "STRENDS", "CONTAINS", "STRBEFORE", "STRAFTER"], ["?o", '"x"']);
            expectBuiltins(["STRLANG", "STRDT"], ["?o", "?t"]);
        });

        it("should parse CONCAT with any number of arguments", () => {
            expectBuiltins(["CONCAT"], []);
            expectBuiltins(["CONCAT"], ["?o"]);
            expectBuiltins(["CONCAT"], ["?o", '"-"', "?s"]);
        });

        it("should parse SUBSTR and REPLACE with and without their optional argument", () => {
            expectBuiltins(["SUBSTR"], ["?o", "1"]);
            expectBuiltins(["SUBSTR"], ["?o", "1", "2"]);
            expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"']);
            expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"', '"i"']);
        });

        it("should match builtin names in any case", () => {
            expectBuiltins(["strlen", "isnumeric", "Encode_For_Uri"], ["?o"]);
            expectBuiltins(["StrStarts"], ["?o", '"x"']);
        });

        it("should parse SAMPLE with and without DISTINCT", () => {
            const sample = firstCall(SparqlParser.parse("SELECT (SAMPLE(?o) AS ?v) { ?s ?p ?o }"));
            const distinct = firstCall(SparqlParser.parse("SELECT (sample(DISTINCT ?o) AS ?v) { ?s ?p ?o }"));

            expect(sample && sample.aggregateType).toBe("sample");
            expect(sample && sample.distinct).toBe(null);
            expect(distinct && distinct.aggregateType).toBe("sample");
            expect(distinct && distinct.distinct).toBe("DISTINCT");
        });

        it("should parse a prefixed name that starts like a builtin as a function call", () => {
            const tree = SparqlParser.parse(
                "PREFIX strlen: <http://example/> SELECT * { ?s ?p ?o FILTER(strlen:f(?o)) }",
            );

            expect(firstCall(tree)).toBe(null);
            expect(tree.units[0].pattern.filters[0].value.expressionType).toBe("irireforfunction");
        });
    });

    describe("syntax errors", () => {
        // the error parseQueryString throws, or null
        const syntaxError = function (query) {
            try {
                aqt.parseQueryString(query);
                return null;
            } catch (e) {
                return e;
            }
        };

        [
            {
                name: "should report an unknown keyword after the prologue on its own line",
                query: "PREFIX ex: <http://example/>\nSELEC ?s WHERE { ?s ?p ?o }",
                start: { line: 2, column: 1 },
            },
            {
                name: "should report a missing closing brace at the end of the input",
                query: "SELECT ?s WHERE { ?s ?p ?o",
                start: { line: 1, column: 27 },
            },
            {
                name: "should report a missing operand at the closing parenthesis",
                query: "SELECT ?s WHERE { ?s ?p ?o . FILTER(?o > ) }",
                start: { line: 1, column: 42 },
            },
            {
                name: "should report a missing object at the closing brace on a later line",
                query: "SELECT ?s\nWHERE {\n  ?s ?p\n}",
                start: { line: 4, column: 1 },
            },
            {
                // LENGTH is no SPARQL builtin
                name: "should report an unknown function at its name",
                query: "SELECT (LENGTH(?o) AS ?v) WHERE { ?s ?p ?o }",
                start: { line: 1, column: 9 },
            },
            {
                name: "should report a builtin with too many arguments at the extra comma",
                query: "SELECT * WHERE { ?s ?p ?o FILTER(STRLEN(?o, 1)) }",
                start: { line: 1, column: 43 },
            },
            {
                name: "should report a builtin without arguments called with one at its parenthesis",
                query: "SELECT * WHERE { ?s ?p ?o FILTER(RAND(?o)) }",
                start: { line: 1, column: 38 },
            },
            {
                name: "should report an incomplete update at the end of the input",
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

        it("should name the expected tokens, not the enclosing rule", () => {
            const error = syntaxError("SELECT ?s WHERE { ?s ?p ?o");

            expect(error && error.message).toContain('"}"');
            expect(error && error.message).not.toContain("QueryUnit");
        });

        it("should name the expected terms for a missing object", () => {
            const error = syntaxError("SELECT ?s WHERE { ?s ?p }");

            expect(error && error.message).toContain("[93] Var");
            expect(error && error.message).toContain("[119] IRIref");
        });
    });
});
