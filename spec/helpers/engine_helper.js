"use strict";

const QueryEngine = require("../../src/query_engine").QueryEngine;
const QuadBackend = require("../../src/quad_backend").QuadBackend;
const Lexicon = require("../../src/lexicon").Lexicon;
const Utils = require("../../src/utils");

// the prefixes engineWith, queryRows and checkQueries put before the data and the queries
const PREFIXES = "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> ";

/**
 * Inserts the data into a new engine, then runs each [query, variables, expected termRows] in order;
 * without variables (null) the raw result is compared, a function instead of variables checks the results,
 * a query alone is only run.
 */
async function checkQueries(data, cases) {
    const engine = await createEngine();
    await execute(engine, PREFIXES + "INSERT DATA { " + data + " }");
    for (const testCase of cases) {
        const results = await execute(engine, PREFIXES + testCase[0]).catch((err) => {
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
    return withPrefixes({}).engineWith(data, options);
}

/**
 * Runs engine.execute and resolves with its result, or rejects with its error.
 */
function execute(engine, query, defaultDataset, namedDataset) {
    return Utils.toPromise((cb) => {
        engine.execute(query, cb, defaultDataset, namedDataset);
    });
}

/**
 * Runs the query, with the prefixes ":" and "xsd:", and resolves with the termRows of its results for the variables,
 * or rejects with its error.
 */
function queryRows(engine, query, vars) {
    return withPrefixes({}).queryRows(engine, query, vars);
}

/**
 * One "var=value^^type" string per result for the given variables, in result order: "http://example/" is removed
 * from the value, the type is cut after its last "#" and only shown for typed literals, "-" stands for unbound.
 */
function termRows(results, vars) {
    return results.map((result) =>
        vars
            .map((v) => {
                const term = result[v];
                if (term == null) {
                    return v + "=-";
                }
                return (
                    v +
                    "=" +
                    String(term.value).replace("http://example/", "") +
                    (term.type ? "^^" + term.type.replace(/.*#/, "") : "")
                );
            })
            .join(" "),
    );
}

/**
 * engineWith and queryRows with more prefixes ({ name: iri }), declared after ":" and "xsd:":
 *
 *     const prefixed = withPrefixes({ foaf: "http://xmlns.com/foaf/0.1/" });
 *     const engine = await prefixed.engineWith("_:x foaf:name 'Alice'");
 *     const rows = await prefixed.queryRows(engine, "SELECT ?name { ?x foaf:name ?name }", ["name"]);
 */
function withPrefixes(prefixes) {
    const declarations =
        PREFIXES +
        Object.entries(prefixes)
            .map(([name, iri]) => "PREFIX " + name + ": <" + iri + "> ")
            .join("");
    return {
        engineWith: async (data, options) => {
            const engine = await createEngine(options);
            await execute(engine, declarations + "INSERT DATA { " + data + " }");
            return engine;
        },
        queryRows: async (engine, query, vars) => {
            const results = await execute(engine, declarations + query);
            return termRows(results, vars);
        },
    };
}

module.exports = { checkQueries, createEngine, engineWith, execute, queryRows, termRows, withPrefixes };
