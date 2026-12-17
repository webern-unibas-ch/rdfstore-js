"use strict";

const { AbstractQueryTree } = require("../../src/sparql/abstract_query_tree");
const Lexicon = require("../../src/storage/lexicon").Lexicon;
const QuadBackend = require("../../src/storage/quad_backend").QuadBackend;
const QueryEngine = require("../../src/query_engine/query_engine").QueryEngine;
const Utils = require("../../src/utils");

const { NS } = require("./term_helper");

// the prefixes ":" (NS.ex) and "xsd:" that withPrefixes declares before the data and the queries
const DEFAULT_PREFIXES = "PREFIX : <" + NS.ex + "> PREFIX xsd: <" + NS.xsd + "> ";

/**
 * Resolves with a new in-memory query engine (Lexicon + QuadBackend) whose B-trees have the order options.treeOrder
 * (default 2), with a union default graph if options.unionDefaultGraph is true (the store option of that name).
 */
function createEngine({ treeOrder = 2, unionDefaultGraph = false } = {}) {
    return new Promise((resolve) => {
        new Lexicon((lexicon) => {
            new QuadBackend({ treeOrder: treeOrder }, (backend) => {
                resolve(new QueryEngine({ backend: backend, lexicon: lexicon, unionDefaultGraph: unionDefaultGraph }));
            });
        });
    });
}

/**
 * The first unit of the parsed query as the engine executes it, after parseExecutableUnit (as executeQuery passes a
 * SELECT to executeSelect, or _executeUpdateUnits an operation to _executeUpdateUnit).
 */
function executableUnit(query) {
    return new AbstractQueryTree().parseExecutableUnit(selectUnit(query));
}

/**
 * As engine.execute, as a promise: the query runs unchanged (no prefixes, see queryResults); resolves with its result,
 * or rejects with its error.
 */
function execute(engine, query, defaultDataset, namedDataset) {
    return Utils.toPromise((cb) => {
        engine.execute(query, cb, defaultDataset, namedDataset);
    });
}

/**
 * The expression of the projection SELECT (<text> AS ?v) {}, as the parser gives it: expression("STR(?x)").
 */
function expression(text) {
    return selectUnit("SELECT (" + text + " AS ?v) {}").projection[0].expression;
}

/**
 * Resolves with the pattern, dataset (the default graph without FROM, graphs with OIDs) and env of the query's first
 * unit, as executeSelect passes them to executeSelectUnit.
 */
async function patternInput(engine, query) {
    const { pattern, dataset } = executableUnit(query);
    const env = queryEnv();
    if (dataset.implicit.length === 0 && dataset.named.length === 0) {
        dataset.implicit.push(engine.lexicon.defaultGraphUriTerm);
    }
    await new Promise((resolve) => {
        engine.normalizeDatasets(dataset.implicit.concat(dataset.named), env, resolve);
    });
    return { pattern: pattern, dataset: dataset, env: env };
}

/**
 * The environment of a query run, for direct calls of engine methods; terms are passed as objects,
 * which the engine uses without the lexicon. The overrides replace its keys: queryEnv({ base: NS.ex }).
 */
function queryEnv(overrides = {}) {
    return { outCache: {}, blanks: {}, namespaces: {}, base: null, ...overrides };
}

/**
 * The first unit of the parsed query (for a SELECT: its projection, GROUP BY, HAVING, ORDER BY, …).
 */
function selectUnit(query) {
    return syntaxTree(query).units[0];
}

/**
 * Resolves with the termRows of solutions as the engine passes them on (OIDs or terms) for the variables.
 */
async function solutionRows(engine, solutions, vars) {
    const terms = await new Promise((resolve) => {
        engine.copyDenormalizedBindings(solutions, {}, resolve);
    });
    return termRows(terms, vars);
}

/**
 * The parsed query as executeQuery and executeUpdate take it: its units and prologue, and for an update the prologue
 * of each operation (prologues).
 */
function syntaxTree(query) {
    return new AbstractQueryTree().parseQueryString(query);
}

/**
 * One "var=value^^type" string per result for the given variables, in result order: "http://example/" is removed
 * from the value, the type is cut after its last "#" and only shown for typed literals, "-" stands for unbound,
 * "_:" for a blank node (its label is generated).
 */
function termRows(results, vars) {
    return results.map((result) =>
        vars
            .map((v) => {
                const term = result[v];
                if (term == null) {
                    return v + "=-";
                }
                if (term.token === "blank") {
                    return v + "=_:";
                }
                return (
                    v +
                    "=" +
                    String(term.value).replace(NS.ex, "") +
                    (term.type ? "^^" + term.type.replace(/.*#/, "") : "")
                );
            })
            .join(" "),
    );
}

/**
 * One "subject predicate object" string per triple of an RDF Interfaces graph (as a CONSTRUCT gives it), in graph
 * order: the terms in N-Triples, with "http://example/" removed.
 */
function tripleRows(graph) {
    return graph
        .toArray()
        .map((triple) =>
            [triple.subject, triple.predicate, triple.object].map((term) => term.toNT().replace(NS.ex, "")).join(" "),
        );
}

/**
 * engineWith, queryResults and queryRows with more prefixes, declared after ":" and "xsd:": each argument is a prefix
 * name, whose IRI comes from NS, or { name: iri } for IRIs that are themselves under test; a name without IRI throws:
 *
 *     const prefixed = withPrefixes("foaf");
 *     const engine = await prefixed.engineWith("_:x foaf:name 'Alice'");
 *     const rows = await prefixed.queryRows(engine, "SELECT ?name { ?x foaf:name ?name }", ["name"]);
 */
function withPrefixes(...prefixes) {
    const declarations =
        DEFAULT_PREFIXES +
        prefixes
            .flatMap((prefix) => (typeof prefix === "string" ? [[prefix, NS[prefix]]] : Object.entries(prefix)))
            .map(([name, iri]) => {
                // an unknown name or a typo would otherwise declare <undefined> and let specs pass on empty results
                if (typeof iri !== "string") {
                    throw new TypeError('no IRI for prefix "' + name + '"');
                }
                return "PREFIX " + name + ": <" + iri + "> ";
            })
            .join("");
    const prefixedResults = (engine, query) => execute(engine, declarations + query);
    return {
        engineWith: async (data, options) => {
            const engine = await createEngine(options);
            await execute(engine, declarations + "INSERT DATA { " + data + " }");
            return engine;
        },
        queryResults: prefixedResults,
        queryRows: async (engine, query, vars) => termRows(await prefixedResults(engine, query), vars),
    };
}

/**
 * engineWith(data[, options]) resolves with a new engine (options as for createEngine) holding the data in the default
 * graph; queryResults(engine, query) runs the query and resolves with its raw results (for term objects, expected
 * errors, ASK and CONSTRUCT), queryRows(engine, query, vars) with their termRows. All declare ":" and "xsd:".
 */
const { engineWith, queryResults, queryRows } = withPrefixes();

module.exports = {
    createEngine,
    engineWith,
    executableUnit,
    execute,
    expression,
    patternInput,
    queryEnv,
    queryResults,
    queryRows,
    selectUnit,
    solutionRows,
    syntaxTree,
    termRows,
    tripleRows,
    withPrefixes,
};
