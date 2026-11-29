let rdfstore = require("../src/store");
let { lexiconTermCount } = require("./helpers/engine");

// The lexicon counts how many quads (and subscriptions) use each URI and literal, and removes a term
// once nothing uses it anymore. Its B-trees have order 2, so after a few inserts most terms sit in inner nodes.

let newStore = function (options) {
    return rdfstore.promises.create(Object.assign({ treeOrder: 2 }, options));
};

let termCount = function (store) {
    return lexiconTermCount(store.engine.lexicon);
};

let registeredGraphs = function (store) {
    return new Promise(function (resolve) {
        store.engine.lexicon.registeredGraphs(true, resolve);
    });
};

let triples = function (n) {
    let lines = [];
    for (let i = 0; i < n; i++) {
        lines.push("<http://s" + i + '> <http://p> "literal ' + i + '" .');
    }
    return lines.join("\n");
};

let subscribe = function (store, s, listener) {
    return new Promise(function (resolve) {
        store.subscribe(s, null, null, null, listener, resolve);
    });
};

let observeQuery = function (store, query, listener) {
    return new Promise(function (resolve) {
        store.startObservingQuery(query, listener || function () {}, resolve);
    });
};

// resolves with the function registered as the node's listener, for stopObservingNode
let observeNode = function (store, uri) {
    return new Promise(function (resolve) {
        let listener = function () {
            if (first) {
                first = false;
                resolve(listener);
            }
        };
        var first = true;
        store.startObservingNode(uri, listener);
    });
};

// stops a listener or query, then runs an update that changes nothing: updates release the terms of
// stopped listeners and queries first
let released = async function (store, method, arg) {
    store[method](arg);
    await store.promises.execute("DELETE DATA { <http://none> <http://none> <http://none> }");
};

