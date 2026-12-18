const fs = require("node:fs");
const path = require("node:path");
const N3 = require("n3");

const AbstractQueryTree = require("../../src/sparql/abstract_query_tree").AbstractQueryTree;
const Utils = require("../../src/utils");

const { NS } = require("../helpers/term_helper");

const MF_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";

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

// The syntax tests in the mf:entries list of a manifest: {file, isPositive, queryText}. Every listed test counts as
// approved (w3c/rdf-tests#137); a test defined but left out of the list is obsolete.
const readManifest = function (manifestPath) {
    const dir = path.dirname(manifestPath);
    const quads = new N3.Parser({ baseIRI: "file:///" }).parse(fs.readFileSync(manifestPath, "utf8"));
    const subjects = {};
    quads.forEach((quad) => {
        const properties = (subjects[quad.subject.value] = subjects[quad.subject.value] || {});
        properties[quad.predicate.value] = quad.object.value;
    });

    const entries = [];
    const list = quads.find((quad) => quad.predicate.value === MF_NS + "entries");
    for (let node = list.object.value; node !== NS.rdf + "nil"; node = subjects[node][NS.rdf + "rest"]) {
        entries.push(subjects[node][NS.rdf + "first"]);
    }

    const tests = [];
    entries.forEach((subject) => {
        const properties = subjects[subject];
        if (properties == null) throw new Error("test " + subject + " is not defined in " + manifestPath);
        const type = properties[NS.rdf + "type"];
        if (!/SyntaxTest11$/.test(type)) throw new Error(subject + " is no SPARQL 1.1 syntax test: " + type);
        const file = properties[MF_NS + "action"].split("/").pop();
        tests.push({
            file: file,
            isPositive: type.indexOf(MF_NS + "Positive") === 0,
            queryText: fs.readFileSync(path.join(dir, file), "utf8"),
        });
    });
    return tests;
};

// Parses the query and builds every executable unit with the AQT (what QueryEngine.execute does before evaluating);
// returns the error, if any
const checkQuery = function (queryText) {
    const aqt = new AbstractQueryTree();
    try {
        const syntaxTree = aqt.parseQueryString(Utils.normalizeUnicodeLiterals(queryText));
        syntaxTree.units.forEach((unit) => {
            aqt.parseExecutableUnit(unit);
        });
        return null;
    } catch (e) {
        return e;
    }
};

// Defines one spec per approved test of the manifest; call it inside a describe
const defineW3CSyntaxSpecs = function (manifestPath) {
    const suite = path.basename(path.dirname(manifestPath));
    const tests = readManifest(manifestPath);
    if (tests.length === 0) throw new Error("no syntax tests in " + manifestPath);
    Object.keys({ ...KNOWN_EXCEPTIONS, ...KNOWN_SYNTAX_ERRORS }).forEach((key) => {
        if (key.indexOf(suite + "/") === 0 && !tests.some((test) => suite + "/" + test.file === key))
            throw new Error("known exception " + key + " matches no test");
    });

    tests.forEach((test) => {
        it((test.isPositive ? "should accept " : "should reject ") + test.file, () => {
            const error = checkQuery(test.queryText);
            // an unsupported feature says nothing about the syntax a negative test checks
            const unsupported = error != null && error.name === "NonSupportedSparqlFeatureError";
            const passes = test.isPositive ? error == null : error != null && !unsupported;
            const key = suite + "/" + test.file;
            const knownSyntaxError = KNOWN_SYNTAX_ERRORS[key];
            const knownException = knownSyntaxError ?? KNOWN_EXCEPTIONS[key];
            if (knownException != null) {
                const failsAsKnown =
                    knownSyntaxError == null ? error == null || unsupported : error?.name === "SyntaxError";
                if (passes) fail(test.file + " passes now: remove it from the known exceptions");
                else if (!failsAsKnown) fail(test.file + " fails with " + error + ", not as known: " + knownException);
                else pending(knownException);
            } else if (test.isPositive) {
                expect(error && error.toString()).toBe(null);
            } else {
                expect(passes)
                    .withContext(
                        (unsupported ? "rejected only as unsupported (" + error.message + ")" : "query is accepted") +
                            ":\n" +
                            test.queryText,
                    )
                    .toBe(true);
            }
        });
    });
};

module.exports = {
    defineW3CSyntaxSpecs: defineW3CSyntaxSpecs,
};
