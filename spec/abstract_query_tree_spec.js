let AbstractQueryTree = require("../src/abstract_query_tree").AbstractQueryTree;
let aqt = new AbstractQueryTree();

// parses a SELECT query and rewrites it into SPARQL algebra
let parseSelect = function (query) {
    return aqt.parseExecutableUnit(aqt.parseQueryString(query).units[0]);
};

describe("AbstractQueryTree", function () {
    it("should parse 'SELECT * { ?s ?p ?o }'", function () {
        let query = "SELECT * { ?s ?p ?o }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("BGP");
        expect(result.pattern.value.length).toBe(1);
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", function () {
        let query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("BGP");
        expect(result.pattern.value.length).toBe(2);
    });

    it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }'", function () {
        let query = "SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("UNION");
        expect(result.pattern.value.length).toBe(2);
        expect(result.pattern.value[0].kind).toBe("BGP");
        expect(result.pattern.value[0].value.length).toBe(1);
        expect(result.pattern.value[1].kind).toBe("BGP");
        expect(result.pattern.value[1].value.length).toBe(1);
    });

    it("should parse 'SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } UNION {?s :p3 ?v3 } }'", function () {
        let query = "SELECT * { { ?s :p1 ?v1 } UNION {?s :p2 ?v2 } UNION {?s :p3 ?v3 } }";
        let result = parseSelect(query);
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
        let query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.filter).toBe(true);
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.lvalue.value.length).toBe(1);
        expect(result.pattern.rvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.value.length).toBe(1);
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }'", function () {
        let query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.lvalue.kind).toBe("BGP");
        expect(result.pattern.lvalue.rvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse 'SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }'", function () {
        let query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.filter.length).toBe(1);
        expect(result.pattern.filter[0].token).toBe("filter");
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse 'SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }'", function () {
        let query = "SELECT * { {?s :p1 ?v1} UNION {?s :p2 ?v2} OPTIONAL {?s :p3 ?v3} }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.kind).toBe("UNION");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should parse a complex expression", function () {
        let query =
            "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                 SELECT ?nameX ?nameY ?nickY\
                 WHERE\
                 { ?x foaf:knows ?y ;\
                   foaf:name ?nameX .\
                   ?y foaf:name ?nameY .\
                   OPTIONAL { ?y foaf:nick ?nickY }  }";
        let result = parseSelect(query);
        expect(result.pattern.kind).toBe("LEFT_JOIN");
        expect(result.pattern.lvalue.kind).toBe("BGP");
        expect(result.pattern.rvalue.kind).toBe("BGP");
    });

    it("should collect the triples of 'SELECT * { ?s ?p ?o }'", function () {
        let query = "SELECT * { ?s ?p ?o }";
        let parsed = parseSelect(query);
        let patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
    });

    it("should collect the triples of 'SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }'", function () {
        let query = "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }";
        let parsed = parseSelect(query);
        let patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(2);
    });

    it("should collect the triples of a complex expression", function () {
        let query =
            "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                 SELECT ?nameX ?nameY ?nickY\
                 WHERE\
                 { ?x foaf:knows ?y ;\
                   foaf:name ?nameX .\
                   ?y foaf:name ?nameY .\
                   OPTIONAL { ?y foaf:nick ?nickY }  }";
        let parsed = parseSelect(query);
        let patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(4);
    });

    it("should collect the basic triples of 'SELECT * { GRAPH ?g { ?s ?p ?o } }'", function () {
        let query =
            "PREFIX : <http://example/>\
                 SELECT * { GRAPH ?g { ?s ?p ?o } }";
        let parsed = parseSelect(query);
        let patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
        expect(patterns[0].graph != null).toBe(true);
    });

    it("should collect the basic triples of 'SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }'", function () {
        let query =
            "PREFIX : <http://example/>\
                 SELECT * { GRAPH <http://test.com/graph1> { ?s ?p ?o } }";
        let parsed = parseSelect(query);
        let patterns = aqt.collectBasicTriples(parsed);
        expect(patterns.length).toBe(1);
        expect(patterns[0].graph.value).toBe("http://test.com/graph1");
    });

    it("should bind variables in a query", function () {
        let query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3) } }";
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
        let query = "SELECT * { ?s :p1 ?v1 OPTIONAL {?s :p2 ?v2 FILTER(?v1<3 && (?v1+?v1) < (5*?v1) && STR(?v1)) } }";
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
        let query =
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
        let query = "SELECT * { ?s :p1/:p2/:p3 ?v1 }";
        let result = parseSelect(query);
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
        let query = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(custom:hey(3,?date)) }";
        let result = parseSelect(query);
        expect(result.pattern.filter[0].value.token).toBe("expression");
        expect(result.pattern.filter[0].value.expressionType).toBe("custom");
        expect(result.pattern.filter[0].value.name).toBe("hey");
        expect(result.pattern.filter[0].value.args.length).toBe(2);
    });

    it("should parse the isUri, isURI and ISURI functions", function () {
        expect(function () {
            let query1 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isURI(?x)) }";
            let query2 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(isuri(?x)) }";
            let query3 = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(ISURI(?x)) }";
            let queries = [query1, query2, query3];
            for (let i = 0; i < queries.length; i++) {
                aqt.parseQueryString(queries[i]);
            }
        }).not.toThrow();
    });

    it("should parse HAVING clauses", function () {
        let query =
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
        let doubles = ["1e0", "1.5E2", ".5e-3", "2E+1"];
        for (let i = 0; i < doubles.length; i++) {
            let result = parseSelect("SELECT ?s { ?s ?p " + doubles[i] + " }");
            let object = result.pattern.value[0].object;
            expect(object.type).toBe("http://www.w3.org/2001/XMLSchema#double");
            expect(object.value).toBe(doubles[i]);
        }
    });

    it("should match keywords in any case", function () {
        let queries = [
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
});

describe("SparqlParserError", function () {
    let SparqlParserError = require("../src/abstract_query_tree").SparqlParserError;

    it("should create a SparqlParserError", function () {
        let error = new SparqlParserError("Error parsing graph pattern");
        expect(error instanceof Error).toBe(true);
        expect(error.name).toBe("SparqlParserError");
        expect(error.message).toBe("Error parsing graph pattern");
        expect(new SparqlParserError().message).toBe("Error parsing SPARQL query");
    });
});
