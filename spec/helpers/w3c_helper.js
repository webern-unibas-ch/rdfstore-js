"use strict";

const fs = require("node:fs");
const path = require("node:path");
const N3 = require("n3");

const AbstractQueryTree = require("../../src/sparql/abstract_query_tree").AbstractQueryTree;
const rdfstore = require("../../src/store");

const { thrown } = require("./promises_helper");
const { blank, iri, literal, NS } = require("./term_helper");

const MF_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";
const QT_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-query#";

// the parts of a query evaluation test's mf:action that evaluate runs
const ACTION_PARTS = [QT_NS + "query", QT_NS + "data", QT_NS + "graphData"];

// where the W3C tests were published; the manifests name their tests and files relative to it (`:` prefix, `<>`)
const W3C_TESTS_BASE = "http://www.w3.org/2009/sparql/docs/tests/data-sparql11/";

// the numeric XSD datatypes, whose literals are compared by value: the W3C results don't keep to the canonical forms.
// Kept apart from the engine's list (QueryFilters.isNumeric), so that the results aren't checked with the code under
// test.
const NUMERIC_TYPES = new Set(
    [
        "integer",
        "decimal",
        "float",
        "double",
        "nonPositiveInteger",
        "negativeInteger",
        "long",
        "int",
        "short",
        "byte",
        "nonNegativeInteger",
        "unsignedLong",
        "unsignedInt",
        "unsignedShort",
        "unsignedByte",
        "positiveInteger",
    ].map((name) => NS.xsd + name),
);

/**
 * Parses the query and builds every executable unit with the AQT (what QueryEngine.execute does before evaluating).
 * Returns the error, or null.
 */
function checkQuery(queryText) {
    const aqt = new AbstractQueryTree();
    return thrown(() => {
        const syntaxTree = aqt.parseQueryString(queryText);
        syntaxTree.units.forEach((unit) => {
            aqt.parseExecutableUnit(unit);
        });
    });
}

