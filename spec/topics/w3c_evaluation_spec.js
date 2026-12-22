const path = require("node:path");

const { evaluate, evaluationOutcome, readEvaluationManifest, readResults } = require("../helpers/w3c_helper");

// The suites to run, each with the tests the store does not pass yet, by entry name. Such a test runs as pending while
// it fails as described, and fails once it passes, so that it is removed from this list.
// errorName: the name of the error the test fails with, null if it gives wrong results
const KNOWN_FAILURES = {
    bind: {},
    cast: {
        "cast-string": { errorName: null, reason: "xsd:string() of a double or float is not canonical (#587)" },
    },
    exists: {},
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
                it("should give the results of " + test.title, async () => {
                    const expected = readResults(test.resultFile);

                    const actual = await evaluate(test);
                    const outcome = evaluationOutcome(actual, expected, knownFailures[test.name]);

                    if (outcome.status === "known") pending(outcome.reason);
                    const context = JSON.stringify({ query: test.queryText, expected: expected, actual: actual });
                    expect(outcome).withContext(context).toEqual({ status: "passed", reason: null });
                });
            });
        });
    });
});
