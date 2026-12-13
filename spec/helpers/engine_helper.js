"use strict";

const { AbstractQueryTree } = require("../../src/abstract_query_tree");
const QueryEngine = require("../../src/query_engine").QueryEngine;
const QuadBackend = require("../../src/quad_backend").QuadBackend;
const Lexicon = require("../../src/lexicon").Lexicon;
const Utils = require("../../src/utils");
const { NS } = require("./term_helper");

// the prefixes ":" (NS.ex) and "xsd:" that checkQueries, engineWith, queryResults and queryRows put before the data
// and the queries
const DEFAULT_PREFIXES = "PREFIX : <" + NS.ex + "> PREFIX xsd: <" + NS.xsd + "> ";

/**
 * Inserts the data into a new engine, then runs each [query, variables, expected termRows] in order;
 * without variables (null) the raw result is compared, a function instead of variables checks the results,
 * a query alone is only run.
 */
async function checkQueries(data, cases) {
    const engine = await createEngine();
    await execute(engine, DEFAULT_PREFIXES + "INSERT DATA { " + data + " }");
    for (const testCase of cases) {
        const results = await execute(engine, DEFAULT_PREFIXES + testCase[0]).catch((err) => {
            fail(testCase[0] + ": " + err);
        });
        if (typeof testCase[1] === "function") {
            testCase[1](results || [], testCase[0]);
        } else if (testCase.length > 1) {
            expect(testCase[1] == null ? results : termRows(results || [], testCase[1]))
                .withContext(testCase[0])
                .toEqual(testCase[2]);
        }
    }
}

/**
 * Resolves with a new in-memory query engine (Lexicon + QuadBackend).
 *
 * createEngine([options]): options.treeOrder is the B-tree order (default 2).
 */
function createEngine(options) {
    const treeOrder = (options && options.treeOrder) || 2;
    return new Promise((resolve) => {
        new Lexicon((lexicon) => {
            new QuadBackend({ treeOrder: treeOrder }, (backend) => {
                resolve(new QueryEngine({ backend: backend, lexicon: lexicon }));
            });
        });
    });
}

/**
 * Resolves with a new in-memory query engine (as createEngine) that holds the data: triples for the default graph,
 * written with the prefixes ":" (http://example/) and "xsd:".
 *
 * engineWith(data[, options]): options as for createEngine.
 */
function engineWith(data, options) {
    return withPrefixes().engineWith(data, options);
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
 * Resolves with the pattern of the query's first unit, its dataset and an environment, as executeSelect passes them to
 * executeSelectUnit: without FROM the dataset is the default graph; its graphs carry their OIDs.
 */
async function patternInput(engine, query) {
    const unit = executableUnit(query);
    const env = queryEnv();
    const dataset = unit.dataset;
    if (dataset.implicit.length === 0 && dataset.named.length === 0) {
        dataset.implicit.push(engine.lexicon.defaultGraphUriTerm);
    }
    await new Promise((resolve) => {
        engine.normalizeDatasets(dataset.implicit.concat(dataset.named), env, resolve);
    });
    return { pattern: unit.pattern, dataset: dataset, env: env };
}

/**
 * The environment of a query run, for direct calls of engine methods; terms are passed as objects,
 * which the engine uses without the lexicon.
 */
function queryEnv() {
    return { outCache: {}, blanks: {}, namespaces: {}, base: null };
}

/**
 * Runs the query, with the prefixes ":" and "xsd:", and resolves with its raw results, or rejects with its error.
 * For term objects, expected errors and results that are no rows (ASK, CONSTRUCT); queryRows otherwise.
 */
function queryResults(engine, query) {
    return withPrefixes().queryResults(engine, query);
}

/**
 * Runs the query, with the prefixes ":" and "xsd:", and resolves with the termRows of its results for the variables,
 * or rejects with its error.
 */
function queryRows(engine, query, vars) {
    return withPrefixes().queryRows(engine, query, vars);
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

module.exports = {
    checkQueries,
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
    withPrefixes,
};
