"use strict";

const QueryEngine = require("../../src/query_engine").QueryEngine;
const QuadBackend = require("../../src/quad_backend").QuadBackend;
const Lexicon = require("../../src/lexicon").Lexicon;
const Utils = require("../../src/utils");

/**
 * Inserts the data into a new engine, then runs each [query, variables, expected termRows] in order;
 * without variables (null) the raw result is compared, a function instead of variables checks the results,
 * a query alone is only run.
 */
async function checkQueries(data, cases) {
    const engine = await createEngine();
    await execute(
        engine,
        "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> INSERT DATA { " + data + " }",
    );
    for (const testCase of cases) {
        const results = await execute(
            engine,
            "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> " + testCase[0],
        ).catch(function (err) {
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
    return new Promise(function (resolve) {
        new Lexicon(function (lexicon) {
            new QuadBackend({ treeOrder: treeOrder }, function (backend) {
                resolve(new QueryEngine({ backend: backend, lexicon: lexicon }));
            });
        });
    });
}

/**
 * Runs engine.execute and resolves with its result, or rejects with its error.
 */
function execute(engine, query, defaultDataset, namedDataset) {
    return Utils.toPromise(function (cb) {
        engine.execute(query, cb, defaultDataset, namedDataset);
    });
}

/**
 * Resolves with the number of entries in the in-memory lexicon's term maps (URI and literal,
 * both directions). A fully released term set counts 0.
 */
async function lexiconTermCount(lexicon) {
    let count = 0;
    for (const tree of [lexicon.uris, lexicon.oidUris, lexicon.literals, lexicon.oidLiterals]) {
        count += (await walkTree(tree)).length;
    }
    return count;
}

/**
 * Resolves with the error the promise rejects with, or with null if it resolves.
 */
function rejection(promise) {
    return promise.then(
        function () {
            return null;
        },
        function (err) {
            return err;
        },
    );
}

/**
 * One "var=value^^type" string per result for the given variables, in result order: "http://example/" is removed
 * from the value, the type is cut after its last "#" and only shown for typed literals, "-" stands for unbound.
 */
function termRows(results, vars) {
    return results.map(function (result) {
        return vars
            .map(function (v) {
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
            .join(" ");
    });
}

/**
 * Resolves with the nodes of a B-tree ({ key, data }) in key order.
 */
function walkTree(tree) {
    const nodes = [];
    return new Promise(function (resolve) {
        tree.walk(
            function (node) {
                nodes.push(node);
            },
            function () {
                resolve(nodes);
            },
        );
    });
}

module.exports = { checkQueries, createEngine, execute, lexiconTermCount, rejection, termRows, walkTree };
