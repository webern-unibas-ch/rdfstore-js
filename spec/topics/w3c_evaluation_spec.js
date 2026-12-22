const path = require("node:path");

const {
    checkQuery,
    evaluate,
    evaluationOutcome,
    readEvaluationManifest,
    readResults,
    syntaxOutcome,
} = require("../helpers/w3c_helper");

const UNSUPPORTED = "NonSupportedSparqlFeatureError";

// The suites to run, each with the tests the store does not pass yet, by entry name. Such a test runs as pending while
// it fails as described, and fails once it passes, so that it is removed from this list.
// errorName: the name of the error the test fails with; null if an evaluation test gives wrong results or a syntax
// test's query is accepted
const KNOWN_FAILURES = {
    aggregates: {
        agg08: { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
        agg09: { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
        agg10: { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
        agg11: { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
        agg12: { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
        "agg-groupconcat-01": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-02": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-03": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-04": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-05": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-06": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-sum-01": { errorName: null, reason: "the SUM of decimals is a double sum, not exact (#478)" },
        "agg-sample-01": { errorName: UNSUPPORTED, reason: "subqueries (#627) and SAMPLE (#476) are not supported" },
        "agg-err-02": { errorName: UNSUPPORTED, reason: "IF is not supported (#476)" },
        "agg-empty-group-count-graph": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-groupconcat-distinct": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "agg-sample-distinct": {
            errorName: UNSUPPORTED,
            reason: "subqueries (#627) and SAMPLE (#476) are not supported",
        },
    },
    bind: {},
    cast: {
        "cast-string": { errorName: null, reason: "xsd:string() of a double or float is not canonical (#587)" },
    },
    exists: {},
    grouping: {
        group03: { errorName: UNSUPPORTED, reason: "SAMPLE is not supported (#476)" },
        group04: { errorName: UNSUPPORTED, reason: "SAMPLE is not supported (#476)" },
        group06: {
            errorName: null,
            reason: "an ungrouped variable in SELECT is accepted (#628)",
        },
        group07: { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
    },
    "json-res": {},
    negation: {
        "subset-by-exclusion-minus-1": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "subset-01": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "subset-02": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "set-equals-1": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "subset-03": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "full-minuend": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "partial-minuend": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "graph-minus": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
    },
    "project-expression": {
        projexp03: { errorName: null, reason: "a SELECT expression over an earlier SELECT alias stays unbound (#542)" },
    },
};

describe("W3C SPARQL 1.1 evaluation tests", () => {
    Object.entries(KNOWN_FAILURES).forEach(([suite, knownFailures]) => {
        describe(suite, () => {
            const tests = readEvaluationManifest(path.join(__dirname, "../w3c", suite, "manifest.ttl"));
            Object.keys(knownFailures).forEach((name) => {
                if (!tests.some((test) => test.name === name))
                    throw new Error("known failure " + suite + "/" + name + " matches no test");
            });

            tests.forEach((test) => {
                if (test.kind === "syntax") {
                    it((test.isPositive ? "should accept " : "should reject ") + test.title, () => {
                        const error = checkQuery(test.query.text);
                        const outcome = syntaxOutcome(test, error, knownFailures[test.name]);

                        if (outcome.status === "known") pending(outcome.reason);
                        expect(outcome).withContext(test.query.text).toEqual({ status: "passed", reason: null });
                    });
                    return;
                }

                it("should give the results of " + test.title, async () => {
                    const expected = readResults(test);

                    const actual = await evaluate(test);
                    const outcome = evaluationOutcome(actual, expected, knownFailures[test.name]);

                    if (outcome.status === "known") pending(outcome.reason);
                    const context = JSON.stringify({ query: test.query.text, expected: expected, actual: actual });
                    expect(outcome).withContext(context).toEqual({ status: "passed", reason: null });
                });
            });
        });
    });
});
