"use strict";

const fs = require("node:fs");
const path = require("node:path");

const N3 = require("n3");
const { RdfXmlParser } = require("rdfxml-streaming-parser");

const { AbstractQueryTree } = require("../../src/sparql/abstract_query_tree");
const rdfstore = require("../../src/store");

const { thrown } = require("./promises_helper");
const { blank, iri, literal, NS } = require("./term_helper");

const MF_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";
const QT_NS = "http://www.w3.org/2001/sw/DataAccess/tests/test-query#";
const RS_NS = "http://www.w3.org/2001/sw/DataAccess/tests/result-set#";

// the parts of a query evaluation test's mf:action that evaluate runs
const ACTION_PARTS = [QT_NS + "query", QT_NS + "data", QT_NS + "graphData"];

// the media types of the data files by extension; RDF/XML is read by rdfxmlParser, as the store doesn't
const DATA_MEDIA_TYPES = {
    ".nt": "application/n-triples",
    ".rdf": "application/rdf+xml",
    ".trig": "application/trig",
    ".ttl": "text/turtle",
};

// a query text that names its dataset (FROM or FROM NAMED, with an IRI or a prefixed name), and one that orders its
// solutions. Text checks, not the parser under test, which could hide its own errors; a match in a comment or a
// subquery takes the wrong branch. Ordered solutions are compared row by row, also rows the ORDER BY keys tie on.
const NAMES_DATASET = /\bFROM\s+(?:NAMED\s+)?(?:<|[\w-]*:)/i;
const ORDERS_SOLUTIONS = /\bORDER\s+BY\b/i;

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
    return text.replaceAll(/&(?:(lt|gt|amp|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g, (match, name, decimal, hex) => {
        if (name) return entities[name];
        return String.fromCodePoint(decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex, 16));
    });
}

/**
 * Runs an evaluation test of readEvaluationManifest through a new store: loads each of its data files into the
 * default graph, the named graphs of a TriG file into the graphs of their names, and each of its graphData files into
 * the graph named by the file's IRI, then runs its query. Relative IRIs in each file resolve against the file's IRI.
 * Each file is one load, so a blank node label means one blank node across the graphs of a TriG file. The dataset of
 * the query is the test's (the default graph, and as named graphs the graphData files and the named graphs of TriG
 * files), unless the query names its own (FROM, FROM NAMED). Resolves with { error: null, results } or, if loading or
 * the query fails (also for a file of another format than Turtle, N-Triples, TriG or RDF/XML, and for a TriG graph
 * named by a blank node), { error, results: null }.
 */
