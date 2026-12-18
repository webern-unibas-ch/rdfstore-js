"use strict";

const fs = require("node:fs");
const path = require("node:path");
const N3 = require("n3");

const AbstractQueryTree = require("../../src/sparql/abstract_query_tree").AbstractQueryTree;
const Utils = require("../../src/utils");

const { NS } = require("./term_helper");

const MF_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";

/**
 * Parses the query and builds every executable unit with the AQT (what QueryEngine.execute does before evaluating).
 * Returns the error, or null.
 */
function checkQuery(queryText) {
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
}

/**
 * The syntax tests in the mf:entries list of a manifest: {file, isPositive, queryText}. Every listed test counts as
 * approved (w3c/rdf-tests#137); a test defined but left out of the list is obsolete. Throws for an empty list and for
 * an entry that is not defined or no SPARQL 1.1 syntax test, so that no test is skipped unnoticed.
 */
function readManifest(manifestPath) {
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
    if (entries.length === 0) throw new Error("no syntax tests in " + manifestPath);

    return entries.map((subject) => {
        const properties = subjects[subject];
        if (properties == null) throw new Error("test " + subject + " is not defined in " + manifestPath);
        const type = properties[NS.rdf + "type"];
        if (!/SyntaxTest11$/.test(type)) throw new Error(subject + " is no SPARQL 1.1 syntax test: " + type);
        const file = properties[MF_NS + "action"].split("/").pop();
        return {
            file: file,
            isPositive: type.startsWith(MF_NS + "Positive"),
            queryText: fs.readFileSync(path.join(dir, file), "utf8"),
        };
    });
}

/**
 * Compares the error checkQuery gives for a test (or null) with what the test asks for. Returns {status, reason}:
 * "passed" (reason null), "known" if it fails as described by known, otherwise "failed".
 *
 * known, for a test that doesn't pass yet, is {reason, isSyntaxError}: the parser rejects the query of a positive test
 * with a SyntaxError (isSyntaxError true), or the query is accepted or rejected only as unsupported (false). A known
 * failure that passes is "failed", so that it gets removed from the list.
 */
function testOutcome(test, error, known) {
    // an unsupported feature says nothing about the syntax a negative test checks
    const isUnsupported = error?.name === "NonSupportedSparqlFeatureError";
    const passes = test.isPositive ? error == null : error != null && !isUnsupported;

    if (known == null) {
        if (passes) return { status: "passed", reason: null };
        return { status: "failed", reason: error == null ? "the query is accepted" : "rejected with " + error };
    }
    if (passes) return { status: "failed", reason: "passes now: remove it from the known failures" };
    const failsAsKnown = known.isSyntaxError ? error?.name === "SyntaxError" : error == null || isUnsupported;
    if (failsAsKnown) return { status: "known", reason: known.reason };
    return { status: "failed", reason: "fails with " + error + ", not as known: " + known.reason };
}

module.exports = { checkQuery, readManifest, testOutcome };
