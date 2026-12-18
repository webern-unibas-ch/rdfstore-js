const path = require("node:path");

const W3CHelper = require("./w3c_helper");

const DATA_DIR = path.join(__dirname, "../data/w3c");

describe("W3CHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(W3CHelper).sort();

        expect(names).toEqual(["checkQuery", "readManifest", "testOutcome"]);
    });

    describe("#checkQuery()", () => {
        describe("... should give null", () => {
            [
                { name: "for a query", queryText: "SELECT * { ?s ?p ?o }" },
                { name: "for an update", queryText: "INSERT DATA { <http://example/s> <http://example/p> 1 }" },
                { name: "for a string with a \\uXXXX escape", queryText: 'SELECT * { ?s ?p "\\u00e9" }' },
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

    describe("#readManifest()", () => {
        it("... should give the listed tests in order, without the others", () => {
            const tests = W3CHelper.readManifest(path.join(DATA_DIR, "manifest.ttl"));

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
                file: "manifest_other_type.ttl",
                message: /^http:\/\/example\/manifest#evaluation is no SPARQL 1.1 syntax test: /,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const manifestPath = path.join(DATA_DIR, testCase.file);

                expect(() => W3CHelper.readManifest(manifestPath)).toThrowError(testCase.message);
            });
        });
    });

    describe("#testOutcome()", () => {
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
                    const outcome = W3CHelper.testOutcome(testCase.test, testCase.error, undefined);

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
                    const outcome = W3CHelper.testOutcome(testCase.test, testCase.error, testCase.known);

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
                    const outcome = W3CHelper.testOutcome(testCase.test, testCase.error, testCase.known);

                    expect(outcome).toEqual({ status: "failed", reason: testCase.reason });
                });
            });
        });
    });
});
