const rdfstore = require("../src/store");
const Utils = require("../src/utils");

const { termRows } = require("./helpers/engine_helper");
const { lexiconTermCount, registeredGraphs } = require("./helpers/lexicon_helper");
const { settle } = require("./helpers/promises_helper");
const { NS } = require("./helpers/term_helper");

// The lexicon counts how many quads (and subscriptions) use each URI and literal, and removes a term once nothing uses
// it anymore. The specs check this through the store, across updates, loads and subscriptions; those of the single
// functions are in the spec files of their modules. The lexicon's B-trees have order 2, so after a few inserts most
// terms sit in inner nodes.

const TRIPLE = "<http://example/s> <http://example/p> <http://example/o>";
const SELECT_OBJECTS = "SELECT ?o { <http://example/s> <http://example/p> ?o }";

const newStore = () => rdfstore.promises.create({ treeOrder: 2 });

// n triples with a subject and a literal of their own
const numberedTriples = (n) =>
    Array.from({ length: n }, (_, i) => `<http://example/s${i}> <http://example/p> "literal ${i}" .`).join("\n");

// the triple <s> <p> <object> in each of n graphs
const graphData = (n, object) =>
    Array.from(
        { length: n },
        (_, i) => `GRAPH <http://example/g${i}> { <http://example/s> <http://example/p> <${object}> }`,
    ).join(" ");

// an update that changes nothing: updates first release the terms of stopped listeners and queries
const releaseStopped = (store) =>
    store.promises.execute("DELETE DATA { <http://example/none> <http://example/none> <http://example/none> }");

// the store's event methods as promises: observeNodePromise resolves once the listener, a spy, has received the node
const observeNodePromise = (store, uri, listener) =>
    new Promise((resolve) => {
        listener.and.callFake(() => resolve());
        store.startObservingNode(uri, listener);
    });
const observeQueryPromise = (store, query, listener) =>
    new Promise((resolve, reject) => {
        store.startObservingQuery(query, listener, settle(resolve, reject));
    });
const subscribePromise = (store, subject, listener) =>
    new Promise((resolve) => {
        store.subscribe(subject, null, null, null, listener, resolve);
    });

