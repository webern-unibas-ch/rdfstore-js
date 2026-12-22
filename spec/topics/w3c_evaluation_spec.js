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
    construct: {
        constructlist: { errorName: null, reason: "a blank node of the template gives several blank nodes (#602)" },
    },
    exists: {},
    functions: {
        strdt01: { errorName: UNSUPPORTED, reason: "STRDT is not supported (#476)" },
        strdt02: { errorName: UNSUPPORTED, reason: "STRDT is not supported (#476)" },
        "strdt03-rdf11": { errorName: UNSUPPORTED, reason: "STRDT is not supported (#476)" },
        strlang01: { errorName: UNSUPPORTED, reason: "STRLANG is not supported (#476)" },
        strlang02: { errorName: UNSUPPORTED, reason: "STRLANG is not supported (#476)" },
        "strlang03-rdf11": { errorName: UNSUPPORTED, reason: "STRLANG is not supported (#476)" },
        strlang04: { errorName: UNSUPPORTED, reason: "STRLANG is not supported (#476)" },
        isnumeric01: { errorName: UNSUPPORTED, reason: "ISNUMERIC is not supported (#476)" },
        abs01: { errorName: UNSUPPORTED, reason: "ABS is not supported (#476)" },
        ceil01: { errorName: UNSUPPORTED, reason: "CEIL is not supported (#476)" },
        floor01: { errorName: UNSUPPORTED, reason: "FLOOR is not supported (#476)" },
        round01: { errorName: UNSUPPORTED, reason: "ROUND is not supported (#476)" },
        concat01: { errorName: UNSUPPORTED, reason: "CONCAT is not supported (#476)" },
        concat02: { errorName: UNSUPPORTED, reason: "CONCAT is not supported (#476)" },
        "concat-empty": { errorName: UNSUPPORTED, reason: "CONCAT is not supported (#476)" },
        "concat-single": { errorName: UNSUPPORTED, reason: "CONCAT is not supported (#476)" },
        substring01: { errorName: UNSUPPORTED, reason: "SUBSTR is not supported (#476)" },
        "substring01-non-bmp": { errorName: UNSUPPORTED, reason: "SUBSTR is not supported (#476)" },
        substring02: { errorName: UNSUPPORTED, reason: "SUBSTR is not supported (#476)" },
        "substring02-non-bmp": { errorName: UNSUPPORTED, reason: "SUBSTR is not supported (#476)" },
        length01: { errorName: UNSUPPORTED, reason: "STRLEN is not supported (#476)" },
        "length01-non-bmp": { errorName: UNSUPPORTED, reason: "STRLEN is not supported (#476)" },
        ucase01: { errorName: UNSUPPORTED, reason: "UCASE is not supported (#476)" },
        "ucase01-non-bmp": { errorName: UNSUPPORTED, reason: "UCASE is not supported (#476)" },
        lcase01: { errorName: UNSUPPORTED, reason: "LCASE is not supported (#476)" },
        "lcase01-non-bmp": { errorName: UNSUPPORTED, reason: "LCASE is not supported (#476)" },
        encode01: { errorName: UNSUPPORTED, reason: "ENCODE_FOR_URI is not supported (#476)" },
        "encode01-non-bmp": { errorName: UNSUPPORTED, reason: "ENCODE_FOR_URI is not supported (#476)" },
        contains01: { errorName: UNSUPPORTED, reason: "CONTAINS is not supported (#476)" },
        starts01: { errorName: UNSUPPORTED, reason: "STRSTARTS is not supported (#476)" },
        ends01: { errorName: UNSUPPORTED, reason: "STRENDS is not supported (#476)" },
        "md5-01": { errorName: UNSUPPORTED, reason: "MD5 is not supported (#476)" },
        "md5-02": { errorName: UNSUPPORTED, reason: "MD5 is not supported (#476)" },
        "sha1-01": { errorName: UNSUPPORTED, reason: "SHA1 is not supported (#476)" },
        "sha1-02": { errorName: UNSUPPORTED, reason: "SHA1 is not supported (#476)" },
        "sha256-01": { errorName: UNSUPPORTED, reason: "SHA256 is not supported (#476)" },
        "sha256-02": { errorName: UNSUPPORTED, reason: "SHA256 is not supported (#476)" },
        "sha384-01": { errorName: UNSUPPORTED, reason: "SHA384 is not supported (#476)" },
        "sha384-02": { errorName: UNSUPPORTED, reason: "SHA384 is not supported (#476)" },
        "sha512-01": { errorName: UNSUPPORTED, reason: "SHA512 is not supported (#476)" },
        "sha512-02": { errorName: UNSUPPORTED, reason: "SHA512 is not supported (#476)" },
        minutes: { errorName: UNSUPPORTED, reason: "MINUTES is not supported (#476)" },
        seconds: { errorName: UNSUPPORTED, reason: "SECONDS is not supported (#476)" },
        hours: { errorName: UNSUPPORTED, reason: "HOURS is not supported (#476)" },
        month: { errorName: UNSUPPORTED, reason: "MONTH is not supported (#476)" },
        year: { errorName: UNSUPPORTED, reason: "YEAR is not supported (#476)" },
        day: { errorName: UNSUPPORTED, reason: "DAY is not supported (#476)" },
        timezone: { errorName: UNSUPPORTED, reason: "TIMEZONE is not supported (#476)" },
        tz: { errorName: UNSUPPORTED, reason: "TZ is not supported (#476)" },
        notin01: { errorName: null, reason: "NOT IN with an empty list is false (#630)" },
        now01: { errorName: UNSUPPORTED, reason: "NOW is not supported (#476)" },
        rand01: { errorName: UNSUPPORTED, reason: "RAND is not supported (#476)" },
        iri01: { errorName: UNSUPPORTED, reason: "URI is not supported (#476)" },
        iri02: { errorName: UNSUPPORTED, reason: "URI is not supported (#476)" },
        if01: { errorName: UNSUPPORTED, reason: "IF is not supported (#476)" },
        if02: { errorName: UNSUPPORTED, reason: "IF is not supported (#476)" },
        coalesce01: { errorName: UNSUPPORTED, reason: "COALESCE is not supported (#476)" },
        "coalesce-empty": { errorName: UNSUPPORTED, reason: "COALESCE is not supported (#476)" },
        strbefore01a: { errorName: UNSUPPORTED, reason: "STRBEFORE is not supported (#476)" },
        strbefore02: { errorName: UNSUPPORTED, reason: "STRBEFORE is not supported (#476)" },
        strafter01a: { errorName: UNSUPPORTED, reason: "STRAFTER is not supported (#476)" },
        strafter02: { errorName: UNSUPPORTED, reason: "STRAFTER is not supported (#476)" },
        replace01: { errorName: UNSUPPORTED, reason: "REPLACE is not supported (#476)" },
        replace02: { errorName: UNSUPPORTED, reason: "REPLACE is not supported (#476)" },
        replace03: { errorName: UNSUPPORTED, reason: "REPLACE is not supported (#476)" },
        "replace-case-insensitive": { errorName: UNSUPPORTED, reason: "REPLACE is not supported (#476)" },
        uuid01: { errorName: UNSUPPORTED, reason: "STRLEN is not supported (#476)" },
        uuid02: { errorName: UNSUPPORTED, reason: "UUID is not supported (#476)" },
        struuid01: { errorName: UNSUPPORTED, reason: "STRLEN is not supported (#476)" },
    },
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
    "property-path": {
        pp10: { errorName: UNSUPPORTED, reason: "negated property sets are not supported (#631)" },
        values_and_path: { errorName: UNSUPPORTED, reason: "VALUES is not supported (#474)" },
        nps_inverse: { errorName: UNSUPPORTED, reason: "negated property sets are not supported (#631)" },
        nps_direct_and_inverse: { errorName: UNSUPPORTED, reason: "negated property sets are not supported (#631)" },
        nps_a: { errorName: UNSUPPORTED, reason: "negated property sets are not supported (#631)" },
        nps_a_inverse: { errorName: UNSUPPORTED, reason: "negated property sets are not supported (#631)" },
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
