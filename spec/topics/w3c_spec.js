const path = require("node:path");

const { checkQuery, readManifest, testOutcome } = require("../helpers/w3c_helper");

const UNSUPPORTED = "NonSupportedSparqlFeatureError";

// The suites to run, each with the tests the store does not pass yet, by file. Such a test runs as pending while it
// fails as described, and fails once it passes, so that it is removed from this list.
// errorName: the name of the error the query is rejected with, null if it is accepted
const KNOWN_FAILURES = {
    "syntax-query": {
        "syntax-subquery-01.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syntax-subquery-02.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syntax-subquery-03.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syntax-SELECTscope1.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syntax-SELECTscope3.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syntax-minus-01.rq": { errorName: UNSUPPORTED, reason: "MINUS is not supported" },
        "syntax-bindings-02a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syntax-bindings-03a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syntax-bindings-05a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syn-group-by-values-scope-01.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syn-group-by-values-scope-02.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syntax-SELECTscope2.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported" },
        "syn-bad-values-too-few.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syn-bad-values-too-many.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syn-group-by-values-scope-03.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported" },
        "syn-codepoint-escape-01.rq": {
            errorName: "SyntaxError",
            reason: "\\UXXXXXXXX escapes are not decoded (#585)",
        },
        "1val1STRING_LITERAL1_with_UTF8_boundaries_escaped.rq": {
            errorName: "SyntaxError",
            reason: "\\UXXXXXXXX escapes are not decoded (#585)",
        },
        "syn-invalid-codepoint-escaped-bad-01.rq": { errorName: null, reason: "an escaped lone surrogate is accepted" },
        "syn-bad-01.rq": { errorName: null, reason: "SELECT * with GROUP BY is accepted" },
        "syn-bad-02.rq": { errorName: null, reason: "an ungrouped variable in SELECT is accepted" },
    },
    "syntax-update-1": {
        "syntax-update-38.ru": { errorName: "SyntaxError", reason: "an empty update is rejected (#475)" },
        "syntax-update-39.ru": { errorName: "SyntaxError", reason: "an empty update is rejected (#475)" },
        "syntax-update-40.ru": { errorName: "SyntaxError", reason: "an empty update is rejected (#475)" },
        "syntax-update-bad-03.ru": { errorName: null, reason: "a variable in DELETE DATA is accepted" },
        "syntax-update-bad-04.ru": { errorName: null, reason: "a variable in INSERT DATA is accepted" },
        "syntax-update-bad-10.ru": { errorName: null, reason: "a blank node in DELETE WHERE is accepted" },
        "syntax-update-bad-11.ru": { errorName: null, reason: "a blank node in a DELETE template is accepted" },
        "syntax-update-bad-12.ru": { errorName: null, reason: "a blank node in DELETE DATA is accepted" },
        "syntax-update-54.ru": { errorName: null, reason: "a blank node label shared by two operations is accepted" },
    },
    "syntax-update-2": {},
};

describe("W3C SPARQL 1.1 syntax tests", () => {
    Object.entries(KNOWN_FAILURES).forEach(([suite, knownFailures]) => {
        describe(suite, () => {
            const tests = readManifest(path.join(__dirname, "../w3c", suite, "manifest.ttl"));
            Object.keys(knownFailures).forEach((file) => {
                if (!tests.some((test) => test.file === file))
                    throw new Error("known failure " + suite + "/" + file + " matches no test");
            });

            tests.forEach((test) => {
                it((test.isPositive ? "should accept " : "should reject ") + test.file, () => {
                    const error = checkQuery(test.queryText);
                    const outcome = testOutcome(test, error, knownFailures[test.file]);

                    if (outcome.status === "known") pending(outcome.reason);
                    expect(outcome).withContext(test.queryText).toEqual({ status: "passed", reason: null });
                });
            });
        });
    });
});
