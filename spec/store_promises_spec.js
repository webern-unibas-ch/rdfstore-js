const rdfstore = require("../src/store");
const { rejection } = require("./helpers/promises_helper");

// The promise API: rdfstore.promises.create() and store.promises.<method>() wrap the callback API.
// Each method resolves with the callback's result and rejects with its `err` (an Error instance);
// none of them throws synchronously.

const TURTLE = '<http://a> <http://p> "1" . <http://a> <http://q> <http://b> .';

const newStore = function () {
    return rdfstore.promises.create();
};

const tripleGraph = function (store, s, p, o) {
    const graph = store.rdf.createGraph();
    graph.add(
        store.rdf.createTriple(store.rdf.createNamedNode(s), store.rdf.createNamedNode(p), store.rdf.createLiteral(o)),
    );
    return graph;
};

describe("Promise API", () => {
    describe("create", () => {
        it("should resolve to a store with promise methods", async () => {
            const store = await rdfstore.promises.create();
            expect(store instanceof rdfstore.Store).toBe(true);
            expect(typeof store.promises.execute).toBe("function");
        });

        it("should pass options to the store", async () => {
            const store = await rdfstore.promises.create({ treeOrder: 4 });
            expect(store instanceof rdfstore.Store).toBe(true);
            expect(await store.promises.load("text/turtle", TURTLE)).toBe(2);
        });

        it("should leave the caller's options unchanged", async () => {
            const options = { treeOrder: 4 };
            await rdfstore.promises.create(options);
            expect(options).toEqual({ treeOrder: 4 });
        });
    });

    describe("load", () => {
        it("should resolve with the number of loaded triples", async () => {
            const store = await newStore();
            expect(await store.promises.load("text/turtle", TURTLE)).toBe(2);
        });

        it("should load into a named graph", async () => {
            const store = await newStore();
            expect(await store.promises.load("text/turtle", '<http://c> <http://p> "2" .', "http://g")).toBe(1);
            const graph = await store.promises.graph("http://g");
            expect(graph.length).toBe(1);
        });

        it("should accept an options object with graph and baseURI", async () => {
            const store = await newStore();
            expect(
                await store.promises.load("text/turtle", '<d> <http://p> "3" .', {
                    graph: "http://g",
                    baseURI: "http://base/",
                }),
            ).toBe(1);
            const rows = await store.promises.execute("SELECT ?s { GRAPH <http://g> { ?s ?p ?o } }");
            expect(rows[0].s.value).toBe("http://base/d");
        });

        it("should leave the caller's options unchanged, so they can be reused", async () => {
            const store = await newStore();
            const options = { graph: "http://g" };
            await store.promises.load("text/turtle", '<http://a> <http://p> "1" .', options);
            await store.promises.load("text/turtle", '<http://b> <http://p> "2" .', options);
            expect(options).toEqual({ graph: "http://g" });
            expect((await store.promises.graph("http://g")).length).toBe(2);
            expect((await store.promises.graph()).length).toBe(0);
        });

        it("should reject bad Turtle with an Error", async () => {
            const store = await newStore();
            const err = await rejection(store.promises.load("text/turtle", "not turtle @@"));
            expect(err).toEqual(jasmine.any(Error));
        });

        it("should reject an unknown media type with an Error", async () => {
            const store = await newStore();
            const err = await rejection(store.promises.load("foo/bar", TURTLE));
            expect(err).toEqual(jasmine.any(Error));
        });
    });

    describe("execute", () => {
        let store;

        beforeEach(async () => {
            store = await newStore();
            await store.promises.load("text/turtle", TURTLE);
            await store.promises.load("text/turtle", '<http://c> <http://p> "2" .', "http://g");
        });

        it("should resolve SELECT with bindings", async () => {
            const rows = await store.promises.execute("SELECT * { ?s <http://p> ?o }");
            expect(rows).toEqual([{ s: { token: "uri", value: "http://a" }, o: { token: "literal", value: "1" } }]);
        });

        it("should resolve CONSTRUCT with a graph", async () => {
            const graph = await store.promises.execute("CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }");
            expect(graph.length).toBe(2);
            expect(typeof graph.toArray).toBe("function");
        });

        it("should resolve ASK with a boolean", async () => {
            expect(await store.promises.execute("ASK { <http://a> ?p ?o }")).toBe(true);
            expect(await store.promises.execute("ASK { <http://z> ?p ?o }")).toBe(false);
        });

        it("should resolve an update with true", async () => {
            expect(await store.promises.execute('INSERT DATA { <http://x> <http://p> "9" }')).toBe(true);
        });

        it("should use the given default and named graphs", async () => {
            const query = "SELECT * { ?s <http://p> ?o }";
            const expected = await new Promise((resolve) => {
                store.executeWithEnvironment(query, ["http://g"], [], (err, result) => {
                    expect(err).toBe(null);
                    resolve(result);
                });
            });
            expect(expected[0].s.value).toBe("http://c");
            expect(await store.promises.execute(query, ["http://g"], [])).toEqual(expected);
            expect(await store.promises.executeWithEnvironment(query, ["http://g"], [])).toEqual(expected);
        });

        it("should reject graphs that are not arrays", async () => {
            const err = await rejection(store.promises.execute("SELECT * { ?s ?p ?o }", "http://g"));
            expect(err).toEqual(jasmine.any(TypeError));
            // Array.prototype.map passes the index and the array as the graphs
            const errors = await Promise.all(["ASK { ?s ?p ?o }"].map(store.promises.execute).map(rejection));
            expect(errors[0]).toEqual(jasmine.any(TypeError));
        });

        it("should reject a syntax error with an Error", async () => {
            const err = await rejection(store.promises.execute("SELECT * WHERE { ?s "));
            expect(err).toEqual(jasmine.any(Error));
        });

        it("should reject an unsupported builtin with an Error", async () => {
            const err = await rejection(store.promises.execute('SELECT (COALESCE(?o, "x") AS ?c) { ?s ?p ?o }'));
            expect(err).toEqual(jasmine.any(Error));
        });
    });

    describe("insert, delete and clear", () => {
        const count = async function (store, graphUri) {
            const where = graphUri == null ? "{ ?s ?p ?o }" : "{ GRAPH <" + graphUri + "> { ?s ?p ?o } }";
            const rows = await store.promises.execute("SELECT * " + where);
            return rows.length;
        };

        it("should insert and delete in the default graph", async () => {
            const store = await newStore();
            const triples = tripleGraph(store, "http://x", "http://p", "3");
            expect(await store.promises.insert(triples)).toBe(true);
            expect(await count(store)).toBe(1);
            expect(await store.promises.delete(triples)).toBe(true);
            expect(await count(store)).toBe(0);
        });

        it("should insert and delete in a named graph", async () => {
            const store = await newStore();
            const triples = tripleGraph(store, "http://x", "http://p", "3");
            expect(await store.promises.insert(triples, "http://h")).toBe(true);
            expect(await count(store, "http://h")).toBe(1);
            expect(await count(store)).toBe(0);
            expect(await store.promises.delete(triples, "http://h")).toBe(true);
            expect(await count(store, "http://h")).toBe(0);
        });

        it("should clear the default graph or a named graph", async () => {
            const store = await newStore();
            await store.promises.load("text/turtle", TURTLE);
            await store.promises.load("text/turtle", TURTLE, "http://h");
            expect(await store.promises.clear("http://h")).toBe(true);
            expect(await count(store, "http://h")).toBe(0);
            expect(await count(store)).toBe(2);
            expect(await store.promises.clear()).toBe(true);
            expect(await count(store)).toBe(0);
        });

        it("should reject instead of throwing when the triples are missing", async () => {
            const store = await newStore();
            let promise;
            expect(() => {
                promise = store.promises.insert(null);
            }).not.toThrow();
            const err = await rejection(promise);
            expect(err).toEqual(jasmine.any(Error));
        });
    });

    describe("graph, node, registeredGraphs and close", () => {
        let store;

        beforeEach(async () => {
            store = await newStore();
            await store.promises.load("text/turtle", TURTLE);
            await store.promises.load("text/turtle", '<http://c> <http://p> "2" .', "http://g");
        });

        it("should resolve the default graph or a named graph", async () => {
            expect((await store.promises.graph()).length).toBe(2);
            expect((await store.promises.graph("http://g")).length).toBe(1);
        });

        it("should resolve a node from the default graph or a named graph", async () => {
            expect((await store.promises.node("http://a")).length).toBe(2);
            expect((await store.promises.node("http://c", "http://g")).length).toBe(1);
        });

        it("should resolve the registered graphs as named nodes", async () => {
            const graphs = await store.promises.registeredGraphs();
            expect(graphs.map(String)).toEqual(["http://g"]);
            expect(graphs[0].interfaceName).toBe("NamedNode");
        });

        it("should resolve close", async () => {
            expect(await store.promises.close()).toBeUndefined();
        });
    });

    describe("detached methods", () => {
        it("should work when taken off store.promises", async () => {
            const store = await newStore();
            const { load, execute } = store.promises;
            expect(await load("text/turtle", TURTLE)).toBe(2);
            const results = await Promise.all(
                ["ASK { <http://a> ?p ?o }", "ASK { <http://z> ?p ?o }"].map((query) => execute(query)),
            );
            expect(results).toEqual([true, false]);
        });

        it("should be built once per store", async () => {
            const store = await newStore();
            const other = await newStore();
            expect(store.promises).toBe(store.promises);
            expect(store.promises).not.toBe(other.promises);
        });
    });

    describe("callback API", () => {
        it("should keep working next to the promise methods", (done) => {
            rdfstore.create((err, store) => {
                expect(err).toBe(null);
                expect(typeof store.promises.execute).toBe("function");
                store.load("text/turtle", TURTLE, (loadErr, count) => {
                    expect(loadErr).toBe(null);
                    expect(count).toBe(2);
                    store.execute("ASK { <http://a> ?p ?o }", (askErr, result) => {
                        expect(askErr).toBe(null);
                        expect(result).toBe(true);
                        done();
                    });
                });
            });
        });
    });

    describe("ES module entry", () => {
        it("should export promises by name", async () => {
            const mod = await import("../src/index.mjs");
            expect(typeof mod.promises.create).toBe("function");
            expect(mod.promises).toBe(mod.default.promises);
        });
    });
});
