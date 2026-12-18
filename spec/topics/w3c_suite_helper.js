const fs = require("node:fs");
const path = require("node:path");
const N3 = require("n3");

const AbstractQueryTree = require("../../src/sparql/abstract_query_tree").AbstractQueryTree;
const Utils = require("../../src/utils");

const { NS } = require("../helpers/term_helper");

const MF_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";
const DAWG_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-dawg#";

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
    // negative tests the store accepts, or rejects only as unsupported
    "syntax-query/syntax-SELECTscope2.rq": "subqueries are not supported",
    "syntax-query/syn-bad-01.rq": "SELECT * with GROUP BY is accepted",
    "syntax-query/syn-bad-02.rq": "an ungrouped variable in SELECT is accepted",
    "syntax-update-1/syntax-update-bad-03.ru": "a variable in DELETE DATA is accepted",
    "syntax-update-1/syntax-update-bad-04.ru": "a variable in INSERT DATA is accepted",
    "syntax-update-1/syntax-update-bad-10.ru": "a blank node in DELETE WHERE is accepted",
    "syntax-update-1/syntax-update-bad-11.ru": "a blank node in a DELETE template is accepted",
    "syntax-update-1/syntax-update-bad-12.ru": "a blank node in DELETE DATA is accepted",
};

// The approved syntax tests in the mf:entries list of a manifest: {file, isPositive, queryText}. A test defined
// but left out of the list is obsolete; one listed but commented out is skipped.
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
        if (properties == null) return;
        const type = properties[NS.rdf + "type"];
        if (!/SyntaxTest11$/.test(type) || properties[DAWG_NS + "approval"] !== DAWG_NS + "Approved") return;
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
    if (tests.length === 0) throw new Error("no approved syntax tests in " + manifestPath);
    Object.keys(KNOWN_EXCEPTIONS).forEach((key) => {
        if (key.indexOf(suite + "/") === 0 && !tests.some((test) => suite + "/" + test.file === key))
            throw new Error("known exception " + key + " matches no approved test");
    });

    tests.forEach((test) => {
        it((test.isPositive ? "should accept " : "should reject ") + test.file, () => {
            const error = checkQuery(test.queryText);
            // an unsupported feature says nothing about the syntax a negative test checks
            const unsupported = error != null && error.name === "NonSupportedSparqlFeatureError";
            const passes = test.isPositive ? error == null : error != null && !unsupported;
            const knownException = KNOWN_EXCEPTIONS[suite + "/" + test.file];
            if (knownException != null) {
                if (passes) fail(test.file + " passes now: remove it from the known exceptions");
                else if (error != null && !unsupported)
                    fail(test.file + " fails with " + error + ", not as known: " + knownException);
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