// The text with the XML entities and character references replaced by their characters
function decodeXml(text) {
    const entities = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    return text.replace(/&(?:(lt|gt|amp|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g, (match, name, decimal, hex) => {
        if (name) return entities[name];
        return String.fromCodePoint(decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex, 16));
    });
}

/**
 * Runs an evaluation test of readEvaluationManifest through a new store: loads its data (Turtle), if any, into the
 * default graph and its graphData, if any, into the graph named by the file's IRI, then runs its query. Relative IRIs
 * in each file resolve against the file's IRI. Resolves with { error: null, results } or, if loading or the query
 * fails, { error, results: null }.
 */
async function evaluate(test) {
    const store = await rdfstore.promises.create();
    try {
        if (test.data != null) {
            await store.promises.load("text/turtle", test.data.text, { baseURI: test.data.iri });
        }
        if (test.graphData != null) {
            const graphIri = test.graphData.iri;
            await store.promises.load("text/turtle", test.graphData.text, { graph: graphIri, baseURI: graphIri });
        }
        const results = await store.promises.execute("BASE <" + test.query.iri + ">\n" + test.query.text);
        return { error: null, results: results };
    } catch (error) {
        return { error: error, results: null };
    }
}

/**
 * Compares what evaluate gives for a test (actual) with the results of readResults (expected). Returns
 * {status, reason} as syntaxOutcome does: "passed" (reason null), "known" if it fails as described by known, otherwise
 * "failed".
 *
 * The results match if the booleans are the same, or the solutions are the same in any order, with one bijective
 * mapping of the blank nodes. Terms are compared by token, lexical form (literals of the same numeric XSD datatype by
 * value), language tag (case ignored) and datatype, where xsd:string is the same as none (RDF 1.1); a
 * missing binding is the same as null.
 *
 * known, for a test that doesn't pass yet, is {errorName, reason}: the name of the error the test fails with, or null
 * if it gives wrong results.
 */
function evaluationOutcome(actual, expected, known) {
    const passes = actual.error == null && sameResults(expected, actual.results);
    const failure = actual.error == null ? "the results differ" : "the query is rejected with " + actual.error;
    return knownOutcome(passes, failure, actual.error, known);
}

// The blank node mapping (expected label -> actual label, and its inverse) extended so that the two solutions match,
// or null if they don't
function extendMapping(expectedSolution, actualSolution, mapping, inverse) {
    const extended = { mapping: { ...mapping }, inverse: { ...inverse } };
    const variables = new Set(Object.keys(expectedSolution).concat(Object.keys(actualSolution)));
    for (const variable of variables) {
        const expectedTerm = expectedSolution[variable] ?? null;
        const actualTerm = actualSolution[variable] ?? null;
        if (expectedTerm == null || actualTerm == null) {
            if (expectedTerm !== actualTerm) return null;
        } else if (expectedTerm.token === "blank" && actualTerm.token === "blank") {
            const mapped = extended.mapping[expectedTerm.value];
            if (mapped == null && extended.inverse[actualTerm.value] != null) return null;
            if (mapped != null && mapped !== actualTerm.value) return null;
            extended.mapping[expectedTerm.value] = actualTerm.value;
            extended.inverse[actualTerm.value] = expectedTerm.value;
        } else if (!sameTerm(expectedTerm, actualTerm)) {
            return null;
        }
    }
    return extended;
}

// Whether the manifest type is a SPARQL 1.1 syntax test (mf:PositiveSyntaxTest11, mf:NegativeSyntaxTest11, ...)
function isSyntaxTest(type) {
    return /SyntaxTest11$/.test(type);
}

// The outcome of a test that passes or fails with the failure (and its error, or null), given the known failure of the
// test or undefined; see syntaxOutcome
function knownOutcome(passes, failure, error, known) {
    if (passes && known == null) return { status: "passed", reason: null };
    if (passes) return { status: "failed", reason: "passes now: remove it from the known failures" };

    if (known == null) return { status: "failed", reason: failure };
    if ((error?.name ?? null) === known.errorName) return { status: "known", reason: known.reason };
    return { status: "failed", reason: failure + ", not as known: " + known.reason };
}

// The path of the file a manifest names by its IRI, which is in the manifest's folder; throws for another IRI
function localFile(manifestPath, fileIri) {
    const folderIri = manifestIri(manifestPath).replace(/[^/]*$/, "");
    const name = fileIri.slice(folderIri.length);
    if (!fileIri.startsWith(folderIri) || name.includes("/")) {
        throw new Error(fileIri + " is not in the folder of " + manifestPath);
    }
    return path.join(path.dirname(manifestPath), name);
}

// The IRI of the manifest at the W3C, which its relative IRIs resolve against: W3C_TESTS_BASE + "<folder>/<file>"
function manifestIri(manifestPath) {
    return W3C_TESTS_BASE + path.basename(path.dirname(manifestPath)) + "/" + path.basename(manifestPath);
}

// The manifest's subjects ({ subject: { predicate: value } }) and the tests in its mf:entries list
// ([{ subject, properties }]), relative IRIs resolved against manifestIri. Throws for a predicate with more than one
// value, for an empty list and for an entry that is not defined or whose type fails isType, so that no test is skipped
// or misread unnoticed; kind names the tests in the messages.
function parseManifest(manifestPath, kind, isType) {
    const quads = new N3.Parser({ baseIRI: manifestIri(manifestPath) }).parse(fs.readFileSync(manifestPath, "utf8"));
    const subjects = {};
    quads.forEach((quad) => {
        const properties = (subjects[quad.subject.value] = subjects[quad.subject.value] || {});
        if (quad.predicate.value in properties) {
            throw new Error(quad.subject.value + " has more than one " + quad.predicate.value + " in " + manifestPath);
        }
        properties[quad.predicate.value] = quad.object.value;
    });

    const entries = [];
    const list = quads.find((quad) => quad.predicate.value === MF_NS + "entries");
    for (let node = list.object.value; node !== NS.rdf + "nil"; node = subjects[node][NS.rdf + "rest"]) {
        entries.push(subjects[node][NS.rdf + "first"]);
    }
    if (entries.length === 0) throw new Error("no " + kind + "s in " + manifestPath);

    const tests = entries.map((subject) => {
        const properties = subjects[subject];
        if (properties == null) throw new Error("test " + subject + " is not defined in " + manifestPath);
        const type = properties[NS.rdf + "type"];
        if (!isType(type)) throw new Error(subject + " is no SPARQL 1.1 " + kind + ": " + type);
        return { subject: subject, properties: properties };
    });
    return { subjects: subjects, tests: tests };
}

// The solutions or the boolean of SPARQL query results in XML (.srx); throws for a binding it can't read
function parseSrx(xml) {
    const boolean = /<boolean>\s*(true|false)\s*<\/boolean>/.exec(xml);
    if (boolean) return { boolean: boolean[1] === "true" };

    const variables = Array.from(xml.matchAll(/<variable\s+name=(["'])(.*?)\1\s*\/>/g), (match) => decodeXml(match[2]));
    const solutions = Array.from(xml.matchAll(/<result\s*(?:\/>|>([\s\S]*?)<\/result>)/g), (result) => {
        const solution = {};
        for (const binding of (result[1] ?? "").matchAll(/<binding\s+name=(["'])(.*?)\1\s*>([\s\S]*?)<\/binding>/g)) {
            solution[decodeXml(binding[2])] = srxTerm(binding[3]);
        }
        return solution;
    });
    return { variables: variables, solutions: solutions };
}

/**
 * The tests in the mf:entries list of an evaluation manifest, each with the entry's local name ("bind01") as name, its
 * mf:name as title and its files as {iri, text}, where iri is the file's IRI at the W3C (W3C_TESTS_BASE +
 * "<folder>/<file>"):
 *
 * - a query evaluation test: {kind: "evaluation", name, title, query, data, graphData, resultFile}, with its qt:query,
 *   qt:data and qt:graphData (data and graphData null if it has none) and the path of its mf:result;
 * - a SPARQL 1.1 syntax test (some suites have them): {kind: "syntax", name, title, isPositive, query}, for
 *   checkQuery and syntaxOutcome.
 *
 * Throws as readSyntaxManifest does, for an entry of another type, an action with other parts (qt:serviceData, ...)
 * and a file outside the manifest's folder too.
 */
function readEvaluationManifest(manifestPath) {
    const file = (fileIri) =>
        fileIri == null ? null : { iri: fileIri, text: fs.readFileSync(localFile(manifestPath, fileIri), "utf8") };
    const { subjects, tests } = parseManifest(
        manifestPath,
        "query evaluation or syntax test",
        (type) => type === MF_NS + "QueryEvaluationTest" || isSyntaxTest(type),
    );

    return tests.map(({ subject, properties }) => {
        const type = properties[NS.rdf + "type"];
        const name = subject.split("#").pop();
        const title = properties[MF_NS + "name"];
        if (isSyntaxTest(type)) {
            return {
                kind: "syntax",
                name: name,
                title: title,
                isPositive: type.startsWith(MF_NS + "Positive"),
                query: file(properties[MF_NS + "action"]),
            };
        }

        const action = subjects[properties[MF_NS + "action"]];
        const otherPart = Object.keys(action).find((part) => !ACTION_PARTS.includes(part));
        if (otherPart != null) throw new Error(subject + " has an action part it can't run: " + otherPart);
        return {
            kind: "evaluation",
            name: name,
            title: title,
            query: file(action[QT_NS + "query"]),
            data: file(action[QT_NS + "data"]),
            graphData: file(action[QT_NS + "graphData"]),
            resultFile: localFile(manifestPath, properties[MF_NS + "result"]),
        };
    });
}

/**
 * The expected results of an evaluation test, from SPARQL query results in XML (.srx): {variables, solutions} with
 * one { variable: term } per solution, terms as the store gives them ({token, value} with lang or type for literals,
 * "_:" before a blank node label) and unbound variables left out, or {boolean} for an ASK query. Throws for other
 * formats and for a binding it can't read.
 */
function readResults(resultPath) {
    if (path.extname(resultPath) !== ".srx") throw new Error("no reader for the results in " + resultPath);
    return parseSrx(fs.readFileSync(resultPath, "utf8"));
}

/**
 * The syntax tests in the mf:entries list of a manifest: {file, isPositive, queryText}. Every listed test counts as
 * approved (w3c/rdf-tests#137); a test defined but left out of the list is obsolete. Throws for an empty list, for an
 * entry that is not defined or no SPARQL 1.1 syntax test, for a property with more than one value and for a file
 * outside the manifest's folder, so that no test is skipped or misread unnoticed.
 */
function readSyntaxManifest(manifestPath) {
    const { tests } = parseManifest(manifestPath, "syntax test", isSyntaxTest);

    return tests.map(({ properties }) => {
        const queryFile = localFile(manifestPath, properties[MF_NS + "action"]);
        return {
            file: path.basename(queryFile),
            isPositive: properties[NS.rdf + "type"].startsWith(MF_NS + "Positive"),
            queryText: fs.readFileSync(queryFile, "utf8"),
        };
    });
}

// Whether the results the store gives are the expected ones, see evaluationOutcome
function sameResults(expected, results) {
    if (expected.boolean != null) return results === expected.boolean;
    return sameSolutions(expected.solutions, results);
}

// Whether the solutions are the same multiset, with one bijective mapping of the blank nodes (backtracking over the
// candidate rows; of equal rows only the first is tried at each step, as the others lead to the same outcome)
function sameSolutions(expected, actual) {
    if (expected.length !== actual.length) return false;
    const used = actual.map(() => false);
    const keys = actual.map((solution) => JSON.stringify(Object.entries(solution).sort()));
    const matchFrom = (index, mapping, inverse) => {
        if (index === expected.length) return true;
        const tried = new Set();
        return actual.some((solution, i) => {
            if (used[i] || tried.has(keys[i])) return false;
            tried.add(keys[i]);
            const extended = extendMapping(expected[index], solution, mapping, inverse);
            if (extended == null) return false;
            used[i] = true;
            if (matchFrom(index + 1, extended.mapping, extended.inverse)) return true;
            used[i] = false;
            return false;
        });
    };
    return matchFrom(0, {}, {});
}

// Whether two terms other than blank nodes are the same, see evaluationOutcome
function sameTerm(expected, actual) {
    const datatype = (term) => (term.type == null || term.type === NS.xsd + "string" ? null : term.type);
    const isNumeric = NUMERIC_TYPES.has(datatype(expected));
    const sameValue = expected.value === actual.value || (isNumeric && Number(expected.value) === Number(actual.value));
    return (
        expected.token === actual.token &&
        sameValue &&
        (expected.lang ?? "").toLowerCase() === (actual.lang ?? "").toLowerCase() &&
        datatype(expected) === datatype(actual)
    );
}

// The term of the content of a binding element in SPARQL XML results; throws if it is none
function srxTerm(content) {
    const element = /^\s*<(uri|literal|bnode)((?:\s+[\w:]+=(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>([^<]*)<\/\1>)\s*$/.exec(
        content,
    );
    if (element == null) throw new Error("no term in the binding " + content.trim());

    const [, name, attributeText, text] = element;
    const attributes = {};
    for (const [, attribute, , value] of attributeText.matchAll(/([\w:]+)=(["'])(.*?)\2/g)) {
        attributes[attribute] = decodeXml(value);
    }
    const value = decodeXml(text ?? "");

    if (name === "literal") return literal(value, attributes.datatype, attributes["xml:lang"]);
    if (name === "bnode") return blank("_:" + value);
    return iri(value);
}

/**
 * Compares the error checkQuery gives for a test (or null) with what the test asks for. Returns {status, reason}:
 * "passed" (reason null), "known" if it fails as described by known, otherwise "failed".
 *
 * known, for a test that doesn't pass yet, is {errorName, reason}: the name of the error the query is rejected with, or
 * null if it is accepted. A known failure that passes is "failed", so that it gets removed from the list.
 */
function syntaxOutcome(test, error, known) {
    // an unsupported feature says nothing about the syntax a negative test checks
    const isUnsupported = error?.name === "NonSupportedSparqlFeatureError";
    const passes = test.isPositive ? error == null : error != null && !isUnsupported;
    const failure = error == null ? "the query is accepted" : "the query is rejected with " + error;
    return knownOutcome(passes, failure, error, known);
}

module.exports = {
    checkQuery,
    evaluate,
    evaluationOutcome,
    readEvaluationManifest,
    readResults,
    readSyntaxManifest,
    syntaxOutcome,
};
