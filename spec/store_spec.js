const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const url = require("node:url");

const { NetworkTransport } = require("../src/rdf/network_transport");
const RDFModel = require("../src/rdf/rdf_model");
const Store = require("../src/store");
const Utils = require("../src/utils");

const { queryResults, queryRows, termRows, tripleRows } = require("./helpers/engine_helper");
const { moduleNames } = require("./helpers/module_helper");
const { rejection, settle } = require("./helpers/promises_helper");
const { blank, iri, literal, NS, parsedLiteral, quad, unknownTerm } = require("./helpers/term_helper");
const { synchronously, uncaughtExceptions } = require("./helpers/utils_helper");

// The store's methods run through store.promises, or directly where the callback or its absence is under test.

// a store with triples in the default graph and in the graph :g; those of graphOf are in both
const loadedStore = async () => {
    const store = await Store.promises.create();
    await queryResults(
        store.engine,
        'INSERT DATA { :a :p "1" ; :q :b . :b :p "2" . GRAPH :g { :a :p "1" ; :q :b . :c :p "3" } }',
    );
    return store;
};

// a graph with the triples :a :p "1" ; :q :b
const graphOf = (store) => {
    const { rdf } = store;
    const subject = rdf.createNamedNode(NS.ex + "a");
    return rdf.createGraph([
        rdf.createTriple(subject, rdf.createNamedNode(NS.ex + "p"), rdf.createLiteral("1")),
        rdf.createTriple(subject, rdf.createNamedNode(NS.ex + "q"), rdf.createNamedNode(NS.ex + "b")),
    ]);
};

// a graph with the triple :a :p object, an RDF Interfaces term
const objectGraph = (store, object) => {
    const { rdf } = store;
    return rdf.createGraph([
        rdf.createTriple(rdf.createNamedNode(NS.ex + "a"), rdf.createNamedNode(NS.ex + "p"), object),
    ]);
};

// the triples of the default graph (?g unbound) and of the graph :g, sorted
const storedRows = async (store) => {
    const rows = await queryRows(
        store.engine,
        "SELECT * { { ?s ?p ?o } UNION { GRAPH :g { ?s ?p ?o } BIND(:g AS ?g) } }",
        ["s", "o", "g"],
    );
    return rows.sort();
};

// the callback methods that have no promise version or whose number of arguments or callback is under test, as promises;
// startObservingQueryPromise and subscribePromise resolve once the listener is registered, startObservingNodePromise
// with what the ready callback gets
const executePromise = (store, ...args) =>
    new Promise((resolve, reject) => {
        store.execute(...args, settle(resolve, reject));
    });
const executeWithEnvironmentPromise = (store, query, defaultGraphs, namedGraphs) =>
    new Promise((resolve, reject) => {
        store.executeWithEnvironment(query, defaultGraphs, namedGraphs, settle(resolve, reject));
    });
const startObservingNodePromise = (store, ...args) =>
    new Promise((resolve) => {
        store.startObservingNode(...args, resolve);
    });
const startObservingQueryPromise = (store, query, listener) =>
    new Promise((resolve, reject) => {
        store.startObservingQuery(query, listener, settle(resolve, reject));
    });
const subscribePromise = (store, s, p, o, g, listener) =>
    new Promise((resolve) => {
        store.subscribe(s, p, o, g, listener, resolve);
    });

