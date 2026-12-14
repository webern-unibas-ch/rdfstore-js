const fs = require("node:fs");

const AbstractQueryTree = require("../src/abstract_query_tree").AbstractQueryTree;
const SparqlParserError = require("../src/abstract_query_tree").SparqlParserError;
const NonSupportedSparqlFeatureError = require("../src/abstract_query_tree").NonSupportedSparqlFeatureError;

const { createEngine, executableUnit, execute, expression, selectUnit } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");
const { iri, literal, NS, quad, variable } = require("./helpers/term_helper");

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

        it("... should replace a bound graph variable and match the patterns inside GRAPH against its value", () => {
            const pattern = executableUnit("SELECT * { GRAPH ?g { ?s :p ?o } }").pattern;

            const result = aqt.bind(pattern, { g: iri(NS.ex + "g") });

            expect(result.graph).toEqual(iri(NS.ex + "g"));
            expect(result.internal).toBe(null);
            expect(result.value.value[0].graph).toEqual(iri(NS.ex + "g"));
        });

        it("... should bind the patterns inside GRAPH and keep an unbound graph variable", () => {
            const pattern = executableUnit("SELECT * { GRAPH ?g { ?s :p ?o } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.graph).toEqual(variable("g"));
            expect(result.internal).toEqual(variable(jasmine.stringMatching(/^graph:\d+$/)));
            expect(result.value.value[0].subject).toEqual(iri(NS.ex + "a"));
            expect(result.value.value[0].graph).toEqual(result.internal);
        });

        // bindings: the variables bound; subject, object: the expected ends of the path
        describe("... should replace the bound ends of a property path", () => {
            [
                {
                    name: "for a bound subject",
                    bindings: { s: iri(NS.ex + "a") },
                    subject: iri(NS.ex + "a"),
                    object: variable("o"),
                },
                {
                    name: "for a bound object",
                    bindings: { o: iri(NS.ex + "b") },
                    subject: variable("s"),
                    object: iri(NS.ex + "b"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const pattern = executableUnit("SELECT * { ?s :p* ?o }").pattern;

                    const result = aqt.bind(pattern, testCase.bindings);

                    expect(result.value[0].kind).toBe("PATH");
                    expect(result.value[0].subject).toEqual(testCase.subject);
                    expect(result.value[0].object).toEqual(testCase.object);
                });
            });
        });

        it("... should bind both sides of a UNION", () => {
            const pattern = executableUnit("SELECT * { { ?s :p ?o } UNION { ?s :q ?o } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.value[0].value[0].subject).toEqual(iri(NS.ex + "a"));
            expect(result.value[1].value[0].subject).toEqual(iri(NS.ex + "a"));
        });

        it("... should bind both sides of a join", () => {
            const pattern = executableUnit("SELECT * { { ?s :p ?o } { ?s :q ?x } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.kind).toBe("JOIN");
            expect(result.lvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
            expect(result.rvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
        });

        it("... should bind the filters and the pattern of a FILTER", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o FILTER(?o) }").pattern;

            const result = aqt.bind(pattern, { o: iri(NS.ex + "b") });

            expect(result.filter[0].value.value).toEqual(iri(NS.ex + "b"));
            expect(result.value.value[0].object).toEqual(iri(NS.ex + "b"));
        });

        it("... should bind the expressions and the pattern of a BIND", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o BIND(?o AS ?a) }").pattern;

            const result = aqt.bind(pattern, { o: iri(NS.ex + "b") });

            expect(result.binds[0].expression.value).toEqual(iri(NS.ex + "b"));
            expect(result.binds[0].as).toEqual(variable("a"));
            expect(result.value.value[0].object).toEqual(iri(NS.ex + "b"));
        });

        it("... should leave an empty pattern unchanged", () => {
            const pattern = executableUnit("SELECT * {}").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result).toEqual({ kind: "EMPTY_PATTERN" });
        });

        it("... should throw for an unknown kind of pattern", () => {
            const call = () => aqt.bind({ kind: "unknown" }, {});

            expect(call).toThrowError("Unknown pattern: unknown");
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

        it("... should match the patterns inside GRAPH <iri> against that graph", () => {
            const node = selectUnit("SELECT * { GRAPH <http://example/g> { ?s :p ?o } }").pattern;

            const result = aqt.build(node, {}, null);

            expect(result.kind).toBe("GRAPH");
            expect(result.internal).toBe(null);
            expect(result.value.value[0].graph).toEqual(jasmine.objectContaining(iri(NS.ex + "g")));
        });

        it("... should match the patterns inside GRAPH ?g against an internal variable", () => {
            const node = selectUnit("SELECT * { GRAPH ?g { ?s :p ?o } }").pattern;

            const result = aqt.build(node, {}, null);

            expect(result.graph).toEqual(variable("g"));
            expect(result.internal).toEqual(variable(jasmine.stringMatching(/^graph:\d+$/)));
            expect(result.value.value[0].graph).toEqual(result.internal);
        });

        it("... should give the triple patterns of a basic graph pattern the active graph", () => {
            const node = selectUnit("SELECT * { ?s :p ?o }").pattern.patterns[0];

            const result = aqt.build(node, {}, iri(NS.ex + "g"));

            expect(result.kind).toBe("BGP");
            expect(result.value[0].graph).toEqual(iri(NS.ex + "g"));
        });

        it("... should throw a NonSupportedSparqlFeatureError for an unknown kind of graph pattern", () => {
            const call = () => aqt.build({ token: "subselect" }, {}, null);

            expect(call).toThrowError(
                NonSupportedSparqlFeatureError,
                "Non implemented SPARQL graph pattern: 'subselect'",
            );
        });

        it("... should throw a SparqlParserError for a node without a token", () => {
            const call = () => aqt.build({}, {}, null);

            expect(call).toThrowError(SparqlParserError, "Error parsing graph pattern: '{}'");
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

        it("... should collect a triple pattern for each IRI of a property path", () => {
            const parsed = executableUnit("SELECT * { ?s <http://example/p>/<http://example/q>* ?o }");

            const patterns = aqt.collectBasicTriples(parsed);

            expect(patterns).toEqual([
                {
                    subject: variable("path:s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p")),
                    object: variable("path:o"),
                },
                {
                    subject: variable("path:s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "q")),
                    object: variable("path:o"),
                },
            ]);
        });

        it("... should give the triple patterns of a property path inside GRAPH its graph", () => {
            const parsed = executableUnit("SELECT * { GRAPH <http://example/g> { ?s <http://example/p>* ?o } }");

            const patterns = aqt.collectBasicTriples(parsed);

            expect(patterns).toEqual([
                {
                    subject: variable("path:s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p")),
                    object: variable("path:o"),
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
            ]);
        });

        // predicates: the local names of the predicates collected, in order
        describe("... should collect the triple patterns of every part", () => {
            [
                {
                    name: "for a UNION",
                    query: "SELECT * { { ?s :p ?o } UNION { ?s :q ?o } }",
                    predicates: ["p", "q"],
                },
                { name: "for a join", query: "SELECT * { { ?s :p ?o } { ?s :q ?o } }", predicates: ["p", "q"] },
                { name: "for a FILTER", query: "SELECT * { ?s :p ?o FILTER(?o) }", predicates: ["p"] },
                { name: "for a BIND", query: "SELECT * { ?s :p ?o BIND(?o AS ?a) }", predicates: ["p"] },
                {
                    name: "for triple patterns and a property path",
                    query: "SELECT * { ?s :p ?o . ?s :q* ?o }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for the pattern of a CONSTRUCT, not its template",
                    query: "CONSTRUCT { ?s :r ?o } WHERE { ?s :p ?o }",
                    predicates: ["p"],
                },
                { name: "for an empty pattern", query: "SELECT * {}", predicates: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const parsed = executableUnit(testCase.query);

                    const patterns = aqt.collectBasicTriples(parsed);
                    const predicates = patterns.map((pattern) => pattern.predicate.suffix);

                    expect(predicates).toEqual(testCase.predicates);
                });
            });
        });

        it("... should throw for an unknown kind of pattern", () => {
            const call = () => aqt.collectBasicTriples({ kind: "unknown" });

            expect(call).toThrowError("Unknown pattern: unknown");
        });
    });

    describe("#inScopeVariables()", () => {
        // variables: the variables in scope of the query's pattern, sorted
        describe("... should give the variables in scope of a pattern", () => {
            [
                { name: "for a triple pattern", query: "SELECT * { ?s ?p ?o }", variables: ["o", "p", "s"] },
                { name: "for a triple pattern with IRIs", query: "SELECT * { ?s :p :o }", variables: ["s"] },
                {
                    name: "for triple patterns and a property path",
                    query: "SELECT * { ?s :p* ?o . ?a :b ?c }",
                    variables: ["a", "c", "o", "s"],
                },
                { name: "for a property path from an IRI", query: "SELECT * { :a :p* ?o }", variables: ["o"] },
                {
                    name: "for a UNION",
                    query: "SELECT * { { ?a :p ?b } UNION { ?c :p ?d } }",
                    variables: ["a", "b", "c", "d"],
                },
                {
                    name: "for an OPTIONAL",
                    query: "SELECT * { ?a :p ?b OPTIONAL { ?a :q ?c } }",
                    variables: ["a", "b", "c"],
                },
                { name: "for a join", query: "SELECT * { { ?a :p ?b } { ?a :q ?c } }", variables: ["a", "b", "c"] },
                { name: "for GRAPH ?g", query: "SELECT * { GRAPH ?g { ?s :p ?o } }", variables: ["g", "o", "s"] },
                { name: "for GRAPH <iri>", query: "SELECT * { GRAPH :g { ?s :p ?o } }", variables: ["o", "s"] },
                { name: "for a FILTER", query: "SELECT * { ?s :p ?o FILTER(?x) }", variables: ["o", "s"] },
                { name: "for a BIND", query: "SELECT * { ?s :p ?o BIND(1 AS ?a) }", variables: ["a", "o", "s"] },
                { name: "for an empty pattern", query: "SELECT * {}", variables: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const pattern = executableUnit(testCase.query).pattern;

                    const result = AbstractQueryTree.inScopeVariables(pattern, {});
                    const variables = Object.keys(result).sort();

                    expect(variables).toEqual(testCase.variables);
                });
            });
        });

        it("... should add the variables to the object it is given", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o }").pattern;
            const acum = { x: true };

            const result = AbstractQueryTree.inScopeVariables(pattern, acum);

            expect(result).toBe(acum);
            expect(result).toEqual({ x: true, s: true, o: true });
        });
    });

    describe("#normalizePath()", () => {
        // the predicate of the triple pattern ?s <path> ?o, as the parser gives it
        const predicate = (path) =>
            selectUnit("SELECT * { ?s " + path + " ?o }").pattern.patterns[0].triplesContext[0].predicate;
        // the links of the paths below
        const P = { type: "link", iri: jasmine.objectContaining(iri(NS.ex + "p")) };
        const Q = { type: "link", iri: jasmine.objectContaining(iri(NS.ex + "q")) };

        // path: the property path of the query; tree: the expected result
        describe("... should give the path as a tree", () => {
            [
                { name: "for an IRI", path: "<http://example/p>", tree: P },
                {
                    name: "for a sequence",
                    path: "<http://example/p>/<http://example/q>",
                    tree: { type: "seq", paths: [P, Q] },
                },
                {
                    name: "for an alternative",
                    path: "<http://example/p>|<http://example/q>",
                    tree: { type: "alt", paths: [P, Q] },
                },
                { name: "for an inverse path", path: "^<http://example/p>", tree: { type: "inverse", path: P } },
                { name: "for *", path: "<http://example/p>*", tree: { type: "zeroOrMore", path: P } },
                { name: "for +", path: "<http://example/p>+", tree: { type: "oneOrMore", path: P } },
                { name: "for ?", path: "<http://example/p>?", tree: { type: "zeroOrOne", path: P } },
                {
                    name: "for a group with a modifier",
                    path: "(<http://example/p>/<http://example/q>)*",
                    tree: { type: "zeroOrMore", path: { type: "seq", paths: [P, Q] } },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = predicate(testCase.path);

                    const result = AbstractQueryTree.normalizePath(node);

                    expect(result).toEqual(testCase.tree);
                });
            });
        });

        // node: the path as the parser gives it
        describe("... should throw a NonSupportedSparqlFeatureError", () => {
            [
                {
                    name: "for a negated property set",
                    node: predicate("!<http://example/p>"),
                    message: "Negated property sets (!) in property paths are not supported",
                },
                {
                    name: "for a {n,m} modifier",
                    node: predicate("<http://example/p>{2}"),
                    message: "Property path modifiers {n,m} are not supported",
                },
                {
                    name: "for an unknown kind of path",
                    node: { token: "path", kind: "unknown" },
                    message: "SPARQL feature path expression unknown non supported",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => AbstractQueryTree.normalizePath(testCase.node);

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, testCase.message);
                });
            });
        });
    });

    describe("#parseExecutableUnit()", () => {
        describe("... should build the pattern of a query or an update with a WHERE", () => {
            [
                { name: "for a SELECT", query: "SELECT * { ?s :p ?o }" },
                { name: "for an ASK", query: "ASK { ?s :p ?o }" },
                { name: "for a CONSTRUCT", query: "CONSTRUCT { ?s :q ?o } WHERE { ?s :p ?o }" },
                { name: "for a DELETE/INSERT", query: "DELETE { ?s :p ?o } WHERE { ?s :p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = aqt.parseExecutableUnit(unit);

                    expect(result.pattern.kind).toBe("BGP");
                });
            });
        });

        describe("... should return the other updates unchanged", () => {
            [
                { name: "for INSERT DATA", query: "INSERT DATA { :a :p :b }" },
                { name: "for DELETE DATA", query: "DELETE DATA { :a :p :b }" },
                { name: "for LOAD", query: "LOAD <http://example/doc>" },
                { name: "for CLEAR", query: "CLEAR GRAPH <http://example/g>" },
                { name: "for DROP", query: "DROP GRAPH <http://example/g>" },
                { name: "for CREATE", query: "CREATE GRAPH <http://example/g>" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);
                    const copy = structuredClone(unit);

                    const result = aqt.parseExecutableUnit(unit);

                    expect(result).toBe(unit);
                    expect(result).toEqual(copy);
                });
            });
        });

        it("... should throw for an unknown kind of unit", () => {
            const call = () => aqt.parseExecutableUnit({ kind: "move" });

            expect(call).toThrowError("unknown executable unit: move");
        });
    });

    describe("#parseInsertData()", () => {
        it("... should return the unit unchanged", () => {
            const unit = selectUnit("INSERT DATA { :a :p :b }");

            const result = aqt.parseInsertData(unit);

            expect(result).toBe(unit);
        });

        it("... should return null for a missing unit", () => {
            const result = aqt.parseInsertData(null);

            expect(result).toBe(null);
        });
    });

    describe("#parseQueryString()", () => {
        it("... should give the syntax tree of the query", () => {
            const result = aqt.parseQueryString("SELECT * { ?s :p ?o }");

            expect(result.units[0].kind).toBe("select");
            expect(result.units[0].pattern.token).toBe("groupgraphpattern");
        });

        it("... should reject VALUES after a query", () => {
            const call = () => aqt.parseQueryString("SELECT * { ?s :p ?o } VALUES ?s { :a }");

            expect(call).toThrowError(NonSupportedSparqlFeatureError, "VALUES is not supported");
        });

        it("... should reject a custom function that is not registered", () => {
            const call = () => aqt.parseQueryString("SELECT * { ?s :p ?o FILTER(custom:hey(?o)) }", {});

            expect(call).toThrowError(NonSupportedSparqlFeatureError, "custom:hey is not supported");
        });

        // customFns: the registered custom functions passed
        describe("... should accept a custom function call", () => {
            [
                { name: "for a registered function", customFns: { hey: () => null } },
                { name: "without the registered functions", customFns: undefined },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT * { ?s :p ?o FILTER(custom:hey(?o)) }";

                    const result = aqt.parseQueryString(query, testCase.customFns);

                    expect(result.units[0].pattern.filters[0].value.expressionType).toBe("custom");
                });
            });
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

    describe("#parseSelect()", () => {
        it("... should build the pattern and keep the unit", () => {
            const unit = selectUnit("SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s (STR(?o) AS ?k)");

            const result = aqt.parseSelect(unit);

            expect(result).toBe(unit);
            expect(result.pattern.kind).toBe("BGP");
        });

        it("... should match the pattern against the active graph it is given", () => {
            const unit = selectUnit("SELECT * { ?s :p ?o }");

            const result = aqt.parseSelect(unit, iri(NS.ex + "g"));

            expect(result.pattern.value[0].graph).toEqual(iri(NS.ex + "g"));
        });

        it("... should return null for a missing unit", () => {
            const result = aqt.parseSelect(null);

            expect(result).toBe(null);
        });

        describe("... should throw a SparqlParserError for an expression variable already in scope", () => {
            [
                {
                    name: "in GROUP BY",
                    query: "SELECT ?k { ?s :p ?k } GROUP BY (STR(?s) AS ?k)",
                    message: "GROUP BY: variable ?k is already in scope",
                },
                {
                    name: "in SELECT",
                    query: "SELECT (1 AS ?s) { ?s :p ?o }",
                    message: "SELECT: variable ?s is already in scope",
                },
                {
                    name: "in SELECT, from GROUP BY",
                    query: "SELECT (COUNT(?o) AS ?k) { ?s :p ?o } GROUP BY (STR(?s) AS ?k)",
                    message: "SELECT: variable ?k is already in scope",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const call = () => aqt.parseSelect(unit);

                    expect(call).toThrowError(SparqlParserError, testCase.message);
                });
            });
        });
    });

    describe("#pathLinks()", () => {
        it("... should give the IRIs of all links of a path, in order", () => {
            const path = {
                type: "seq",
                paths: [
                    { type: "link", iri: iri(NS.ex + "p") },
                    { type: "inverse", path: { type: "link", iri: iri(NS.ex + "q") } },
                    {
                        type: "zeroOrMore",
                        path: {
                            type: "alt",
                            paths: [
                                { type: "link", iri: iri(NS.ex + "r") },
                                { type: "link", iri: iri(NS.ex + "s") },
                            ],
                        },
                    },
                ],
            };

            const result = AbstractQueryTree.pathLinks(path, []);

            expect(result).toEqual([iri(NS.ex + "p"), iri(NS.ex + "q"), iri(NS.ex + "r"), iri(NS.ex + "s")]);
        });

        it("... should add the IRIs to the list it is given", () => {
            const acum = [iri(NS.ex + "a")];

            const result = AbstractQueryTree.pathLinks({ type: "link", iri: iri(NS.ex + "p") }, acum);

            expect(result).toBe(acum);
            expect(result).toEqual([iri(NS.ex + "a"), iri(NS.ex + "p")]);
        });
    });

    describe("#setExistsGraph()", () => {
        it("... should give each EXISTS and NOT EXISTS of an expression the graph", () => {
            const filter = expression("EXISTS { ?s :p ?o } && NOT EXISTS { ?s :q ?o }");

            AbstractQueryTree.setExistsGraph(filter, iri(NS.ex + "g"));

            expect(filter.operands[0].graph).toEqual(iri(NS.ex + "g"));
            expect(filter.operands[1].graph).toEqual(iri(NS.ex + "g"));
            expect(filter.graph).toBe(undefined);
        });

        it("... should leave an expression without EXISTS unchanged", () => {
            const filter = expression("BOUND(?x) && ?y");
            const copy = structuredClone(filter);

            AbstractQueryTree.setExistsGraph(filter, iri(NS.ex + "g"));

            expect(filter).toEqual(copy);
        });
    });

    describe("#translatePathExpressionsInBGP()", () => {
        // the basic graph pattern of the triple patterns, as build passes it
        const bgpOf = (triples) => ({
            kind: "BGP",
            value: selectUnit("SELECT * { " + triples + " }").pattern.patterns[0].triplesContext,
        });

        it("... should keep a basic graph pattern without paths", () => {
            const bgp = bgpOf("?s <http://example/p> ?o");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});

            expect(result).toBe(bgp);
            expect(result.value).toEqual([
                {
                    subject: variable("s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p")),
                    object: variable("o"),
                },
            ]);
        });

        it("... should run an inverse path backwards", () => {
            const bgp = bgpOf("?s ^<http://example/p> ?o");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});

            expect(result.value).toEqual([
                {
                    subject: variable("o"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p")),
                    object: variable("s"),
                },
            ]);
        });

        it("... should give the triple patterns of a sequence the graph of the path", () => {
            const bgp = bgpOf("?s <http://example/p>/<http://example/q> ?o");
            bgp.value[0].graph = iri(NS.ex + "g");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});

            expect(result.value).toEqual([
                {
                    subject: variable("s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p")),
                    object: variable(jasmine.stringMatching(/^fresh:\d+$/)),
                    graph: iri(NS.ex + "g"),
                },
                {
                    subject: result.value[0].object,
                    predicate: jasmine.objectContaining(iri(NS.ex + "q")),
                    object: variable("o"),
                    graph: iri(NS.ex + "g"),
                },
            ]);
        });

        it("... should turn any other path into a PATH node after the triple patterns", () => {
            const bgp = bgpOf("?s <http://example/p>* ?o . ?a <http://example/q> ?b");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});

            expect(result).toEqual({
                kind: "BGP_SCOPE",
                value: [
                    {
                        kind: "BGP",
                        value: [
                            {
                                subject: variable("a"),
                                predicate: jasmine.objectContaining(iri(NS.ex + "q")),
                                object: variable("b"),
                            },
                        ],
                        scoped: true,
                    },
                    {
                        kind: "PATH",
                        subject: variable("s"),
                        path: {
                            type: "zeroOrMore",
                            path: { type: "link", iri: jasmine.objectContaining(iri(NS.ex + "p")) },
                        },
                        object: variable("o"),
                    },
                ],
            });
        });

        it("... should give a PATH node the graph of the path", () => {
            const bgp = bgpOf("?s <http://example/p>+ ?o");
            bgp.value[0].graph = iri(NS.ex + "g");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});

            expect(result).toEqual({
                kind: "BGP_SCOPE",
                value: [
                    {
                        kind: "PATH",
                        subject: variable("s"),
                        path: {
                            type: "oneOrMore",
                            path: { type: "link", iri: jasmine.objectContaining(iri(NS.ex + "p")) },
                        },
                        object: variable("o"),
                        graph: iri(NS.ex + "g"),
                    },
                ],
            });
        });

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

    describe("#_bindFilter()", () => {
        // the atomic expression of a bound variable, as _bindFilter gives it
        const atomic = (primaryexpression, value) => ({
            token: "expression",
            expressionType: "atomic",
            primaryexpression: primaryexpression,
            value: value,
        });

        it("... should bind a variable to an IRI", () => {
            const filter = expression("?x");

            const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

            expect(result).toEqual(atomic("iri", iri(NS.ex + "a")));
        });

        it("... should bind a variable to a literal", () => {
            const filter = expression("?x");

            const result = aqt._bindFilter(filter, { x: literal("1", NS.xsd + "integer") });

            expect(result).toEqual(atomic("literal", literal("1", NS.xsd + "integer")));
        });

        it("... should leave an unbound variable", () => {
            const filter = expression("?x");
            const copy = structuredClone(filter);

            const result = aqt._bindFilter(filter, { y: iri(NS.ex + "a") });

            expect(result).toEqual(copy);
        });

        it("... should bind the operand of a unary expression", () => {
            const filter = expression("!?x");

            const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

            expect(result.expression).toEqual(atomic("iri", iri(NS.ex + "a")));
        });

        it("... should bind the arguments of a function call", () => {
            const filter = expression("<http://example/f>(?x)");

            const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

            expect(result.args).toEqual([atomic("iri", iri(NS.ex + "a"))]);
        });

        it("... should leave an IRI without arguments unchanged", () => {
            const filter = expression("<http://example/f>");
            const copy = structuredClone(filter);

            const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

            expect(result).toEqual(copy);
        });

        it("... should leave a term without an expression type unchanged", () => {
            const result = aqt._bindFilter(variable("x"), { x: iri(NS.ex + "a") });

            expect(result).toEqual(variable("x"));
        });
    });

    describe("#_bindTripleContext()", () => {
        it("... should replace the bound variables of the triple patterns, the graph included", () => {
            const triple = { ...quad(variable("s"), iri(NS.ex + "p"), variable("o"), variable("g")), variables: ["s"] };

            const result = aqt._bindTripleContext([triple], { s: iri(NS.ex + "a"), g: iri(NS.ex + "g") });

            expect(result).toEqual([quad(iri(NS.ex + "a"), iri(NS.ex + "p"), variable("o"), iri(NS.ex + "g"))]);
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

        it("... should start a group inside GRAPH from the active graph and give its EXISTS filters that graph", () => {
            const node = selectUnit("SELECT * { FILTER EXISTS { ?s :p ?o } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, iri(NS.ex + "g"));

            expect(result.kind).toBe("FILTER");
            expect(result.value).toEqual({ kind: "EMPTY_PATTERN", graph: iri(NS.ex + "g") });
            expect(result.filter[0].value.graph).toEqual(iri(NS.ex + "g"));
        });

        it("... should join an inner GRAPH to the start of a group inside GRAPH", () => {
            const node = selectUnit("SELECT * { GRAPH <http://example/h> { ?s :p ?o } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, iri(NS.ex + "g"));

            expect(result.kind).toBe("JOIN");
            expect(result.lvalue).toEqual({ kind: "EMPTY_PATTERN", graph: iri(NS.ex + "g") });
            expect(result.rvalue.kind).toBe("GRAPH");
        });

        it("... should extend the patterns so far with each BIND", () => {
            const node = selectUnit("SELECT * { ?s :p ?o BIND(1 AS ?a) BIND(2 AS ?b) }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);
            const variables = result.binds.map((bind) => bind.as.value);

            expect(result.kind).toBe("EXTEND");
            expect(result.value.kind).toBe("BGP");
            expect(variables).toEqual(["a", "b"]);
        });

        it("... should throw a SparqlParserError for a BIND variable already in scope", () => {
            const node = selectUnit("SELECT * { ?s :p ?o BIND(1 AS ?o) }").pattern;

            const call = () => aqt._buildGroupGraphPattern(node, {}, null);

            expect(call).toThrowError(SparqlParserError, "BIND: variable ?o is already in scope");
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