describe("Lexicon references", function () {
    it("should remove the terms of many deleted triples, also those in inner B-tree nodes", async function () {
        let store = await newStore();
        await store.promises.execute("INSERT DATA { " + triples(20) + " }");
        expect(await termCount(store)).toBeGreaterThan(0);
        await store.promises.execute("DELETE DATA { " + triples(20) + " }");
        expect(await termCount(store)).toBe(0);
    });

    it("should not count a duplicate INSERT DATA as a reference", async function () {
        let store = await newStore();
        await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
        await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
        await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
        expect(await termCount(store)).toBe(0);
    });

    it("should not count a duplicate loaded triple as a reference", async function () {
        let store = await newStore();
        let data = '<http://s> <http://p> "o" .\n<http://s> <http://p> "o" .';
        await store.promises.load("text/turtle", data);
        await store.promises.load("text/turtle", data);
        await store.promises.execute('DELETE DATA { <http://s> <http://p> "o" }');
        expect(await termCount(store)).toBe(0);
    });

    it("should keep the terms another triple still uses", async function () {
        let store = await newStore();
        await store.promises.execute('INSERT DATA { <http://s> <http://p> "a" . <http://s> <http://p> "b" }');
        await store.promises.execute('DELETE DATA { <http://s> <http://p> "a" }');
        let results = await store.promises.execute("SELECT ?o { <http://s> <http://p> ?o }");
        expect(results.length).toBe(1);
        expect(results[0].o.value).toBe("b");
        await store.promises.execute('DELETE DATA { <http://s> <http://p> "b" }');
        expect(await termCount(store)).toBe(0);
    });

    it("should not use up an OID when it removes a literal", async function () {
        let store = await newStore();
        await store.promises.execute('INSERT DATA { <http://s> <http://p> "a" }');
        let before = store.engine.lexicon.oidCounter;
        await store.promises.execute('DELETE DATA { <http://s> <http://p> "a" }');
        expect(store.engine.lexicon.oidCounter).toBe(before);
    });

    describe("of graphs", function () {
        let graphData = function (n, object) {
            let parts = [];
            for (let i = 0; i < n; i++) {
                parts.push("GRAPH <http://g" + i + "> { <http://s> <http://p> <" + (object || "http://o") + "> }");
            }
            return parts.join(" ");
        };

        it("should register a graph once, and remove it with its last triple", async function () {
            let store = await newStore();
            await store.promises.execute("INSERT DATA { " + graphData(10) + " }");
            await store.promises.execute("INSERT DATA { " + graphData(10, "http://o2") + " }");
            let graphs = await registeredGraphs(store);
            expect(graphs.length).toBe(10);
            await store.promises.execute("DELETE DATA { " + graphData(10) + " }");
            expect((await registeredGraphs(store)).length).toBe(10);
            await store.promises.execute("DELETE DATA { " + graphData(10, "http://o2") + " }");
            expect(await registeredGraphs(store)).toEqual([]);
            expect(await termCount(store)).toBe(0);
        });

        it("should keep an empty graph listed while its IRI is used elsewhere", async function () {
            let store = await newStore();
            await store.promises.execute(
                "INSERT DATA { <http://g> <http://p> <http://o> . GRAPH <http://g> { <http://s> <http://p> <http://o> } }",
            );
            await store.promises.execute("DELETE DATA { GRAPH <http://g> { <http://s> <http://p> <http://o> } }");
            expect(await registeredGraphs(store)).toEqual(["http://g"]);
        });

        it("should not register the graph of a DELETE DATA that removes nothing", async function () {
            let store = await newStore();
            await store.promises.execute("INSERT DATA { <http://x> <http://p> <http://o> }");
            await store.promises.execute("DELETE DATA { GRAPH <http://x> { <http://s> <http://p> <http://o> } }");
            await store.promises.execute("DELETE DATA { GRAPH <http://y> { <http://s> <http://p> <http://o> } }");
            expect(await registeredGraphs(store)).toEqual([]);
        });

        ["CLEAR NAMED", "CLEAR ALL", "DROP ALL"].forEach(function (update) {
            it("should run " + update + " on graphs whose IRIs it removes", async function () {
                let store = await newStore();
                await store.promises.execute("INSERT DATA { " + graphData(5) + " }");
                await store.promises.execute(update);
                expect(await registeredGraphs(store)).toEqual([]);
                expect(await termCount(store)).toBe(0);
            });
        });
    });

    describe("of subscriptions", function () {
        it("should keep a subscribed IRI, so the subscription matches after its triple is deleted and re-inserted", async function () {
            let store = await newStore();
            let events = [];
            await new Promise(function (resolve) {
                store.subscribe(
                    "http://s",
                    null,
                    null,
                    null,
                    function (event) {
                        events.push(event);
                    },
                    resolve,
                );
            });
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            expect(events).toEqual(["added", "deleted", "added"]);
        });

        it("should keep an observed query's IRIs, so it sees a triple re-inserted after its delete", async function () {
            let store = await newStore();
            let results = [];
            await new Promise(function (resolve) {
                store.startObservingQuery(
                    "SELECT ?o { <http://s> <http://p> ?o }",
                    function (bindings) {
                        results.push(bindings.length);
                    },
                    resolve,
                );
            });
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            expect(results[results.length - 1]).toBe(1);
        });

        it("should release a subscribed IRI on unsubscribe", async function () {
            let store = await newStore();
            let listener = function () {};
            await subscribe(store, "http://s", listener);
            expect(await termCount(store)).toBeGreaterThan(0);
            await released(store, "unsubscribe", listener);
            expect(await termCount(store)).toBe(0);
        });

        it("should keep an IRI another listener still subscribes to", async function () {
            let store = await newStore();
            let events = [];
            let first = function () {};
            let second = function (event) {
                events.push(event);
            };
            await subscribe(store, "http://s", first);
            await subscribe(store, "http://s", second);
            await released(store, "unsubscribe", first);
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            expect(events).toEqual(["added"]);
            await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
            expect(await termCount(store)).toBeGreaterThan(0);
            await released(store, "unsubscribe", second);
            expect(await termCount(store)).toBe(0);
        });

        it("should keep the terms of a stored triple after unsubscribe", async function () {
            let store = await newStore();
            let listener = function () {};
            await subscribe(store, "http://s", listener);
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            await released(store, "unsubscribe", listener);
            let results = await store.promises.execute("SELECT ?o { <http://s> <http://p> ?o }");
            expect(results.length).toBe(1);
            await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
            expect(await termCount(store)).toBe(0);
        });

        it("should release the terms of an observed query, also when it is observed twice", async function () {
            let store = await newStore();
            let query = 'SELECT ?s { ?s <http://p> "a" . ?s <http://q> <http://o> }';
            await observeQuery(store, query);
            await observeQuery(store, query);
            expect(await termCount(store)).toBeGreaterThan(0);
            await released(store, "stopObservingQuery", query);
            expect(await termCount(store)).toBe(0);
        });

        it("should release the IRI of an observed node", async function () {
            let store = await newStore();
            let listener = await observeNode(store, "http://s");
            expect(await termCount(store)).toBeGreaterThan(0);
            await released(store, "stopObservingNode", listener);
            expect(await termCount(store)).toBe(0);
        });

        it("should release nothing more when a listener is removed twice", async function () {
            let store = await newStore();
            let listener = function () {};
            let query = "SELECT ?o { <http://s> <http://p> ?o }";
            await store.promises.execute("INSERT DATA { <http://s> <http://p> <http://o> }");
            await subscribe(store, "http://s", listener);
            await observeQuery(store, query);
            await released(store, "unsubscribe", listener);
            await released(store, "unsubscribe", listener);
            await released(store, "stopObservingQuery", query);
            await released(store, "stopObservingQuery", query);
            await released(store, "stopObservingNode", listener);
            let results = await store.promises.execute("SELECT ?o { <http://s> <http://p> ?o }");
            expect(results.length).toBe(1);
            await store.promises.execute("DELETE DATA { <http://s> <http://p> <http://o> }");
            expect(await termCount(store)).toBe(0);
        });

        it("should keep a stopped listener's terms until the next update or load", async function () {
            let store = await newStore();
            let listener = function () {};
            await subscribe(store, "http://s", listener);
            store.unsubscribe(listener);
            expect(await termCount(store)).toBeGreaterThan(0);
            await store.promises.load("text/turtle", "");
            expect(await termCount(store)).toBe(0);
        });

        it("should drop a subscription that is unsubscribed before it is set up", async function () {
            let store = await newStore();
            let events = [];
            let listener = function (event) {
                events.push(event);
            };
            // subscribe usually sets up at once; Utils' throttled nextTick defers every 100th step,
            // so some of these subscriptions are still being set up when unsubscribe runs
            for (let i = 0; i < 300; i++) {
                let ready = subscribe(store, "http://s" + i, listener);
                store.unsubscribe(listener);
                await ready;
            }
            for (let j = 0; j < 300; j++) {
                await store.promises.execute("INSERT DATA { <http://s" + j + "> <http://p> <http://o> }");
            }
            expect(events).toEqual([]);
        });

        it("should keep the term of an INSERT right after unsubscribe", async function () {
            // the tree sizes vary the B-tree depth, and with it how the two operations would interleave
            for (let size of [0, 1, 3, 7, 15, 30, 60, 120]) {
                let store = await newStore();
                if (size > 0) await store.promises.execute("INSERT DATA { " + triples(size) + " }");
                let listener = function () {};
                await subscribe(store, "http://x", listener);
                store.unsubscribe(listener);
                await store.promises.execute("INSERT DATA { <http://x> <http://p> <http://o> }");
                let results = await store.promises.execute("SELECT ?o { <http://x> <http://p> ?o }");
                expect(results.length).toBe(1);
            }
        });
    });
});
