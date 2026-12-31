const rdfstore = require("../../src/store");

const { termRows, tripleRows } = require("../helpers/engine_helper");
const { settle } = require("../helpers/promises_helper");
const { NS } = require("../helpers/term_helper");

// The default graph of a query is the merge of the graphs its dataset names. Without a dataset it is the store's
// default graph, or with the store option unionDefaultGraph the merge of all graphs. The specs check this through the
// store, across query forms, updates and observed queries.

const PREFIX = "PREFIX : <http://example/> ";

const load = (store, turtle, graph) =>
    store.promises.load("text/turtle", "@prefix : <http://example/> . " + turtle, graph);

// a store with a triple in its default graph and two named graphs, which both hold the triple of :shared
const loadedStore = async (options) => {
    const store = await rdfstore.promises.create(options);
    await load(store, ":d :p :x .");
    await load(store, ":w1 a :Work . :shared :p :y .", NS.ex + "g1");
    await load(store, ":w1 :p :o1 . :shared :p :y .", NS.ex + "g2");
    return store;
};

// resolves once the listener is registered and has received the first result
const startObservingQueryPromise = (store, query, listener) =>
    new Promise((resolve, reject) => {
        store.startObservingQuery(query, listener, settle(resolve, reject));
    });

describe("Default graph", () => {
    describe("with a dataset", () => {
        // rows: the expected solutions, sorted
        describe("... should be the merge of the FROM graphs", () => {
            [
                {
                    name: "for a triple in several of them, once",
                    query: "SELECT * FROM :g1 FROM :g2 { ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=shared o=y", "s=w1 o=o1"],
                },
                {
                    name: "for the number of their triples",
                    query: "SELECT (COUNT(*) AS ?n) FROM :g1 FROM :g2 { ?s ?p ?o }",
                    variables: ["n"],
                    rows: ["n=3^^integer"],
                },
                {
                    name: "for a join across them",
                    query: "SELECT * FROM :g1 FROM :g2 { ?w a :Work . ?w :p ?o }",
                    variables: ["w", "o"],
                    rows: ["w=w1 o=o1"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should be the merge of the graphs passed to execute", async () => {
            const store = await loadedStore();

            const results = await store.promises.execute(
                PREFIX + "SELECT * { ?s :p ?o }",
                [NS.ex + "g1", NS.ex + "g2"],
                [],
            );
            const sorted = termRows(results, ["s", "o"]).sort();

            expect(sorted).toEqual(["s=shared o=y", "s=w1 o=o1"]);
        });

        describe("... should answer ASK with true", () => {
            [
                { name: "for a triple of a FROM graph", query: "ASK FROM :g1 { :w1 a :Work }" },
                {
                    name: "for triples of different FROM graphs",
                    query: "ASK FROM :g1 FROM :g2 { :w1 a :Work ; :p :o1 }",
                },
                {
                    name: "for a triple of a FROM NAMED graph in GRAPH",
                    query: "ASK FROM NAMED :g1 { GRAPH ?g { :w1 a :Work } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const answer = await store.promises.execute(PREFIX + testCase.query);

                    expect(answer).toBe(true);
                });
            });
        });

        it("... should answer ASK with false for a triple outside the FROM graph", async () => {
            const store = await loadedStore();

            const answer = await store.promises.execute(PREFIX + "ASK FROM :g1 { :d :p :x }");

            expect(answer).toBe(false);
        });
    });

    describe("without unionDefaultGraph", () => {
        it("... should be the store's default graph only", async () => {
            const store = await loadedStore();

            const results = await store.promises.execute(PREFIX + "SELECT * { ?s :p ?o }");
            const rows = termRows(results, ["s", "o"]);

            expect(rows).toEqual(["s=d o=x"]);
        });

        // rows: the expected solutions, sorted
        describe("... should let GRAPH read every named graph without FROM NAMED", () => {
            [
                {
                    name: "for a variable and an empty pattern",
                    query: "SELECT ?g { GRAPH ?g {} }",
                    variables: ["g"],
                    rows: ["g=g1", "g=g2"],
                },
                {
                    name: "for a variable and a triple in several graphs, once per graph",
                    query: "SELECT ?g ?s { GRAPH ?g { ?s :p :y } }",
                    variables: ["g", "s"],
                    rows: ["g=g1 s=shared", "g=g2 s=shared"],
                },
                {
                    name: "for the IRI of a graph",
                    query: "SELECT ?s { GRAPH :g2 { ?s :p ?o } }",
                    variables: ["s"],
                    rows: ["s=shared", "s=w1"],
                },
                {
                    name: "for the IRI of the store's default graph, which is no named graph, without solutions",
                    query: "SELECT ?s { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { ?s :p ?o } }",
                    variables: ["s"],
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        // rows: the expected solutions, sorted
        describe("... should let the WHERE of an update read every named graph", () => {
            [
                {
                    name: "for INSERT … WHERE with GRAPH ?g",
                    update: "INSERT { :r :in ?g } WHERE { GRAPH ?g { ?s :p :y } }",
                    query: "SELECT ?g { :r :in ?g }",
                    variables: ["g"],
                    rows: ["g=g1", "g=g2"],
                },
                {
                    name: "for DELETE WHERE with GRAPH ?g",
                    update: "DELETE WHERE { GRAPH ?g { ?s :p :y } }",
                    query: "SELECT ?g ?s { GRAPH ?g { ?s :p ?o } }",
                    variables: ["g", "s"],
                    rows: ["g=g2 s=w1"],
                },
                {
                    name: "for WITH, which names only the default graph",
                    update: "WITH :g1 INSERT { :r :in ?g } WHERE { ?w a :Work . GRAPH ?g { ?w :p ?o } }",
                    query: "SELECT ?g { GRAPH :g1 { :r :in ?g } }",
                    variables: ["g"],
                    rows: ["g=g2"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    await store.promises.execute(PREFIX + testCase.update);

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("with unionDefaultGraph", () => {
        const unionStore = () => loadedStore({ unionDefaultGraph: true });

        // rows: the expected solutions, sorted
        describe("... should be the merge of all graphs in a query without a dataset", () => {
            [
                {
                    name: "for a triple pattern, a triple in several graphs once",
                    query: "SELECT * { ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=d o=x", "s=shared o=y", "s=w1 o=o1"],
                },
                {
                    name: "for the number of the triples",
                    query: "SELECT (COUNT(*) AS ?n) { ?s ?p ?o }",
                    variables: ["n"],
                    rows: ["n=4^^integer"],
                },
                {
                    name: "for a join",
                    query: "SELECT * { ?w a :Work . ?w :p ?o }",
                    variables: ["w", "o"],
                    rows: ["w=w1 o=o1"],
                },
                {
                    name: "for OPTIONAL",
                    query: "SELECT * { ?w a :Work OPTIONAL { ?w :p ?o } }",
                    variables: ["w", "o"],
                    rows: ["w=w1 o=o1"],
                },
                {
                    name: "for UNION",
                    query: "SELECT * { { ?s a :Work } UNION { :d :p ?s } }",
                    variables: ["s"],
                    rows: ["s=w1", "s=x"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should be the merge of all graphs in ASK", async () => {
            const store = await unionStore();

            const answer = await store.promises.execute(PREFIX + "ASK { :d :p :x . :w1 :p :o1 }");

            expect(answer).toBe(true);
        });

        it("... should be the merge of all graphs in CONSTRUCT", async () => {
            const store = await unionStore();

            const graph = await store.promises.execute(PREFIX + "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o }");
            const sorted = tripleRows(graph).sort();

            expect(sorted).toEqual(["<d> <p> <x>", "<shared> <p> <y>", "<w1> <p> <o1>"]);
        });

        it("... should follow a property path across graphs", async () => {
            const store = await unionStore();
            await load(store, ":o1 :p :o2 .", NS.ex + "g1");

            const results = await store.promises.execute(PREFIX + "SELECT ?o { :w1 :p+ ?o }");
            const sorted = termRows(results, ["o"]).sort();

            expect(sorted).toEqual(["o=o1", "o=o2"]);
        });

        it("... should join across graphs over a variable predicate (a subproperty from another graph)", async () => {
            const store = await unionStore();
            await load(store, ":q <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> :p .", NS.ex + "g2");
            await load(store, ":w1 :q :o3 .");

            const results = await store.promises.execute(
                PREFIX + "SELECT ?o { ?sub <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> :p . :w1 ?sub ?o }",
            );
            const rows = termRows(results, ["o"]);

            expect(rows).toEqual(["o=o3"]);
        });

        // rows: the expected solutions, sorted
        describe("... should let GRAPH read every named graph without FROM NAMED", () => {
            [
                {
                    name: "for a variable and an empty pattern",
                    query: "SELECT ?g { GRAPH ?g {} }",
                    variables: ["g"],
                    rows: ["g=g1", "g=g2"],
                },
                {
                    name: "for a variable and a triple in several graphs, once per graph",
                    query: "SELECT ?g ?s { GRAPH ?g { ?s :p :y } }",
                    variables: ["g", "s"],
                    rows: ["g=g1 s=shared", "g=g2 s=shared"],
                },
                {
                    name: "for the IRI of a graph",
                    query: "SELECT ?s { GRAPH :g2 { ?s :p ?o } }",
                    variables: ["s"],
                    rows: ["s=shared", "s=w1"],
                },
                {
                    name: "for the IRI of a graph the store doesn't hold, without solutions",
                    query: "SELECT ?s { GRAPH :g3 { ?s :p ?o } }",
                    variables: ["s"],
                    rows: [],
                },
                {
                    name: "for the IRI of the store's default graph, which is no named graph, without solutions",
                    query: "SELECT ?s { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { ?s :p ?o } }",
                    variables: ["s"],
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        // rows: the expected solutions, sorted
        describe("... should give way to a dataset the query names", () => {
            [
                {
                    name: "for FROM",
                    query: "SELECT * FROM :g2 { ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=shared o=y", "s=w1 o=o1"],
                },
                {
                    name: "for FROM with the IRI of the store's default graph",
                    query: "SELECT * FROM <https://github.com/antoniogarrote/rdfstore-js#default_graph> { ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=d o=x"],
                },
                {
                    name: "for FROM and GRAPH ?g, without named graphs",
                    query: "SELECT ?g FROM :g2 { GRAPH ?g {} }",
                    variables: ["g"],
                    rows: [],
                },
                {
                    name: "for FROM and the IRI of a graph in GRAPH, without named graphs",
                    query: "SELECT ?s FROM :g2 { GRAPH :g2 { ?s :p ?o } }",
                    variables: ["s"],
                    rows: [],
                },
                {
                    name: "for FROM NAMED, with an empty default graph",
                    query: "SELECT * FROM NAMED :g1 { ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: [],
                },
                {
                    name: "for FROM NAMED and GRAPH ?g",
                    query: "SELECT ?g FROM NAMED :g1 { GRAPH ?g {} }",
                    variables: ["g"],
                    rows: ["g=g1"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    const results = await store.promises.execute(PREFIX + testCase.query);
                    const sorted = termRows(results, testCase.variables).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should give way to the graphs passed to execute", async () => {
            const store = await unionStore();

            const results = await store.promises.execute(PREFIX + "SELECT * { ?s :p ?o }", [NS.ex + "g1"], []);
            const rows = termRows(results, ["s", "o"]);

            expect(rows).toEqual(["s=shared o=y"]);
        });

        // args: of graph(); rows: the triples of the graph, sorted
        describe("... should keep store.graph() on a single graph", () => {
            [
                { name: "for the store's default graph", args: [], rows: ["<d> <p> <x>"] },
                { name: "for a named graph", args: [NS.ex + "g2"], rows: ["<shared> <p> <y>", "<w1> <p> <o1>"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    const graph = await store.promises.graph(...testCase.args);
                    const sorted = tripleRows(graph).sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        // args: of node(); rows: the triples of the node
        describe("... should keep store.node() on a single graph", () => {
            [
                { name: "for a node that only named graphs have, without triples", args: [NS.ex + "w1"], rows: [] },
                {
                    name: "for a node in a named graph",
                    args: [NS.ex + "w1", NS.ex + "g2"],
                    rows: ["<w1> <p> <o1>"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    const graph = await store.promises.node(...testCase.args);
                    const rows = tripleRows(graph);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should leave INSERT DATA on the store's default graph", async () => {
            const store = await unionStore();

            await store.promises.execute(PREFIX + "INSERT DATA { :n :p :z }");

            const graph = await store.promises.graph();
            const sorted = tripleRows(graph).sort();
            const named = await store.promises.execute(PREFIX + "SELECT ?g { GRAPH ?g { :n :p :z } }");

            expect(sorted).toEqual(["<d> <p> <x>", "<n> <p> <z>"]);
            expect(named).toEqual([]);
        });

        it("... should leave the WHERE of an update on the store's default graph", async () => {
            const store = await unionStore();

            await store.promises.execute(PREFIX + "INSERT { ?s :copied ?o } WHERE { ?s :p ?o }");

            const results = await store.promises.execute(PREFIX + "SELECT * { ?s :copied ?o }");
            const rows = termRows(results, ["s", "o"]);

            expect(rows).toEqual(["s=d o=x"]);
        });

        describe("... should remove only the triples of the store's default graph", () => {
            [
                { name: "for DELETE WHERE", update: "DELETE WHERE { ?s ?p ?o }" },
                { name: "for CLEAR DEFAULT", update: "CLEAR DEFAULT" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await unionStore();

                    await store.promises.execute(testCase.update);

                    const results = await store.promises.execute("SELECT * { GRAPH ?g { ?s ?p ?o } }");
                    const sorted = termRows(results, ["g", "s", "o"]).sort();
                    const defaultGraph = await store.promises.graph();
                    const defaultRows = tripleRows(defaultGraph);

                    expect(sorted).toEqual([
                        "g=g1 s=shared o=y",
                        "g=g1 s=w1 o=Work",
                        "g=g2 s=shared o=y",
                        "g=g2 s=w1 o=o1",
                    ]);
                    expect(defaultRows).toEqual([]);
                });
            });
        });

        it("... should notify an observed query of a change in a named graph", async () => {
            const store = await unionStore();
            const listener = jasmine.createSpy("listener");
            await startObservingQueryPromise(store, PREFIX + "SELECT ?o { :w1 :p ?o }", listener);

            await store.promises.execute(PREFIX + "INSERT DATA { GRAPH :g1 { :w1 :p :o4 } }");
            const received = listener.calls.allArgs().map(([results]) => termRows(results, ["o"]).sort());

            expect(received).toEqual([["o=o1"], ["o=o1", "o=o4"]]);
        });

        it("... should notify an observed query with FROM of a change in the FROM graph", async () => {
            const store = await unionStore();
            const listener = jasmine.createSpy("listener");
            await startObservingQueryPromise(store, PREFIX + "SELECT ?o FROM :g2 { :w1 :p ?o }", listener);

            await store.promises.execute(PREFIX + "INSERT DATA { GRAPH :g2 { :w1 :p :o4 } }");
            const received = listener.calls.allArgs().map(([results]) => termRows(results, ["o"]).sort());

            expect(received).toEqual([["o=o1"], ["o=o1", "o=o4"]]);
        });

        it("... should not notify an observed query with FROM of a change in another graph", async () => {
            const store = await unionStore();
            const listener = jasmine.createSpy("listener");
            await startObservingQueryPromise(store, PREFIX + "SELECT ?o FROM :g2 { :w1 :p ?o }", listener);

            await store.promises.execute(PREFIX + "INSERT DATA { GRAPH :g1 { :w1 :p :o4 } }");

            expect(listener).toHaveBeenCalledTimes(1);
        });

        it("... should not notify an observed query with GRAPH ?g of a change in the store's default graph", async () => {
            const store = await unionStore();
            const listener = jasmine.createSpy("listener");
            await startObservingQueryPromise(store, PREFIX + "SELECT ?o { GRAPH ?g { :w1 :p ?o } }", listener);

            await store.promises.execute(PREFIX + "INSERT DATA { :w1 :p :o4 }");

            expect(listener).toHaveBeenCalledTimes(1);
        });
    });
});
