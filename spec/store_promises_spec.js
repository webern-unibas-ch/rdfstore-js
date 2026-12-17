const rdfstore = require("../src/store");
const StorePromises = require("../src/store_promises");

const { queryResults, queryRows, termRows, tripleRows } = require("./helpers/engine_helper");
const { moduleNames } = require("./helpers/module_helper");
const { rejection } = require("./helpers/promises_helper");
const { iri, literal, NS } = require("./helpers/term_helper");

// The methods of store.promises: each resolves with the result of its callback counterpart and rejects with its error.

// a store with one triple in the default graph and one in each of the named graphs :g and :h
const loadedStore = async () => {
    const store = await rdfstore.promises.create();
    await queryResults(store.engine, 'INSERT DATA { :a :p "1" . GRAPH :g { :b :p "2" } GRAPH :h { :c :p "3" } }');
    return store;
};

// the triples of all graphs of loadedStore, sorted; the graph is unbound for the default graph
const storedRows = async (store) => {
    const rows = await queryRows(
        store.engine,
        `SELECT * {
            { ?s ?p ?o }
            UNION { GRAPH :g { ?s ?p ?o } BIND(:g AS ?g) }
            UNION { GRAPH :h { ?s ?p ?o } BIND(:h AS ?g) }
        }`,
        ["s", "o", "g"],
    );
    return rows.sort();
};

// a graph with the triple :<subject> :p "<object>"
const graphOf = (store, subject, object) => {
    const graph = store.rdf.createGraph();
    graph.add(
        store.rdf.createTriple(
            store.rdf.createNamedNode(NS.ex + subject),
            store.rdf.createNamedNode(NS.ex + "p"),
            store.rdf.createLiteral(object),
        ),
    );
    return graph;
};