describe("Store", () => {
    // all stores share one RDF environment: each spec gets its own copy of the prefixes
    let sharedPrefixes;

    beforeEach(() => {
        sharedPrefixes = RDFModel.rdf.prefixes;
        RDFModel.rdf.prefixes = RDFModel.rdf.createPrefixMap();
    });

    afterEach(() => {
        RDFModel.rdf.prefixes = sharedPrefixes;
    });

    it("... should provide its functions", () => {
        const names = moduleNames(Store);

        expect(names).toEqual({
            exported: ["connect", "create", "promises", "Store"],
            Store: {
                statics: ["VERSION", "yieldFrequency"],
                methods: [
                    "clear",
                    "close",
                    "delete",
                    "execute",
                    "executeWithEnvironment",
                    "getNetworkTransport",
                    "graph",
                    "insert",
                    "load",
                    "node",
                    "rdf",
                    "registerCustomFunction",
                    "registerDefaultNamespace",
                    "registerDefaultProfileNamespaces",
                    "registeredGraphs",
                    "registerParser",
                    "setBatchLoadEvents",
                    "setDefaultPrefix",
                    "setNetworkTransport",
                    "setPrefix",
                    "startObservingNode",
                    "startObservingQuery",
                    "stopObservingNode",
                    "stopObservingQuery",
                    "subscribe",
                    "unsubscribe",
                    "_nodeToTerm",
                ],
            },
        });
    });

    describe("#connect()", () => {
        describe("... should call back with an error as not supported", () => {
            [
                { name: "for a callback alone", args: [] },
                { name: "for options and a callback", args: [{}] },
                { name: "for a script path, options and a callback", args: ["rdfstore.js", {}] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const callback = jasmine.createSpy("callback");

                    Store.connect(...testCase.args, callback);

                    expect(callback).toHaveBeenCalledOnceWith(
                        new Error("Store#connect is not supported in the 0.9.X series of the library"),
                    );
                });
            });
        });
    });

    describe("#create()", () => {
        // treeOrder: the order of the store's B-trees
        describe("... should return the store and call back with it", () => {
            [
                { name: "for a callback alone", args: [], treeOrder: 15 },
                { name: "for options without a B-tree order", args: [{}], treeOrder: 15 },
                { name: "for a B-tree order", args: [{ treeOrder: 4 }], treeOrder: 4 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const callback = jasmine.createSpy("callback");

                    const store = synchronously(() => Store.create(...testCase.args, callback));
                    const [err, created] = callback.calls.mostRecent().args;

                    expect(callback).toHaveBeenCalledTimes(1);
                    expect(err).toBe(null);
                    expect(created).toBe(store);
                    expect(store.engine.backend.treeOrder).toBe(testCase.treeOrder);
                });
            });
        });

        // the check comes before the first step that may be deferred, so the error is thrown even then
        describe("... should throw for no callback", () => {
            afterEach(() => {
                Utils.yieldFrequency(100);
            });

            [
                { name: "for no arguments", args: [] },
                { name: "for options alone", args: [{ treeOrder: 4 }] },
                { name: "for options and null", args: [{}, null] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    Utils.yieldFrequency(1);

                    const call = () => Store.create(...testCase.args);

                    expect(call).toThrowError(TypeError, "Optional parameters and a callback must be provided");
                });
            });
        });

        describe("via a query", () => {
            describe("... should give a store that inserts a triple and selects it", () => {
                [
                    { name: "for overwrite", options: { name: "test", overwrite: true } },
                    { name: "for B-tree order 50", options: { treeOrder: 50 } },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create(testCase.options);
                        await queryResults(store.engine, "INSERT DATA { :a :p :o }");

                        const results = await store.promises.execute("SELECT * { ?s ?p ?o }");

                        expect(results).toEqual([{ s: iri(NS.ex + "a"), p: iri(NS.ex + "p"), o: iri(NS.ex + "o") }]);
                    });
                });
            });
        });
    });

    describe("#promises.create()", () => {
        it("... should resolve with a store that has promise methods", async () => {
            const store = await Store.promises.create();

            expect(store).toEqual(jasmine.any(Store.Store));
            expect(store.promises.execute).toEqual(jasmine.any(Function));
        });

        it("... should pass options to the store", async () => {
            const store = await Store.promises.create({ unionDefaultGraph: true });
            await queryResults(store.engine, "INSERT DATA { GRAPH :g { :a :p 1 } }");

            const result = await store.promises.execute("ASK { <http://example/a> ?p ?o }");

            expect(result).toBe(true);
        });

        it("... should leave the caller's options unchanged", async () => {
            const options = { treeOrder: 4 };

            await Store.promises.create(options);

            expect(options).toEqual({ treeOrder: 4 });
        });
    });

    describe("#yieldFrequency()", () => {
        afterEach(() => {
            Utils.yieldFrequency(100);
        });

        it("... should set at which call the store's loops defer", () => {
            const f = jasmine.createSpy("f");

            Store.Store.yieldFrequency(1);
            Utils.nextTick(f);

            expect(f).not.toHaveBeenCalled();
        });
    });

    describe("#clear()", () => {
        it("... should clear the default graph", async () => {
            const store = await loadedStore();

            const result = await store.promises.clear();

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=g", "s=a o=b g=g", "s=c o=3 g=g"]);
        });

        describe("... should clear the given graph (Clear)", () => {
            [
                { name: "for its IRI", graph: NS.ex + "g" },
                { name: "for its CURIE", graph: "ex:g" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    store.setPrefix("ex", NS.ex);

                    const result = await store.promises.clear(testCase.graph);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=a o=1 g=-", "s=a o=b g=-", "s=b o=2 g=-"]);
                });
            });
        });

        it("... should run no SPARQL from the name of the graph", async () => {
            const store = await loadedStore();
            const name =
                "http://example/g> ; INSERT DATA { <http://example/x> <http://example/p> 1 } ; CLEAR GRAPH <http://example/g";

            const result = await store.promises.clear(name);

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual([
                "s=a o=1 g=-",
                "s=a o=1 g=g",
                "s=a o=b g=-",
                "s=a o=b g=g",
                "s=b o=2 g=-",
                "s=c o=3 g=g",
            ]);
        });

        // rows: the triples left
        describe("... should clear the graph without a callback", () => {
            [
                { name: "for no arguments", args: [], rows: ["s=a o=1 g=g", "s=a o=b g=g", "s=c o=3 g=g"] },
                { name: "for null", args: [null], rows: ["s=a o=1 g=g", "s=a o=b g=g", "s=c o=3 g=g"] },
                {
                    name: "for a graph and null",
                    args: [NS.ex + "g", null],
                    rows: ["s=a o=1 g=-", "s=a o=b g=-", "s=b o=2 g=-"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    synchronously(() => store.clear(...testCase.args));

                    const rows = await storedRows(store);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should throw for three arguments", async () => {
            const store = await Store.promises.create();

            const call = () => store.clear(NS.ex + "g", () => {}, null);

            expect(call).toThrowError(TypeError, "An optional callback, with a graph before it must be provided");
        });
    });

    describe("#close()", () => {
        it("... should call back without arguments", async () => {
            const store = await Store.promises.create();
            const callback = jasmine.createSpy("callback");

            store.close(callback);

            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should accept no callback", async () => {
            const store = await Store.promises.create();

            const call = () => store.close();

            expect(call).not.toThrow();
        });
    });

    describe("#delete()", () => {
        it("... should delete the triples from the default graph (Delete1)", async () => {
            const store = await loadedStore();
            const triples = graphOf(store);

            const result = await store.promises.delete(triples);

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=g", "s=a o=b g=g", "s=b o=2 g=-", "s=c o=3 g=g"]);
        });

        describe("... should delete the triples from the given graph (Delete2)", () => {
            [
                { name: "for its IRI", graph: NS.ex + "g" },
                { name: "for its CURIE", graph: "ex:g" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    store.setPrefix("ex", NS.ex);
                    const triples = graphOf(store);

                    const result = await store.promises.delete(triples, testCase.graph);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=a o=1 g=-", "s=a o=b g=-", "s=b o=2 g=-", "s=c o=3 g=g"]);
                });
            });
        });

        // args: the arguments after the triples; rows: the triples left
        describe("... should delete the triples without a callback", () => {
            [
                {
                    name: "for the triples alone",
                    args: [],
                    rows: ["s=a o=1 g=g", "s=a o=b g=g", "s=b o=2 g=-", "s=c o=3 g=g"],
                },
                { name: "for null", args: [null], rows: ["s=a o=1 g=g", "s=a o=b g=g", "s=b o=2 g=-", "s=c o=3 g=g"] },
                {
                    name: "for a graph and null",
                    args: [NS.ex + "g", null],
                    rows: ["s=a o=1 g=-", "s=a o=b g=-", "s=b o=2 g=-", "s=c o=3 g=g"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    const triples = graphOf(store);

                    synchronously(() => store.delete(triples, ...testCase.args));

                    const rows = await storedRows(store);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should skip the triples with a blank node and delete the others", async () => {
            const store = await Store.promises.create();
            await queryResults(store.engine, "INSERT DATA { _:x :p 1 . :a :p _:x ; :q 2 }");
            const triples = await store.promises.graph();

            const result = await store.promises.delete(triples);

            const rows = await storedRows(store);

            expect(triples.length).toBe(3);
            expect(result).toBe(true);
            expect(rows).toEqual(["s=_: o=1^^integer g=-", "s=a o=_: g=-"]);
        });

        // object: of the triple to delete, :a :p object; the store has the plain literal 'x"@en y'
        describe("... should delete nothing for a term that isn't in the store", () => {
            [
                {
                    name: "for an IRI with the text of a triple",
                    object: new RDFModel.NamedNode(
                        "http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                    ),
                },
                {
                    name: "for a datatype with the text of a triple",
                    object: new RDFModel.Literal(
                        "x",
                        null,
                        "http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                    ),
                },
                {
                    name: "for a language tag with the text of a triple",
                    object: new RDFModel.Literal("x", "en . <http://example/b> <http://example/p> <http://example/o>"),
                },
                {
                    name: "for a language tag that makes it look like another literal",
                    object: new RDFModel.Literal("x", 'en y"'),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    await queryResults(store.engine, "INSERT DATA { :a :p 'x\"@en y' . :b :p :o }");
                    const triples = objectGraph(store, testCase.object);

                    const result = await store.promises.delete(triples);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(['s=a o=x"@en y g=-', "s=b o=o g=-"]);
                });
            });
        });

        it("... should delete a literal with a quote in its language tag, as a load stored it", async () => {
            const store = await Store.promises.create();
            const data = { "@id": NS.ex + "a", [NS.ex + "p"]: { "@value": "x", "@language": 'en y"' } };
            await store.promises.load("application/ld+json", JSON.stringify(data));
            const triples = objectGraph(store, new RDFModel.Literal("x", 'en y"'));

            const result = await store.promises.delete(triples);

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual([]);
        });

        it("... should reject a literal whose datatype is an object other than a NamedNode and keep its triple", async () => {
            const store = await Store.promises.create();
            await queryResults(store.engine, 'INSERT DATA { :a :p "1"^^xsd:integer }');
            const triples = store.rdf.createGraph([
                new RDFModel.Triple(
                    new RDFModel.NamedNode(NS.ex + "a"),
                    new RDFModel.NamedNode(NS.ex + "p"),
                    new RDFModel.Literal("1", null, { value: NS.xsd + "integer" }),
                ),
            ]);

            const err = await rejection(store.promises.delete(triples));

            const rows = await storedRows(store);

            expect(err && err.message).toBe("A term must be a NamedNode, a Literal or a BlankNode");
            expect(rows).toEqual(["s=a o=1^^integer g=-"]);
        });

        it("... should reject a graph with a term of another kind and delete none of its triples", async () => {
            const store = await loadedStore();
            const triples = graphOf(store);
            triples.add(
                new RDFModel.Triple(
                    new RDFModel.NamedNode(NS.ex + "b"),
                    { termType: "NamedNode" },
                    new RDFModel.NamedNode(NS.ex + "c"),
                ),
            );

            const err = await rejection(store.promises.delete(triples));

            const rows = await storedRows(store);

            expect(err && err.message).toBe("A term must be a NamedNode, a Literal or a BlankNode");
            expect(rows).toEqual([
                "s=a o=1 g=-",
                "s=a o=1 g=g",
                "s=a o=b g=-",
                "s=a o=b g=g",
                "s=b o=2 g=-",
                "s=c o=3 g=g",
            ]);
        });

        it("... should announce the deleted triples", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, null, null, null, null, listener);

            await store.promises.delete(graphOf(store));

            expect(listener).toHaveBeenCalledOnceWith("deleted", graphOf(store).toArray());
        });

        it("... should delete a loaded literal with a quote, a backslash and a line break", async () => {
            const store = await Store.promises.create();
            await store.promises.load("text/turtle", '<http://example/a> <http://example/p> "a\\"b\\\\tc\\nd" .');
            const triples = await store.promises.graph();

            await store.promises.delete(triples);

            const rows = await storedRows(store);

            expect(triples.length).toBe(1);
            expect(rows).toEqual([]);
        });

        it("... should throw for no arguments", async () => {
            const store = await Store.promises.create();

            const call = () => store.delete();

            expect(call).toThrowError(
                TypeError,
                "The triples to delete and an optional callback, with a graph before it must be provided",
            );
        });
    });

    describe("#execute()", () => {
        it("... should call back with the result of the query", async () => {
            const store = await loadedStore();

            const results = await executePromise(store, "SELECT ?o { <http://example/b> ?p ?o }");

            expect(results).toEqual([{ o: literal("2") }]);
        });

        it("... should query the given default and named graphs", async () => {
            const store = await loadedStore();

            const results = await executePromise(
                store,
                "SELECT ?g ?s { ?s <http://example/p> '2' . GRAPH ?g { <http://example/c> ?p ?o } }",
                [store.engine.lexicon.defaultGraphUri],
                [NS.ex + "g"],
            );

            expect(results).toEqual([{ g: iri(NS.ex + "g"), s: iri(NS.ex + "b") }]);
        });

        // args: the arguments after the update
        describe("... should run an update without a callback", () => {
            [
                { name: "for the update alone", args: [] },
                { name: "for null", args: [null] },
                { name: "for default and named graphs", args: [[], []] },
                { name: "for default and named graphs and undefined", args: [[], [], undefined] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    synchronously(() =>
                        store.execute('INSERT DATA { <http://example/a> <http://example/p> "1" }', ...testCase.args),
                    );

                    const rows = await storedRows(store);

                    expect(rows).toEqual(["s=a o=1 g=-"]);
                });
            });
        });

        describe("... should throw for a wrong number of arguments", () => {
            [
                { name: "for no arguments", args: [] },
                { name: "for five arguments", args: ["ASK { ?s ?p ?o }", [], [], () => {}, null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const call = () => store.execute(...testCase.args);

                    expect(call).toThrowError(
                        TypeError,
                        "A query, optional default and named graphs and an optional callback must be provided",
                    );
                });
            });
        });

        describe("via a query", () => {
            it("... should bind GRAPH variables to the names of the given graphs, not of those in FROM", async () => {
                const store = await Store.promises.create();
                await queryResults(
                    store.engine,
                    `INSERT DATA {
                        :bob :publisher "Bob Hacker" .
                        :alice :publisher "Alice Hacker" .
                        GRAPH :bob { _:b :mbox <mailto:bob@oldcorp.example> }
                        GRAPH :alice { _:a :mbox <mailto:alice@work.example> }
                    }`,
                );

                const results = await executePromise(
                    store,
                    `PREFIX : <http://example/>
                    SELECT ?who ?g ?mbox
                    FROM :none
                    FROM NAMED :alice
                    FROM NAMED :bob
                    { ?g :publisher ?who . GRAPH ?g { ?x :mbox ?mbox } }
                    ORDER BY ?who`,
                    [store.engine.lexicon.defaultGraphUri],
                    [NS.ex + "alice", NS.ex + "bob"],
                );
                const rows = termRows(results, ["who", "g", "mbox"]);

                expect(rows).toEqual([
                    "who=Alice Hacker g=alice mbox=mailto:alice@work.example",
                    "who=Bob Hacker g=bob mbox=mailto:bob@oldcorp.example",
                ]);
            });

            // string: the literal in the document and in the query
            describe("... should find a loaded literal by the same escape sequence", () => {
                [
                    { name: "for a tab", string: '"a\\tb"' },
                    { name: "for a quote", string: '"a\\"b"' },
                    { name: "for a backslash", string: '"a\\\\b"' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create();
                        await store.promises.load(
                            "text/turtle",
                            `<http://example/a> <http://example/p> ${testCase.string} .`,
                        );

                        const results = await executePromise(store, `SELECT ?s { ?s ?p ${testCase.string} }`);

                        expect(results).toEqual([{ s: iri(NS.ex + "a") }]);
                    });
                });
            });
        });
    });

    describe("#executeWithEnvironment()", () => {
        // defaultGraphs, namedGraphs: the IRIs of the graphs to query
        describe("... should query the given graphs", () => {
            [
                {
                    name: "for a default graph",
                    defaultGraphs: [NS.ex + "g"],
                    namedGraphs: [],
                    query: "SELECT ?s ?o { ?s <http://example/p> ?o } ORDER BY ?s",
                },
                {
                    name: "for a named graph",
                    defaultGraphs: [],
                    namedGraphs: [NS.ex + "g"],
                    query: "SELECT ?s ?o { GRAPH ?g { ?s <http://example/p> ?o } } ORDER BY ?s",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const results = await store.promises.executeWithEnvironment(
                        testCase.query,
                        testCase.defaultGraphs,
                        testCase.namedGraphs,
                    );
                    const rows = termRows(results, ["s", "o"]);

                    expect(rows).toEqual(["s=a o=1", "s=c o=3"]);
                });
            });
        });

        // args: the arguments after the update and the graphs
        describe("... should run an update without a callback", () => {
            [
                { name: "for the graphs alone", args: [] },
                { name: "for null", args: [null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    synchronously(() =>
                        store.executeWithEnvironment(
                            'INSERT DATA { <http://example/a> <http://example/p> "1" }',
                            [],
                            [],
                            ...testCase.args,
                        ),
                    );

                    const rows = await storedRows(store);

                    expect(rows).toEqual(["s=a o=1 g=-"]);
                });
            });
        });

        describe("... should pass on an error for graphs that are not arrays", () => {
            [
                { name: "for a string as default graph", graphs: [NS.ex + "g", []] },
                { name: "for a string as named graph", graphs: [[], NS.ex + "g"] },
                { name: "for null", graphs: [null, []] },
                { name: "for undefined", graphs: [[], undefined] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const err = await rejection(
                        executeWithEnvironmentPromise(store, "ASK { ?s ?p ?o }", ...testCase.graphs),
                    );

                    expect(err).toEqual(new TypeError("defaultGraphs and namedGraphs must be arrays of graph URIs"));
                });
            });
        });

        describe("... should throw for a wrong number of arguments", () => {
            [
                { name: "for a query alone", args: ["ASK { ?s ?p ?o }"] },
                { name: "for a query and a callback", args: ["ASK { ?s ?p ?o }", () => {}] },
                { name: "for five arguments", args: ["ASK { ?s ?p ?o }", [], [], () => {}, null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const call = () => store.executeWithEnvironment(...testCase.args);

                    expect(call).toThrowError(
                        TypeError,
                        "A query, the default and named graphs and an optional callback must be provided",
                    );
                });
            });
        });
    });

    describe("#getNetworkTransport()", () => {
        it("... should give the default transport until one is set", async () => {
            const store = await Store.promises.create();

            const transport = store.getNetworkTransport();

            expect(transport).toBe(NetworkTransport);
        });
    });

    describe("#graph()", () => {
        it("... should give the triples of the default graph", async () => {
            const store = await loadedStore();

            const graph = await store.promises.graph();
            const rows = tripleRows(graph).sort();

            expect(rows).toEqual(['<a> <p> "1"', "<a> <q> <b>", '<b> <p> "2"']);
        });

        describe("... should give the triples of the given graph", () => {
            [
                { name: "for its IRI", graph: NS.ex + "g" },
                { name: "for its CURIE", graph: "ex:g" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    store.setPrefix("ex", NS.ex);

                    const graph = await store.promises.graph(testCase.graph);
                    const rows = tripleRows(graph).sort();

                    expect(rows).toEqual(['<a> <p> "1"', "<a> <q> <b>", '<c> <p> "3"']);
                });
            });
        });

        describe("... should accept null for the callback", () => {
            [
                { name: "for the default graph", args: [] },
                { name: "for a given graph", args: [NS.ex + "g"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const call = () => synchronously(() => store.graph(...testCase.args, null));

                    expect(call).not.toThrow();
                });
            });
        });

        it("... should throw for no arguments", async () => {
            const store = await Store.promises.create();

            const call = () => store.graph();

            expect(call).toThrowError(TypeError, "An optional graph and a callback must be provided");
        });
    });

    describe("#insert()", () => {
        it("... should insert the triples into the default graph (Insert1)", async () => {
            const store = await Store.promises.create();
            const triples = graphOf(store);

            const result = await store.promises.insert(triples);

            const rows = await storedRows(store);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a o=1 g=-", "s=a o=b g=-"]);
        });

        describe("... should insert the triples into the given graph (Insert2)", () => {
            [
                { name: "for its IRI", graph: NS.ex + "g" },
                { name: "for its CURIE", graph: "ex:g" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.setPrefix("ex", NS.ex);
                    const triples = graphOf(store);

                    const result = await store.promises.insert(triples, testCase.graph);

                    const rows = await storedRows(store);

                    expect(result).toBe(true);
                    expect(rows).toEqual(["s=a o=1 g=g", "s=a o=b g=g"]);
                });
            });
        });

        // args: the arguments after the triples
        describe("... should insert the triples without a callback", () => {
            [
                { name: "for the triples alone", args: [], rows: ["s=a o=1 g=-", "s=a o=b g=-"] },
                { name: "for null", args: [null], rows: ["s=a o=1 g=-", "s=a o=b g=-"] },
                {
                    name: "for a graph and null",
                    args: [NS.ex + "g", null],
                    rows: ["s=a o=1 g=g", "s=a o=b g=g"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const triples = graphOf(store);

                    synchronously(() => store.insert(triples, ...testCase.args));

                    const rows = await storedRows(store);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        describe("... should insert a literal with its value unchanged", () => {
            [
                { name: "for a quote", value: 'say "hi"' },
                { name: "for a backslash before a t, which is no tab", value: "C:\\temp" },
                { name: "for a backslash before a quote", value: 'a\\"b' },
                { name: "for a backslash at the end", value: "a\\" },
                { name: "for line breaks", value: "a\r\nb" },
                { name: "for the text of a codepoint escape", value: "\\u00e9" },
                { name: "for the text of a triple", value: 'x" . <http://example/b> <http://example/p> "y' },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const triples = objectGraph(store, store.rdf.createLiteral(testCase.value));

                    await store.promises.insert(triples);

                    const results = await queryResults(store.engine, "SELECT ?o { ?s ?p ?o }");

                    expect(results).toEqual([{ o: literal(testCase.value) }]);
                });
            });
        });

        // terms: those of the invalid triple that differ from :a :p :b; it comes after two valid triples
        describe("... should reject a graph with an invalid term and insert none of its triples", () => {
            [
                {
                    name: "for an IRI with the text of a triple",
                    terms: {
                        object: new RDFModel.NamedNode(
                            "http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                        ),
                    },
                    message: "Invalid IRI: http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                },
                {
                    name: "for a datatype with the text of a triple",
                    terms: {
                        object: new RDFModel.Literal(
                            "x",
                            null,
                            "http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                        ),
                    },
                    message:
                        "Invalid datatype IRI: http://example/x> . <http://example/b> <http://example/p> <http://example/o",
                },
                {
                    name: "for a language tag with the text of a triple",
                    terms: { object: new RDFModel.Literal("x", "en . <http://example/b> <http://example/p> 1") },
                    message: "Invalid language tag: en . <http://example/b> <http://example/p> 1",
                },
                {
                    name: "for an empty language tag",
                    terms: { object: new RDFModel.Literal("x", "") },
                    message: "Invalid language tag: ",
                },
                {
                    name: "for a subject with a brace",
                    terms: { subject: new RDFModel.NamedNode("http://example/{a}") },
                    message: "Invalid IRI: http://example/{a}",
                },
                {
                    name: "for a predicate with a backslash",
                    terms: { predicate: new RDFModel.NamedNode("http://example/\\p") },
                    message: "Invalid IRI: http://example/\\p",
                },
                {
                    name: "for a blank node as predicate",
                    terms: { predicate: new RDFModel.BlankNode("b0") },
                    message: "A predicate must be an IRI",
                },
                {
                    name: "for a literal as predicate",
                    terms: { predicate: new RDFModel.Literal("p") },
                    message: "A predicate must be an IRI",
                },
                {
                    name: "for an object of another kind",
                    terms: { object: { toString: () => "x" } },
                    message: "A term must be a NamedNode, a Literal or a BlankNode",
                },
                {
                    name: "for a literal whose datatype is an object other than a NamedNode",
                    terms: { object: new RDFModel.Literal("1", null, { value: NS.xsd + "integer" }) },
                    message: "A term must be a NamedNode, a Literal or a BlankNode",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, null, null, null, null, listener);
                    const terms = {
                        subject: new RDFModel.NamedNode(NS.ex + "a"),
                        predicate: new RDFModel.NamedNode(NS.ex + "p"),
                        object: new RDFModel.NamedNode(NS.ex + "b"),
                        ...testCase.terms,
                    };
                    const triples = graphOf(store);
                    triples.add(new RDFModel.Triple(terms.subject, terms.predicate, terms.object));

                    const err = await rejection(store.promises.insert(triples));

                    const rows = await storedRows(store);

                    expect(err && err.message).toBe(testCase.message);
                    expect(rows).toEqual([]);
                    expect(listener).not.toHaveBeenCalled();
                });
            });
        });

        it("... should reject a graph name with the text of a triple", async () => {
            const store = await Store.promises.create();
            const name = "http://example/g> { <http://example/b> <http://example/p> 1 } GRAPH <http://example/g";

            const err = await rejection(store.promises.insert(graphOf(store), name));

            const rows = await storedRows(store);

            expect(err && err.message).toBe("Invalid IRI: " + name);
            expect(rows).toEqual([]);
        });

        it("... should insert an IRI with a space and a relative IRI", async () => {
            const store = await Store.promises.create();
            const triples = objectGraph(store, new RDFModel.NamedNode(NS.ex + "b c"));
            triples.addAll(objectGraph(store, new RDFModel.NamedNode("d")));

            await store.promises.insert(triples);

            const rows = await storedRows(store);

            expect(rows).toEqual(["s=a o=b c g=-", "s=a o=d g=-"]);
        });

        it("... should give a blank node that two triples share one new blank node", async () => {
            const store = await Store.promises.create();
            const { rdf } = store;
            const node = rdf.createBlankNode();
            const predicate = rdf.createNamedNode(NS.ex + "p");
            const triples = rdf.createGraph([
                rdf.createTriple(rdf.createNamedNode(NS.ex + "a"), predicate, node),
                rdf.createTriple(node, predicate, rdf.createLiteral("1")),
            ]);

            await store.promises.insert(triples);

            const results = await queryResults(store.engine, "SELECT ?o { :a :p ?b . ?b :p ?o }");

            expect(results).toEqual([{ o: literal("1") }]);
        });

        it("... should announce the inserted triples, a datatype as its IRI", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, null, null, null, null, listener);
            const triples = objectGraph(store, new RDFModel.Literal("1", null, NS.xsd + "integer"));

            await store.promises.insert(triples);

            expect(listener).toHaveBeenCalledOnceWith("added", triples.toArray());
        });

        it("... should throw for no arguments", async () => {
            const store = await Store.promises.create();

            const call = () => store.insert();

            expect(call).toThrowError(
                TypeError,
                "The triples to insert and an optional callback, with a graph before it must be provided",
            );
        });
    });

    describe("#load()", () => {
        // data: the document; loadArgs: the arguments after it; rows: the stored triples
        [
            {
                name: "... should load into the default graph",
                data: '<http://example/a> <http://example/p> "1" .',
                loadArgs: [],
                rows: ["s=a o=1 g=-"],
            },
            {
                name: "... should load into the graph given by its IRI",
                data: '<http://example/a> <http://example/p> "1" .',
                loadArgs: [NS.ex + "g"],
                rows: ["s=a o=1 g=g"],
            },
            {
                name: "... should load into the graph given by its CURIE (Load3)",
                data: '<http://example/a> <http://example/p> "1" .',
                loadArgs: ["ex:g"],
                rows: ["s=a o=1 g=g"],
            },
            {
                name: "... should load into the graph given in the options (Load5)",
                data: '<http://example/a> <http://example/p> "1" .',
                loadArgs: [{ graph: "ex:g" }],
                rows: ["s=a o=1 g=g"],
            },
            {
                name: "... should resolve relative IRIs against the baseURI option (Load5b)",
                data: '<#me> <http://example/p> "1" .',
                loadArgs: [{ baseURI: NS.ex + "doc" }],
                rows: ["s=doc#me o=1 g=-"],
            },
            {
                name: "... should load with the baseURI and graph options (Load5c)",
                data: '<#me> <http://example/p> "1" .',
                loadArgs: [{ baseURI: NS.ex + "doc", graph: "ex:g" }],
                rows: ["s=doc#me o=1 g=g"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await Store.promises.create();
                store.setPrefix("ex", NS.ex);

                const count = await store.promises.load("text/n3", testCase.data, ...testCase.loadArgs);

                const rows = await storedRows(store);

                expect(count).toBe(1);
                expect(rows).toEqual(testCase.rows);
            });
        });

        describe("... should load JSON-LD into the given graph (Load1, ShouldLoadJSONLDWithAllMediaTypes)", () => {
            [
                { name: "for application/ld+json", mediaType: "application/ld+json" },
                { name: "for application/json", mediaType: "application/json" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const data = {
                        "@context": {
                            ex: NS.ex,
                            xsd: NS.xsd,
                            name: "ex:name",
                            age: { "@id": "ex:age", "@type": "xsd:integer" },
                            homepage: { "@id": "ex:homepage", "@type": "@id" },
                        },
                        "@id": "ex:john",
                        name: "John Smith",
                        age: "41",
                        homepage: "http://example/home",
                    };

                    const count = await store.promises.load(testCase.mediaType, data, NS.ex + "g");

                    const rows = await storedRows(store);

                    expect(count).toBe(3);
                    expect(rows).toEqual(["s=john o=41^^integer g=g", "s=john o=John Smith g=g", "s=john o=home g=g"]);
                });
            });
        });

        // mediaType: that of the document; data: one triple in the default graph and one in the named graph g
        describe("... should load the triples of a named graph into its graph and the others into the graph of the load", () => {
            [
                {
                    name: "for TriG",
                    mediaType: "application/trig",
                    data: '<http://example/a> <http://example/p> "1" . GRAPH <http://example/g> { <http://example/a> <http://example/p> "2" }',
                },
                {
                    name: "for N-Quads",
                    mediaType: "application/n-quads",
                    data: `<http://example/a> <http://example/p> "1" .
<http://example/a> <http://example/p> "2" <http://example/g> .`,
                },
                {
                    name: "for JSON-LD",
                    mediaType: "application/ld+json",
                    data: '[{ "@id": "http://example/a", "http://example/p": "1" }, { "@id": "http://example/g", "@graph": [{ "@id": "http://example/a", "http://example/p": "2" }] }]',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const count = await store.promises.load(testCase.mediaType, testCase.data);

                    const rows = await storedRows(store);

                    expect(count).toBe(2);
                    expect(rows).toEqual(["s=a o=1 g=-", "s=a o=2 g=g"]);
                });
            });
        });

        it("... should load N-Triples", async () => {
            const store = await Store.promises.create();

            const count = await store.promises.load(
                "application/n-triples",
                '<http://example/a> <http://example/p> "1" .',
                NS.ex + "g",
            );

            const rows = await storedRows(store);

            expect(count).toBe(1);
            expect(rows).toEqual(["s=a o=1 g=g"]);
        });

        // data: a document in another format than Turtle
        describe("... should pass on the syntax error of a document in another format as Turtle and store nothing", () => {
            [
                {
                    name: "for TriG",
                    data: '<http://example/a> <http://example/p> "1" . GRAPH <http://example/n> { <http://example/a> <http://example/p> "2" }',
                },
                {
                    name: "for N-Quads",
                    data: '<http://example/a> <http://example/p> "1" .\n<http://example/a> <http://example/p> "2" <http://example/n> .',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const err = await rejection(store.promises.load("text/turtle", testCase.data));

                    const rows = await storedRows(store);

                    expect(err).toEqual(jasmine.any(Error));
                    expect(rows).toEqual([]);
                });
            });
        });

        // mediaType: that of the document; data: one triple the store can hold and one it can't; message: that of the
        // error
        describe("... should pass on the error for a term the store can't hold and store nothing", () => {
            [
                {
                    name: "for a graph named by a blank node in JSON-LD",
                    mediaType: "application/ld+json",
                    data: '[{ "@id": "http://example/a", "http://example/p": "1" }, { "@id": "_:n", "@graph": [{ "@id": "http://example/a", "http://example/p": "2" }] }]',
                    message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                },
                {
                    name: "for a graph named by a blank node in TriG",
                    mediaType: "application/trig",
                    data: '<http://example/a> <http://example/p> "1" . GRAPH _:n { <http://example/a> <http://example/p> "2" }',
                    message: "Cannot load a graph named by a blank node: the store names graphs by IRIs",
                },
                {
                    name: "for a triple term of RDF 1.2",
                    mediaType: "text/turtle",
                    data: '<http://example/a> <http://example/p> "1" . <http://example/a> <http://example/p> <<( <http://example/a> <http://example/b> <http://example/c> )>> .',
                    message: "Cannot load a triple term of RDF 1.2",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const err = await rejection(store.promises.load(testCase.mediaType, testCase.data));

                    const rows = await storedRows(store);

                    expect(err && err.message).toBe(testCase.message);
                    expect(rows).toEqual([]);
                });
            });
        });

        it("... should store a triple loaded twice once (DuplicatedParsing)", async () => {
            const store = await Store.promises.create();
            const data = { "@id": NS.ex + "a", [NS.ex + "p"]: "data" };
            await store.promises.load("application/json", data);

            await store.promises.load("application/json", data);

            const rows = await storedRows(store);

            expect(rows).toEqual(["s=a o=data g=-"]);
        });

        describe("... should keep the quotes inside a literal", () => {
            [
                {
                    name: "for Turtle",
                    mediaType: "text/turtle",
                    data: '<http://example/a> <http://example/p> "say \\u0022hi\\u0022" .',
                    rows: ['s=a o=say "hi" g=-'],
                },
                {
                    name: "for JSON-LD",
                    mediaType: "application/ld+json",
                    data: '{ "@id": "http://example/a", "http://example/p": "say \\u0022hi\\u0022" }',
                    rows: ['s=a o=say "hi" g=-'],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    await store.promises.load(testCase.mediaType, testCase.data);

                    const rows = await storedRows(store);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should load the N-Triples of a graph with the same values", async () => {
            const store = await Store.promises.create();
            const value = 'say "hi"\\\\u00e9\\n\r\n';
            const data = objectGraph(store, store.rdf.createLiteral(value)).toNT();

            await store.promises.load("text/turtle", data);

            const results = await queryResults(store.engine, "SELECT ?o { ?s ?p ?o }");

            expect(results).toEqual([{ o: literal(value) }]);
        });

        // loadArgs: the arguments after the URI
        describe("... should fetch a remote document", () => {
            [
                { name: "into the default graph", uri: NS.ex + "data", loadArgs: [], rows: ["s=a o=1 g=-"] },
                { name: "into the given graph", uri: NS.ex + "data", loadArgs: [NS.ex + "g"], rows: ["s=a o=1 g=g"] },
                { name: "given by its CURIE", uri: "ex:data", loadArgs: [], rows: ["s=a o=1 g=-"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.setPrefix("ex", NS.ex);
                    const transport = {
                        load: jasmine.createSpy("load").and.callFake((uri, accept, callback) => {
                            callback(null, {
                                headers: { "content-type": "text/turtle" },
                                data: '<http://example/a> <http://example/p> "1" .',
                            });
                        }),
                    };
                    store.setNetworkTransport(transport);

                    await store.promises.load("remote", testCase.uri, ...testCase.loadArgs);

                    const rows = await storedRows(store);

                    expect(transport.load).toHaveBeenCalledOnceWith(
                        NS.ex + "data",
                        jasmine.stringContaining("text/turtle"),
                        jasmine.any(Function),
                    );
                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        // loadArgs: the arguments after the URI; subject: the IRI <#a> of the document resolves to
        describe("... should resolve the relative IRIs of a remote document", () => {
            [
                {
                    name: "against its URI",
                    loadArgs: [],
                    subject: "http://base.example/d/doc#a",
                },
                {
                    name: "against the baseURI option",
                    loadArgs: [{ baseURI: "http://base.example/other" }],
                    subject: "http://base.example/other#a",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.setNetworkTransport({
                        load: (uri, accept, callback) => {
                            callback(null, {
                                headers: { "content-type": "text/turtle" },
                                data: '<#a> <http://example/p> "1" .',
                            });
                        },
                    });

                    await store.promises.load("remote", "http://base.example/d/doc", ...testCase.loadArgs);

                    const rows = await queryRows(store.engine, "SELECT ?s { ?s ?p ?o }", ["s"]);

                    expect(rows).toEqual(["s=" + testCase.subject]);
                });
            });
        });

        it("... should load a remote document with options that hold a cycle", async () => {
            const store = await Store.promises.create();
            store.setNetworkTransport({
                load: (uri, accept, callback) => {
                    callback(null, {
                        headers: { "content-type": "text/turtle" },
                        data: '<http://example/a> <http://example/p> "1" .',
                    });
                },
            });
            const agent = { name: "agent" };
            agent.self = agent;

            const count = await store.promises.load("remote", NS.ex + "data", { agent: agent });

            expect(count).toBe(1);
        });

        it("... should run no SPARQL from the graph name of a remote document", async () => {
            const store = await Store.promises.create();
            const transport = {
                load: (uri, accept, callback) => {
                    callback(null, {
                        headers: { "content-type": "text/turtle" },
                        data: '<http://example/a> <http://example/p> "1" .',
                    });
                },
            };
            store.setNetworkTransport(transport);
            const name =
                "http://example/h> ; INSERT DATA { <http://example/b> <http://example/p> 1 } ; CLEAR GRAPH <http://example/h";

            await store.promises.load("remote", NS.ex + "data", name);

            const rows = await storedRows(store);
            const graph = await store.promises.graph(name);
            const loaded = tripleRows(graph);

            expect(rows).toEqual([]);
            expect(loaded).toEqual(['<a> <p> "1"']);
        });

        it("... should load a local file given as a file:// URL", async () => {
            const store = await Store.promises.create();
            const file = path.join(__dirname, "data", "with_comments.n3");

            const count = await store.promises.load("text/n3", url.pathToFileURL(file).href);

            const graph = await store.promises.graph();

            expect(count).toBe(9);
            expect(graph.length).toBe(9);
        });

        // mediaType, data: the document in the file doc.<extension>; loadArgs: the arguments after the file URL;
        // subject: the IRI <#a> of the document resolves to, "file" standing for the file URL
        describe("... should resolve the relative IRIs of a local file", () => {
            let dir;

            beforeEach(() => {
                dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdfstore-"));
            });

            afterEach(() => {
                fs.rmSync(dir, { recursive: true, force: true });
            });

            [
                {
                    name: "against its URL for Turtle",
                    mediaType: "text/turtle",
                    data: '<#a> <http://example/p> "1" .',
                    loadArgs: [],
                    subject: "file#a",
                },
                {
                    name: "against its URL for JSON-LD",
                    mediaType: "application/ld+json",
                    data: '{ "@id": "#a", "http://example/p": "1" }',
                    loadArgs: [],
                    subject: "file#a",
                },
                {
                    name: "against the baseURI option for Turtle",
                    mediaType: "text/turtle",
                    data: '<#a> <http://example/p> "1" .',
                    loadArgs: [{ baseURI: "http://base.example/other" }],
                    subject: "http://base.example/other#a",
                },
                {
                    name: "against the baseURI option for JSON-LD",
                    mediaType: "application/ld+json",
                    data: '{ "@id": "#a", "http://example/p": "1" }',
                    loadArgs: [{ baseURI: "http://base.example/other" }],
                    subject: "http://base.example/other#a",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const file = path.join(dir, "doc");
                    fs.writeFileSync(file, testCase.data);
                    const fileUrl = url.pathToFileURL(file).href;
                    const subject = testCase.subject.replace(/^file/, fileUrl);

                    await store.promises.load(testCase.mediaType, fileUrl, ...testCase.loadArgs);

                    const rows = await queryRows(store.engine, "SELECT ?s { ?s ?p ?o }", ["s"]);

                    expect(rows).toEqual(["s=" + subject]);
                });
            });
        });

        it("... should load into the default graph with null options", async () => {
            const store = await Store.promises.create();
            const data = '<http://example/a> <http://example/p> "1" .';

            const count = await new Promise((resolve, reject) => {
                store.load("text/turtle", data, null, settle(resolve, reject));
            });

            const rows = await storedRows(store);

            expect(count).toBe(1);
            expect(rows).toEqual(["s=a o=1 g=-"]);
        });

        it("... should leave the caller's options unchanged", async () => {
            const store = await Store.promises.create();
            const options = { graph: NS.ex + "g", baseURI: NS.ex };

            await store.promises.load("text/turtle", '<d> <p> "4" .', options);

            expect(options).toEqual({ graph: NS.ex + "g", baseURI: NS.ex });
        });

        // loadArgs: the arguments after the data; the parser is a custom one, as the others call back later
        describe("... should load with null for the callback", () => {
            [
                { name: "for the default graph", loadArgs: [], rows: ["s=a o=1 g=-"] },
                { name: "for a given graph", loadArgs: [NS.ex + "g"], rows: ["s=a o=1 g=g"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.registerParser("x-test/triple", {
                        parse: (data, graph, options, callback) => {
                            callback(null, [quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1"), graph)]);
                        },
                    });

                    synchronously(() => store.load("x-test/triple", "data", ...testCase.loadArgs, null));

                    const rows = await storedRows(store);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should pass on the error for an unknown media type", async () => {
            const store = await Store.promises.create();

            const err = await rejection(store.promises.load("x-test/unknown", "data"));

            expect(err && err.message).toBe("Cannot find parser for the provided media type:x-test/unknown");
        });

        it("... should pass on the error of the parser and store nothing", async () => {
            const store = await Store.promises.create();
            const parserError = new Error("parser failed");
            store.registerParser("x-test/broken", {
                parse: (data, graph, options, callback) => {
                    callback(parserError);
                },
            });

            const err = await rejection(store.promises.load("x-test/broken", "data"));

            const rows = await storedRows(store);

            expect(err).toBe(parserError);
            expect(rows).toEqual([]);
        });

        describe("... should throw for a wrong number of arguments", () => {
            [
                { name: "for no arguments", args: [] },
                { name: "for a media type alone", args: ["text/turtle"] },
                { name: "for two arguments", args: ["text/turtle", ""] },
                { name: "for five arguments", args: ["text/turtle", "", NS.ex + "g", () => {}, null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    const call = () => store.load(...testCase.args);

                    expect(call).toThrowError(
                        TypeError,
                        "A media type, the data, an optional graph and a callback must be provided",
                    );
                });
            });
        });

        describe("via a query", () => {
            // mediaType and data: a document with :a :p "x"; the JSON-LD parser gives the literal with xsd:string
            describe("... should find a loaded string by its simple literal", () => {
                [
                    {
                        name: "for Turtle",
                        mediaType: "text/turtle",
                        data: '<http://example/a> <http://example/p> "x" .',
                    },
                    {
                        name: "for JSON-LD",
                        mediaType: "application/ld+json",
                        data: '{ "@id": "http://example/a", "http://example/p": "x" }',
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create();
                        await store.promises.load(testCase.mediaType, testCase.data);

                        const results = await store.promises.execute('SELECT ?s { ?s <http://example/p> "x" }');

                        expect(results).toEqual([{ s: iri(NS.ex + "a") }]);
                    });
                });
            });
        });
    });

    describe("#node()", () => {
        // args: the node, and the graph when one is given
        describe("... should give the triples of the node", () => {
            [
                { name: "for a node in the default graph", args: [NS.ex + "b"], rows: ['<b> <p> "2"'] },
                { name: "for the CURIE of a node in the default graph", args: ["ex:b"], rows: ['<b> <p> "2"'] },
                { name: "for a node in a given graph", args: [NS.ex + "c", NS.ex + "g"], rows: ['<c> <p> "3"'] },
                { name: "for the CURIEs of a node and a graph", args: ["ex:c", "ex:g"], rows: ['<c> <p> "3"'] },
                { name: "for a node that only another graph has", args: [NS.ex + "c"], rows: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    store.setPrefix("ex", NS.ex);

                    const graph = await store.promises.node(...testCase.args);
                    const rows = tripleRows(graph);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        describe("... should accept null for the callback", () => {
            [
                { name: "for a node", args: [NS.ex + "a"] },
                { name: "for a node and a graph", args: [NS.ex + "a", NS.ex + "g"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const call = () => synchronously(() => store.node(...testCase.args, null));

                    expect(call).not.toThrow();
                });
            });
        });

        it("... should give the triples of a node in a graph whose name a query can't hold", async () => {
            const store = await Store.promises.create();
            const data = '<http://example/a> <http://example/p> "1" .';
            await store.promises.load("text/turtle", data, NS.ex + "g>h");

            const graph = await store.promises.node(NS.ex + "a", NS.ex + "g>h");
            const rows = tripleRows(graph);

            expect(rows).toEqual(['<a> <p> "1"']);
        });

        it("... should throw for a node alone", async () => {
            const store = await Store.promises.create();

            const call = () => store.node(NS.ex + "a");

            expect(call).toThrowError(TypeError, "A node, an optional graph and a callback must be provided");
        });
    });

    describe("#promises", () => {
        it("... should be built once per store", async () => {
            const store = await Store.promises.create();
            const other = await Store.promises.create();

            const first = store.promises;
            const second = store.promises;

            expect(second).toBe(first);
            expect(other.promises).not.toBe(first);
        });

        it("... should leave the callback methods working", async () => {
            const store = await Store.promises.create();
            // the first access builds the promise methods
            await store.promises.execute("INSERT DATA { <http://example/a> <http://example/p> 1 }");

            const result = await executePromise(store, "ASK { <http://example/a> ?p ?o }");

            expect(result).toBe(true);
        });
    });

    describe("#rdf", () => {
        it("... should be the shared RDF environment, with the RDF model as its api", async () => {
            const store = await Store.promises.create();

            const { rdf } = store;

            expect(rdf).toBe(RDFModel.rdf);
            expect(rdf.api).toBe(RDFModel);
        });
    });

    describe("#registerCustomFunction()", () => {
        describe("via a query", () => {
            it("... should add the function to those registered before", async () => {
                const store = await Store.promises.create();
                store.registerCustomFunction("first", () => literal("1st"));
                store.registerCustomFunction("second", () => literal("2nd"));

                const results = await store.promises.execute(
                    "SELECT (custom:first(1) AS ?x) (custom:second(1) AS ?y) {}",
                );

                expect(results).toEqual([{ x: literal("1st"), y: literal("2nd") }]);
            });

            it("... should register the function for that store only", async () => {
                const store = await Store.promises.create();
                const other = await Store.promises.create();
                store.registerCustomFunction("f", () => literal("ok"));

                const err = await rejection(other.promises.execute("SELECT (custom:f(1) AS ?x) {}"));

                expect(err && err.message).toBe("custom:f is not supported");
            });

            // functionName: the name the function is registered under; call: how the FILTER calls it
            describe("... should call the function in a FILTER (RegisterCustomFunction)", () => {
                [
                    { name: "for a name", functionName: "below5", call: "custom:below5(?v1, ?v2)" },
                    { name: "for an IRI", functionName: NS.ex + "below5", call: "<http://example/below5>(?v1, ?v2)" },
                    { name: "for the CURIE of its IRI", functionName: NS.ex + "below5", call: ":below5(?v1, ?v2)" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create();
                        await queryResults(store.engine, "INSERT DATA { :a :p 5 . :b :p 4 . :c :p 1 . :d :p 3 }");
                        store.registerCustomFunction(testCase.functionName, (filters, args) => {
                            const [v1, v2] = args.map((arg) => filters.effectiveTypeValue(arg));
                            return filters.ebvBoolean(v1 + v2 < 5);
                        });

                        const rows = await queryRows(
                            store.engine,
                            "SELECT * { ?x :p ?v1 . ?y :p ?v2 . FILTER(" + testCase.call + ") } ORDER BY ?x ?y",
                            ["x", "y"],
                        );

                        expect(rows).toEqual(["x=c y=c", "x=c y=d", "x=d y=c"]);
                    });
                });
            });

            it("... should call the function inside an aggregate", async () => {
                const store = await Store.promises.create();
                await queryResults(store.engine, "INSERT DATA { :a :p 1 , 2 . :b :p 5 }");
                store.registerCustomFunction(NS.ex + "double", (filters, args) =>
                    literal("" + filters.effectiveTypeValue(args[0]) * 2, NS.xsd + "integer"),
                );

                const rows = await queryRows(
                    store.engine,
                    "SELECT ?x (SUM(:double(?v)) AS ?sum) { ?x :p ?v } GROUP BY ?x ORDER BY ?x",
                    ["x", "sum"],
                );

                expect(rows).toEqual(["x=a sum=6^^integer", "x=b sum=10^^integer"]);
            });

            it("... should call the function in a BIND inside an OPTIONAL", async () => {
                const store = await Store.promises.create();
                await queryResults(store.engine, "INSERT DATA { :a :p 5 . :b :p 4 }");
                store.registerCustomFunction(NS.ex + "constant", () => literal("ok"));

                const rows = await queryRows(
                    store.engine,
                    "SELECT * { OPTIONAL { ?x :p ?v . BIND(:constant(?v) AS ?c) } } ORDER BY ?x",
                    ["x", "c"],
                );

                expect(rows).toEqual(["x=a c=ok", "x=b c=ok"]);
            });

            it("... should return the literal of the function without null lang or type", async () => {
                const store = await Store.promises.create();
                store.registerCustomFunction("constant", () => ({
                    token: "literal",
                    value: "ok",
                    lang: null,
                    type: null,
                }));

                const results = await store.promises.execute("SELECT ?r { BIND(custom:constant(1) AS ?r) }");

                expect(results).toEqual([{ r: literal("ok") }]);
            });

            // the store is empty: the query is rejected before it runs
            describe("... should reject a function that isn't registered", () => {
                [
                    {
                        name: "for a name next to a registered one",
                        filter: "custom:registered(?v) || custom:missing(?v)",
                        message: "custom:missing is not supported",
                    },
                    {
                        name: "for the name of an Object method",
                        filter: "custom:toString(?v)",
                        message: "custom:toString is not supported",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create();
                        store.registerCustomFunction("registered", (filters, args) => args[0]);

                        const err = await rejection(
                            store.promises.execute("SELECT * { ?x ?p ?v FILTER(" + testCase.filter + ") }"),
                        );

                        expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                        expect(err && err.message).toBe(testCase.message);
                    });
                });
            });

            it("... should not call a function registered under the name of an unimplemented builtin", async () => {
                const store = await loadedStore();
                const coalesce = jasmine.createSpy("coalesce").and.callFake((filters, args) => args[0]);
                store.registerCustomFunction("coalesce", coalesce);

                const err = await rejection(store.promises.execute("SELECT (COALESCE(?v) AS ?c) { ?x ?p ?v }"));

                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                expect(coalesce).not.toHaveBeenCalled();
            });
        });
    });

    describe("#registerDefaultNamespace()", () => {
        it("... should add the prefix to the RDF environment", async () => {
            const store = await Store.promises.create();

            store.registerDefaultNamespace("ex", NS.ex);

            const resolved = store.rdf.resolve("ex:a");

            expect(resolved).toBe(NS.ex + "a");
        });

        describe("via a query", () => {
            it("... should resolve the prefix in a query that doesn't declare it", async () => {
                const store = await loadedStore();
                store.registerDefaultNamespace("ex", NS.ex);

                const results = await store.promises.execute("SELECT ?o { ex:b ex:p ?o }");

                expect(results).toEqual([{ o: literal("2") }]);
            });
        });
    });

    describe("#registerDefaultProfileNamespaces()", () => {
        describe("via a query", () => {
            it("... should resolve a prefix set by setPrefix", async () => {
                const store = await loadedStore();
                store.setPrefix("ex", NS.ex);
                store.registerDefaultProfileNamespaces();

                const results = await store.promises.execute("SELECT ?o { ex:b ex:p ?o }");

                expect(results).toEqual([{ o: literal("2") }]);
            });

            it("... should resolve a prefix of the default profile (DefaultPrefixes)", async () => {
                const store = await Store.promises.create();
                await store.promises.execute(
                    'INSERT DATA { <http://example/a> <http://xmlns.com/foaf/0.1/name> "Celia" }',
                );
                store.registerDefaultProfileNamespaces();

                const results = await store.promises.execute("SELECT ?name { ?s foaf:name ?name }");

                expect(results).toEqual([{ name: literal("Celia") }]);
            });
        });
    });

    describe("#registeredGraphs()", () => {
        it("... should give the named graphs as named nodes (RegisteredGraph)", async () => {
            const store = await Store.promises.create();
            await queryResults(store.engine, "INSERT DATA { :a :p 1 . GRAPH :g { :a :p 1 } GRAPH :h { :a :p 1 } }");

            const graphs = await store.promises.registeredGraphs();

            expect(graphs).toEqual(
                jasmine.arrayWithExactContents([
                    new RDFModel.NamedNode(NS.ex + "g"),
                    new RDFModel.NamedNode(NS.ex + "h"),
                ]),
            );
        });
    });

    describe("#registerParser()", () => {
        // a store that has loaded the triple :s :p object through a custom parser
        const storeWithParsedObject = async (object) => {
            const store = await Store.promises.create();
            store.registerParser("x-test/literal", {
                parse: (data, graph, options, callback) => {
                    callback(null, [quad(iri(NS.ex + "s"), iri(NS.ex + "p"), object, graph)]);
                },
            });
            await store.promises.load("x-test/literal", "data");
            return store;
        };

        it("... should use the parser for its media type", async () => {
            const store = await Store.promises.create();
            const parser = {
                parse: jasmine.createSpy("parse").and.callFake((data, graph, options, callback) => {
                    callback(null, []);
                }),
            };

            store.registerParser("x-test/empty", parser);

            await store.promises.load("x-test/empty", "data", { graph: NS.ex + "g", baseURI: NS.ex });

            expect(parser.parse).toHaveBeenCalledOnceWith(
                "data",
                iri(NS.ex + "g"),
                { baseURI: NS.ex },
                jasmine.any(Function),
            );
        });

        describe("via a query", () => {
            // object: the object the parser gives, as a string or as a token; term: the object in the store
            describe("... should store the literal of the parser with its tag in lower case and its datatype", () => {
                [
                    {
                        name: "for a string with a language tag",
                        object: parsedLiteral('"x"@EN-GB'),
                        term: literal("x", null, "en-gb"),
                    },
                    {
                        name: "for a token with a language tag",
                        object: literal("x", null, "EN"),
                        term: literal("x", null, "en"),
                    },
                    {
                        name: "for a token with a datatype",
                        object: literal("1", NS.xsd + "integer"),
                        term: literal("1", NS.xsd + "integer"),
                    },
                    { name: "for a token without either", object: literal("x"), term: literal("x") },
                    {
                        name: "for a token with xsd:string, as a simple literal",
                        object: literal("x", NS.xsd + "string"),
                        term: literal("x"),
                    },
                    {
                        name: "for a string with xsd:string, as a simple literal",
                        object: parsedLiteral(`"x"^^<${NS.xsd}string>`),
                        term: literal("x"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await storeWithParsedObject(testCase.object);

                        const results = await store.promises.execute("SELECT ?o { ?s ?p ?o }");

                        expect(results).toEqual([{ o: testCase.term }]);
                    });
                });
            });

            it("... should find the literal of the parser by its language tag in lower case", async () => {
                const store = await storeWithParsedObject(parsedLiteral('"x"@EN-GB'));

                const results = await store.promises.execute('SELECT ?s { ?s <http://example/p> "x"@en-gb }');

                expect(results).toEqual([{ s: iri(NS.ex + "s") }]);
            });
        });
    });

    describe("#setBatchLoadEvents()", () => {
        // settings: the values set before the load; events: the events a subscriber gets
        describe("... should announce loaded triples only when set to true", () => {
            [
                { name: "for no value set", settings: [], events: [] },
                { name: "for true", settings: [true], events: ["added"] },
                { name: "for false after true", settings: [true, false], events: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, NS.ex + "a", null, null, null, listener);

                    testCase.settings.forEach((value) => store.setBatchLoadEvents(value));

                    await store.promises.load("text/turtle", "<http://example/a> <http://example/p> 1 .");
                    const events = listener.calls.allArgs().map(([event]) => event);

                    expect(events).toEqual(testCase.events);
                });
            });
        });
    });

    describe("#setDefaultPrefix()", () => {
        it("... should resolve the CURIEs without a prefix name", async () => {
            const store = await loadedStore();

            store.setDefaultPrefix(NS.ex);

            const graph = await store.promises.node(":c", ":g");
            const rows = tripleRows(graph);

            expect(rows).toEqual(['<c> <p> "3"']);
        });
    });

    describe("#setNetworkTransport()", () => {
        it("... should set the transport of that store only", async () => {
            const store = await Store.promises.create();
            const other = await Store.promises.create();
            const custom = { load: () => {} };

            store.setNetworkTransport(custom);

            const transport = store.getNetworkTransport();
            const otherTransport = other.getNetworkTransport();

            expect(transport).toBe(custom);
            expect(otherTransport).toBe(NetworkTransport);
        });
    });

    describe("#setPrefix()", () => {
        it("... should resolve the CURIEs with the prefix", async () => {
            const store = await loadedStore();

            store.setPrefix("ex", NS.ex);

            const graph = await store.promises.node("ex:c", "ex:g");
            const rows = tripleRows(graph);

            expect(rows).toEqual(['<c> <p> "3"']);
        });
    });

    describe("#startObservingNode()", () => {
        // args: the node, and the graph when one is given; insert, remove: the updates of the node, with a PREFIX or BASE
        describe("... should pass the node to the listener at first and after each change", () => {
            [
                {
                    name: "for a node in the default graph (EventsAPI1)",
                    args: [NS.ex + "b"],
                    insert: 'PREFIX ex: <http://example/> INSERT DATA { ex:b ex:p "4" }',
                    remove: 'PREFIX ex: <http://example/> DELETE DATA { ex:b ex:p "4" }',
                    first: ['<b> <p> "2"'],
                    inserted: ['<b> <p> "2"', '<b> <p> "4"'],
                },
                {
                    name: "for a node in a given graph (EventsAPI2)",
                    args: [NS.ex + "c", NS.ex + "g"],
                    insert: 'BASE <http://example/> INSERT DATA { GRAPH <g> { <c> <p> "4" } }',
                    remove: 'BASE <http://example/> DELETE DATA { GRAPH <g> { <c> <p> "4" } }',
                    first: ['<c> <p> "3"'],
                    inserted: ['<c> <p> "3"', '<c> <p> "4"'],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    // returns the triples at the time of the call: the store goes on changing the graph it passes
                    const listener = jasmine.createSpy("listener").and.callFake((graph) => tripleRows(graph).sort());

                    synchronously(() => store.startObservingNode(...testCase.args, listener));

                    await store.promises.execute(testCase.insert);
                    await store.promises.execute(testCase.remove);
                    const nodes = listener.calls.all().map((call) => call.returnValue);

                    expect(nodes).toEqual([testCase.first, testCase.inserted, testCase.first]);
                });
            });
        });

        // args: the node, and the graph when one is given
        describe("... should call the ready callback with null after the listener got the node", () => {
            [
                { name: "for a node in the default graph", args: [NS.ex + "b"], first: ['<b> <p> "2"'] },
                { name: "for a node in a given graph", args: [NS.ex + "c", NS.ex + "g"], first: ['<c> <p> "3"'] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    const listener = jasmine.createSpy("listener").and.callFake((graph) => tripleRows(graph).sort());

                    const err = await startObservingNodePromise(store, ...testCase.args, listener);
                    const nodes = listener.calls.all().map((call) => call.returnValue);

                    expect(err).toBe(null);
                    expect(nodes).toEqual([testCase.first]);
                });
            });
        });

        it("... should pass a TypeError to the ready callback and observe nothing for a blank node", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");

            const err = await startObservingNodePromise(store, "_:b", listener);
            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }');

            expect(err).toEqual(jasmine.any(TypeError));
            expect(listener).not.toHaveBeenCalled();
        });

        it("... should throw the error asynchronously without a ready callback for a blank node", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");

            const uncaught = await uncaughtExceptions(() => store.startObservingNode("_:b", listener));

            expect(uncaught).toEqual([jasmine.any(TypeError)]);
            expect(listener).not.toHaveBeenCalled();
        });

        it("... should pass the node again after an update that the listener runs", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener").and.callFake((graph) => {
                const rows = tripleRows(graph).sort();
                if (listener.calls.count() === 2) {
                    store.execute('INSERT DATA { <http://example/b> <http://example/p> "5" }');
                }
                return rows;
            });
            synchronously(() => store.startObservingNode(NS.ex + "b", listener));

            synchronously(() => store.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }'));
            const nodes = listener.calls.all().map((call) => call.returnValue);

            expect(nodes).toEqual([
                ['<b> <p> "2"'],
                ['<b> <p> "2"', '<b> <p> "4"'],
                ['<b> <p> "2"', '<b> <p> "4"', '<b> <p> "5"'],
            ]);
        });

        it("... should keep a typed literal that is inserted again after a clear", async () => {
            const store = await Store.promises.create();
            const insert =
                'INSERT DATA { <http://example/a> <http://example/p> "1"^^<http://www.w3.org/2001/XMLSchema#integer> }';
            // returns the triples at the time of the call: the store goes on changing the graph it passes
            const listener = jasmine.createSpy("listener").and.callFake((graph) => tripleRows(graph));
            synchronously(() => store.startObservingNode(NS.ex + "a", listener));

            await store.promises.execute(insert);
            await store.promises.clear();
            await store.promises.execute(insert);
            const nodes = listener.calls.all().map((call) => call.returnValue);

            expect(nodes).toEqual([[], [`<a> <p> "1"^^<${NS.xsd}integer>`], [], [`<a> <p> "1"^^<${NS.xsd}integer>`]]);
        });
    });

    describe("#startObservingQuery()", () => {
        const query = "SELECT ?o { <http://example/b> <http://example/p> ?o } ORDER BY ?o";

        it("... should pass the results to the listener at first and after a change", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");

            await startObservingQueryPromise(store, query, listener);

            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }');
            const results = listener.calls.allArgs().map(([bindings]) => termRows(bindings, ["o"]));

            expect(results).toEqual([["o=2"], ["o=2", "o=4"]]);
        });

        it("... should observe the query without a ready callback", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");

            synchronously(() => store.startObservingQuery(query, listener));

            expect(listener).toHaveBeenCalledOnceWith([{ o: literal("2") }]);
        });
    });

    describe("#stopObservingNode()", () => {
        it("... should stop notifying the listener", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener");
            synchronously(() => store.startObservingNode(NS.ex + "b", listener));

            store.stopObservingNode(listener);

            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }');

            // with the node when it was registered
            expect(listener).toHaveBeenCalledTimes(1);
        });

        it("... should let the listener stop itself", async () => {
            const store = await loadedStore();
            const listener = jasmine.createSpy("listener").and.callFake(() => {
                if (listener.calls.count() === 2) store.stopObservingNode(listener);
            });
            synchronously(() => store.startObservingNode(NS.ex + "b", listener));

            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }');
            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "5" }');

            // with the node when it was registered and after the first update
            expect(listener).toHaveBeenCalledTimes(2);
        });
    });

    describe("#stopObservingQuery()", () => {
        it("... should stop notifying the listener of the query", async () => {
            const store = await loadedStore();
            const query = "SELECT ?o { <http://example/b> <http://example/p> ?o }";
            const listener = jasmine.createSpy("listener");
            await startObservingQueryPromise(store, query, listener);

            store.stopObservingQuery(query);

            await store.promises.execute('INSERT DATA { <http://example/b> <http://example/p> "4" }');

            // with the query's first result
            expect(listener).toHaveBeenCalledTimes(1);
        });
    });

    describe("#subscribe()", () => {
        it("... should pass the event and the changed triples to the listener (EventsAPI3)", async () => {
            const store = await Store.promises.create();
            // returns the event and the triples as rows
            const listener = jasmine
                .createSpy("listener")
                .and.callFake((event, triples) => [event, ...tripleRows(store.rdf.createGraph(triples)).sort()]);

            await subscribePromise(store, NS.ex + "a", null, null, null, listener);

            await store.promises.execute(
                `INSERT DATA {
                    <http://example/a> <http://example/p> "1" .
                    <http://example/a> <http://example/q> <http://example/b> .
                    <http://example/b> <http://example/p> "2"
                }`,
            );
            await store.promises.execute('DELETE DATA { <http://example/a> <http://example/p> "1" }');
            const events = listener.calls.all().map((call) => call.returnValue);

            expect(events).toEqual([
                ["added", '<a> <p> "1"', "<a> <q> <b>"],
                ["deleted", '<a> <p> "1"'],
            ]);
        });

        // update: an INSERT DATA of :a :p :b with IRIs of its own prologue
        describe("... should pass on the triples of an update with the IRIs resolved", () => {
            [
                { name: "for a prefixed name", update: "PREFIX ex: <http://example/> INSERT DATA { ex:a ex:p ex:b }" },
                { name: "for a relative IRI", update: "BASE <http://example/> INSERT DATA { <a> <p> <b> }" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, NS.ex + "a", null, null, null, listener);

                    await store.promises.execute(testCase.update);
                    const triples = listener.calls
                        .all()
                        .map((call) => call.args[1].map((triple) => triple.toString().trim()));

                    expect(triples).toEqual([["<http://example/a> <http://example/p> <http://example/b> ."]]);
                });
            });
        });

        it("... should pass on the datatype of a deleted literal as its IRI", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await store.promises.execute(
                'INSERT DATA { <http://example/a> <http://example/p> "1"^^<http://www.w3.org/2001/XMLSchema#integer> }',
            );
            await subscribePromise(store, NS.ex + "a", null, null, null, listener);

            await store.promises.execute(
                'DELETE DATA { <http://example/a> <http://example/p> "1"^^<http://www.w3.org/2001/XMLSchema#integer> }',
            );
            const literals = listener.calls.all().map((call) => call.args[1][0].object.toNT());

            expect(literals).toEqual([`"1"^^<${NS.xsd}integer>`]);
        });

        it("... should call the ready callback with null", async () => {
            const store = await Store.promises.create();

            const err = await subscribePromise(store, NS.ex + "a", null, null, null, () => {});

            expect(err).toBe(null);
        });

        it("... should notify a listener without a graph of a change in a named graph", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "a", null, null, null, listener);

            await store.promises.execute(
                "INSERT DATA { GRAPH <http://example/g> { <http://example/a> <http://example/p> 1 } }",
            );

            expect(listener).toHaveBeenCalledOnceWith("added", [jasmine.any(RDFModel.Triple)]);
        });

        it("... should subscribe without a ready callback", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");

            synchronously(() => store.subscribe(NS.ex + "a", null, null, null, listener));

            await store.promises.execute("INSERT DATA { <http://example/a> <http://example/p> 1 }");

            expect(listener).toHaveBeenCalledOnceWith("added", [jasmine.any(RDFModel.Triple)]);
        });

        // the event of a quad with a term of no known kind, which no update gives
        describe("... should leave out a triple with a term it can't build", () => {
            [
                { name: "for the subject", unknown: quad(unknownTerm(), iri(NS.ex + "p"), iri(NS.ex + "o")) },
                { name: "for the predicate", unknown: quad(iri(NS.ex + "a"), unknownTerm(), iri(NS.ex + "o")) },
                { name: "for the object", unknown: quad(iri(NS.ex + "a"), iri(NS.ex + "p"), unknownTerm()) },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const backend = store.engine.callbacksBackend;
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, null, null, null, null, listener);
                    backend.startGraphModification();
                    // made-up OIDs: the pattern matches any
                    backend.nextGraphModification("added", [
                        testCase.unknown,
                        { subject: 5, predicate: 6, object: 7, graph: 0 },
                    ]);

                    await new Promise((resolve) => {
                        backend.endGraphModification(resolve);
                    });

                    expect(listener).toHaveBeenCalledOnceWith("added", []);
                });
            });
        });
    });

    // the store subscribes an adapter per call: unsubscribe removes exactly the listener passed in, told apart by
    // identity, not by its source text
    describe("#unsubscribe()", () => {
        // a triple of :a and one of :b
        const insertAB = `INSERT DATA {
            <http://example/a> <http://example/p> "1" .
            <http://example/b> <http://example/p> "2"
        }`;

        it("... should remove only the given listener when listeners share their source text", async () => {
            const store = await Store.promises.create();
            // spies are closures with the same source text
            const listenerA = jasmine.createSpy("listenerA");
            const listenerB = jasmine.createSpy("listenerB");
            await subscribePromise(store, NS.ex + "a", null, null, null, listenerA);
            await subscribePromise(store, NS.ex + "b", null, null, null, listenerB);

            store.unsubscribe(listenerA);

            await store.promises.execute(insertAB);

            expect(listenerA).not.toHaveBeenCalled();
            expect(listenerB).toHaveBeenCalledOnceWith("added", [jasmine.any(RDFModel.Triple)]);
        });

        it("... should remove a listener of several patterns from all of them", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "a", null, null, null, listener);
            await subscribePromise(store, NS.ex + "b", null, null, null, listener);

            store.unsubscribe(listener);

            await store.promises.execute(insertAB);

            expect(listener).not.toHaveBeenCalled();
            expect(store.functionMap.size).toBe(0);
        });

        it("... should let the listener remove itself", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener").and.callFake(() => store.unsubscribe(listener));
            await subscribePromise(store, NS.ex + "a", null, null, null, listener);

            await store.promises.execute(insertAB);
            await store.promises.execute('INSERT DATA { <http://example/a> <http://example/p> "3" }');

            expect(listener).toHaveBeenCalledTimes(1);
        });

        it("... should ignore a listener it doesn't know", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "a", null, null, null, listener);

            store.unsubscribe(() => {});

            await store.promises.execute(insertAB);

            expect(listener).toHaveBeenCalledTimes(1);
        });
    });

    describe("#_nodeToTerm()", () => {
        // node: an RDF Interfaces node; a NamedNode built directly keeps its CURIE
        describe("... should give the term of the engine", () => {
            [
                { name: "for an IRI", node: new RDFModel.NamedNode(NS.ex + "a"), expected: iri(NS.ex + "a") },
                { name: "for a CURIE", node: new RDFModel.NamedNode("ex:a"), expected: iri(NS.ex + "a") },
                { name: "for a plain literal", node: new RDFModel.Literal('a"\\\n'), expected: literal('a"\\\n') },
                { name: "for a literal with a number", node: new RDFModel.Literal(5), expected: literal("5") },
                {
                    name: "for a literal with a language tag, in lower case",
                    node: new RDFModel.Literal("x", "en-GB"),
                    expected: literal("x", null, "en-gb"),
                },
                {
                    name: "for a typed literal",
                    node: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                    expected: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a blank node",
                    node: new RDFModel.BlankNode("b0"),
                    expected: blank("_:b0"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.setPrefix("ex", NS.ex);

                    const term = store._nodeToTerm(testCase.node);

                    expect(term).toEqual(testCase.expected);
                });
            });
        });

        it("... should give null for an object of another kind", async () => {
            const store = await Store.promises.create();

            const term = store._nodeToTerm({});

            expect(term).toBe(null);
        });
    });
});
