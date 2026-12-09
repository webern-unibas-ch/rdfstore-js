const AbstractQueryTree = require("../src/abstract_query_tree").AbstractQueryTree;
const SparqlParserError = require("../src/abstract_query_tree").SparqlParserError;
const NonSupportedSparqlFeatureError = require("../src/abstract_query_tree").NonSupportedSparqlFeatureError;
const SparqlParser = require("../src/parser");
const aqt = new AbstractQueryTree();

// parses a SELECT query and rewrites it into SPARQL algebra
const parseSelect = function (query) {
    return aqt.parseExecutableUnit(aqt.parseQueryString(query).units[0]);
};

describe("AbstractQueryTree", function () {
    it("should parse 'SELECT * { ?s ?p ?o }'", function () {
        const query = "SELECT * { ?s ?p ?o }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("BGP");
        expect(result.pattern.value.length).toBe(1);
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", function () {
        const query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("BGP");
        expect(result.pattern.value.length).toBe(2);
    });

    it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }'", function () {
        const query = "SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("UNION");
        expect(result.pattern.value.length).toBe(2);
        expect(result.pattern.value[0].kind).toBe("BGP");
        expect(result.pattern.value[0].value.length).toBe(1);
        expect(result.pattern.value[1].kind).toBe("BGP");
        expect(result.pattern.value[1].value.length).toBe(1);
    });

    it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } UNION {?s :p3 ?v3 } }'", function () {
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

    it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } }'", function () {
        const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.filter).toBe(true);
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.lvalue.value.length).toBe(1);
        expect(result.pattern.rvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.value.length).toBe(1);
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }'", function () {
        const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.lvalue.kind).toBe("BGP");
        expect(result.pattern.lvalue.rvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }'", function () {
        const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.filter.length).toBe(1);
        expect(result.pattern.filter[0].token).toBe("filter");
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse 'SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }'", function () {
        const query = "SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }";
        const result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.kind).toBe("UNION");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse a complex expression", function () {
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

    it("should collect the triples of 'SELECT * { ?s ?p ?o }'", function () {
        const query = "SELECT * { ?s ?p ?o }";
        const parsed = parseSelect(query);
        const patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
    });

    it("should collect the triples of 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", function () {
        const query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
        const parsed = parseSelect(query);
        const patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(2);
    });

    it("should collect the triples of a complex expression", function () {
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

    it("should collect the basic triples of 'SELECT * { GRAPH ?g { ?s ?p ?o } }'", function () {
        const query =
            "PREFIX : <http://example/>\
                 SELECT * { GRAPH ?g { ?s ?p ?o } }";
        const parsed = parseSelect(query);
        const patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
        expect(patterns[0].graph != null).toBe(true);
    });

    it("should collect the basic triples of 'SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }'", function () {
        const query =
            "PREFIX : <http://example/>\
                 SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }";
        const parsed = parseSelect(query);
        const patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
        expect(patterns[0].graph.value).toBe("http://test.com/graph1");
    });

    it("should bind variables in a query", function () {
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

    it("should bind variables in a query with complex filter expressions", function () {
        const query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3 && (?v1+?v1) < (5*?v1) && STR(?v1)) } }";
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

    it("should parse URIs with unescaped blank spaces", function () {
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

    it("should parse a simple path expression", function () {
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

    it("should parse a custom function", function () {
        const query = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(custom:hey(3,?date)) }";
        const result = parseSelect(query);
        expect(result.pattern.filter[0].value.token).toBe("expression");
        expect(result.pattern.filter[0].value.expressionType).toBe("custom");
        expect(result.pattern.filter[0].value.name).toBe("hey");
        expect(result.pattern.filter[0].value.args.length).toBe(2);
    });

    it("should parse the isUri, isURI and ISURI functions", function () {
        expect(function () {
            const query1 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isURI(?x)) }";
            const query2 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isuri(?x)) }";
            const query3 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(ISURI(?x)) }";
            const queries = [query1, query2, query3];
            for (let i = 0; i < queries.length; i++) {
                aqt.parseQueryString(queries[i]);
            }
        }).not.toThrow();
    });

    it("should parse HAVING clauses", function () {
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

    it("should parse double literals", function () {
        const doubles = ["1e0", "1.5E2", ".5e-3", "2E+1"];
        for (let i = 0; i < doubles.length; i++) {
            const result = parseSelect("SELECT ?s { ?s ?p " + doubles[i] + " }");
            const object = result.pattern.value[0].object;
            expect(object.type).toBe("http://www.w3.org/2001/XMLSchema#double");
            expect(object.value).toBe(doubles[i]);
        }
    });

    it("should match keywords in any case", function () {
        const queries = [
            'Select Distinct ?s Where { ?s ?p ?o Optional { ?s ?q ?x } Filter(Regex(Str(?o), "a") && Bound(?s)) } Group By ?s Having (Count(?o) > 0) Order By Desc(?s) Limit 1 Offset 0',
            "prefix ex: <http://example/> Insert Data { ex:s ex:p ex:o }",
            "Ask { ?s ?p ?o Minus { ?s a ?c } }",
            "Construct { ?s ?p ?o } From Named <http://example/g> Where { Graph ?g { ?s ?p ?o } Bind(IsIri(?s) As ?i) }",
        ];
        for (let i = 0; i < queries.length; i++) {
            expect(function () {
                aqt.parseQueryString(queries[i]);
            }).not.toThrow();
        }
        // 'a' is the only case-sensitive keyword
        expect(function () {
            aqt.parseQueryString("SELECT * { ?s A ?o }");
        }).toThrow();
    });

    it("should create a SparqlParserError", function () {
        const error = new SparqlParserError("Error parsing graph pattern");
        expect(error instanceof Error).toBe(true);
        expect(error.name).toBe("SparqlParserError");
        expect(error.message).toBe("Error parsing graph pattern");
        expect(new SparqlParserError().message).toBe("Error parsing SPARQL query");
    });

    it("should give its errors their own constructor and the stack of where they are created", function () {
        const createErrors = function () {
            return [new SparqlParserError("broken"), new NonSupportedSparqlFeatureError("VALUES")];
        };
        const [parserError, featureError] = createErrors();
        expect(parserError.constructor).toBe(SparqlParserError);
        expect(featureError.constructor).toBe(NonSupportedSparqlFeatureError);
        expect(featureError instanceof Error).toBe(true);
        expect(featureError.feature).toBe("VALUES");
        expect(featureError.message).toBe("SPARQL feature VALUES non supported");
        [parserError, featureError].forEach(function (error) {
            expect(error.stack).toContain(error.name + ": " + error.message);
            expect(error.stack).toContain("createErrors");
        });
    });

    describe("SPARQL 1.1 builtins", function () {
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
            names.forEach(function (name) {
                const call = parseFilter(name + "(" + args.join(", ") + ")");

                expect(call && call.builtincall).toBe(name.toLowerCase());
                expect(call && call.args.length).toBe(args.length);
            });
        };

        it("should parse RAND, NOW, UUID and STRUUID without arguments", function () {
            expectBuiltins(["RAND", "NOW", "UUID", "STRUUID"], []);
        });

        it("should parse the builtins with one argument", function () {
            expectBuiltins(
                ["STRLEN", "UCASE", "LCASE", "ENCODE_FOR_URI", "ABS", "CEIL", "FLOOR", "ROUND", "isNUMERIC"],
                ["?o"],
            );
            expectBuiltins(["YEAR", "MONTH", "DAY", "HOURS", "MINUTES", "SECONDS", "TIMEZONE", "TZ"], ["?o"]);
            expectBuiltins(["MD5", "SHA1", "SHA256", "SHA384", "SHA512"], ["?o"]);
        });

        it("should parse the builtins with two arguments", function () {
            expectBuiltins(["STRSTARTS", "STRENDS", "CONTAINS", "STRBEFORE", "STRAFTER"], ["?o", '"x"']);
            expectBuiltins(["STRLANG", "STRDT"], ["?o", "?t"]);
        });

        it("should parse CONCAT with any number of arguments", function () {
            expectBuiltins(["CONCAT"], []);
            expectBuiltins(["CONCAT"], ["?o"]);
            expectBuiltins(["CONCAT"], ["?o", '"-"', "?s"]);
        });

        it("should parse SUBSTR and REPLACE with and without their optional argument", function () {
            expectBuiltins(["SUBSTR"], ["?o", "1"]);
            expectBuiltins(["SUBSTR"], ["?o", "1", "2"]);
            expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"']);
            expectBuiltins(["REPLACE"], ["?o", '"a"', '"b"', '"i"']);
        });

        it("should match builtin names in any case", function () {
            expectBuiltins(["strlen", "isnumeric", "Encode_For_Uri"], ["?o"]);
            expectBuiltins(["StrStarts"], ["?o", '"x"']);
        });

        it("should parse SAMPLE with and without DISTINCT", function () {
            const sample = firstCall(SparqlParser.parse("SELECT (SAMPLE(?o) AS ?v) { ?s ?p ?o }"));
            const distinct = firstCall(SparqlParser.parse("SELECT (sample(DISTINCT ?o) AS ?v) { ?s ?p ?o }"));

            expect(sample && sample.aggregateType).toBe("sample");
            expect(sample && sample.distinct).toBe(null);
            expect(distinct && distinct.aggregateType).toBe("sample");
            expect(distinct && distinct.distinct).toBe("DISTINCT");
        });

        it("should parse a prefixed name that starts like a builtin as a function call", function () {
            const tree = SparqlParser.parse(
                "PREFIX strlen: <http://example/> SELECT * { ?s ?p ?o FILTER(strlen:f(?o)) }",
            );

            expect(firstCall(tree)).toBe(null);
            expect(tree.units[0].pattern.filters[0].value.expressionType).toBe("irireforfunction");
        });
    });

    describe("syntax errors", function () {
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
        ].forEach(function (testCase) {
            it(testCase.name, function () {
                const error = syntaxError(testCase.query);

                expect(error && error.name).toBe("SyntaxError");
                expect(error && error.location && error.location.start).toEqual(
                    jasmine.objectContaining(testCase.start),
                );
            });
        });

        it("should name the expected tokens, not the enclosing rule", function () {
            const error = syntaxError("SELECT ?s WHERE { ?s ?p ?o");

            expect(error && error.message).toContain('"}"');
            expect(error && error.message).not.toContain("QueryUnit");
        });

        it("should name the expected terms for a missing object", function () {
            const error = syntaxError("SELECT ?s WHERE { ?s ?p }");

            expect(error && error.message).toContain("[93] Var");
            expect(error && error.message).toContain("[119] IRIref");
        });
    });
});