describe("Lexicon references", () => {
    it("... should remove the terms of many deleted triples, also those in inner B-tree nodes", async () => {
        const store = await newStore();
        await store.promises.execute(`INSERT DATA { ${numberedTriples(20)} }`);

        const countBefore = await lexiconTermCount(store.engine.lexicon);

        // 20 subjects, 20 literals and the predicate, each in both directions
        expect(countBefore).toBe(82);

        await store.promises.execute(`DELETE DATA { ${numberedTriples(20)} }`);

        const count = await lexiconTermCount(store.engine.lexicon);

        expect(count).toBe(0);
    });

    it("... should not count a duplicate INSERT DATA as a reference", async () => {
        const store = await newStore();
        await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
        await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

        await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

        const count = await lexiconTermCount(store.engine.lexicon);

        expect(count).toBe(0);
    });

    it("... should not count a duplicate loaded triple as a reference", async () => {
        const store = await newStore();
        const data = `${TRIPLE} .\n${TRIPLE} .`;
        await store.promises.load("text/turtle", data);
        await store.promises.load("text/turtle", data);

        await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

        const count = await lexiconTermCount(store.engine.lexicon);

        expect(count).toBe(0);
    });

    it("... should keep the terms another triple still uses", async () => {
        const store = await newStore();
        await store.promises.execute('INSERT DATA { <http://example/s> <http://example/p> "a" , "b" }');

        await store.promises.execute('DELETE DATA { <http://example/s> <http://example/p> "a" }');

        const results = await store.promises.execute(SELECT_OBJECTS);
        const rows = termRows(results, ["o"]);

        expect(rows).toEqual(["o=b"]);

        await store.promises.execute('DELETE DATA { <http://example/s> <http://example/p> "b" }');

        const count = await lexiconTermCount(store.engine.lexicon);

        expect(count).toBe(0);
    });

    it("... should not use up an OID when it removes a literal", async () => {
        const store = await newStore();
        await store.promises.execute('INSERT DATA { <http://example/s> <http://example/p> "a" }');
        const oidCounterBefore = store.engine.lexicon.oidCounter;

        await store.promises.execute('DELETE DATA { <http://example/s> <http://example/p> "a" }');

        expect(store.engine.lexicon.oidCounter).toBe(oidCounterBefore);
    });

    describe("of graphs", () => {
        it("... should register a graph once, and remove it with its last triple", async () => {
            const store = await newStore();
            await store.promises.execute(`INSERT DATA { ${graphData(10, NS.ex + "o1")} }`);
            await store.promises.execute(`INSERT DATA { ${graphData(10, NS.ex + "o2")} }`);

            const graphsInserted = await registeredGraphs(store.engine.lexicon);

            expect(graphsInserted.length).toBe(10);

            await store.promises.execute(`DELETE DATA { ${graphData(10, NS.ex + "o1")} }`);

            const graphsWithTriple = await registeredGraphs(store.engine.lexicon);

            expect(graphsWithTriple.length).toBe(10);

            await store.promises.execute(`DELETE DATA { ${graphData(10, NS.ex + "o2")} }`);

            const graphs = await registeredGraphs(store.engine.lexicon);
            const count = await lexiconTermCount(store.engine.lexicon);

            expect(graphs).toEqual([]);
            expect(count).toBe(0);
        });

        it("... should keep an empty graph listed while its IRI is used elsewhere", async () => {
            const store = await newStore();
            await store.promises.execute(
                `INSERT DATA { <http://example/g> <http://example/p> <http://example/o> . GRAPH <http://example/g> { ${TRIPLE} } }`,
            );

            await store.promises.execute(`DELETE DATA { GRAPH <http://example/g> { ${TRIPLE} } }`);

            const graphs = await registeredGraphs(store.engine.lexicon);

            expect(graphs).toEqual([NS.ex + "g"]);
        });

        // graph: the graph of the DELETE DATA; the store has the triple in the default graph only
        describe("... should not register the graph of a DELETE DATA that removes nothing", () => {
            [
                { name: "for an IRI the store uses", graph: NS.ex + "s" },
                { name: "for an IRI the store doesn't know", graph: NS.ex + "g" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await newStore();
                    await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

                    await store.promises.execute(`DELETE DATA { GRAPH <${testCase.graph}> { ${TRIPLE} } }`);

                    const graphs = await registeredGraphs(store.engine.lexicon);

                    expect(graphs).toEqual([]);
                });
            });
        });

        describe("... should remove the graphs and their IRIs", () => {
            [
                { name: "for CLEAR NAMED", update: "CLEAR NAMED" },
                { name: "for CLEAR ALL", update: "CLEAR ALL" },
                { name: "for DROP ALL", update: "DROP ALL" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await newStore();
                    await store.promises.execute(`INSERT DATA { ${graphData(5, NS.ex + "o")} }`);

                    await store.promises.execute(testCase.update);

                    const graphs = await registeredGraphs(store.engine.lexicon);
                    const count = await lexiconTermCount(store.engine.lexicon);

                    expect(graphs).toEqual([]);
                    expect(count).toBe(0);
                });
            });
        });
    });

    describe("of subscriptions", () => {
        it("... should keep a subscribed IRI, so the subscription matches after its triple is deleted and re-inserted", async () => {
            const store = await newStore();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "s", listener);

            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
            await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);
            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
            const events = listener.calls.allArgs().map((args) => args[0]);

            expect(events).toEqual(["added", "deleted", "added"]);
        });

        it("... should keep an observed query's IRIs, so it sees a triple re-inserted after its delete", async () => {
            const store = await newStore();
            const listener = jasmine.createSpy("listener");
            await observeQueryPromise(store, SELECT_OBJECTS, listener);

            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
            await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);
            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
            const lastRows = termRows(listener.calls.mostRecent().args[0], ["o"]);

            expect(lastRows).toEqual(["o=o"]);
        });

        it("... should release a subscribed IRI on unsubscribe", async () => {
            const store = await newStore();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "s", listener);

            const countSubscribed = await lexiconTermCount(store.engine.lexicon);

            expect(countSubscribed).toBe(2);

            store.unsubscribe(listener);
            await releaseStopped(store);

            const count = await lexiconTermCount(store.engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should keep an IRI another listener still subscribes to", async () => {
            const store = await newStore();
            const first = jasmine.createSpy("first listener");
            const second = jasmine.createSpy("second listener");
            await subscribePromise(store, NS.ex + "s", first);
            await subscribePromise(store, NS.ex + "s", second);

            store.unsubscribe(first);
            await releaseStopped(store);
            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

            expect(first).not.toHaveBeenCalled();
            expect(second).toHaveBeenCalledOnceWith("added", [jasmine.any(Object)]);

            await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

            const countSubscribed = await lexiconTermCount(store.engine.lexicon);

            expect(countSubscribed).toBe(2);

            store.unsubscribe(second);
            await releaseStopped(store);

            const count = await lexiconTermCount(store.engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should keep the terms of a stored triple after unsubscribe", async () => {
            const store = await newStore();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, NS.ex + "s", listener);
            await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

            store.unsubscribe(listener);
            await releaseStopped(store);

            const results = await store.promises.execute(SELECT_OBJECTS);
            const rows = termRows(results, ["o"]);

            expect(rows).toEqual(["o=o"]);

            await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

            const count = await lexiconTermCount(store.engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should release the terms of an observed query, also when it is observed twice", async () => {
            const store = await newStore();
            const query = 'SELECT ?s { ?s <http://example/p> "a" . ?s <http://example/q> <http://example/o> }';
            await observeQueryPromise(store, query, () => {});
            await observeQueryPromise(store, query, () => {});

            const countObserved = await lexiconTermCount(store.engine.lexicon);

            // p, "a", q and o, each in both directions
            expect(countObserved).toBe(8);

            store.stopObservingQuery(query);
            await releaseStopped(store);

            const count = await lexiconTermCount(store.engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should release the IRI of an observed node", async () => {
            const store = await newStore();
            const listener = jasmine.createSpy("listener");
            await observeNodePromise(store, NS.ex + "s", listener);

            const countObserved = await lexiconTermCount(store.engine.lexicon);

            expect(countObserved).toBe(2);

            store.stopObservingNode(listener);
            await releaseStopped(store);

            const count = await lexiconTermCount(store.engine.lexicon);

            expect(count).toBe(0);
        });

        // start: registers the listener; stop: removes it
        describe("... should release nothing more when a listener is removed twice", () => {
            [
                {
                    name: "for a subscription",
                    start: (store, listener) => subscribePromise(store, NS.ex + "s", listener),
                    stop: (store, listener) => store.unsubscribe(listener),
                },
                {
                    name: "for an observed query",
                    start: (store, listener) => observeQueryPromise(store, SELECT_OBJECTS, listener),
                    stop: (store) => store.stopObservingQuery(SELECT_OBJECTS),
                },
                {
                    name: "for an observed node",
                    start: (store, listener) => observeNodePromise(store, NS.ex + "s", listener),
                    stop: (store, listener) => store.stopObservingNode(listener),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await newStore();
                    const listener = jasmine.createSpy("listener");
                    await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);
                    await testCase.start(store, listener);

                    testCase.stop(store, listener);
                    await releaseStopped(store);
                    testCase.stop(store, listener);
                    await releaseStopped(store);

                    const results = await store.promises.execute(SELECT_OBJECTS);
                    const rows = termRows(results, ["o"]);

                    expect(rows).toEqual(["o=o"]);

                    await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

                    const count = await lexiconTermCount(store.engine.lexicon);

                    expect(count).toBe(0);
                });
            });
        });

        // run: the operation after unsubscribe
        describe("... should keep a stopped listener's terms until the next operation that changes the store", () => {
            [
                { name: "for an update", run: (store) => releaseStopped(store) },
                { name: "for a load", run: (store) => store.promises.load("text/turtle", "") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await newStore();
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, NS.ex + "s", listener);

                    store.unsubscribe(listener);

                    const countStopped = await lexiconTermCount(store.engine.lexicon);

                    expect(countStopped).toBe(2);

                    await testCase.run(store);

                    const count = await lexiconTermCount(store.engine.lexicon);

                    expect(count).toBe(0);
                });
            });
        });

        describe("while a subscription is set up", () => {
            // every step of the iteration helpers waits for the next tick, so that unsubscribe runs before the
            // subscription is set up
            beforeEach(() => {
                Utils.yieldFrequency(1);
            });

            afterEach(() => {
                Utils.yieldFrequency(100);
            });

            it("... should drop it and release its IRI when it is unsubscribed", async () => {
                const store = await newStore();
                const listener = jasmine.createSpy("listener");
                const subscribed = subscribePromise(store, NS.ex + "s", listener);

                store.unsubscribe(listener);
                await subscribed;

                await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

                expect(listener).not.toHaveBeenCalled();

                await store.promises.execute(`DELETE DATA { ${TRIPLE} }`);

                const count = await lexiconTermCount(store.engine.lexicon);

                expect(count).toBe(0);
            });
        });

        // size: the number of triples in the store; it varies the depth of the B-trees, and with it how releasing and
        // inserting would interleave
        describe("... should keep the term of an INSERT right after unsubscribe", () => {
            [
                { name: "for an empty store", size: 0 },
                { name: "for 1 triple", size: 1 },
                { name: "for 3 triples", size: 3 },
                { name: "for 7 triples", size: 7 },
                { name: "for 15 triples", size: 15 },
                { name: "for 30 triples", size: 30 },
                { name: "for 60 triples", size: 60 },
                { name: "for 120 triples", size: 120 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await newStore();
                    await store.promises.execute(`INSERT DATA { ${numberedTriples(testCase.size)} }`);
                    const listener = jasmine.createSpy("listener");
                    await subscribePromise(store, NS.ex + "s", listener);

                    store.unsubscribe(listener);
                    await store.promises.execute(`INSERT DATA { ${TRIPLE} }`);

                    const results = await store.promises.execute(SELECT_OBJECTS);
                    const rows = termRows(results, ["o"]);

                    expect(rows).toEqual(["o=o"]);
                });
            });
        });
    });
});
