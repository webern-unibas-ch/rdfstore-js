const path = require("node:path");

const { checkQuery, readSyntaxManifest, syntaxOutcome } = require("../helpers/w3c_helper");

// The suites to run, each with the tests the store does not pass yet, by file. Such a test runs as pending while it
// fails as described, and fails once it passes, so that it is removed from this list.
// errorName: the name of the error the query is rejected with, null if it is accepted
const KNOWN_FAILURES = {
    "syntax-query": {},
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
