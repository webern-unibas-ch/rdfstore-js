const fs = require("node:fs");

const abstractQueryTree = require("../../src/sparql/abstract_query_tree");
const { AbstractQueryTree, NonSupportedSparqlFeatureError, SparqlParserError } = abstractQueryTree;
const SparqlParser = require("../../src/sparql/parser");

const {
    createEngine,
    engineWith,
    executableUnit,
    execute,
    expression,
    queryResults,
    queryRows,
    selectUnit,
} = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, thrown } = require("../helpers/promises_helper");
const { iri, literal, NS, parsedIri, quad, variable } = require("../helpers/term_helper");

const aqt = new AbstractQueryTree();

describe("AbstractQueryTree", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(abstractQueryTree);

        expect(names).toEqual({
            exported: ["AbstractQueryTree", "NonSupportedSparqlFeatureError", "SparqlParserError"],
            AbstractQueryTree: {
                statics: [
                    "existsCalls",
                    "inScopeVariables",
                    "normalizePath",
                    "pathLinks",
                    "projectedVariables",
                    "translatePathExpressionsInBGP",
                ],
                methods: [
                    "bind",
                    "build",
                    "collectBasicTriples",
                    "parseExecutableUnit",
                    "parseQueryString",
                    "parseSelect",
                    "_bindFilter",
                    "_bindTripleContext",
                    "_buildGroupGraphPattern",
                ],
            },
        });
    });

    describe("#NonSupportedSparqlFeatureError()", () => {
        it("... should create an Error with the feature and a message naming it", () => {
            const error = new NonSupportedSparqlFeatureError("VALUES");

            expect(error).toEqual(jasmine.any(Error));
            expect(error.constructor).toBe(NonSupportedSparqlFeatureError);
            expect(error.name).toBe("NonSupportedSparqlFeatureError");
            expect(error.feature).toBe("VALUES");
            expect(error.message).toBe("SPARQL feature VALUES non supported");
        });

        it("... should keep the message it is given", () => {
            const error = new NonSupportedSparqlFeatureError("VALUES", "VALUES is not supported");

            expect(error.message).toBe("VALUES is not supported");
        });

        it("... should have the stack of where it is created", () => {
            const createError = function () {
                return new NonSupportedSparqlFeatureError("VALUES");
            };

            const error = createError();

            expect(error.stack).toContain("NonSupportedSparqlFeatureError: SPARQL feature VALUES non supported");
            expect(error.stack).toContain("createError");
        });
    });

    describe("#SparqlParserError()", () => {
        it("... should create an Error with the message it is given", () => {
            const error = new SparqlParserError("Error parsing graph pattern");

            expect(error).toEqual(jasmine.any(Error));
            expect(error.constructor).toBe(SparqlParserError);
            expect(error.name).toBe("SparqlParserError");
            expect(error.message).toBe("Error parsing graph pattern");
        });

        it("... should give a default message", () => {
            const error = new SparqlParserError();

            expect(error.message).toBe("Error parsing SPARQL query");
        });

        it("... should have the stack of where it is created", () => {
            const createError = function () {
                return new SparqlParserError("broken");
            };

            const error = createError();

            expect(error.stack).toContain("SparqlParserError: broken");
            expect(error.stack).toContain("createError");
        });
    });

    describe("#bind()", () => {
        it("... should bind the variables of a query's triple patterns and filters", () => {
            const unit = executableUnit("SELECT * { ?s :p1 ?v1 OPTIONAL { ?s :p2 ?v2 FILTER(?v1 < 3) } }");

            const result = aqt.bind(unit, { v1: iri(NS.ex + "a") });

            expect(result.pattern.lvalue.value[0].object).toEqual(iri(NS.ex + "a"));
            expect(result.pattern.filter[0].value.op1.value).toEqual(iri(NS.ex + "a"));
        });

        it("... should bind the variables in nested filter expressions", () => {
            const unit = executableUnit(
                "SELECT * { ?s :p1 ?v1 OPTIONAL { ?s :p2 ?v2 FILTER(?v1 < 3 && (?v1 + ?v1) < (5 * ?v1) && STR(?v1)) } }",
            );

            const result = aqt.bind(unit, { v1: iri(NS.ex + "a") });
            const [comparison, arithmetic, call] = result.pattern.filter[0].value.operands;

            expect(comparison.op1.value).toEqual(iri(NS.ex + "a"));
            expect(arithmetic.op1.summand.value).toEqual(iri(NS.ex + "a"));
            expect(arithmetic.op1.summands[0].expression.value).toEqual(iri(NS.ex + "a"));
            expect(arithmetic.op2.factors[0].expression.value).toEqual(iri(NS.ex + "a"));
            expect(call.args[0].value).toEqual(iri(NS.ex + "a"));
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

        it("... should bind both sides of an OPTIONAL without a filter", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o OPTIONAL { ?s :q ?x } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.kind).toBe("LEFT_JOIN");
            expect(result.filter).toEqual([]);
            expect(result.lvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
            expect(result.rvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
        });

        it("... should bind both sides of a MINUS", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o MINUS { ?s :q ?x } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.kind).toBe("MINUS");
            expect(result.lvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
            expect(result.rvalue.value[0].subject).toEqual(iri(NS.ex + "a"));
        });

        it("... should bind only the projected variables inside a subquery", () => {
            const pattern = executableUnit("SELECT * { { SELECT ?s { ?s :p ?o } } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a"), o: iri(NS.ex + "b") });
            const triple = result.unit.pattern.value[0];

            expect(result.kind).toBe("SUBSELECT");
            expect(result.outerBindings).toEqual({ s: iri(NS.ex + "a") });
            expect(triple.subject).toEqual(iri(NS.ex + "a"));
            expect(triple.object).toEqual(variable("o"));
        });

        it("... should bind the variables in scope inside a subquery that projects all", () => {
            const pattern = executableUnit("SELECT * { { SELECT * { ?s :p ?o } } }").pattern;

            const result = aqt.bind(pattern, { o: iri(NS.ex + "b") });

            expect(result.unit.pattern.value[0].object).toEqual(iri(NS.ex + "b"));
        });

        it("... should keep the rows of a VALUES that a bound variable matches, with its value for UNDEF", () => {
            const pattern = executableUnit(
                "SELECT * { VALUES (?s ?o) { (<http://example/a> <http://example/x>) (<http://example/b> <http://example/y>) (UNDEF <http://example/z>) } }",
            ).pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.kind).toBe("VALUES");
            expect(result.variables).toEqual([variable("s"), variable("o")]);
            expect(result.rows).toEqual([
                [iri(NS.ex + "a"), parsedIri(NS.ex + "x")],
                [iri(NS.ex + "a"), parsedIri(NS.ex + "z")],
            ]);
        });

        it("... should keep the rows of a VALUES unchanged without a bound variable of it", () => {
            const pattern = executableUnit("SELECT * { VALUES ?o { <http://example/x> UNDEF } }").pattern;

            const result = aqt.bind(pattern, { s: iri(NS.ex + "a") });

            expect(result.rows).toEqual([[parsedIri(NS.ex + "x")], [null]]);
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
            expect(result.outerBindings).toEqual({});
            expect(result.value.value[0].object).toEqual(iri(NS.ex + "b"));
        });

        it("... should keep the outer value of the variable of a BIND", () => {
            const pattern = executableUnit("SELECT * { ?s :p ?o BIND(?o AS ?a) }").pattern;

            const result = aqt.bind(pattern, { a: iri(NS.ex + "c") });

            expect(result.outerBindings).toEqual({ a: iri(NS.ex + "c") });
            expect(result.binds[0].as).toEqual(variable("a"));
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
        // objects: the objects of the BGP's triple patterns, in order
        describe("... should build a BGP of the triple patterns of a basic graph pattern", () => {
            [
                { name: "for one triple pattern", query: "SELECT * { ?s ?p ?o }", objects: [variable("o")] },
                {
                    name: "for a predicate-object list",
                    query: "SELECT * { ?s :p1 ?v1 ; :p2 ?v2 }",
                    objects: [variable("v1"), variable("v2")],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit(testCase.query).pattern;

                    const result = aqt.build(node, {}, null);
                    const objects = result.value.map((triple) => triple.object);

                    expect(result.kind).toBe("BGP");
                    expect(objects).toEqual(testCase.objects);
                });
            });
        });

        it("... should build a UNION of two groups", () => {
            const node = selectUnit("SELECT * { { ?s :p1 ?v1 } UNION { ?s :p2 ?v2 } }").pattern;

            const result = aqt.build(node, {}, null);
            const [left, right] = result.value;

            expect(result.kind).toBe("UNION");
            expect(left.kind).toBe("BGP");
            expect(left.value[0].object).toEqual(variable("v1"));
            expect(right.kind).toBe("BGP");
            expect(right.value[0].object).toEqual(variable("v2"));
        });

        it("... should nest the UNION of three groups to the left", () => {
            const node = selectUnit("SELECT * { { ?s :p1 ?v1 } UNION { ?s :p2 ?v2 } UNION { ?s :p3 ?v3 } }").pattern;

            const result = aqt.build(node, {}, null);
            const [inner, right] = result.value;

            expect(result.kind).toBe("UNION");
            expect(inner.kind).toBe("UNION");
            expect(inner.value[0].value[0].object).toEqual(variable("v1"));
            expect(inner.value[1].value[0].object).toEqual(variable("v2"));
            expect(right.kind).toBe("BGP");
            expect(right.value[0].object).toEqual(variable("v3"));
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

        it("... should build VALUES of the variables and rows of a VALUES block", () => {
            const node = selectUnit("SELECT * { VALUES (?a ?b) { (<http://example/x> UNDEF) } }").pattern.patterns[0];

            const result = aqt.build(node, {}, null);

            expect(result).toEqual({
                kind: "VALUES",
                variables: [variable("a"), variable("b")],
                rows: [[parsedIri(NS.ex + "x"), null]],
            });
        });

        it("... should give the triple patterns of a basic graph pattern the active graph", () => {
            const node = selectUnit("SELECT * { ?s :p ?o }").pattern.patterns[0];

            const result = aqt.build(node, {}, iri(NS.ex + "g"));

            expect(result.kind).toBe("BGP");
            expect(result.value[0].graph).toEqual(iri(NS.ex + "g"));
        });

        it("... should build a SUBSELECT of the unit of a subquery", () => {
            const node = selectUnit("SELECT * { SELECT ?s { ?s :p ?o } LIMIT 1 }").pattern;

            const result = aqt.build(node, {}, null);

            expect(result.kind).toBe("SUBSELECT");
            expect(result.graph).toBe(undefined);
            expect(result.unit.limit).toBe(1);
            expect(result.unit.pattern.kind).toBe("BGP");
            expect(result.unit.pattern.value[0].subject).toEqual(variable("s"));
        });

        // the subquery is evaluated per graph with that graph as its default graph (SPARQL 1.1 18.6)
        describe("... should give a SUBSELECT inside GRAPH the active graph, but not its pattern", () => {
            [
                {
                    name: "for GRAPH ?g, its internal variable",
                    query: "SELECT * { GRAPH ?g { SELECT ?s { ?s :p ?o } } }",
                    graph: (built) => built.internal,
                },
                {
                    name: "for GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { SELECT ?s { ?s :p ?o } } }",
                    graph: () => jasmine.objectContaining(iri(NS.ex + "g")),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit(testCase.query).pattern;

                    const result = aqt.build(node, {}, null);
                    const subselect = result.value;

                    expect(subselect.kind).toBe("SUBSELECT");
                    expect(subselect.graph).toEqual(testCase.graph(result));
                    expect(subselect.unit.pattern.value[0].graph).toBe(undefined);
                });
            });
        });

        it("... should throw a NonSupportedSparqlFeatureError for an unknown kind of graph pattern", () => {
            const call = () => aqt.build({ token: "servicegraphpattern" }, {}, null);

            expect(call).toThrowError(
                NonSupportedSparqlFeatureError,
                "Non implemented SPARQL graph pattern: 'servicegraphpattern'",
            );
        });

        it("... should throw a SparqlParserError for a node without a token", () => {
            const call = () => aqt.build({}, {}, null);

            expect(call).toThrowError(SparqlParserError, "Error parsing graph pattern: '{}'");
        });
    });

    describe("#collectBasicTriples()", () => {
        // graph: the expected graph of the triple pattern inside GRAPH
        describe("... should give the triple patterns inside GRAPH their graph", () => {
            [
                {
                    name: "for GRAPH ?g, its internal variable",
                    query: "SELECT * { GRAPH ?g { ?s ?p ?o } }",
                    graph: variable(jasmine.stringMatching(/^graph:\d+$/)),
                },
                {
                    name: "for GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { ?s ?p ?o } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
                {
                    name: "for a subquery inside GRAPH ?g, its internal variable",
                    query: "SELECT * { GRAPH ?g { SELECT ?s { ?s ?p ?o } } }",
                    graph: variable(jasmine.stringMatching(/^graph:\d+$/)),
                },
                {
                    name: "for a subquery inside GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { SELECT ?s { ?s ?p ?o } } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
                {
                    name: "for GRAPH <iri> inside a subquery inside GRAPH ?g, the inner IRI",
                    query: "SELECT * { GRAPH ?g { SELECT ?s { GRAPH <http://example/h> { ?s ?p ?o } } } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "h")),
                },
                {
                    name: "for an EXISTS inside GRAPH ?g, its internal variable",
                    query: "SELECT * { GRAPH ?g { FILTER EXISTS { ?s ?p ?o } } }",
                    graph: variable(jasmine.stringMatching(/^graph:\d+$/)),
                },
                {
                    name: "for an EXISTS inside GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { FILTER NOT EXISTS { ?s ?p ?o } } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
                {
                    name: "for an EXISTS in a BIND inside GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { BIND(EXISTS { ?s ?p ?o } AS ?e) } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
                {
                    name: "for an EXISTS of a subquery inside GRAPH <iri>, the IRI",
                    query: "SELECT * { GRAPH <http://example/g> { SELECT * {} ORDER BY EXISTS { ?s ?p ?o } } }",
                    graph: jasmine.objectContaining(iri(NS.ex + "g")),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const parsed = executableUnit(testCase.query);

                    const patterns = aqt.collectBasicTriples(parsed);
                    const graphs = patterns.map((pattern) => pattern.graph);

                    expect(graphs).toEqual([testCase.graph]);
                });
            });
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
                quad(
                    variable("path:s"),
                    jasmine.objectContaining(iri(NS.ex + "p")),
                    variable("path:o"),
                    jasmine.objectContaining(iri(NS.ex + "g")),
                ),
            ]);
        });

        // predicates: the local names of the predicates collected, in order
        describe("... should collect the triple patterns of every part", () => {
            [
                { name: "for a triple pattern", query: "SELECT * { ?s :p ?o }", predicates: ["p"] },
                { name: "for a predicate-object list", query: "SELECT * { ?s :p ?o ; :q ?x }", predicates: ["p", "q"] },
                {
                    name: "for an OPTIONAL",
                    query: "SELECT * { ?x :knows ?y ; :name ?nx . ?y :name ?ny OPTIONAL { ?y :nick ?k } }",
                    predicates: ["knows", "name", "name", "nick"],
                },
                {
                    name: "for a UNION",
                    query: "SELECT * { { ?s :p ?o } UNION { ?s :q ?o } }",
                    predicates: ["p", "q"],
                },
                { name: "for a join", query: "SELECT * { { ?s :p ?o } { ?s :q ?o } }", predicates: ["p", "q"] },
                { name: "for a MINUS", query: "SELECT * { ?s :p ?o MINUS { ?s :q ?o } }", predicates: ["p", "q"] },
                { name: "for VALUES", query: "SELECT * { ?s :p ?o VALUES ?o { :q } }", predicates: ["p"] },
                {
                    name: "for a subquery",
                    query: "SELECT * { ?s :p ?o { SELECT ?s { ?s :q ?x } } }",
                    predicates: ["p", "q"],
                },
                { name: "for a FILTER", query: "SELECT * { ?s :p ?o FILTER(?o) }", predicates: ["p"] },
                { name: "for a BIND", query: "SELECT * { ?s :p ?o BIND(?o AS ?a) }", predicates: ["p"] },
                {
                    name: "for the pattern of an EXISTS in a FILTER",
                    query: "SELECT * { ?s :p ?o FILTER EXISTS { ?s :q ?x } }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for the pattern of a NOT EXISTS in a FILTER",
                    query: "SELECT * { ?s :p ?o FILTER(?o && NOT EXISTS { ?s :q ?x }) }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for an EXISTS in the pattern of an EXISTS",
                    query: "SELECT * { ?s :p ?o FILTER EXISTS { ?s :q ?x FILTER NOT EXISTS { ?x :r ?y } } }",
                    predicates: ["p", "q", "r"],
                },
                {
                    name: "for an EXISTS in the filter of an OPTIONAL",
                    query: "SELECT * { ?s :p ?o OPTIONAL { ?s :q ?x FILTER EXISTS { ?x :r ?y } } }",
                    predicates: ["p", "q", "r"],
                },
                {
                    name: "for an EXISTS in a subquery",
                    query: "SELECT * { ?s :p ?o { SELECT ?s { ?s :q ?x FILTER EXISTS { ?x :r ?y } } } }",
                    predicates: ["p", "q", "r"],
                },
                {
                    name: "for an EXISTS in a BIND",
                    query: "SELECT * { ?s :p ?o BIND(EXISTS { ?s :q ?x } AS ?e) }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for an EXISTS in a SELECT expression",
                    query: "SELECT ?s (EXISTS { ?s :q ?x } AS ?e) { ?s :p ?o }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for an EXISTS in ORDER BY",
                    query: "SELECT * { ?s :p ?o } ORDER BY EXISTS { ?s :q ?x }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for an EXISTS in HAVING",
                    query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :q ?x }",
                    predicates: ["p", "q"],
                },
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
                { name: "for the pattern of an ASK", query: "ASK { ?s :p ?o }", predicates: ["p"] },
                {
                    name: "for an EXISTS in HAVING of an ASK",
                    query: "ASK { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :q ?x }",
                    predicates: ["p", "q"],
                },
                {
                    name: "for an EXISTS in ORDER BY of a CONSTRUCT",
                    query: "CONSTRUCT { ?s :r ?o } WHERE { ?s :p ?o } ORDER BY EXISTS { ?s :q ?x }",
                    predicates: ["p", "q"],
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

    describe("#existsCalls()", () => {
        // calls: the EXISTS and NOT EXISTS calls inside the expression
        describe("... should find the EXISTS and NOT EXISTS calls of an expression", () => {
            [
                { name: "for EXISTS", filter: "EXISTS { ?s :p ?o }", calls: (filter) => [filter] },
                { name: "for NOT EXISTS", filter: "NOT EXISTS { ?s :p ?o }", calls: (filter) => [filter] },
                {
                    name: "for calls at any depth",
                    filter: "!EXISTS { ?s :p ?o } && STR(NOT EXISTS { ?s :q ?o }) = 'false'",
                    calls: (filter) => [filter.operands[0].expression, filter.operands[1].op1.args[0]],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const filter = expression(testCase.filter);

                    const result = AbstractQueryTree.existsCalls(filter);

                    expect(result).toEqual(testCase.calls(filter));
                });
            });
        });

        // the inner one is evaluated with the pattern of the outer one
        it("... should not look inside the pattern of an EXISTS", () => {
            const filter = expression("EXISTS { ?s :p ?o FILTER EXISTS { ?s :q ?o } }");

            const result = AbstractQueryTree.existsCalls(filter);

            expect(result).toEqual([filter]);
        });

        it("... should find the calls of the expressions in a list and their objects, in order", () => {
            const first = expression("EXISTS { ?s :p ?o }");
            const second = expression("NOT EXISTS { ?s :q ?o }");

            const result = AbstractQueryTree.existsCalls([first, { value: second }]);

            expect(result).toEqual([first, second]);
        });

        it("... should add the calls to the list it is given", () => {
            const filter = expression("EXISTS { ?s :p ?o }");
            const acum = ["before"];

            const result = AbstractQueryTree.existsCalls(filter, acum);

            expect(result).toBe(acum);
            expect(result).toEqual(["before", filter]);
        });

        it("... should find no call in an expression without EXISTS", () => {
            const result = AbstractQueryTree.existsCalls(expression("BOUND(?x) && ?y"));

            expect(result).toEqual([]);
        });

        // the parser gives each comparison of IN the same left operand
        it("... should find a call the expression shares once", () => {
            const filter = expression("EXISTS { ?s :p ?o } IN (true, false)");

            const result = AbstractQueryTree.existsCalls(filter);

            expect(result).toEqual([jasmine.objectContaining({ builtincall: "exists" })]);
        });

        describe("via a query", () => {
            // the parser gives each comparison of IN the same left operand; :a has :q 1, :b has none
            describe("... should evaluate an EXISTS on the left of IN with several values", () => {
                [
                    { name: "for IN", filter: "EXISTS { ?s :q ?o } IN (true, true)", rows: ["s=a"] },
                    { name: "for NOT IN", filter: "NOT EXISTS { ?s :q ?o } NOT IN (false, false)", rows: ["s=b"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 ; :q 1 . :b :p 2");

                        const rows = await queryRows(
                            engine,
                            "SELECT ?s { ?s :p ?o FILTER(" + testCase.filter + ") } ORDER BY ?s",
                            ["s"],
                        );

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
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
                    name: "for a sequence path, without the variables that join its parts",
                    query: "SELECT * { ?s :p/:q ?o }",
                    variables: ["o", "s"],
                },
                {
                    name: "for a sequence path whose last part is a path, without the variables that join its parts",
                    query: "SELECT * { ?s :p/:q* ?o }",
                    variables: ["o", "s"],
                },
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
                {
                    name: "for a MINUS, only its left side",
                    query: "SELECT * { ?a :p ?b MINUS { ?a :q ?c } }",
                    variables: ["a", "b"],
                },
                {
                    name: "for VALUES, all its variables",
                    query: "SELECT * { ?a :p ?b VALUES (?b ?c) { (1 UNDEF) } }",
                    variables: ["a", "b", "c"],
                },
                {
                    name: "for a subquery, only its projected variables",
                    query: "SELECT * { ?a :p ?b { SELECT ?c (STR(?d) AS ?e) { ?c :q ?d } } }",
                    variables: ["a", "b", "c", "e"],
                },
                {
                    name: "for a subquery that projects all, the variables in scope of its pattern",
                    query: "SELECT * { { SELECT * { ?c :q ?d } } }",
                    variables: ["c", "d"],
                },
                {
                    name: "for a subquery inside GRAPH ?g, also ?g",
                    query: "SELECT * { GRAPH ?g { SELECT ?c { ?c :q ?d } } }",
                    variables: ["c", "g"],
                },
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

        it("... should throw for an unknown kind of pattern", () => {
            const call = () => AbstractQueryTree.inScopeVariables({ kind: "unknown" }, {});

            expect(call).toThrowError("Unknown pattern: unknown");
        });
    });

    describe("#normalizePath()", () => {
        // the predicate of the triple pattern ?s <path> ?o, as the parser gives it (parseQueryString rejects some paths)
        const predicate = (path) =>
            SparqlParser.parse("SELECT * { ?s " + path + " ?o }").units[0].pattern.patterns[0].triplesContext[0]
                .predicate;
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

        describe("via a query", () => {
            describe("... should reject a property path as unsupported (UnsupportedPropertyPaths)", () => {
                [
                    { name: "for a negated IRI", pattern: "?s !:p ?o" },
                    { name: "for a negated property set", pattern: "?s !(:p|^:q) ?o" },
                    { name: "for a negated property set with whitespace", pattern: "?s ! ( :p | ^ :q ) ?o" },
                    { name: "for a {n} modifier", pattern: "?s :p{2} ?o" },
                    { name: "for a {n,m} modifier", pattern: "?s :p{1,2} ?o" },
                    { name: "for a {n,m} modifier of a sequence", pattern: "?s (:p/:p){1,2} ?o" },
                    { name: "for a {n} modifier before a FILTER", pattern: "?s :p{2} ?o FILTER(true)" },
                    // the store is empty: the pattern of an EXISTS is built without a solution to evaluate it for
                    { name: "for a {n} modifier inside EXISTS", pattern: "?s :p ?o FILTER EXISTS { ?o :p{2} ?x }" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const err = await rejection(queryResults(engine, "SELECT * { " + testCase.pattern + " }"));

                        expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                    });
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

    describe("#parseQueryString()", () => {
        it("... should give the syntax tree of the query", () => {
            const result = aqt.parseQueryString("SELECT * { ?s :p ?o }");

            expect(result.units[0].kind).toBe("select");
            expect(result.units[0].pattern.token).toBe("groupgraphpattern");
        });

        it("... should parse the query with its escapes decoded", () => {
            const expected = aqt.parseQueryString('SELECT * { ?s ?p "é😀" }');

            const result = aqt.parseQueryString('SELECT * { ?s ?p "\\u00e9\\U0001F600" }');

            expect(result).toEqual(expected);
        });

        // the parser reads the query with its escapes decoded
        describe("... should give the position of a syntax error in the text of the caller", () => {
            [
                {
                    name: "for a query with \\u escapes",
                    query: 'SELECT * { ?s ?p "\\u00e9" ?? }',
                    start: { offset: 26, line: 1, column: 27 },
                },
                {
                    // \U0001F600 decodes to a surrogate pair: two code units
                    name: "for a query with \\U escapes",
                    query: 'SELECT * { ?s ?p "\\U0001F600" ?? }',
                    start: { offset: 30, line: 1, column: 31 },
                },
                {
                    name: "for a query without escapes",
                    query: 'SELECT * { ?s ?p "e" ?? }',
                    start: { offset: 21, line: 1, column: 22 },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = thrown(() => aqt.parseQueryString(testCase.query));

                    expect(err && err.name).toBe("SyntaxError");
                    expect(err && err.location && err.location.start).toEqual(testCase.start);
                });
            });
        });

        // the escape stays in the text, and the parser rejects the term that holds its backslash
        describe("... should reject an escape that is no character", () => {
            [
                {
                    name: "for a lone surrogate",
                    query: 'SELECT * { ?s ?p "\\u00e9" . ?s ?p "\\uD800" }',
                    start: { offset: 34, line: 1, column: 35 },
                },
                {
                    name: "for a code point above 10FFFF",
                    query: 'SELECT * { ?s ?p "\\u00e9" . ?s ?p <http://example/\\U00110000> }',
                    start: { offset: 34, line: 1, column: 35 },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = thrown(() => aqt.parseQueryString(testCase.query));

                    expect(err && err.name).toBe("SyntaxError");
                    expect(err && err.location && err.location.start).toEqual(testCase.start);
                });
            });
        });

        // not as a syntax error
        describe("... should reject DESCRIBE as unsupported", () => {
            [
                { name: "for an IRI", query: "DESCRIBE <http://example/a>" },
                { name: "for an IRI without a space before it", query: "DESCRIBE<http://example/a>" },
                { name: "for several terms", query: "DESCRIBE ?s <http://example/a> :b WHERE { ?s ?p ?o }" },
                { name: "for * and a group without WHERE", query: "DESCRIBE * { ?s ?p ?o }" },
                {
                    name: "for a prologue, a dataset and a solution modifier",
                    query: `PREFIX ex: <http://example/>
                        DESCRIBE ?s
                        FROM ex:g
                        FROM NAMED ex:h
                        WHERE { ?s ?p ?o }
                        ORDER BY ?s
                        LIMIT 1
                    `,
                },
                { name: "for VALUES after the query", query: "DESCRIBE ?s VALUES ?s { <http://example/a> }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString(testCase.query);

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, "DESCRIBE is not supported");
                });
            });
        });

        // not as a syntax error; message: the error's message
        describe("... should reject ADD, MOVE and COPY as unsupported", () => {
            [
                {
                    name: "for ADD",
                    query: "ADD <http://example/a> TO <http://example/b>",
                    message: "ADD is not supported",
                },
                {
                    name: "for MOVE from the default graph, with GRAPH",
                    query: "MOVE DEFAULT TO GRAPH <http://example/b>",
                    message: "MOVE is not supported",
                },
                {
                    name: "for COPY SILENT into the default graph",
                    query: "COPY SILENT GRAPH <http://example/a> TO DEFAULT",
                    message: "COPY is not supported",
                },
                {
                    name: "for prefixed names with the prefixes SILENT and GRAPH",
                    query: "PREFIX SILENT: <http://example/> PREFIX GRAPH: <http://example/> ADD SILENT:a TO GRAPH:b",
                    message: "ADD is not supported",
                },
                {
                    name: "for a later operation of an update",
                    query: "INSERT DATA { <http://example/s> <http://example/p> 1 } ; MOVE <http://example/a> TO DEFAULT",
                    message: "MOVE is not supported",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString(testCase.query);

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, testCase.message);
                });
            });
        });

        describe("... should accept VALUES", () => {
            [
                { name: "after a query", query: "SELECT * { ?s ?p ?o } VALUES ?s { <http://example/a> }\n" },
                { name: "after a query, for a list of variables", query: "SELECT * { ?s ?p ?o } VALUES (?s) { (:a) }" },
                { name: "inside a query", query: "SELECT * { VALUES ?s { :a } ?s ?p ?o }" },
                { name: "inside an update", query: "DELETE { ?s ?p ?o } WHERE { VALUES ?s { :a } ?s ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = aqt.parseQueryString(testCase.query);

                    expect(result.units.length).toBe(1);
                });
            });
        });

        describe("... should accept a subquery", () => {
            [
                { name: "inside a group", query: "SELECT * { ?s :p ?o { SELECT ?s { ?s :q ?x } } }" },
                { name: "inside GRAPH", query: "SELECT * { GRAPH ?g { SELECT ?s { ?s :p ?o } } }" },
                { name: "with VALUES after it", query: "SELECT * { { SELECT ?s { ?s :p ?o } VALUES ?s { :a } } }" },
                {
                    name: "inside an update",
                    query: "DELETE { ?s :p ?o } WHERE { { SELECT ?s { ?s :q ?x } } ?s :p ?o }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = aqt.parseQueryString(testCase.query);

                    expect(result.units.length).toBe(1);
                });
            });
        });

        // not as a syntax error
        describe("... should reject SERVICE as unsupported", () => {
            [
                { name: "for an IRI", query: "SELECT * { SERVICE <http://example/g> { ?s ?p ?o } }" },
                {
                    name: "for an IRI without spaces around it",
                    query: "SELECT * { SERVICE<http://example/g>{ ?s ?p ?o } }",
                },
                {
                    name: "for a variable after a triple pattern",
                    query: "SELECT * { ?s :p ?g SERVICE ?g { ?s ?p ?o } }",
                },
                { name: "for SILENT", query: "SELECT * { SERVICE SILENT :g { ?s ?p ?o } ?s :p ?x }" },
                {
                    name: "for line breaks and a comment",
                    query: "SELECT * {\nSERVICE # comment\n:g\n{ ?s ?p ?o }\n}",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString(testCase.query);

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, "SERVICE is not supported");
                });
            });
        });

        // feature: the feature the error names
        describe("... should reject an unsupported pattern anywhere in the request", () => {
            [
                {
                    name: "for SERVICE after a triple pattern",
                    query: "SELECT * { ?s :p ?o SERVICE :g { ?s :q ?o } }",
                    feature: "SERVICE",
                    message: "SERVICE is not supported",
                },
                {
                    name: "for SERVICE inside GRAPH",
                    query: "SELECT * { GRAPH ?g { SERVICE :g { ?s :p ?o } } }",
                    feature: "SERVICE",
                    message: "SERVICE is not supported",
                },
                {
                    name: "for SERVICE inside a subquery",
                    query: "SELECT * { { SELECT ?s { SERVICE :g { ?s :p ?o } } } }",
                    feature: "SERVICE",
                    message: "SERVICE is not supported",
                },
                {
                    name: "for SERVICE inside FILTER EXISTS",
                    query: "SELECT * { ?s :p ?o FILTER EXISTS { SERVICE :g { ?s ?p ?o } } }",
                    feature: "SERVICE",
                    message: "SERVICE is not supported",
                },
                {
                    name: "for a negated property set inside FILTER NOT EXISTS",
                    query: "SELECT * { ?s :p ?o FILTER NOT EXISTS { ?s :p/(!:q) ?o } }",
                    feature: "negated property set",
                    message: "Negated property sets (!) in property paths are not supported",
                },
                {
                    name: "for SERVICE in the second operation of an update",
                    query: "CLEAR DEFAULT ; DELETE { ?s :p ?o } WHERE { SERVICE :g { ?s :q ?x } ?s :p ?o }",
                    feature: "SERVICE",
                    message: "SERVICE is not supported",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString(testCase.query);

                    expect(call).toThrowMatching(
                        (error) =>
                            error.name === "NonSupportedSparqlFeatureError" &&
                            error.feature === testCase.feature &&
                            error.message === testCase.message,
                    );
                });
            });
        });

        describe("... should accept GROUP BY and HAVING in a CONSTRUCT", () => {
            [
                { name: "for GROUP BY", query: "CONSTRUCT { ?s :p :o } WHERE { ?s :p ?o } GROUP BY ?s" },
                { name: "for HAVING", query: "CONSTRUCT { :s :p :o } WHERE { ?s :p ?o } HAVING (COUNT(?o) > 1)" },
                {
                    name: "for GROUP BY with HAVING",
                    query: "CONSTRUCT { ?s :p ?s } WHERE { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1)",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = aqt.parseQueryString(testCase.query);

                    expect(result.units[0].kind).toBe("construct");
                });
            });
        });

        it("... should accept GROUP BY in a subquery of a CONSTRUCT", () => {
            const query = "CONSTRUCT { ?s :p ?n } WHERE { { SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s } }";

            const result = aqt.parseQueryString(query);

            expect(result.units[0].kind).toBe("construct");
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
                    const filter = result.units[0].pattern.filters[0].value;

                    expect(filter.expressionType).toBe("custom");
                });
            });
        });

        // call: the implemented function in a FILTER, one per name in IMPLEMENTED_BUILTINS; builtin: that name, as the
        // parser gives it
        describe("... should accept an implemented function in a FILTER", () => {
            [
                { name: "for BNODE", call: "BNODE()", builtin: "bnode" },
                { name: "for BOUND", call: "BOUND(?o)", builtin: "bound" },
                { name: "for CONCAT", call: 'CONCAT(?o, "x")', builtin: "concat" },
                { name: "for CONTAINS", call: 'CONTAINS(?o, "x")', builtin: "contains" },
                { name: "for DATATYPE", call: "DATATYPE(?o)", builtin: "datatype" },
                { name: "for ENCODE_FOR_URI", call: "ENCODE_FOR_URI(?o)", builtin: "encode_for_uri" },
                { name: "for EXISTS", call: "EXISTS { ?s :q ?x }", builtin: "exists" },
                { name: "for isBLANK", call: "isBLANK(?o)", builtin: "isblank" },
                { name: "for isLITERAL", call: "isLITERAL(?o)", builtin: "isliteral" },
                { name: "for isURI", call: "isURI(?o)", builtin: "isuri" },
                { name: "for isIRI", call: "isIRI(?o)", builtin: "isuri" },
                { name: "for LANG", call: "LANG(?o)", builtin: "lang" },
                { name: "for LANGMATCHES", call: 'LANGMATCHES(LANG(?o), "en")', builtin: "langmatches" },
                { name: "for LCASE", call: "LCASE(?o)", builtin: "lcase" },
                { name: "for NOT EXISTS", call: "NOT EXISTS { ?s :q ?x }", builtin: "notexists" },
                { name: "for REPLACE", call: 'REPLACE(?o, "a", "b")', builtin: "replace" },
                { name: "for sameTerm", call: "sameTerm(?s, ?o)", builtin: "sameterm" },
                { name: "for STR", call: "STR(?o)", builtin: "str" },
                { name: "for STRAFTER", call: 'STRAFTER(?o, "x")', builtin: "strafter" },
                { name: "for STRBEFORE", call: 'STRBEFORE(?o, "x")', builtin: "strbefore" },
                { name: "for STRENDS", call: 'STRENDS(?o, "x")', builtin: "strends" },
                { name: "for STRLEN", call: "STRLEN(?o)", builtin: "strlen" },
                { name: "for STRSTARTS", call: 'STRSTARTS(?o, "x")', builtin: "strstarts" },
                { name: "for SUBSTR", call: "SUBSTR(?o, 1)", builtin: "substr" },
                { name: "for UCASE", call: "UCASE(?o)", builtin: "ucase" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT * { ?s :p ?o FILTER(" + testCase.call + ") }";

                    const result = aqt.parseQueryString(query);
                    const filter = result.units[0].pattern.filters[0].value;

                    expect(filter.builtincall).toBe(testCase.builtin);
                });
            });
        });

        it("... should accept the aggregate SAMPLE", () => {
            const query = "SELECT (SAMPLE(?o) AS ?v) { ?s :p ?o }";

            const result = aqt.parseQueryString(query);
            const aggregate = result.units[0].projection[0].expression;

            expect(aggregate.aggregateType).toBe("sample");
        });

        // call: the unimplemented function in a FILTER; builtin: its name in the message
        describe("... should reject an unimplemented function in a FILTER as unsupported", () => {
            [
                { name: "for COALESCE", call: "COALESCE(?o)", builtin: "COALESCE" },
                { name: "for IF", call: "IF(?o, 1, 2)", builtin: "IF" },
                { name: "for IRI", call: "IRI(?o)", builtin: "IRI" },
                { name: "for URI", call: "URI(?o)", builtin: "URI" },
                { name: "for RAND", call: "RAND()", builtin: "RAND" },
                { name: "for NOW", call: "NOW()", builtin: "NOW" },
                { name: "for UUID", call: "UUID()", builtin: "UUID" },
                { name: "for STRUUID", call: "STRUUID()", builtin: "STRUUID" },
                { name: "for ABS", call: "ABS(?o)", builtin: "ABS" },
                { name: "for CEIL", call: "CEIL(?o)", builtin: "CEIL" },
                { name: "for FLOOR", call: "FLOOR(?o)", builtin: "FLOOR" },
                { name: "for ROUND", call: "ROUND(?o)", builtin: "ROUND" },
                { name: "for YEAR", call: "YEAR(?o)", builtin: "YEAR" },
                { name: "for MONTH", call: "MONTH(?o)", builtin: "MONTH" },
                { name: "for DAY", call: "DAY(?o)", builtin: "DAY" },
                { name: "for HOURS", call: "HOURS(?o)", builtin: "HOURS" },
                { name: "for MINUTES", call: "MINUTES(?o)", builtin: "MINUTES" },
                { name: "for SECONDS", call: "SECONDS(?o)", builtin: "SECONDS" },
                { name: "for TIMEZONE", call: "TIMEZONE(?o)", builtin: "TIMEZONE" },
                { name: "for TZ", call: "TZ(?o)", builtin: "TZ" },
                { name: "for MD5", call: "MD5(?o)", builtin: "MD5" },
                { name: "for SHA1", call: "SHA1(?o)", builtin: "SHA1" },
                { name: "for SHA256", call: "SHA256(?o)", builtin: "SHA256" },
                { name: "for SHA384", call: "SHA384(?o)", builtin: "SHA384" },
                { name: "for SHA512", call: "SHA512(?o)", builtin: "SHA512" },
                { name: "for ISNUMERIC", call: "isNUMERIC(?o)", builtin: "ISNUMERIC" },
                { name: "for STRLANG", call: 'STRLANG(?o, "en")', builtin: "STRLANG" },
                { name: "for STRDT", call: "STRDT(?o, <http://example/t>)", builtin: "STRDT" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString("SELECT * { ?s ?p ?o FILTER(" + testCase.call + ") }");

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, testCase.builtin + " is not supported");
                });
            });
        });

        // query: an unimplemented function outside a FILTER of the pattern; builtin: its name
        describe("... should reject an unimplemented function anywhere in the query as unsupported", () => {
            [
                { name: "in an aggregate", query: "SELECT (SUM(FLOOR(?o)) AS ?v) { ?s ?p ?o }", builtin: "FLOOR" },
                { name: "in a BIND", query: "SELECT * { ?s ?p ?o BIND(CEIL(?o) AS ?v) }", builtin: "CEIL" },
                { name: "in a projected expression", query: "SELECT (ROUND(?o) AS ?v) { ?s ?p ?o }", builtin: "ROUND" },
                { name: "in ORDER BY", query: "SELECT * { ?s ?p ?o } ORDER BY MD5(?o)", builtin: "MD5" },
                { name: "in GROUP BY", query: "SELECT ?v { ?s ?p ?o } GROUP BY (YEAR(?o) AS ?v)", builtin: "YEAR" },
                {
                    name: "in HAVING",
                    query: "SELECT ?s { ?s ?p ?o } GROUP BY ?s HAVING (COALESCE(?s) = 1)",
                    builtin: "COALESCE",
                },
                {
                    name: "inside EXISTS",
                    query: "SELECT * { ?s ?p ?o FILTER EXISTS { ?s ?p ?x FILTER(isNUMERIC(?x)) } }",
                    builtin: "ISNUMERIC",
                },
                {
                    name: "inside OPTIONAL",
                    query: "SELECT * { ?s ?p ?o OPTIONAL { ?s ?q ?x FILTER(ABS(?x) > 1) } }",
                    builtin: "ABS",
                },
                {
                    name: "in the WHERE of an update",
                    query: "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o FILTER(IF(?o, true, false)) }",
                    builtin: "IF",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () => aqt.parseQueryString(testCase.query);

                    expect(call).toThrowError(NonSupportedSparqlFeatureError, testCase.builtin + " is not supported");
                });
            });
        });

        describe("via a query", () => {
            it("... should reject an unimplemented function as unsupported, also without solutions", async () => {
                const engine = await createEngine();

                const err = await rejection(execute(engine, "SELECT * { ?s ?p ?o FILTER(COALESCE(?o)) }"));

                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                expect(err && err.message).toBe("COALESCE is not supported");
            });

            it("... should reject an unsupported pattern in FILTER EXISTS, also without solutions", async () => {
                const engine = await createEngine();

                const err = await rejection(
                    queryResults(engine, "SELECT * { ?s :p ?o FILTER EXISTS { SERVICE :g { ?s ?p ?o } } }"),
                );

                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
            });

            it("... should run no operation of an update with an unsupported pattern in a later one", async () => {
                const engine = await createEngine();

                const err = await rejection(
                    queryResults(
                        engine,
                        "INSERT DATA { :a :p 1 } ; INSERT { ?s :q 1 } WHERE { SERVICE :g { ?s ?p ?o } }",
                    ),
                );

                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?o }", ["s"]);

                expect(rows).toEqual([]);
            });

            // \U0001F600: 😀, \U000000e9: é
            describe("... should decode \\U escapes", () => {
                [
                    {
                        name: "in a string",
                        update: 'INSERT DATA { <http://example/a> <http://example/p> "\\U0001F600" }',
                        row: "s=a o=😀",
                    },
                    {
                        name: "in an IRI",
                        update: "INSERT DATA { <http://example/\\U000000e9> <http://example/p> <http://example/o> }",
                        row: "s=é o=o",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        await execute(engine, testCase.update);

                        const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "o"]);

                        expect(rows).toEqual([testCase.row]);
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

        // call: the EXISTS call in the parsed unit
        describe("... should build the pattern of each EXISTS of its clauses, without an active graph", () => {
            [
                {
                    name: "for SELECT",
                    query: "SELECT ?s (EXISTS { ?s :q ?x } AS ?e) { ?s :p ?o }",
                    call: (unit) => unit.projection[1].expression,
                },
                {
                    name: "for GROUP BY",
                    query: "SELECT ?e { ?s :p ?o } GROUP BY (EXISTS { ?s :q ?x } AS ?e)",
                    call: (unit) => unit.group[0].expression,
                },
                {
                    name: "for HAVING",
                    query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :q ?x }",
                    call: (unit) => unit.having[0],
                },
                {
                    name: "for ORDER BY",
                    query: "SELECT * { ?s :p ?o } ORDER BY EXISTS { ?s :q ?x }",
                    call: (unit) => unit.order[0].expression,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = aqt.parseSelect(unit);
                    const call = testCase.call(result);

                    expect(call.pattern.kind).toBe("BGP");
                    expect(call.pattern.value).toEqual([
                        jasmine.objectContaining({ subject: variable("s"), object: variable("x") }),
                    ]);
                    expect(call.pattern.value[0].graph).toBe(undefined);
                    expect(call.args).toEqual([]);
                });
            });
        });

        // the results of a call are kept by its id, so no two calls share one: not in the same query, not in an EXISTS
        // pattern, not in another query
        it("... should give each EXISTS call an id of its own", () => {
            const query =
                "SELECT ?s (EXISTS { ?s :q ?x FILTER NOT EXISTS { ?x :r ?y } } AS ?e) { ?s :p ?o } " +
                "ORDER BY EXISTS { ?s :q ?x }";
            const calls = (unit) => {
                const outer = unit.projection[1].expression;
                return [outer, outer.pattern.filter[0].value, unit.order[0].expression];
            };

            const ids = [aqt.parseSelect(selectUnit(query)), aqt.parseSelect(selectUnit(query))]
                .flatMap((unit) => calls(unit))
                .map((call) => call.id);

            expect(ids.every((id) => Number.isInteger(id))).toBe(true);
            expect(new Set(ids).size).toBe(6);
        });

        // query: a unit without a SELECT list
        describe("... should give a unit without a SELECT list an empty one", () => {
            [
                { name: "for an ASK", query: "ASK { ?s :p ?o }" },
                { name: "for a CONSTRUCT", query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o }" },
                { name: "for the WHERE part of an update", query: "DELETE { ?s :p ?o } WHERE { ?s :p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = aqt.parseSelect(unit);

                    expect(result.projection).toEqual([]);
                });
            });
        });

        it("... should keep the SELECT list of a SELECT", () => {
            const unit = selectUnit("SELECT ?s { ?s :p ?o }");

            const result = aqt.parseSelect(unit);

            expect(result.projection).toEqual([{ token: "variable", kind: "var", value: variable("s") }]);
        });

        it("... should return null for a missing unit", () => {
            const result = aqt.parseSelect(null);

            expect(result).toBe(null);
        });

        // SPARQL 1.1 18.2.4.3: joined after the grouping, which without grouping is the join with the pattern
        it("... should join VALUES after an ungrouped query with its pattern", () => {
            const unit = selectUnit("SELECT * { ?s :p ?o } VALUES ?o { <http://example/x> }");

            const result = aqt.parseSelect(unit);

            expect(result.pattern.kind).toBe("JOIN");
            expect(result.pattern.lvalue.kind).toBe("BGP");
            expect(result.pattern.rvalue).toEqual({
                kind: "VALUES",
                variables: [variable("o")],
                rows: [[parsedIri(NS.ex + "x")]],
            });
            expect(result.values).toBe(undefined);
        });

        it("... should keep VALUES after a grouped query on the unit, built", () => {
            const unit = selectUnit("SELECT ?s ?v { ?s :p ?o } GROUP BY ?s VALUES ?v { <http://example/x> }");

            const result = aqt.parseSelect(unit);

            expect(result.pattern.kind).toBe("BGP");
            expect(result.values).toEqual({
                kind: "VALUES",
                variables: [variable("v")],
                rows: [[parsedIri(NS.ex + "x")]],
            });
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
                {
                    name: "in SELECT, from VALUES after the query",
                    query: "SELECT (1 AS ?v) { ?s :p ?o } VALUES ?v { 1 }",
                    message: "SELECT: variable ?v is already in scope",
                },
                {
                    name: "in SELECT, from VALUES after a grouped query (W3C syn-group-by-values-scope-03)",
                    query: "SELECT ?s (COUNT(*) AS ?c) { ?s :p ?o } GROUP BY ?s VALUES ?c { 0 1 2 }",
                    message: "SELECT: variable ?c is already in scope",
                },
                {
                    name: "in SELECT, from a subquery (W3C syntax-SELECTscope2)",
                    query: "SELECT (1 AS ?x) { { SELECT ?x { ?x :p ?o } } }",
                    message: "SELECT: variable ?x is already in scope",
                },
                {
                    name: "in the SELECT of a subquery",
                    query: "SELECT * { { SELECT (1 AS ?s) { ?s :p ?o } } }",
                    message: "SELECT: variable ?s is already in scope",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const call = () => aqt.parseSelect(unit);

                    expect(call).toThrowError(SparqlParserError, testCase.message);
                });
            });
        });

        // message: the problem GroupCheck.groupProblem names
        describe("... should throw a SparqlParserError for a query that can't be grouped", () => {
            [
                {
                    name: "for a projected variable that is not grouped",
                    query: "SELECT ?o { ?s :p ?o } GROUP BY ?s",
                    message: "Incompatible Group and Projection variables",
                },
                {
                    name: "for an expression over a variable that is not grouped",
                    query: "SELECT (STR(?o) AS ?x) { ?s :p ?o } GROUP BY ?s",
                    message: "Variable ?o is neither grouped nor aggregated",
                },
                {
                    name: "for a subquery that can't be grouped",
                    query: "SELECT * { { SELECT ?o { ?s :p ?o } GROUP BY ?s } }",
                    message: "Incompatible Group and Projection variables",
                },
                {
                    name: "for a SELECT alias in HAVING",
                    query: "SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s HAVING (?n > 1)",
                    message: "Variable ?n is not bound before HAVING",
                },
                {
                    name: "for a variable of HAVING that is not in the pattern",
                    query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?x))",
                    message: "Variable ?x is not bound before HAVING",
                },
                {
                    name: "for a variable of HAVING that is in the pattern of the outer query only",
                    query: "SELECT * { ?x :q ?y { SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?x)) } }",
                    message: "Variable ?x is not bound before HAVING",
                },
                {
                    name: "for a variable of a CONSTRUCT template that is not grouped",
                    query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o } GROUP BY ?s",
                    message: "Variable ?o of the template is neither grouped nor bound by VALUES",
                },
                {
                    name: "for a CONSTRUCT grouped by an aggregate in ORDER BY",
                    query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o } ORDER BY (COUNT(?o))",
                    message: "Variable ?s of the template is neither grouped nor bound by VALUES",
                },
                {
                    name: "for a variable of HAVING in a CONSTRUCT that is not in the pattern",
                    query: "CONSTRUCT { ?s :p :o } WHERE { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?x))",
                    message: "Variable ?x is not bound before HAVING",
                },
                {
                    name: "for a variable of HAVING in an ASK that is not in the pattern",
                    query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?x))",
                    message: "Variable ?x is not bound before HAVING",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const call = () => aqt.parseSelect(unit);

                    expect(call).toThrowError(SparqlParserError, testCase.message);
                });
            });
        });

        // SPARQL 1.1 18.2.4.1 takes SAMPLE of such a variable
        describe("... should accept an ungrouped variable of the pattern in HAVING and ORDER BY", () => {
            [
                { name: "for a query", query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?o)) ORDER BY ?o" },
                {
                    name: "for a subquery",
                    query: "SELECT * { { SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?o)) ORDER BY ?o } }",
                },
                {
                    name: "for a CONSTRUCT",
                    query: "CONSTRUCT { ?s :p :o } WHERE { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?o)) ORDER BY ?o",
                },
                { name: "for an ASK (HAVING only)", query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (BOUND(?o))" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = aqt.parseSelect(unit);

                    expect(result).toBe(unit);
                });
            });
        });

        // SPARQL 1.1 gives ASK a SolutionModifier ([12]), but "An ASK query does not include ORDER BY, LIMIT or
        // OFFSET" (15.1)
        describe("... should throw a SparqlParserError for an ASK with ORDER BY, LIMIT or OFFSET", () => {
            [
                { name: "for ORDER BY", query: "ASK { ?s :p ?o } ORDER BY ?o" },
                { name: "for an aggregate in ORDER BY", query: "ASK { ?s :p ?o } ORDER BY (COUNT(?o))" },
                { name: "for LIMIT", query: "ASK { ?s :p ?o } LIMIT 1" },
                { name: "for OFFSET", query: "ASK { ?s :p ?o } OFFSET 1" },
                { name: "for ORDER BY after GROUP BY", query: "ASK { ?s :p ?o } GROUP BY ?s ORDER BY ?s" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const call = () => aqt.parseSelect(unit);

                    expect(call).toThrowError(SparqlParserError, "ASK does not take ORDER BY, LIMIT or OFFSET");
                });
            });
        });

        describe("via a query", () => {
            describe("... should reject an expression variable that is already in scope", () => {
                [
                    { name: "for a variable of the pattern", query: "SELECT (1 AS ?s) { ?s :p ?o }" },
                    { name: "for the variable of an expression before it", query: "SELECT (1 AS ?x) (2 AS ?x) {}" },
                    {
                        name: "for the graph variable of a GRAPH",
                        query: "SELECT (?o AS ?g) { GRAPH ?g { ?s :p ?o } }",
                    },
                    { name: "for the variable it aggregates", query: "SELECT (COUNT(?o) AS ?o) { ?s :p ?o }" },
                    {
                        name: "for a GROUP BY variable",
                        query: "SELECT (COUNT(?o) AS ?k) { ?s :p ?o } GROUP BY (STR(?s) AS ?k)",
                    },
                    {
                        name: "for a variable of the pattern in GROUP BY",
                        query: "SELECT (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (STR(?o) AS ?o)",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                    });
                });
            });

            describe("... should accept new expression variables", () => {
                [
                    {
                        name: "for an expression after another one",
                        query: "SELECT ?s (STR(?o) AS ?k) (?k AS ?m) { ?s :p ?o } LIMIT 1",
                    },
                    {
                        name: "for a projected GROUP BY variable",
                        query: "SELECT ?k (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY (STR(?s) AS ?k) LIMIT 1",
                    },
                    {
                        name: "for a variable only in a MINUS",
                        query: "SELECT ?s (1 AS ?x) { ?s :p ?o MINUS { ?s :q ?x } } LIMIT 1",
                    },
                    {
                        name: "for a variable a subquery doesn't project (W3C syntax-SELECTscope3)",
                        query: "SELECT ?s (1 AS ?x) { { SELECT ?s { ?s :p ?x } } } LIMIT 1",
                    },
                    {
                        name: "for an expression over a VALUES variable after a grouped query",
                        query: "SELECT ?s (STR(?v) AS ?w) { ?s :p ?o } GROUP BY ?s VALUES ?v { 1 }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1");

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err).toBe(null);
                    });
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

    describe("#projectedVariables()", () => {
        // variables: the names the unit projects, in order
        [
            {
                name: "... should give the names of the SELECT list, aliases included, in order",
                query: "SELECT ?b (STR(?a) AS ?c) ?a { ?a :p ?b }",
                variables: ["b", "c", "a"],
            },
            {
                name: "... should give the variables in scope of the pattern for SELECT *, in the order they appear",
                query: "SELECT * { ?b :p ?a OPTIONAL { ?a :q ?c } }",
                variables: ["b", "a", "c"],
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const unit = executableUnit(testCase.query);

                const variables = AbstractQueryTree.projectedVariables(unit);

                expect(variables).toEqual(testCase.variables);
            });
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
                quad(
                    variable("s"),
                    jasmine.objectContaining(iri(NS.ex + "p")),
                    variable(jasmine.stringMatching(/^fresh:\d+$/)),
                    iri(NS.ex + "g"),
                ),
                quad(
                    result.value[0].object,
                    jasmine.objectContaining(iri(NS.ex + "q")),
                    variable("o"),
                    iri(NS.ex + "g"),
                ),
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

        it("... should join the triple patterns of a sequence by internal variables", () => {
            const bgp = bgpOf("?s <http://example/p1>/<http://example/p2>/<http://example/p3> ?v1");

            const result = AbstractQueryTree.translatePathExpressionsInBGP(bgp, {});
            const [first, second] = result.value;

            expect(result.kind).toBe("BGP");
            expect(result.value).toEqual([
                {
                    subject: variable("s"),
                    predicate: jasmine.objectContaining(iri(NS.ex + "p1")),
                    object: variable(jasmine.stringMatching(/^fresh:\d+$/)),
                },
                {
                    subject: first.object,
                    predicate: jasmine.objectContaining(iri(NS.ex + "p2")),
                    object: variable(jasmine.stringMatching(/^fresh:\d+$/)),
                },
                {
                    subject: second.object,
                    predicate: jasmine.objectContaining(iri(NS.ex + "p3")),
                    object: variable("v1"),
                },
            ]);
            expect(first.object).not.toEqual(second.object);
        });

        // paths of IRIs, / and ^ only: they become triple patterns and never reach PropertyPaths
        describe("via a query", () => {
            const chain = ":x1 :p :x2 . :x2 :p :x3 . :x3 :p :x4";

            // rows: the expected results, sorted
            describe("... should follow a path of sequences and inverses", () => {
                [
                    {
                        name: "for an inverse path",
                        query: "SELECT ?a { :x2 ^:p ?a }",
                        variables: ["a"],
                        rows: ["a=x1"],
                    },
                    {
                        name: "for a sequence with brackets",
                        query: "SELECT ?a ?b { ?a :p/(:p) ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x3", "a=x2 b=x4"],
                    },
                    {
                        name: "for a sequence with an inverse path",
                        query: "SELECT ?a ?b { ?a :p/^:p ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x1", "a=x2 b=x2", "a=x3 b=x3"],
                    },
                    {
                        name: "for a sequence in an OPTIONAL",
                        query: "SELECT ?a ?b { ?a :p ?m OPTIONAL { ?a :p/:p ?b } }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x3", "a=x2 b=x4", "a=x3 b=-"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(chain);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });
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

        describe("... should bind a variable to its term", () => {
            // term: the bound value; primaryexpression: the expected kind of the atomic expression
            [
                { name: "for an IRI", term: iri(NS.ex + "a"), primaryexpression: "iri" },
                { name: "for a literal", term: literal("1", NS.xsd + "integer"), primaryexpression: "literal" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const filter = expression("?x");

                    const result = aqt._bindFilter(filter, { x: testCase.term });

                    expect(result).toEqual(atomic(testCase.primaryexpression, testCase.term));
                });
            });
        });

        it("... should leave an unbound variable", () => {
            const filter = expression("?x");
            const copy = structuredClone(filter);

            const result = aqt._bindFilter(filter, { y: iri(NS.ex + "a") });

            expect(result).toEqual(copy);
        });

        // call: the bound variable inside the expression
        describe("... should bind a variable inside an expression", () => {
            [
                { name: "for the operand of a unary expression", filter: "!?x", call: (result) => result.expression },
                {
                    name: "for an argument of a function call",
                    filter: "<http://example/f>(?x)",
                    call: (result) => result.args[0],
                },
                { name: "for the text of a regex", filter: 'regex(?x, "a")', call: (result) => result.text },
                {
                    name: "for an argument of a custom function",
                    filter: "custom:f(?x)",
                    call: (result) => result.args[0],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const filter = expression(testCase.filter);

                    const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

                    expect(testCase.call(result)).toEqual(atomic("iri", iri(NS.ex + "a")));
                });
            });
        });

        // a nested EXISTS gets the outer solution when it is evaluated (QueryFilters.preprocessExistentialFilters)
        it("... should leave the pattern of an EXISTS unchanged", () => {
            const filter = expression("EXISTS { ?y <http://example/p> ?z FILTER(?x) }");
            const copy = structuredClone(filter);

            const result = aqt._bindFilter(filter, { x: iri(NS.ex + "a") });

            expect(result).toEqual(copy);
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
        // lvalue: the expected kind of the patterns before the OPTIONAL
        describe("... should build a LEFT_JOIN of the patterns before an OPTIONAL and its pattern", () => {
            [
                {
                    name: "for a triple pattern",
                    query: "SELECT * { ?s :p1 ?v1 OPTIONAL { ?s :p2 ?v2 } }",
                    lvalue: "BGP",
                },
                {
                    name: "for a basic graph pattern",
                    query: "SELECT * { ?x :knows ?y ; :name ?nx . ?y :name ?ny OPTIONAL { ?y :nick ?k } }",
                    lvalue: "BGP",
                },
                {
                    name: "for a UNION",
                    query: "SELECT * { { ?s :p1 ?v1 } UNION { ?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }",
                    lvalue: "UNION",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit(testCase.query).pattern;

                    const result = aqt._buildGroupGraphPattern(node, {}, null);

                    expect(result.kind).toBe("LEFT_JOIN");
                    expect(result.filter).toEqual([]);
                    expect(result.lvalue.kind).toBe(testCase.lvalue);
                    expect(result.rvalue.kind).toBe("BGP");
                });
            });
        });

        it("... should nest the LEFT_JOINs of several OPTIONALs to the left", () => {
            const node = selectUnit("SELECT * { ?s :p1 ?v1 OPTIONAL { ?s :p2 ?v2 } OPTIONAL { ?s :p3 ?v3 } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("LEFT_JOIN");
            expect(result.lvalue.kind).toBe("LEFT_JOIN");
            expect(result.lvalue.lvalue.kind).toBe("BGP");
            expect(result.lvalue.rvalue.value[0].object).toEqual(variable("v2"));
            expect(result.rvalue.value[0].object).toEqual(variable("v3"));
        });

        it("... should take the filters of an OPTIONAL into its LEFT_JOIN", () => {
            const node = selectUnit("SELECT * { ?s :p1 ?v1 OPTIONAL { ?s :p2 ?v2 FILTER(?v1 < 3) } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("LEFT_JOIN");
            expect(result.filter.length).toBe(1);
            expect(result.filter[0].value.operator).toBe("<");
            expect(result.rvalue.kind).toBe("BGP");
        });

        it("... should start a group inside GRAPH from the active graph", () => {
            const node = selectUnit("SELECT * { FILTER(?o) }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, iri(NS.ex + "g"));

            expect(result.kind).toBe("FILTER");
            expect(result.value).toEqual({ kind: "EMPTY_PATTERN", graph: iri(NS.ex + "g") });
        });

        // call: the EXISTS call in the built group
        describe("... should build the pattern of each EXISTS in the active graph", () => {
            [
                {
                    name: "for a filter",
                    query: "SELECT * { FILTER EXISTS { ?s :p ?o } }",
                    call: (result) => result.filter[0].value,
                },
                {
                    name: "for a BIND",
                    query: "SELECT * { BIND(EXISTS { ?s :p ?o } AS ?e) }",
                    call: (result) => result.binds[0].expression,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit(testCase.query).pattern;

                    const result = aqt._buildGroupGraphPattern(node, {}, iri(NS.ex + "g"));
                    const call = testCase.call(result);

                    expect(call.pattern.kind).toBe("BGP");
                    expect(call.pattern.value[0].graph).toEqual(iri(NS.ex + "g"));
                    expect(call.args).toEqual([]);
                });
            });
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

        it("... should build a MINUS of the patterns before it and its pattern", () => {
            const node = selectUnit("SELECT * { ?s :p ?o MINUS { ?s :q ?x } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("MINUS");
            expect(result.lvalue.value[0].object).toEqual(variable("o"));
            expect(result.rvalue.value[0].object).toEqual(variable("x"));
            expect(result.internal).toBe(null);
        });

        // graph: the active graph the group is built with; internal: the expected internal variable of the MINUS
        describe("... should give a MINUS the internal variable of the active graph", () => {
            [
                {
                    name: "for GRAPH ?g",
                    graph: variable("graph:7"),
                    internal: variable("graph:7"),
                },
                { name: "for GRAPH <iri>", graph: iri(NS.ex + "g"), internal: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit("SELECT * { ?s :p ?o MINUS { ?s :q ?x } }").pattern;

                    const result = aqt._buildGroupGraphPattern(node, {}, testCase.graph);

                    expect(result.kind).toBe("MINUS");
                    expect(result.internal).toEqual(testCase.internal);
                });
            });
        });

        it("... should keep the filters of a MINUS on its right side", () => {
            const node = selectUnit("SELECT * { ?s :p ?o MINUS { ?s :q ?x FILTER(?x < 3) } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("MINUS");
            expect(result.rvalue.kind).toBe("FILTER");
            expect(result.rvalue.filter[0].value.operator).toBe("<");
        });

        it("... should subtract a MINUS at the start of a group from the empty pattern", () => {
            const node = selectUnit("SELECT * { MINUS { ?s :q ?x } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("MINUS");
            expect(result.lvalue).toEqual({ kind: "EMPTY_PATTERN" });
            expect(result.rvalue.kind).toBe("BGP");
        });

        it("... should not put the variables of a MINUS in scope", () => {
            const node = selectUnit("SELECT * { ?s :p ?o MINUS { ?s :q ?x } BIND(1 AS ?x) }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("EXTEND");
            expect(result.value.kind).toBe("MINUS");
        });

        it("... should join VALUES with the patterns before it", () => {
            const node = selectUnit("SELECT * { ?s :p ?o VALUES ?o { :x } }").pattern;

            const result = aqt._buildGroupGraphPattern(node, {}, null);

            expect(result.kind).toBe("JOIN");
            expect(result.lvalue.kind).toBe("BGP");
            expect(result.rvalue.kind).toBe("VALUES");
        });

        // graph: the active graph the group is built with; kind: the expected kind of the group. Inside GRAPH the
        // start of the group matches the active graph, which VALUES doesn't.
        describe("... should start a group with VALUES", () => {
            [
                { name: "outside GRAPH, as the group", graph: null, kind: "VALUES" },
                {
                    name: "inside GRAPH <iri>, joined with the start of the group",
                    graph: iri(NS.ex + "g"),
                    kind: "JOIN",
                },
                {
                    name: "inside GRAPH ?g, joined with the start of the group",
                    graph: variable("graph:7"),
                    kind: "JOIN",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const node = selectUnit("SELECT * { VALUES ?o { :x } }").pattern;

                    const result = aqt._buildGroupGraphPattern(node, {}, testCase.graph);

                    expect(result.kind).toBe(testCase.kind);
                });
            });
        });

        it("... should put the variables of VALUES in scope", () => {
            const node = selectUnit("SELECT * { VALUES ?x { 1 } BIND(2 AS ?x) }").pattern;

            const call = () => aqt._buildGroupGraphPattern(node, {}, null);

            expect(call).toThrowError(SparqlParserError, "BIND: variable ?x is already in scope");
        });

        describe("via a query", () => {
            // the W3C syntax test query spec/w3c/syntax-query/syntax-BINDscope<n>.rq
            const w3c = (n) =>
                fs.readFileSync(__dirname + "/../w3c/syntax-query/syntax-BINDscope" + n + ".rq").toString();

            describe("... should accept a BIND whose variable is not in scope yet", () => {
                [
                    { name: "for a BIND before the pattern using its variable (syntax-BINDscope1)", query: w3c(1) },
                    { name: "for a BIND in a group of its own (syntax-BINDscope2)", query: w3c(2) },
                    { name: "for a BIND in a group after a group (syntax-BINDscope3)", query: w3c(3) },
                    { name: "for a BIND in the first branch of a UNION (syntax-BINDscope4)", query: w3c(4) },
                    { name: "for a BIND in the second branch of a UNION (syntax-BINDscope5)", query: w3c(5) },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const err = await rejection(execute(engine, testCase.query));

                        expect(err).toBe(null);
                    });
                });
            });

            describe("... should reject a BIND variable that is already in scope", () => {
                [
                    { name: "for a variable of the triple patterns before it (syntax-BINDscope6)", query: w3c(6) },
                    { name: "for a variable of a group before it (syntax-BINDscope7)", query: w3c(7) },
                    { name: "for a variable of a UNION before it (syntax-BINDscope8)", query: w3c(8) },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const err = await rejection(execute(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                    });
                });

                [
                    {
                        name: "for a variable of an OPTIONAL before it",
                        query: "SELECT * { ?s :p ?o OPTIONAL { ?s :q ?x } BIND(1 AS ?x) }",
                    },
                    { name: "for the variable of a BIND before it", query: "SELECT * { BIND(1 AS ?x) BIND(2 AS ?x) }" },
                    {
                        name: "for the graph variable of a GRAPH before it",
                        query: "SELECT * { GRAPH ?g { ?s :p ?o } BIND(1 AS ?g) }",
                    },
                    // the store is empty: the pattern of an EXISTS is checked without a solution to evaluate it for
                    {
                        name: "for a variable in the pattern of an EXISTS in a FILTER",
                        query: "SELECT * { ?s :p ?o FILTER EXISTS { ?s :q ?x BIND(1 AS ?x) } }",
                    },
                    {
                        name: "for a variable in the pattern of an EXISTS in a SELECT expression",
                        query: "SELECT ?s (EXISTS { ?s :q ?x BIND(1 AS ?x) } AS ?e) { ?s :p ?o }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                    });
                });
            });

            it("... should reject an update whose BIND variable is already in scope and change nothing", async () => {
                const engine = await engineWith(":s :p 1");

                const err = await rejection(
                    queryResults(engine, "INSERT { :n :p ?o } WHERE { ?s :p ?o BIND(1 AS ?o) }"),
                );

                expect(err && err.name).toBe("SparqlParserError");

                const rows = await queryRows(engine, "SELECT ?o { :n :p ?o }", ["o"]);

                expect(rows).toEqual([]);
            });
        });
    });
});
