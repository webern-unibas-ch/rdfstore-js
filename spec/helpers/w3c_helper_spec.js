const path = require("node:path");

const RDFModel = require("../../src/rdf/rdf_model");

const { blank, iri, literal, NS } = require("./term_helper");
const W3CHelper = require("./w3c_helper");

const DATA_DIR = path.join(__dirname, "../data/w3c");
// the IRI of the fixtures' folder (spec/data/w3c), as at the W3C
const W3C_DIR = "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/w3c/";

describe("W3CHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(W3CHelper).sort();

        expect(names).toEqual([
            "checkQuery",
            "evaluate",
            "evaluationOutcome",
            "readEvaluationManifest",
            "readResults",
            "readSyntaxManifest",
            "syntaxOutcome",
        ]);
    });

    describe("#checkQuery()", () => {
        describe("... should give null", () => {
            [
                { name: "for a query", queryText: "SELECT * { ?s ?p ?o }" },
                { name: "for an update", queryText: "INSERT DATA { <http://example/s> <http://example/p> 1 }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const error = W3CHelper.checkQuery(testCase.queryText);

                    expect(error).toBe(null);
                });
            });
        });

        // errorName: the name of the error
        [
            {
                name: "... should give the syntax error of the parser",
                queryText: "SELECT * { ?s ?p }",
                errorName: "SyntaxError",
            },
            {
                name: "... should give the error for an unsupported feature",
                queryText: "SELECT * { ?s ?p ?o SERVICE <http://example/s> { ?s ?p ?o } }",
                errorName: "NonSupportedSparqlFeatureError",
            },
            {
                name: "... should give the error for an unsupported feature in a later operation",
                queryText:
                    "INSERT DATA { <http://example/s> <http://example/p> 1 } ;\n" +
                    "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o SERVICE <http://example/s> { ?s ?p ?o } }",
                errorName: "NonSupportedSparqlFeatureError",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const error = W3CHelper.checkQuery(testCase.queryText);

                expect(error && error.name).toBe(testCase.errorName);
            });
        });
    });

    describe("#evaluate()", () => {
        // the files of a test, at IRIs under a base other than http://example/, so that resolved IRIs show
        const QUERY_IRI = "http://base.example/q/query.rq";
        const DATA_IRI = "http://base.example/d/data.ttl";
        const NTRIPLES_IRI = "http://base.example/d/data.nt";
        const TRIG_IRI = "http://base.example/d/data.trig";
        const RDFXML_IRI = "http://base.example/d/data.rdf";
        const GRAPH_IRI = "http://base.example/g/graph.ttl";
        const RDFXML_GRAPH_IRI = "http://base.example/g/graph.rdf";
        const OTHER_GRAPH_IRI = "http://base.example/g/other.ttl";
        const ONE = literal("1", NS.xsd + "integer");
        const TWO = literal("2", NS.xsd + "integer");
        const THREE = literal("3", NS.xsd + "integer");
        // an RDF/XML document with the elements, ex: for http://example/
        const rdfXml = (elements) => `<rdf:RDF xmlns:rdf="${NS.rdf}" xmlns:ex="http://example/">${elements}</rdf:RDF>`;

        it("... should resolve with the results of the query over the data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { <http://example/s> <http://example/p> ?o }" },
                data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [{ o: ONE }] });
        });

        it("... should load each data file into the default graph", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: [
                    { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                    { iri: OTHER_GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." },
                ],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [{ o: ONE }, { o: TWO }] });
        });

        it("... should load N-Triples data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: [{ iri: NTRIPLES_IRI, text: "<http://example/s> <http://example/p> <http://example/o> .\n" }],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [{ o: iri("http://example/o") }] });
        });

        it("... should load RDF/XML data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: [
                    {
                        iri: RDFXML_IRI,
                        text: rdfXml(`<rdf:Description rdf:about="http://example/s">
                                <ex:p rdf:resource="http://example/o"/>
                                <ex:p rdf:datatype="${NS.xsd}integer">2</ex:p>
                                <ex:p>three</ex:p>
                            </rdf:Description>`),
                    },
                ],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: jasmine.arrayWithExactContents([
                    { o: iri("http://example/o") },
                    { o: TWO },
                    { o: literal("three") },
                ]),
            });
        });

        // the named graphs of TriG data are named graphs of the test's dataset, as the graph data files are
        it("... should load the default graph of TriG data into the default graph and its named graphs into the graphs of their names", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?g ?o { { ?s ?p ?o } UNION { GRAPH ?g { ?s ?p ?o } } }" },
                data: [
                    {
                        iri: TRIG_IRI,
                        text: `<http://example/s> <http://example/p> 1 .
                            GRAPH <${GRAPH_IRI}> { <http://example/s> <http://example/p> 2 }
                            GRAPH <${OTHER_GRAPH_IRI}> { <http://example/s> <http://example/p> 3 }`,
                    },
                ],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: [
                    { g: null, o: ONE },
                    { g: iri(GRAPH_IRI), o: TWO },
                    { g: iri(OTHER_GRAPH_IRI), o: THREE },
                ],
            });
        });

        it("... should keep a blank node of TriG data one node across its graphs", async () => {
            const test = {
                query: {
                    iri: QUERY_IRI,
                    text: "SELECT ?g { ?b <http://example/p> 1 GRAPH ?g { ?b <http://example/p> 2 } }",
                },
                data: [
                    {
                        iri: TRIG_IRI,
                        text: `_:b <http://example/p> 1 .
                            GRAPH <${GRAPH_IRI}> { _:b <http://example/p> 2 }`,
                    },
                ],
                graphData: [],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [{ g: iri(GRAPH_IRI) }] });
        });

        it("... should load each graph data file into the graph named by its IRI", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?g ?o { GRAPH ?g { ?s ?p ?o } }" },
                data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                graphData: [
                    { iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." },
                    { iri: OTHER_GRAPH_IRI, text: "<http://example/s> <http://example/p> 3 ." },
                ],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: [
                    { g: iri(GRAPH_IRI), o: TWO },
                    { g: iri(OTHER_GRAPH_IRI), o: THREE },
                ],
            });
        });

        it("... should take the named graphs of a TriG graph data file as named graphs of the dataset", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?g ?o { GRAPH ?g { ?s ?p ?o } }" },
                data: [],
                graphData: [
                    {
                        iri: TRIG_IRI,
                        text: `<http://example/s> <http://example/p> 1 .
                            GRAPH <${OTHER_GRAPH_IRI}> { <http://example/s> <http://example/p> 2 }`,
                    },
                ],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: jasmine.arrayWithExactContents([
                    { g: iri(TRIG_IRI), o: ONE },
                    { g: iri(OTHER_GRAPH_IRI), o: TWO },
                ]),
            });
        });

        // the default graph of the test's dataset, with named graphs: the store's, without them
        it("... should leave the graph data out of the default graph", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                graphData: [{ iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." }],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [{ o: ONE }] });
        });

        it("... should leave the default graph empty for a test without data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: [],
                graphData: [{ iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." }],
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [] });
        });

        describe("... should keep the dataset the query names", () => {
            // text: a query that names the second of the two graph data files only
            [
                {
                    name: "with FROM NAMED",
                    text: "SELECT ?o FROM NAMED <" + OTHER_GRAPH_IRI + "> { GRAPH ?g { ?s ?p ?o } }",
                },
                { name: "with FROM", text: "SELECT ?o FROM <" + OTHER_GRAPH_IRI + "> { ?s ?p ?o }" },
                {
                    name: "with FROM and a prefixed name",
                    text: "PREFIX g: <http://base.example/g/> SELECT ?o from g:other.ttl { ?s ?p ?o }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const test = {
                        query: { iri: QUERY_IRI, text: testCase.text },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                        graphData: [
                            { iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." },
                            { iri: OTHER_GRAPH_IRI, text: "<http://example/s> <http://example/p> 3 ." },
                        ],
                    };

                    const actual = await W3CHelper.evaluate(test);

                    expect(actual).toEqual({ error: null, results: [{ o: THREE }] });
                });
            });
        });

        describe("... should resolve relative IRIs against the IRI of their file", () => {
            // <s> <p> <> in RDF/XML
            const RELATIVE_RDFXML = rdfXml('<rdf:Description rdf:about="s"><ex:p rdf:resource=""/></rdf:Description>');
            // value: the IRI ?o is bound to
            [
                {
                    name: "for the data",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT ?o { <http://base.example/d/s> ?p ?o }" },
                        data: [{ iri: DATA_IRI, text: "<s> <p> <> ." }],
                        graphData: [],
                    },
                    value: DATA_IRI,
                },
                {
                    name: "for TriG data",
                    test: {
                        query: {
                            iri: QUERY_IRI,
                            text: "SELECT ?o { GRAPH <http://base.example/d/g> { <http://base.example/d/s> ?p ?o } }",
                        },
                        data: [{ iri: TRIG_IRI, text: "GRAPH <g> { <s> <p> <> }" }],
                        graphData: [],
                    },
                    value: TRIG_IRI,
                },
                {
                    name: "for RDF/XML data",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT ?o { <http://base.example/d/s> ?p ?o }" },
                        data: [{ iri: RDFXML_IRI, text: RELATIVE_RDFXML }],
                        graphData: [],
                    },
                    value: RDFXML_IRI,
                },
                {
                    name: "for the graph data",
                    test: {
                        query: {
                            iri: QUERY_IRI,
                            text: "SELECT ?o { GRAPH <" + GRAPH_IRI + "> { <http://base.example/g/s> ?p ?o } }",
                        },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                        graphData: [{ iri: GRAPH_IRI, text: "<s> <p> <> ." }],
                    },
                    value: GRAPH_IRI,
                },
                {
                    name: "for RDF/XML graph data",
                    test: {
                        query: {
                            iri: QUERY_IRI,
                            text: "SELECT ?o { GRAPH <" + RDFXML_GRAPH_IRI + "> { <http://base.example/g/s> ?p ?o } }",
                        },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                        graphData: [{ iri: RDFXML_GRAPH_IRI, text: RELATIVE_RDFXML }],
                    },
                    value: RDFXML_GRAPH_IRI,
                },
                {
                    name: "for the query",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT ?o { <s> ?p ?o }" },
                        data: [{ iri: DATA_IRI, text: "<http://base.example/q/s> <http://example/p> <x> ." }],
                        graphData: [],
                    },
                    value: "http://base.example/d/x",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const actual = await W3CHelper.evaluate(testCase.test);

                    expect(actual).toEqual({ error: null, results: [{ o: iri(testCase.value) }] });
                });
            });
        });

        describe("... should resolve with the error and no results", () => {
            // errorName: the name of the error
            [
                {
                    name: "for a query that fails",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p }" },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                        graphData: [],
                    },
                    errorName: "SyntaxError",
                },
                {
                    name: "for data that can't be loaded",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p>" }],
                        graphData: [],
                    },
                    errorName: "Error",
                },
                {
                    name: "for graph data that can't be loaded",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                        data: [{ iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." }],
                        graphData: [{ iri: GRAPH_IRI, text: "<http://example/s> <http://example/p>" }],
                    },
                    errorName: "Error",
                },
                {
                    name: "for RDF/XML data that can't be loaded",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                        data: [{ iri: RDFXML_IRI, text: rdfXml("<rdf:Description>") }],
                        graphData: [],
                    },
                    errorName: "Error",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const actual = await W3CHelper.evaluate(testCase.test);

                    expect(actual.error && actual.error.name).toBe(testCase.errorName);
                    expect(actual.results).toBe(null);
                });
            });

            it("for data in a format it can't read", async () => {
                const test = {
                    query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                    data: [{ iri: "http://base.example/d/data.jsonld", text: "{}" }],
                    graphData: [],
                };

                const actual = await W3CHelper.evaluate(test);

                expect(actual.error && actual.error.message).toBe(
                    "no reader for the data in http://base.example/d/data.jsonld",
                );
                expect(actual.results).toBe(null);
            });

            it("for TriG data with a graph named by a blank node", async () => {
                const test = {
                    query: { iri: QUERY_IRI, text: "SELECT * { GRAPH ?g { ?s ?p ?o } }" },
                    data: [{ iri: TRIG_IRI, text: "_:g { <http://example/s> <http://example/p> 1 }" }],
                    graphData: [],
                };

                const actual = await W3CHelper.evaluate(test);

                expect(actual.error && actual.error.message).toBe(
                    "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                );
                expect(actual.results).toBe(null);
            });
        });
    });

    describe("#evaluationOutcome()", () => {
        const ONE = literal("1", NS.xsd + "integer");
        const TWO = literal("2", NS.xsd + "integer");
        const IRI = iri(NS.ex + "a");
        const SYNTAX_ERROR = { name: "SyntaxError", toString: () => "SyntaxError: unexpected" };
        const KNOWN_WRONG_RESULTS = { errorName: null, reason: "known wrong results" };
        const KNOWN_SYNTAX_ERROR = { errorName: "SyntaxError", reason: "a known syntax error" };
        // a graph of the store's RDF model, as a CONSTRUCT query gives it, with one triple per [subject, object] and
        // ex:p as predicate
        const graphOf = (pairs) => {
            const graph = new RDFModel.Graph();
            pairs.forEach(([subject, object]) => {
                graph.add(new RDFModel.Triple(subject, new RDFModel.NamedNode(NS.ex + "p"), object));
            });
            return graph;
        };
        const ONE_NODE = new RDFModel.Literal("1", null, NS.xsd + "integer");

        describe("... should give passed", () => {
            // results: what the store gives; expected: as readResults gives it
            [
                { name: "for the same boolean", results: false, expected: { boolean: false } },
                {
                    name: "for the same solutions in another order",
                    results: [{ x: TWO }, { x: ONE }, { x: ONE }],
                    expected: { solutions: [{ x: ONE }, { x: TWO }, { x: ONE }] },
                },
                {
                    name: "for blank nodes with other labels",
                    results: [{ x: blank("_:7"), y: blank("_:7") }],
                    expected: {
                        solutions: [{ x: blank("_:b0"), y: blank("_:b0") }],
                    },
                },
                {
                    // matching the first expected solution with the first result leaves no mapping for the third
                    name: "for blank nodes that match only if an earlier solution is matched with another result",
                    results: [{ x: blank("_:1") }, { x: blank("_:2") }, { x: blank("_:3"), y: blank("_:2") }],
                    expected: {
                        solutions: [{ x: blank("_:a") }, { x: blank("_:b") }, { x: blank("_:c"), y: blank("_:a") }],
                    },
                },
                {
                    name: "for a plain literal and its xsd:string form",
                    results: [{ x: literal("a") }],
                    expected: { solutions: [{ x: literal("a", NS.xsd + "string") }] },
                },
                {
                    name: "for language tags in another case",
                    results: [{ x: literal("a", null, "en-gb") }],
                    expected: { solutions: [{ x: literal("a", null, "en-GB") }] },
                },
                {
                    name: "for numbers of the same datatype and value in other lexical forms",
                    results: [
                        { x: literal("01", NS.xsd + "integer") },
                        { x: literal("1", NS.xsd + "decimal") },
                        { x: literal("-10200", NS.xsd + "double") },
                        { x: literal("1", NS.xsd + "unsignedByte") },
                    ],
                    expected: {
                        solutions: [
                            { x: ONE },
                            { x: literal("1.0", NS.xsd + "decimal") },
                            { x: literal("-1.02E4", NS.xsd + "double") },
                            { x: literal("+1", NS.xsd + "unsignedByte") },
                        ],
                    },
                },
                {
                    name: "for an unbound variable given as null",
                    results: [{ x: ONE, y: null }],
                    expected: { solutions: [{ x: ONE }] },
                },
                {
                    name: "for solutions with the variables as their keys, in another order",
                    results: [
                        { y: null, x: ONE },
                        { x: TWO, y: IRI },
                    ],
                    expected: { variables: ["x", "y"], solutions: [{ x: ONE }, { x: TWO, y: IRI }] },
                },
                {
                    name: "for no solutions",
                    results: [],
                    expected: { variables: ["x"], solutions: [] },
                },
                {
                    name: "for ordered solutions in their order",
                    results: [{ x: TWO }, { x: ONE }, { x: TWO }],
                    expected: { solutions: [{ x: TWO }, { x: ONE }, { x: TWO }], ordered: true },
                },
                {
                    name: "for ordered solutions with blank nodes with other labels",
                    results: [{ x: blank("_:1") }, { x: blank("_:2") }, { x: blank("_:1") }],
                    expected: {
                        solutions: [{ x: blank("_:a") }, { x: blank("_:b") }, { x: blank("_:a") }],
                        ordered: true,
                    },
                },
                {
                    name: "for the same graph in another order, with blank nodes with other labels",
                    results: graphOf([
                        [new RDFModel.BlankNode("1"), ONE_NODE],
                        [new RDFModel.NamedNode(NS.ex + "a"), new RDFModel.BlankNode("1")],
                    ]),
                    expected: {
                        graph: [
                            { subject: IRI, predicate: iri(NS.ex + "p"), object: blank("_:b0") },
                            { subject: blank("_:b0"), predicate: iri(NS.ex + "p"), object: ONE },
                        ],
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const actual = { error: null, results: testCase.results };

                    const outcome = W3CHelper.evaluationOutcome(actual, testCase.expected, undefined);

                    expect(outcome).toEqual({ status: "passed", reason: null });
                });
            });
        });

        describe("... should give failed as the results differ", () => {
            // results: what the store gives; expected: as readResults gives it
            [
                { name: "for another boolean", results: true, expected: { boolean: false } },
                { name: "for solutions instead of a boolean", results: [], expected: { boolean: false } },
                {
                    name: "for a boolean instead of solutions",
                    results: true,
                    expected: { variables: ["x"], solutions: [] },
                },
                {
                    name: "for one solution more",
                    results: [{ x: ONE }, { x: ONE }],
                    expected: { solutions: [{ x: ONE }] },
                },
                {
                    // without trying each of the equal results only once, this tries all their 12! orders
                    name: "for many equal solutions where one result differs",
                    results: [{ x: TWO }, ...new Array(12).fill({ x: ONE })],
                    expected: { solutions: new Array(13).fill({ x: ONE }) },
                },
                {
                    name: "for a duplicate instead of another solution",
                    results: [{ x: ONE }, { x: ONE }],
                    expected: { solutions: [{ x: ONE }, { x: TWO }] },
                },
                {
                    name: "for a lexical form given as a number instead of a string",
                    results: [{ x: literal(1) }],
                    expected: { solutions: [{ x: literal("1") }] },
                },
                {
                    name: "for another lexical form of a literal that is no number",
                    results: [{ x: literal("01") }],
                    expected: { solutions: [{ x: literal("1") }] },
                },
                {
                    name: "for another value of a number",
                    results: [{ x: literal("1.5", NS.xsd + "float") }],
                    expected: { solutions: [{ x: literal("1.0E0", NS.xsd + "float") }] },
                },
                {
                    name: "for another datatype",
                    results: [{ x: literal("1", NS.xsd + "decimal") }],
                    expected: { solutions: [{ x: ONE }] },
                },
                {
                    name: "for a plain literal instead of a typed one",
                    results: [{ x: literal("1") }],
                    expected: { solutions: [{ x: ONE }] },
                },
                {
                    name: "for another language tag",
                    results: [{ x: literal("a", null, "en") }],
                    expected: { solutions: [{ x: literal("a", null, "en-GB") }] },
                },
                {
                    name: "for an IRI instead of a literal with its value",
                    results: [{ x: iri("1") }],
                    expected: { solutions: [{ x: literal("1") }] },
                },
                {
                    name: "for a blank node instead of an IRI",
                    results: [{ x: blank(NS.ex + "a") }],
                    expected: { solutions: [{ x: IRI }] },
                },
                {
                    name: "for a bound variable that is unbound in the expected solution",
                    results: [{ x: ONE, y: IRI }],
                    expected: { solutions: [{ x: ONE }] },
                },
                {
                    name: "for one blank node where two are expected",
                    results: [{ x: blank("_:1") }, { x: blank("_:1") }],
                    expected: {
                        solutions: [{ x: blank("_:a") }, { x: blank("_:b") }],
                    },
                },
                {
                    name: "for two blank nodes where one is expected",
                    results: [{ x: blank("_:1"), y: blank("_:2") }],
                    expected: {
                        solutions: [{ x: blank("_:a"), y: blank("_:a") }],
                    },
                },
                { name: "for solutions instead of a graph", results: [], expected: { graph: [] } },
                {
                    name: "for a graph instead of solutions",
                    results: graphOf([]),
                    expected: { solutions: [] },
                },
                {
                    name: "for a graph with a triple less",
                    results: graphOf([[new RDFModel.NamedNode(NS.ex + "a"), ONE_NODE]]),
                    expected: {
                        graph: [
                            { subject: IRI, predicate: iri(NS.ex + "p"), object: ONE },
                            { subject: IRI, predicate: iri(NS.ex + "p"), object: TWO },
                        ],
                    },
                },
                {
                    name: "for a graph with another literal",
                    results: graphOf([[new RDFModel.NamedNode(NS.ex + "a"), new RDFModel.Literal("1", "en")]]),
                    expected: { graph: [{ subject: IRI, predicate: iri(NS.ex + "p"), object: literal("1") }] },
                },
                {
                    name: "for ordered solutions in another order",
                    results: [{ x: ONE }, { x: TWO }],
                    expected: { solutions: [{ x: TWO }, { x: ONE }], ordered: true },
                },
                {
                    // in any order they match (_:a is _:2); in this order _:a would be _:1 and _:2
                    name: "for ordered solutions whose blank nodes match in another order only",
                    results: [{ x: blank("_:1") }, { x: blank("_:2") }, { x: blank("_:2") }],
                    expected: {
                        solutions: [{ x: blank("_:a") }, { x: blank("_:b") }, { x: blank("_:a") }],
                        ordered: true,
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const actual = { error: null, results: testCase.results };

                    const outcome = W3CHelper.evaluationOutcome(actual, testCase.expected, undefined);

                    expect(outcome).toEqual({ status: "failed", reason: "the results differ" });
                });
            });
        });

        describe("... should give failed as the variables differ", () => {
            // results: what the store gives; variables: of the expected results
            [
                {
                    name: "for a variable left out",
                    results: [{ x: ONE }],
                    variables: ["y", "x"],
                    reason: "the variables differ: x y expected, x given",
                },
                {
                    name: "for a key more",
                    results: [{ x: ONE, y: null }],
                    variables: ["x"],
                    reason: "the variables differ: x expected, x y given",
                },
                {
                    name: "for a variable left out in a later solution",
                    results: [{ x: ONE, y: null }, { x: TWO }],
                    variables: ["x", "y"],
                    reason: "the variables differ: x y expected, x given",
                },
                {
                    name: "for a solution without keys",
                    results: [{}],
                    variables: ["x"],
                    reason: "the variables differ: x expected, none given",
                },
                {
                    name: "for a key where no variable is expected",
                    results: [{ x: ONE }],
                    variables: [],
                    reason: "the variables differ: none expected, x given",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const actual = { error: null, results: testCase.results };
                    const expected = { variables: testCase.variables, solutions: [{ x: ONE }] };

                    const outcome = W3CHelper.evaluationOutcome(actual, expected, undefined);

                    expect(outcome).toEqual({ status: "failed", reason: testCase.reason });
                });
            });
        });

        describe("... should give known with its reason", () => {
            [
                {
                    name: "for known wrong results",
                    actual: { error: null, results: [{ x: TWO }] },
                    known: KNOWN_WRONG_RESULTS,
                },
                {
                    name: "for a known error",
                    actual: { error: SYNTAX_ERROR, results: null },
                    known: KNOWN_SYNTAX_ERROR,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const outcome = W3CHelper.evaluationOutcome(
                        testCase.actual,
                        { solutions: [{ x: ONE }] },
                        testCase.known,
                    );

                    expect(outcome).toEqual({ status: "known", reason: testCase.known.reason });
                });
            });
        });

        describe("... should give failed with the reason", () => {
            [
                {
                    name: "for an error",
                    actual: { error: SYNTAX_ERROR, results: null },
                    known: undefined,
                    reason: "the query is rejected with SyntaxError: unexpected",
                },
                {
                    name: "for a known failure that passes",
                    actual: { error: null, results: [{ x: ONE }] },
                    known: KNOWN_WRONG_RESULTS,
                    reason: "passes now: remove it from the known failures",
                },
                {
                    name: "for known wrong results with an error",
                    actual: { error: SYNTAX_ERROR, results: null },
                    known: KNOWN_WRONG_RESULTS,
                    reason: "the query is rejected with SyntaxError: unexpected, not as known: known wrong results",
                },
                {
                    name: "for a known error with wrong results",
                    actual: { error: null, results: [{ x: TWO }] },
                    known: KNOWN_SYNTAX_ERROR,
                    reason: "the results differ, not as known: a known syntax error",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const outcome = W3CHelper.evaluationOutcome(
                        testCase.actual,
                        { solutions: [{ x: ONE }] },
                        testCase.known,
                    );

                    expect(outcome).toEqual({ status: "failed", reason: testCase.reason });
                });
            });
        });
    });

    describe("#readEvaluationManifest()", () => {
        // the files two tests share
        const SELECT_TEXT = "SELECT ?o { <http://example/s> <http://example/p> ?o }\n";
        const DATA = { iri: W3C_DIR + "evaluation_data.ttl", text: "<http://example/s> <http://example/p> 1 .\n" };
        const SELECT_RESULT = { iri: W3C_DIR + "results_select.srx", path: path.join(DATA_DIR, "results_select.srx") };

        it("... should give the listed tests in order, without the others", () => {
            const tests = W3CHelper.readEvaluationManifest(path.join(DATA_DIR, "manifest_evaluation.ttl"));

            expect(tests).toEqual([
                {
                    kind: "evaluation",
                    name: "select",
                    title: "select - a SELECT query",
                    query: { iri: W3C_DIR + "evaluation_select.rq", text: SELECT_TEXT },
                    data: [DATA],
                    graphData: [],
                    ordered: false,
                    result: SELECT_RESULT,
                },
                {
                    kind: "evaluation",
                    name: "graph",
                    title: "graph - a query with named graphs only",
                    query: { iri: W3C_DIR + "evaluation_select.rq", text: SELECT_TEXT },
                    data: [],
                    graphData: [
                        { iri: W3C_DIR + "evaluation_graph.ttl", text: "<http://example/s> <http://example/p> 2 .\n" },
                        DATA,
                    ],
                    ordered: false,
                    result: SELECT_RESULT,
                },
                {
                    kind: "syntax",
                    name: "syntax",
                    title: "syntax - a syntax test",
                    isPositive: false,
                    query: { iri: W3C_DIR + "bad.rq", text: "SELECT * { ?s ?p }\n" },
                },
                {
                    kind: "evaluation",
                    name: "ask",
                    title: "ask - an ASK query",
                    query: {
                        iri: W3C_DIR + "evaluation_ask.rq",
                        text: "ASK { <http://example/s> <http://example/p> 1 }\n",
                    },
                    data: [DATA],
                    graphData: [],
                    ordered: false,
                    result: { iri: W3C_DIR + "results_ask.srx", path: path.join(DATA_DIR, "results_ask.srx") },
                },
                {
                    kind: "evaluation",
                    name: "ordered",
                    title: "ordered - a query with ORDER BY",
                    query: {
                        iri: W3C_DIR + "evaluation_ordered.rq",
                        text: "SELECT ?o { <http://example/s> <http://example/p> ?o } order  by ?o\n",
                    },
                    data: [DATA],
                    graphData: [],
                    ordered: true,
                    result: SELECT_RESULT,
                },
            ]);
        });

        // message: the start of the error message
        [
            {
                name: "... should throw for an empty list",
                file: "manifest_empty.ttl",
                message: /^no query evaluation or syntax tests in /,
            },
            {
                name: "... should throw for a listed test without a definition",
                file: "manifest_undefined_test.ttl",
                message: /^test http:\/\/example\/manifest#missing is not defined in /,
            },
            {
                name: "... should throw for a listed test of another type",
                file: "manifest_update_test.ttl",
                message: /^http:\/\/example\/manifest#update is no SPARQL 1.1 query evaluation or syntax test: /,
            },
            {
                name: "... should throw for a test with two values of a property it reads",
                file: "manifest_repeated_action.ttl",
                message:
                    /^http:\/\/example\/manifest#twice has more than one http:\/\/www\.w3\.org\/2001\/sw\/DataAccess\/tests\/test-manifest#action in /,
            },
            {
                name: "... should throw for an action with a part it can't run",
                file: "manifest_other_action.ttl",
                message:
                    /^http:\/\/example\/manifest#service has an action part it can't run: http:\/\/www\.w3\.org\/2001\/sw\/DataAccess\/tests\/test-query#serviceData$/,
            },
            {
                name: "... should throw for a file outside the manifest's folder",
                file: "manifest_outside_file.ttl",
                message:
                    /^http:\/\/www\.w3\.org\/2009\/sparql\/docs\/tests\/data-sparql11\/other\/good\.rq is not in the folder of /,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const manifestPath = path.join(DATA_DIR, testCase.file);

                expect(() => W3CHelper.readEvaluationManifest(manifestPath)).toThrowError(testCase.message);
            });
        });
    });

    describe("#readResults()", () => {
        describe("... should give the variables and the solutions, with the terms as the store gives them", () => {
            // file: the result file; expected: its variables and solutions
            [
                {
                    name: "from SPARQL results in XML",
                    file: "results_terms.srx",
                    expected: {
                        variables: ["iri", "blank", "plain", "lang", "typed", "empty"],
                        solutions: [
                            {
                                iri: iri("http://example/a?x=1&y=2"),
                                blank: blank("_:b0"),
                                plain: literal(" a <b> \"c\" 'd' \u00e9\u{1F600} "),
                                lang: literal("colour", null, "en-GB"),
                                typed: literal("1", "http://example/t?a&b"),
                                empty: literal(""),
                            },
                            { iri: iri("http://example/b") },
                            {},
                        ],
                    },
                },
                {
                    name: "from SPARQL results in JSON",
                    file: "results_terms.srj",
                    expected: {
                        variables: ["iri", "blank", "plain", "lang", "typed", "old"],
                        solutions: [
                            {
                                iri: iri("http://example/a?x=1&y=2"),
                                blank: blank("_:b0"),
                                plain: literal(' a <b> "c" \u00e9\u{1F600} '),
                                lang: literal("colour", null, "en-GB"),
                                typed: literal("1", "http://example/t"),
                                old: literal("2", "http://example/t"),
                            },
                            { iri: iri("http://example/b") },
                            {},
                        ],
                    },
                },
                {
                    // relative IRIs resolve against the IRI of the file; the solutions come in the file's order
                    name: "from a result set in RDF",
                    file: "results_terms.ttl",
                    expected: {
                        variables: ["iri", "blank", "plain", "string", "lang", "typed"],
                        solutions: [
                            {
                                iri: iri(W3C_DIR + "a"),
                                blank: blank("_:b0"),
                                plain: literal("a"),
                                string: literal("b"),
                                lang: literal("colour", null, "en-gb"),
                                typed: literal("1", NS.xsd + "integer"),
                            },
                            { iri: iri("http://example/b") },
                            {},
                        ],
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const test = {
                        result: { iri: W3C_DIR + testCase.file, path: path.join(DATA_DIR, testCase.file) },
                        ordered: false,
                    };

                    const results = W3CHelper.readResults(test);

                    expect(results).toEqual({ ...testCase.expected, ordered: false });
                });
            });
        });

        describe("... should give the triples of the graph of a CONSTRUCT query, with the terms as the store gives them", () => {
            // relative IRIs resolve against the IRI of the file; the order of the query doesn't matter for a graph
            [
                { name: "for a test whose query doesn't order the solutions", ordered: false },
                { name: "for a test whose query orders the solutions", ordered: true },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const test = {
                        result: { iri: W3C_DIR + "results_graph.ttl", path: path.join(DATA_DIR, "results_graph.ttl") },
                        ordered: testCase.ordered,
                    };

                    const results = W3CHelper.readResults(test);

                    const p = iri("http://example/p");
                    expect(results).toEqual({
                        graph: [
                            { subject: iri(W3C_DIR + "s"), predicate: p, object: blank("_:b0") },
                            { subject: blank("_:b0"), predicate: p, object: literal("a") },
                            { subject: blank("_:b0"), predicate: p, object: literal("b") },
                            { subject: blank("_:b0"), predicate: p, object: literal("colour", null, "en-gb") },
                            { subject: blank("_:b0"), predicate: p, object: literal("1", NS.xsd + "integer") },
                        ],
                    });
                });
            });
        });

        it("... should give the solutions as ordered for a test whose query orders them", () => {
            const test = {
                result: { iri: W3C_DIR + "results_select.srx", path: path.join(DATA_DIR, "results_select.srx") },
                ordered: true,
            };

            const results = W3CHelper.readResults(test);

            expect(results).toEqual({
                variables: ["o"],
                solutions: [{ o: literal("1", NS.xsd + "integer") }],
                ordered: true,
            });
        });

        describe("... should give the boolean of an ASK query", () => {
            // file: the result file; boolean: its boolean
            [
                { name: "from SPARQL results in XML", file: "results_ask.srx", boolean: true },
                { name: "from SPARQL results in JSON", file: "results_ask.srj", boolean: false },
                { name: "from a result set in RDF", file: "results_ask.ttl", boolean: true },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const test = {
                        result: { iri: W3C_DIR + testCase.file, path: path.join(DATA_DIR, testCase.file) },
                        ordered: false,
                    };

                    const results = W3CHelper.readResults(test);

                    expect(results).toEqual({ boolean: testCase.boolean });
                });
            });
        });

        // ordered: whether the test's query orders the solutions; message: the error message
        [
            {
                name: "... should throw for a binding without a term in SPARQL results in XML",
                file: "results_bad_binding.srx",
                ordered: false,
                message: /^no term in the binding 1$/,
            },
            {
                name: "... should throw for a binding of another type in SPARQL results in JSON",
                file: "results_bad_binding.srj",
                ordered: false,
                message: /^no term in the binding {"type":"triple","value":"1"}$/,
            },
            {
                name: "... should throw for a result set in Turtle of a test whose query orders the solutions",
                file: "results_terms.ttl",
                ordered: true,
                message: /^no order in the results in .*results_terms\.ttl$/,
            },
            {
                name: "... should throw for results in another format",
                file: "results.csv",
                ordered: false,
                message: /^no reader for the results in .*results\.csv$/,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const test = {
                    result: { iri: W3C_DIR + testCase.file, path: path.join(DATA_DIR, testCase.file) },
                    ordered: testCase.ordered,
                };

                expect(() => W3CHelper.readResults(test)).toThrowError(testCase.message);
            });
        });
    });

    describe("#readSyntaxManifest()", () => {
        it("... should give the listed tests in order, without the others", () => {
            const tests = W3CHelper.readSyntaxManifest(path.join(DATA_DIR, "manifest.ttl"));

            expect(tests).toEqual([
                { file: "good.rq", isPositive: true, queryText: "SELECT * { ?s ?p ?o }\n" },
                { file: "bad.rq", isPositive: false, queryText: "SELECT * { ?s ?p }\n" },
            ]);
        });

        // message: the start of the error message
        [
            {
                name: "... should throw for an empty list",
                file: "manifest_empty.ttl",
                message: /^no syntax tests in /,
            },
            {
                name: "... should throw for a listed test without a definition",
                file: "manifest_undefined_test.ttl",
                message: /^test http:\/\/example\/manifest#missing is not defined in /,
            },
            {
                name: "... should throw for a listed test of another type",
                file: "manifest_update_test.ttl",
                message: /^http:\/\/example\/manifest#update is no SPARQL 1.1 syntax test: /,
            },
            {
                name: "... should throw for a test with two values of a property it reads",
                file: "manifest_repeated_action.ttl",
                message:
                    /^http:\/\/example\/manifest#twice has more than one http:\/\/www\.w3\.org\/2001\/sw\/DataAccess\/tests\/test-manifest#action in /,
            },
            {
                name: "... should throw for a file outside the manifest's folder",
                file: "manifest_outside_file.ttl",
                message:
                    /^http:\/\/www\.w3\.org\/2009\/sparql\/docs\/tests\/data-sparql11\/other\/good\.rq is not in the folder of /,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const manifestPath = path.join(DATA_DIR, testCase.file);

                expect(() => W3CHelper.readSyntaxManifest(manifestPath)).toThrowError(testCase.message);
            });
        });
    });

    describe("#syntaxOutcome()", () => {
        const POSITIVE = { isPositive: true };
        const NEGATIVE = { isPositive: false };
        const SYNTAX_ERROR = { name: "SyntaxError", toString: () => "SyntaxError: unexpected" };
        const UNSUPPORTED = {
            name: "NonSupportedSparqlFeatureError",
            toString: () => "NonSupportedSparqlFeatureError: SERVICE",
        };
        const TYPE_ERROR = new TypeError("broken");
        const KNOWN_ACCEPTED = { errorName: null, reason: "accepted as known" };
        const KNOWN_SYNTAX_ERROR = { errorName: "SyntaxError", reason: "a known syntax error" };
        const KNOWN_UNSUPPORTED = { errorName: "NonSupportedSparqlFeatureError", reason: "a known gap" };

        describe("... should give passed", () => {
            [
                { name: "for an accepted positive test", test: POSITIVE, error: null },
                { name: "for a rejected negative test", test: NEGATIVE, error: SYNTAX_ERROR },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const outcome = W3CHelper.syntaxOutcome(testCase.test, testCase.error, undefined);

                    expect(outcome).toEqual({ status: "passed", reason: null });
                });
            });
        });

        describe("... should give known with its reason", () => {
            [
                {
                    name: "for an unsupported positive test",
                    test: POSITIVE,
                    error: UNSUPPORTED,
                    known: KNOWN_UNSUPPORTED,
                },
                { name: "for an accepted negative test", test: NEGATIVE, error: null, known: KNOWN_ACCEPTED },
                {
                    name: "for an unsupported negative test",
                    test: NEGATIVE,
                    error: UNSUPPORTED,
                    known: KNOWN_UNSUPPORTED,
                },
                {
                    name: "for a positive test with a known syntax error",
                    test: POSITIVE,
                    error: SYNTAX_ERROR,
                    known: KNOWN_SYNTAX_ERROR,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const outcome = W3CHelper.syntaxOutcome(testCase.test, testCase.error, testCase.known);

                    expect(outcome).toEqual({ status: "known", reason: testCase.known.reason });
                });
            });
        });

        describe("... should give failed with the reason", () => {
            [
                {
                    name: "for a rejected positive test",
                    test: POSITIVE,
                    error: SYNTAX_ERROR,
                    known: undefined,
                    reason: "the query is rejected with SyntaxError: unexpected",
                },
                {
                    name: "for an accepted negative test",
                    test: NEGATIVE,
                    error: null,
                    known: undefined,
                    reason: "the query is accepted",
                },
                {
                    name: "for a negative test rejected only as unsupported",
                    test: NEGATIVE,
                    error: UNSUPPORTED,
                    known: undefined,
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: SERVICE",
                },
                {
                    name: "for a known positive test that passes",
                    test: POSITIVE,
                    error: null,
                    known: KNOWN_UNSUPPORTED,
                    reason: "passes now: remove it from the known failures",
                },
                {
                    name: "for a known negative test that passes",
                    test: NEGATIVE,
                    error: SYNTAX_ERROR,
                    known: KNOWN_ACCEPTED,
                    reason: "passes now: remove it from the known failures",
                },
                {
                    name: "for a known syntax error that passes",
                    test: POSITIVE,
                    error: null,
                    known: KNOWN_SYNTAX_ERROR,
                    reason: "passes now: remove it from the known failures",
                },
                {
                    name: "for a known positive test with a syntax error",
                    test: POSITIVE,
                    error: SYNTAX_ERROR,
                    known: KNOWN_UNSUPPORTED,
                    reason: "the query is rejected with SyntaxError: unexpected, not as known: a known gap",
                },
                {
                    name: "for a test known as accepted that is only unsupported",
                    test: NEGATIVE,
                    error: UNSUPPORTED,
                    known: KNOWN_ACCEPTED,
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: SERVICE, not as known: accepted as known",
                },
                {
                    name: "for a test known as unsupported that is accepted",
                    test: NEGATIVE,
                    error: null,
                    known: KNOWN_UNSUPPORTED,
                    reason: "the query is accepted, not as known: a known gap",
                },
                {
                    name: "for a known syntax error with another error",
                    test: POSITIVE,
                    error: TYPE_ERROR,
                    known: KNOWN_SYNTAX_ERROR,
                    reason: "the query is rejected with TypeError: broken, not as known: a known syntax error",
                },
                {
                    name: "for a known syntax error that is only unsupported",
                    test: POSITIVE,
                    error: UNSUPPORTED,
                    known: KNOWN_SYNTAX_ERROR,
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: SERVICE, not as known: a known syntax error",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const outcome = W3CHelper.syntaxOutcome(testCase.test, testCase.error, testCase.known);

                    expect(outcome).toEqual({ status: "failed", reason: testCase.reason });
                });
            });
        });
    });
});
