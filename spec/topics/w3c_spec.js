const path = require("node:path");

const { checkQuery, readManifest, testOutcome } = require("../helpers/w3c_helper");

// Tests the store does not pass yet, by suite and file. Each one runs as pending while it fails as described,
// and fails once it passes, so that it is removed from this list.
const KNOWN_EXCEPTIONS = {
    // positive tests that raise NonSupportedSparqlFeatureError
    "syntax-query/syntax-subquery-01.rq": "subqueries are not supported",
    "syntax-query/syntax-subquery-02.rq": "subqueries are not supported",
    "syntax-query/syntax-subquery-03.rq": "subqueries are not supported",
    "syntax-query/syntax-SELECTscope1.rq": "subqueries are not supported",
    "syntax-query/syntax-SELECTscope3.rq": "subqueries are not supported",
    "syntax-query/syntax-minus-01.rq": "MINUS is not supported",
    "syntax-query/syntax-bindings-02a.rq": "VALUES is not supported",
    "syntax-query/syntax-bindings-03a.rq": "VALUES is not supported",
    "syntax-query/syntax-bindings-05a.rq": "VALUES is not supported",
    "syntax-query/syn-group-by-values-scope-01.rq": "VALUES is not supported",
    "syntax-query/syn-group-by-values-scope-02.rq": "VALUES is not supported",
    // negative tests the store accepts, or rejects only as unsupported
    "syntax-query/syntax-SELECTscope2.rq": "subqueries are not supported",
    "syntax-query/syn-bad-values-too-few.rq": "VALUES is not supported",
    "syntax-query/syn-bad-values-too-many.rq": "VALUES is not supported",
    "syntax-query/syn-group-by-values-scope-03.rq": "VALUES is not supported",
    "syntax-query/syn-invalid-codepoint-escaped-bad-01.rq": "an escaped lone surrogate is accepted",
    "syntax-query/syn-bad-01.rq": "SELECT * with GROUP BY is accepted",
    "syntax-query/syn-bad-02.rq": "an ungrouped variable in SELECT is accepted",
    "syntax-update-1/syntax-update-bad-03.ru": "a variable in DELETE DATA is accepted",
    "syntax-update-1/syntax-update-bad-04.ru": "a variable in INSERT DATA is accepted",
    "syntax-update-1/syntax-update-bad-10.ru": "a blank node in DELETE WHERE is accepted",
    "syntax-update-1/syntax-update-bad-11.ru": "a blank node in a DELETE template is accepted",
    "syntax-update-1/syntax-update-bad-12.ru": "a blank node in DELETE DATA is accepted",
    "syntax-update-1/syntax-update-54.ru": "a blank node label shared by two operations is accepted",
};

// Positive tests the parser rejects with a SyntaxError, handled like KNOWN_EXCEPTIONS
const KNOWN_SYNTAX_ERRORS = {
    "syntax-query/syn-codepoint-escape-01.rq": "\\UXXXXXXXX escapes are not decoded (#585)",
    "syntax-query/1val1STRING_LITERAL1_with_UTF8_boundaries_escaped.rq": "\\UXXXXXXXX escapes are not decoded (#585)",
    "syntax-update-1/syntax-update-38.ru": "an empty update is rejected (#475)",
    "syntax-update-1/syntax-update-39.ru": "an empty update is rejected (#475)",
    "syntax-update-1/syntax-update-40.ru": "an empty update is rejected (#475)",
};

// What testOutcome needs to know about a listed test; undefined for the others
const knownFailure = (key) => {
    if (key in KNOWN_SYNTAX_ERRORS) return { reason: KNOWN_SYNTAX_ERRORS[key], isSyntaxError: true };
    if (key in KNOWN_EXCEPTIONS) return { reason: KNOWN_EXCEPTIONS[key], isSyntaxError: false };
    return undefined;
};

describe("W3C SPARQL 1.1 syntax tests", () => {
    ["syntax-query", "syntax-update-1", "syntax-update-2"].forEach((suite) => {
        describe(suite, () => {
            const tests = readManifest(path.join(__dirname, "../w3c", suite, "manifest.ttl"));
            const keys = tests.map((test) => suite + "/" + test.file);
            Object.keys({ ...KNOWN_EXCEPTIONS, ...KNOWN_SYNTAX_ERRORS }).forEach((key) => {
                if (key.startsWith(suite + "/") && !keys.includes(key))
                    throw new Error("known failure " + key + " matches no test");
            });

            tests.forEach((test) => {
                it((test.isPositive ? "should accept " : "should reject ") + test.file, () => {
                    const known = knownFailure(suite + "/" + test.file);

                    const error = checkQuery(test.queryText);
                    const outcome = testOutcome(test, error, known);

                    if (outcome.status === "known") pending(outcome.reason);
                    expect(outcome).withContext(test.queryText).toEqual({ status: "passed", reason: null });
                });
            });
        });
    });
});