describe("StorePromises", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(StorePromises);

        expect(names).toEqual({ exported: ["createStorePromises"] });
    });

    describe("#createStorePromises()", () => {
        it("... should give the promise methods", () => {
            const promises = StorePromises.createStorePromises({});
            const names = moduleNames(promises);

            expect(names).toEqual({
                exported: [
                    "clear",
                    "close",
                    "delete",
                    "execute",
                    "executeWithEnvironment",
                    "graph",
                    "insert",
                    "load",
                    "node",
                    "registeredGraphs",
                ],
            });
        });

        it("... should give methods that work when taken off the object", async () => {
            const store = await loadedStore();
            const { execute } = StorePromises.createStorePromises(store);

            const result = await execute("ASK { <http://example/a> ?p ?o }");

            expect(result).toBe(true);
        });
    });

    describe("#clear()", () => {
        describe("... should clear the default graph", () => {
            [
                { name: "for no graph", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const result = await store.promises.clear(...testCase.args);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=b o=2 g=g", "s=c o=3 g=h"]);
                });
            });
        });

        it("... should clear the given graph", async () => {
            const store = await loadedStore();

            const result = await store.promises.clear(NS.ex + "g");

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=-", "s=c o=3 g=h"]);
        });
    });

    describe("#close()", () => {
        it("... should resolve without a result", async () => {
            const store = await loadedStore();

            const result = await store.promises.close();

            expect(result).toBe(undefined);
        });
    });

    describe("#delete()", () => {
        describe("... should delete the triples from the default graph", () => {
            [
                { name: "for no graph", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    const triples = graphOf(store, "a", "1");

                    const result = await store.promises.delete(triples, ...testCase.args);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=b o=2 g=g", "s=c o=3 g=h"]);
                });
            });
        });

        it("... should delete the triples from the given graph", async () => {
            const store = await loadedStore();
            const triples = graphOf(store, "b", "2");

            const result = await store.promises.delete(triples, NS.ex + "g");

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=-", "s=c o=3 g=h"]);
        });
    });

    describe("#execute()", () => {
        it("... should resolve with the bindings of a SELECT", async () => {
            const store = await loadedStore();

            const results = await store.promises.execute("SELECT * { ?s <http://example/p> ?o }");

            expect(results).toEqual([{ s: iri(NS.ex + "a"), o: literal("1") }]);
        });

        it("... should resolve with the graph of a CONSTRUCT", async () => {
            const store = await loadedStore();

            const graph = await store.promises.execute("CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }");
            const triples = tripleRows(graph);

            expect(triples).toEqual(['<a> <p> "1"']);
        });

        describe("... should resolve with the boolean of an ASK", () => {
            [
                { name: "for a match", query: "ASK { <http://example/a> ?p ?o }", expected: true },
                { name: "for no match", query: "ASK { <http://example/none> ?p ?o }", expected: false },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const result = await store.promises.execute(testCase.query);

                    expect(result).toBe(testCase.expected);
                });
            });
        });

        it("... should resolve with true for an update", async () => {
            const store = await loadedStore();

            const result = await store.promises.execute('INSERT DATA { <http://example/d> <http://example/p> "4" }');

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=-"]);
        });

        // also empty graph lists would replace the FROM of the query
        it("... should keep the dataset of the query without graphs", async () => {
            const store = await loadedStore();

            const results = await store.promises.execute("SELECT * FROM <http://example/g> { ?s ?p ?o }");
            const rows = termRows(results, ["s", "o"]);

            expect(rows).toEqual(["s=b o=2"]);
        });

        // graphs: the default and the named graphs of the call; rows: the triples the query reads, with the named graph
        [
            {
                name: "... should query the given default graphs alone",
                graphs: [[NS.ex + "g"]],
                rows: ["s=b o=2 g=-"],
            },
            {
                name: "... should query the given named graphs alone",
                graphs: [null, [NS.ex + "h"]],
                rows: ["s=c o=3 g=h"],
            },
            {
                name: "... should query the given default and named graphs",
                graphs: [[NS.ex + "g"], [NS.ex + "h"]],
                rows: ["s=b o=2 g=-", "s=c o=3 g=h"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await loadedStore();

                const results = await store.promises.execute(
                    "SELECT * { { ?s ?p ?o } UNION { GRAPH ?g { ?s ?p ?o } } }",
                    ...testCase.graphs,
                );
                const sorted = termRows(results, ["s", "o", "g"]).sort();

                expect(sorted).toEqual(testCase.rows);
            });
        });

        describe("... should reject graphs that are not arrays", () => {
            [
                { name: "for a default graph", graphs: [NS.ex + "g"] },
                { name: "for a named graph", graphs: [null, NS.ex + "g"] },
                {
                    name: "for the index and the array that Array.prototype.map passes",
                    graphs: [0, ["ASK { ?s ?p ?o }"]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const err = await rejection(store.promises.execute("ASK { ?s ?p ?o }", ...testCase.graphs));

                    expect(err).toEqual(new TypeError("defaultGraphs and namedGraphs must be arrays of graph URIs"));
                });
            });
        });

        it("... should pass on the error of a syntax error", async () => {
            const store = await loadedStore();

            const err = await rejection(store.promises.execute("SELECT * WHERE { ?s "));

            expect(err && err.name).toBe("SyntaxError");
        });

        it("... should pass on the error of an unsupported builtin", async () => {
            const store = await loadedStore();

            const err = await rejection(store.promises.execute('SELECT (COALESCE(?o, "x") AS ?c) { ?s ?p ?o }'));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });
    });

    describe("#executeWithEnvironment()", () => {
        it("... should query the given default and named graphs", async () => {
            const store = await loadedStore();

            const results = await store.promises.executeWithEnvironment(
                "SELECT * { { ?s ?p ?o } UNION { GRAPH ?g { ?s ?p ?o } } }",
                [NS.ex + "g"],
                [NS.ex + "h"],
            );
            const sorted = termRows(results, ["s", "o", "g"]).sort();

            expect(sorted).toEqual(["s=b o=2 g=-", "s=c o=3 g=h"]);
        });

        describe("... should reject graphs that are not arrays", () => {
            [
                { name: "for no graphs", graphs: [] },
                { name: "for a default graph", graphs: [NS.ex + "g", []] },
                { name: "for a named graph", graphs: [[], NS.ex + "g"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const err = await rejection(
                        store.promises.executeWithEnvironment("ASK { ?s ?p ?o }", ...testCase.graphs),
                    );

                    expect(err).toEqual(new TypeError("defaultGraphs and namedGraphs must be arrays of graph URIs"));
                });
            });
        });
    });

    describe("#graph()", () => {
        describe("... should resolve with the default graph", () => {
            [
                { name: "for no graph", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const graph = await store.promises.graph(...testCase.args);
                    const triples = tripleRows(graph);

                    expect(triples).toEqual(['<a> <p> "1"']);
                });
            });
        });

        it("... should resolve with the given graph", async () => {
            const store = await loadedStore();

            const graph = await store.promises.graph(NS.ex + "g");
            const triples = tripleRows(graph);

            expect(triples).toEqual(['<b> <p> "2"']);
        });
    });

    describe("#insert()", () => {
        describe("... should insert the triples into the default graph", () => {
            [
                { name: "for no graph", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    const triples = graphOf(store, "d", "4");

                    const result = await store.promises.insert(triples, ...testCase.args);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=-"]);
                });
            });
        });

        it("... should insert the triples into the given graph", async () => {
            const store = await loadedStore();
            const triples = graphOf(store, "d", "4");

            const result = await store.promises.insert(triples, NS.ex + "g");

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=g"]);
        });

        it("... should reject instead of throwing when the triples are missing", async () => {
            const store = await loadedStore();

            const err = await rejection(store.promises.insert(null));

            expect(err).toEqual(jasmine.any(TypeError));
        });
    });

    describe("#load()", () => {
        // args: the arguments after the data; rows: the triples of the store after the load
        [
            {
                name: "... should load into the default graph for no graph",
                args: [],
                rows: ["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=-", "s=d o=5 g=-"],
            },
            {
                name: "... should load into the default graph for null",
                args: [null],
                rows: ["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=-", "s=d o=5 g=-"],
            },
            {
                name: "... should load into the given graph",
                args: [NS.ex + "g"],
                rows: ["s=a o=1 g=-", "s=b o=2 g=g", "s=c o=3 g=h", "s=d o=4 g=g", "s=d o=5 g=g"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await loadedStore();

                const count = await store.promises.load(
                    "text/turtle",
                    '<http://example/d> <http://example/p> "4" , "5" .',
                    ...testCase.args,
                );

                const rows = await storedRows(store);

                expect(count).toBe(2);
                expect(rows).toEqual(testCase.rows);
            });
        });

        it("... should load with the graph and baseURI options", async () => {
            const store = await loadedStore();

            const count = await store.promises.load("text/turtle", '<d> <p> "4" .', {
                graph: NS.ex + "g",
                baseURI: NS.ex + "base/",
            });

            const rows = await storedRows(store);

            expect(count).toBe(1);
            expect(rows).toEqual(["s=a o=1 g=-", "s=b o=2 g=g", "s=base/d o=4 g=g", "s=c o=3 g=h"]);
        });

        it("... should leave the options unchanged", async () => {
            const store = await loadedStore();
            const options = { graph: NS.ex + "g", baseURI: NS.ex };

            await store.promises.load("text/turtle", '<d> <p> "4" .', options);

            expect(options).toEqual({ graph: NS.ex + "g", baseURI: NS.ex });
        });

        it("... should pass on the error of the parser", async () => {
            const store = await loadedStore();

            const err = await rejection(store.promises.load("text/turtle", "not turtle @@"));

            expect(err && err.message).toBe('Unexpected "not" on line 1.');
        });

        it("... should pass on the error for an unknown media type", async () => {
            const store = await loadedStore();

            const err = await rejection(store.promises.load("foo/bar", ""));

            expect(err && err.message).toBe("Cannot find parser for the provided media type:foo/bar");
        });
    });

    describe("#node()", () => {
        describe("... should resolve with the triples of the node in the default graph", () => {
            [
                { name: "for no graph", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const graph = await store.promises.node(NS.ex + "a", ...testCase.args);
                    const triples = tripleRows(graph);

                    expect(triples).toEqual(['<a> <p> "1"']);
                });
            });
        });

        it("... should resolve with the triples of the node in the given graph", async () => {
            const store = await loadedStore();

            const graph = await store.promises.node(NS.ex + "b", NS.ex + "g");
            const triples = tripleRows(graph);

            expect(triples).toEqual(['<b> <p> "2"']);
        });
    });

    describe("#registeredGraphs()", () => {
        it("... should resolve with the named graphs as named nodes", async () => {
            const store = await loadedStore();

            const graphs = await store.promises.registeredGraphs();

            expect(graphs).toEqual(
                jasmine.arrayWithExactContents([
                    store.rdf.createNamedNode(NS.ex + "g"),
                    store.rdf.createNamedNode(NS.ex + "h"),
                ]),
            );
        });
    });
});
