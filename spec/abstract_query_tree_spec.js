const fs = require("node:fs");

const AbstractQueryTree = require("../src/abstract_query_tree").AbstractQueryTree;
const SparqlParserError = require("../src/abstract_query_tree").SparqlParserError;
const NonSupportedSparqlFeatureError = require("../src/abstract_query_tree").NonSupportedSparqlFeatureError;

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
});
