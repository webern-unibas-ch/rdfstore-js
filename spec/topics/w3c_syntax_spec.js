const path = require("node:path");

const { checkQuery, readSyntaxManifest, syntaxOutcome } = require("../helpers/w3c_helper");

const UNSUPPORTED = "NonSupportedSparqlFeatureError";

// The suites to run, each with the tests the store does not pass yet, by file. Such a test runs as pending while it
// fails as described, and fails once it passes, so that it is removed from this list.
// errorName: the name of the error the query is rejected with, null if it is accepted
const KNOWN_FAILURES = {
    "syntax-query": {
        "syntax-subquery-01.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syntax-subquery-02.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syntax-subquery-03.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syntax-SELECTscope1.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syntax-SELECTscope3.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syntax-minus-01.rq": { errorName: UNSUPPORTED, reason: "MINUS is not supported (#626)" },
        "syntax-bindings-02a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syntax-bindings-03a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syntax-bindings-05a.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syn-group-by-values-scope-01.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syn-group-by-values-scope-02.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syntax-SELECTscope2.rq": { errorName: UNSUPPORTED, reason: "subqueries are not supported (#627)" },
        "syn-bad-values-too-few.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syn-bad-values-too-many.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syn-group-by-values-scope-03.rq": { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        "syn-bad-01.rq": { errorName: null, reason: "SELECT * with GROUP BY is accepted (#628)" },
        "syn-bad-02.rq": { errorName: null, reason: "an ungrouped variable in SELECT is accepted (#628)" },
    },
    "syntax-update-1": {
        "syntax-update-54.ru": { errorName: null, reason: "a blank node label shared by two operations is accepted" },
    },
    "syntax-update-2": {},
};

describe("W3C SPARQL 1.1 syntax tests", () => {
    Object.entries(KNOWN_FAILURES).forEach(([suite, knownFailures]) => {
        describe(suite, () => {
            const tests = readSyntaxManifest(path.join(__dirname, "../w3c", suite, "manifest.ttl"));
            Object.keys(knownFailures).forEach((file) => {
                if (!tests.some((test) => test.file === file))
                    throw new Error("known failure " + suite + "/" + file + " matches no test");
            });

            tests.forEach((test) => {
                it((test.isPositive ? "should accept " : "should reject ") + test.file, () => {
                    const error = checkQuery(test.queryText);
                    const outcome = syntaxOutcome(test, error, knownFailures[test.file]);

                    if (outcome.status === "known") pending(outcome.reason);
                    expect(outcome).withContext(test.queryText).toEqual({ status: "passed", reason: null });
                });
            });
        });
    });
});
