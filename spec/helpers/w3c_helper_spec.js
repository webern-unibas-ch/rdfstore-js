const path = require("node:path");

const { blank, iri, literal, NS } = require("./term_helper");
const W3CHelper = require("./w3c_helper");

const DATA_DIR = path.join(__dirname, "../data/w3c");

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
                queryText: "SELECT * { ?s ?p ?o MINUS { ?s ?p 1 } }",
                errorName: "NonSupportedSparqlFeatureError",
            },
            {
                name: "... should give the error for an unsupported feature in a later operation",
                queryText:
                    "INSERT DATA { <http://example/s> <http://example/p> 1 } ;\n" +
                    "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o MINUS { ?s ?p 1 } }",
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
        const GRAPH_IRI = "http://base.example/g/graph.ttl";

        it("... should resolve with the results of the query over the data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { <http://example/s> <http://example/p> ?o }" },
                data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                graphData: null,
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: [{ o: literal("1", NS.xsd + "integer") }],
            });
        });

        it("... should load the graph data into the graph named by its IRI", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { GRAPH <" + GRAPH_IRI + "> { ?s ?p ?o } }" },
                data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                graphData: { iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." },
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({
                error: null,
                results: [{ o: literal("2", NS.xsd + "integer") }],
            });
        });

        it("... should leave the default graph empty for a test without data", async () => {
            const test = {
                query: { iri: QUERY_IRI, text: "SELECT ?o { ?s ?p ?o }" },
                data: null,
                graphData: { iri: GRAPH_IRI, text: "<http://example/s> <http://example/p> 2 ." },
            };

            const actual = await W3CHelper.evaluate(test);

            expect(actual).toEqual({ error: null, results: [] });
        });

        describe("... should resolve relative IRIs against the IRI of their file", () => {
            // value: the IRI ?o is bound to
            [
                {
                    name: "for the data",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT ?o { <http://base.example/d/s> ?p ?o }" },
                        data: { iri: DATA_IRI, text: "<s> <p> <> ." },
                        graphData: null,
                    },
                    value: DATA_IRI,
                },
                {
                    name: "for the graph data",
                    test: {
                        query: {
                            iri: QUERY_IRI,
                            text: "SELECT ?o { GRAPH <" + GRAPH_IRI + "> { <http://base.example/g/s> ?p ?o } }",
                        },
                        data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                        graphData: { iri: GRAPH_IRI, text: "<s> <p> <> ." },
                    },
                    value: GRAPH_IRI,
                },
                {
                    name: "for the query",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT ?o { <s> ?p ?o }" },
                        data: { iri: DATA_IRI, text: "<http://base.example/q/s> <http://example/p> <x> ." },
                        graphData: null,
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
                        data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                        graphData: null,
                    },
                    errorName: "SyntaxError",
                },
                {
                    name: "for data that can't be loaded",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                        data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p>" },
                        graphData: null,
                    },
                    errorName: "Error",
                },
                {
                    name: "for graph data that can't be loaded",
                    test: {
                        query: { iri: QUERY_IRI, text: "SELECT * { ?s ?p ?o }" },
                        data: { iri: DATA_IRI, text: "<http://example/s> <http://example/p> 1 ." },
                        graphData: { iri: GRAPH_IRI, text: "<http://example/s> <http://example/p>" },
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
        });
    });

    describe("#evaluationOutcome()", () => {
        const ONE = literal("1", NS.xsd + "integer");
        const TWO = literal("2", NS.xsd + "integer");
        const IRI = iri(NS.ex + "a");
        const SYNTAX_ERROR = { name: "SyntaxError", toString: () => "SyntaxError: unexpected" };
        const KNOWN_WRONG_RESULTS = { errorName: null, reason: "known wrong results" };
        const KNOWN_SYNTAX_ERROR = { errorName: "SyntaxError", reason: "a known syntax error" };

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
                { name: "for a boolean instead of solutions", results: true, expected: { solutions: [] } },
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
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const actual = { error: null, results: testCase.results };

                    const outcome = W3CHelper.evaluationOutcome(actual, testCase.expected, undefined);

                    expect(outcome).toEqual({ status: "failed", reason: "the results differ" });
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
        // the IRI of the fixtures' folder (spec/data/w3c), as at the W3C, and the files two tests share
        const W3C_DIR = "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/w3c/";
        const SELECT_TEXT = "SELECT ?o { <http://example/s> <http://example/p> ?o }\n";
        const DATA_TEXT = "<http://example/s> <http://example/p> 1 .\n";

        it("... should give the listed tests in order, without the others", () => {
            const tests = W3CHelper.readEvaluationManifest(path.join(DATA_DIR, "manifest_evaluation.ttl"));

            expect(tests).toEqual([
                {
                    kind: "evaluation",
                    name: "select",
                    title: "select - a SELECT query",
                    query: { iri: W3C_DIR + "evaluation_select.rq", text: SELECT_TEXT },
                    data: { iri: W3C_DIR + "evaluation_data.ttl", text: DATA_TEXT },
                    graphData: null,
                    resultFile: path.join(DATA_DIR, "results_select.srx"),
                },
                {
                    kind: "evaluation",
                    name: "graph",
                    title: "graph - a query with a named graph only",
                    query: { iri: W3C_DIR + "evaluation_select.rq", text: SELECT_TEXT },
                    data: null,
                    graphData: {
                        iri: W3C_DIR + "evaluation_graph.ttl",
                        text: "<http://example/s> <http://example/p> 2 .\n",
                    },
                    resultFile: path.join(DATA_DIR, "results_select.srx"),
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
                    data: { iri: W3C_DIR + "evaluation_data.ttl", text: DATA_TEXT },
                    graphData: null,
                    resultFile: path.join(DATA_DIR, "results_ask.srx"),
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
                name: "... should throw for an action with two data files",
                file: "manifest_repeated_data.ttl",
                message: / has more than one http:\/\/www\.w3\.org\/2001\/sw\/DataAccess\/tests\/test-query#data in /,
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
        it("... should give the variables and the solutions, with the terms as the store gives them", () => {
            const results = W3CHelper.readResults(path.join(DATA_DIR, "results_terms.srx"));

            expect(results).toEqual({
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
            });
        });

        it("... should give the boolean of an ASK query", () => {
            const results = W3CHelper.readResults(path.join(DATA_DIR, "results_ask.srx"));

            expect(results).toEqual({ boolean: true });
        });

        // message: the start of the error message
        [
            {
                name: "... should throw for a binding without a term",
                file: "results_bad_binding.srx",
                message: /^no term in the binding 1$/,
            },
            {
                name: "... should throw for results in another format",
                file: "results.srj",
                message: /^no reader for the results in .*results\.srj$/,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const resultPath = path.join(DATA_DIR, testCase.file);

                expect(() => W3CHelper.readResults(resultPath)).toThrowError(testCase.message);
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
                name: "... should throw for a test with two values of a property",
                file: "manifest_repeated_data.ttl",
                message: / has more than one http:\/\/www\.w3\.org\/2001\/sw\/DataAccess\/tests\/test-query#data in /,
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
            toString: () => "NonSupportedSparqlFeatureError: MINUS",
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
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: MINUS",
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
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: MINUS, not as known: accepted as known",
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
                    reason: "the query is rejected with NonSupportedSparqlFeatureError: MINUS, not as known: a known syntax error",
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