async function evaluate(test) {
    const store = await rdfstore.promises.create();
    store.registerParser("application/rdf+xml", rdfxmlParser());
    try {
        for (const data of test.data) {
            await loadFile(store, data, null);
        }
        for (const graphData of test.graphData) {
            await loadFile(store, graphData, graphData.iri);
        }
        // the named graphs of the test's dataset: the graph data files and the named graphs of TriG files
        const defaultGraph = store.engine.lexicon.defaultGraphUri;
        const graphs = await store.promises.registeredGraphs();
        const named = graphs.map((graph) => graph.valueOf()).filter((name) => name !== defaultGraph);
        const query = "BASE <" + test.query.iri + ">\n" + test.query.text;
        // without a dataset, GRAPH ?g would match no graph (#480)
        const results =
            named.length > 0 && !NAMES_DATASET.test(test.query.text)
                ? await store.promises.execute(query, [defaultGraph], named)
                : await store.promises.execute(query);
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
 * The results match if the booleans are the same, or the solutions are the same in any order (in their order if the
 * expected results are ordered), or the triples of the graphs are the same (each triple compared as a solution), with
 * one bijective mapping of the blank nodes. Terms are compared by token, lexical
 * form (literals of the same numeric XSD datatype by value), language tag (case ignored) and datatype, where
 * xsd:string is the same as none (RDF 1.1); a missing binding is the same as null. Solutions must also have the
 * variables of the expected results as their keys, null for an unbound one, as the store gives them.
 *
 * known, for a test that doesn't pass yet, is {errorName, reason}: the name of the error the test fails with, or null
 * if it gives wrong results.
 */
function evaluationOutcome(actual, expected, known) {
    const failure = resultsFailure(actual, expected);
    return knownOutcome(failure == null, failure, actual.error, known);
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
    return String(type).endsWith("SyntaxTest11");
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

// An RDF/JS quad as a parser for store.registerParser calls back with it, in the graph (a store term)
function loadedQuad(quad, graph) {
    return { subject: rdfTerm(quad.subject), predicate: rdfTerm(quad.predicate), object: rdfTerm(quad.object), graph };
}

// Loads a data file ({iri, text}) of a format of DATA_MEDIA_TYPES in one load into the graph (null: the default
// graph), its relative IRIs resolved against its IRI; rejects for a file of another format
async function loadFile(store, file, graph) {
    const mediaType = DATA_MEDIA_TYPES[path.extname(file.iri)];
    if (mediaType == null) throw new Error("no reader for the data in " + file.iri);

    const options = graph == null ? { baseURI: file.iri } : { graph: graph, baseURI: file.iri };
    await store.promises.load(mediaType, file.text, options);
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

// Names sorted and joined by spaces, so that two sets of names compare as strings
function nameList(names) {
    return [...names].sort().join(" ");
}

// The keys of the first solution whose nameList is not names (a nameList); null if every solution has them, or if the
// results are no list of solutions
function otherKeys(names, results) {
    if (!Array.isArray(results)) return null;
    for (const solution of results) {
        const keys = nameList(Object.keys(solution));
        if (keys !== names) return keys;
    }
    return null;
}

// The tests in the mf:entries list of a manifest ([{ subject, type }]) and readers of its subjects, relative IRIs
// resolved against manifestIri: values(subject, predicate) gives all values ([] if none), value(subject, predicate)
// the only one (undefined if none) and throws for more than one, predicates(subject) the predicates. Throws for an
// empty list and for an entry that is not defined or whose type fails isType, so that no test is skipped or misread
// unnoticed; kind names the tests in the messages.
function parseManifest(manifestPath, kind, isType) {
    const quads = new N3.Parser({ baseIRI: manifestIri(manifestPath) }).parse(fs.readFileSync(manifestPath, "utf8"));
    const subjects = {};
    quads.forEach((quad) => {
        subjects[quad.subject.value] ??= {};
        const properties = subjects[quad.subject.value];
        properties[quad.predicate.value] ??= [];
        properties[quad.predicate.value].push(quad.object.value);
    });
    const values = (subject, predicate) => subjects[subject]?.[predicate] ?? [];
    const value = (subject, predicate) => {
        const found = values(subject, predicate);
        if (found.length > 1) throw new Error(subject + " has more than one " + predicate + " in " + manifestPath);
        return found[0];
    };
    const predicates = (subject) => Object.keys(subjects[subject] ?? {});

    const entries = [];
    const list = quads.find((quad) => quad.predicate.value === MF_NS + "entries");
    for (let node = list.object.value; node !== NS.rdf + "nil"; node = value(node, NS.rdf + "rest")) {
        entries.push(value(node, NS.rdf + "first"));
    }
    if (entries.length === 0) throw new Error("no " + kind + "s in " + manifestPath);

    const tests = entries.map((subject) => {
        if (subjects[subject] == null) throw new Error("test " + subject + " is not defined in " + manifestPath);
        const type = value(subject, NS.rdf + "type");
        if (!isType(type)) throw new Error(subject + " is no SPARQL 1.1 " + kind + ": " + type);
        return { subject: subject, type: type };
    });
    return { tests: tests, values: values, value: value, predicates: predicates };
}

// The results in a Turtle document, whose relative IRIs resolve against baseIri: the solutions or the boolean of a
// result set (vocabulary rs:; rs:index is not read, so the solutions come in no order), or else the graph of a
// CONSTRUCT query as {graph: [{subject, predicate, object}]}
function parseTurtleResults(turtle, baseIri) {
    // blankNodePrefix "": the labels of the file, as in .srx and .srj
    const quads = new N3.Parser({ baseIRI: baseIri, blankNodePrefix: "" }).parse(turtle);
    const objects = (subject, predicate) =>
        quads
            .filter((quad) => quad.subject.equals(subject) && quad.predicate.value === predicate)
            .map((quad) => quad.object);
    const resultSet = quads.find(
        (quad) => quad.predicate.value === NS.rdf + "type" && quad.object.value === RS_NS + "ResultSet",
    );
    if (resultSet == null) {
        return {
            graph: quads.map((quad) => ({
                subject: rdfTerm(quad.subject),
                predicate: rdfTerm(quad.predicate),
                object: rdfTerm(quad.object),
            })),
        };
    }

    const [boolean] = objects(resultSet.subject, RS_NS + "boolean");
    if (boolean != null) return { boolean: boolean.value === "true" };

    const variables = objects(resultSet.subject, RS_NS + "resultVariable").map((variable) => variable.value);
    const solutions = objects(resultSet.subject, RS_NS + "solution").map((solution) =>
        Object.fromEntries(
            objects(solution, RS_NS + "binding").map((binding) => [
                objects(binding, RS_NS + "variable")[0].value,
                rdfTerm(objects(binding, RS_NS + "value")[0]),
            ]),
        ),
    );
    return { variables: variables, solutions: solutions };
}

// The solutions or the boolean of SPARQL query results in JSON (.srj); throws for a binding it can't read
function parseSrj(json) {
    const results = JSON.parse(json);
    if (typeof results.boolean === "boolean") return { boolean: results.boolean };

    const solutions = results.results.bindings.map((binding) =>
        Object.fromEntries(Object.entries(binding).map(([variable, term]) => [variable, srjTerm(term)])),
    );
    return { variables: results.head.vars, solutions: solutions };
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
 * - a query evaluation test: {kind: "evaluation", name, title, query, data, graphData, ordered, result}, with its
 *   qt:query, its qt:data and qt:graphData files (lists, empty if it has none), whether its query orders the solutions
 *   (ORDER BY) and its mf:result as {iri, path};
 * - a SPARQL 1.1 syntax test (some suites have them): {kind: "syntax", name, title, isPositive, query}, for
 *   checkQuery and syntaxOutcome.
 *
 * Throws as readSyntaxManifest does, for an entry of another type, an action with other parts (qt:serviceData, ...)
 * and a file outside the manifest's folder too.
 */
function readEvaluationManifest(manifestPath) {
    const file = (fileIri) => ({ iri: fileIri, text: fs.readFileSync(localFile(manifestPath, fileIri), "utf8") });
    const { tests, values, value, predicates } = parseManifest(
        manifestPath,
        "query evaluation or syntax test",
        (type) => type === MF_NS + "QueryEvaluationTest" || isSyntaxTest(type),
    );

    return tests.map(({ subject, type }) => {
        const name = subject.split("#").pop();
        const title = value(subject, MF_NS + "name");
        if (isSyntaxTest(type)) {
            return {
                kind: "syntax",
                name: name,
                title: title,
                isPositive: type.startsWith(MF_NS + "Positive"),
                query: file(value(subject, MF_NS + "action")),
            };
        }

        const action = value(subject, MF_NS + "action");
        const otherPart = predicates(action).find((part) => !ACTION_PARTS.includes(part));
        if (otherPart != null) throw new Error(subject + " has an action part it can't run: " + otherPart);
        const query = file(value(action, QT_NS + "query"));
        const resultIri = value(subject, MF_NS + "result");
        return {
            kind: "evaluation",
            name: name,
            title: title,
            query: query,
            data: values(action, QT_NS + "data").map((fileIri) => file(fileIri)),
            graphData: values(action, QT_NS + "graphData").map((fileIri) => file(fileIri)),
            ordered: ORDERS_SOLUTIONS.test(query.text),
            result: { iri: resultIri, path: localFile(manifestPath, resultIri) },
        };
    });
}

/**
 * The expected results of an evaluation test of readEvaluationManifest, from its result file: SPARQL query results
 * in XML (.srx) or JSON (.srj), or Turtle (.ttl) with a result set (vocabulary rs:) or the graph of a CONSTRUCT query.
 * Gives {variables, solutions, ordered} with one { variable: term } per solution, terms as the store gives them
 * ({token, value} with lang or type for literals, "_:" before a blank node label) and unbound variables left out,
 * ordered as the test is; {boolean} for an ASK query; or {graph} with one {subject, predicate, object} per triple.
 * Throws for other formats, for a binding it can't read and for an ordered test whose results are a result set in
 * Turtle (rs:index is not read).
 */
function readResults(test) {
    const parse = { ".srx": parseSrx, ".srj": parseSrj, ".ttl": parseTurtleResults }[path.extname(test.result.path)];
    if (parse == null) throw new Error("no reader for the results in " + test.result.path);

    const results = parse(fs.readFileSync(test.result.path, "utf8"), test.result.iri);
    if (results.solutions == null) return results;
    if (parse === parseTurtleResults && test.ordered) throw new Error("no order in the results in " + test.result.path);
    return { ...results, ordered: test.ordered };
}

/**
 * The syntax tests in the mf:entries list of a manifest: {file, isPositive, queryText}. Every listed test counts as
 * approved (w3c/rdf-tests#137); a test defined but left out of the list is obsolete. Throws for an empty list, for an
 * entry that is not defined or no SPARQL 1.1 syntax test, for a property it reads with more than one value and for a
 * file outside the manifest's folder, so that no test is skipped or misread unnoticed.
 */
function readSyntaxManifest(manifestPath) {
    const { tests, value } = parseManifest(manifestPath, "syntax test", isSyntaxTest);

    return tests.map(({ subject, type }) => {
        const queryFile = localFile(manifestPath, value(subject, MF_NS + "action"));
        return {
            file: path.basename(queryFile),
            isPositive: type.startsWith(MF_NS + "Positive"),
            queryText: fs.readFileSync(queryFile, "utf8"),
        };
    });
}

// Why what evaluate gives for a test is not the expected results (see evaluationOutcome), null if it is
function resultsFailure(actual, expected) {
    if (actual.error != null) return "the query is rejected with " + actual.error;
    const names = expected.variables == null ? null : nameList(expected.variables);
    const keys = names == null ? null : otherKeys(names, actual.results);
    if (keys != null) {
        return "the variables differ: " + (names || "none") + " expected, " + (keys || "none") + " given";
    }
    return sameResults(expected, actual.results) ? null : "the results differ";
}

// The term of an RDF/JS term (NamedNode, BlankNode, Literal), as the store gives it
function rdfTerm(term) {
    if (term.termType === "NamedNode") return iri(term.value);
    if (term.termType === "BlankNode") return blank("_:" + term.value);
    const isPlain = term.language !== "" || term.datatype.value === NS.xsd + "string";
    return literal(term.value, isPlain ? null : term.datatype.value, term.language || null);
}

// A parser for store.registerParser that reads RDF/XML, which the store doesn't: its triples into the graph of the
// load, relative IRIs resolved against the base IRI of the load
function rdfxmlParser() {
    return {
        parse: (data, graph, options, callback) => {
            const quads = [];
            const parser = new RdfXmlParser({ baseIRI: options.baseURI });
            parser.on("data", (quad) => quads.push(quad));
            parser.on("error", (error) => callback(error));
            parser.on("end", () => {
                const loaded = quads.map((quad) => loadedQuad(quad, graph));
                callback(null, loaded);
            });
            parser.end(data);
        },
    };
}

// The term of a node of the store's RDF model (RDFModel.NamedNode, BlankNode, Literal), as the store gives it in
// solutions
function modelTerm(node) {
    if (node.interfaceName === "NamedNode") return iri(node.nominalValue);
    if (node.interfaceName === "BlankNode") return blank(node.nominalValue);
    return literal(node.nominalValue, node.datatype == null ? null : String(node.datatype), node.language);
}

// Whether the results the store gives are the expected ones, see evaluationOutcome
function sameResults(expected, results) {
    if (expected.boolean != null) return results === expected.boolean;
    if (expected.graph != null) {
        if (typeof results?.toArray !== "function") return false;
        const triples = results.toArray().map((triple) => ({
            subject: modelTerm(triple.subject),
            predicate: modelTerm(triple.predicate),
            object: modelTerm(triple.object),
        }));
        return sameSolutions(expected.graph, triples, false);
    }
    return Array.isArray(results) && sameSolutions(expected.solutions, results, expected.ordered);
}

// Whether the solutions are the same multiset (the same list if ordered), with one bijective mapping of the blank
// nodes (backtracking over the candidate rows; of equal rows only the first is tried at each step, as the others lead
// to the same outcome)
function sameSolutions(expected, actual, ordered) {
    if (expected.length !== actual.length) return false;
    const used = actual.map(() => false);
    const keys = actual.map((solution) => JSON.stringify(Object.entries(solution).sort()));
    const matchFrom = (index, mapping, inverse) => {
        if (index === expected.length) return true;
        const tried = new Set();
        return actual.some((solution, i) => {
            if (used[i] || tried.has(keys[i]) || (ordered && i !== index)) return false;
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

// The term of a binding in SPARQL JSON results; throws if it is none
function srjTerm(term) {
    if (term.type === "uri") return iri(term.value);
    if (term.type === "bnode") return blank("_:" + term.value);
    // typed-literal: the type of the first version of the format
    if (term.type === "literal" || term.type === "typed-literal") {
        return literal(term.value, term.datatype, term["xml:lang"]);
    }
    throw new Error("no term in the binding " + JSON.stringify(term));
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
