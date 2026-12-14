const Store = require("../src/store");

const { rejection, settle } = require("./helpers/promises_helper");

// the update that the via-a-query specs run to change the observed nodes, queries and patterns
const INSERT_AB = "INSERT DATA { <http://a> <http://p> <http://o1> . <http://b> <http://p> <http://o2> }";
const QUERY_A = "SELECT ?o { <http://a> <http://p> ?o }";
const QUERY_B = "SELECT ?o { <http://b> <http://p> ?o }";

// the ?o values of each result a query listener received, in the order of its calls
const objectValues = (listener) =>
    listener.calls.allArgs().map(([results]) => results.map((solution) => solution.o.value));

// the callback methods as promises: observeNodePromise resolves once the listener has received the node, and
// observeQueryPromise once it has received the query's first result; subscribePromise subscribes through the store
const observeNodePromise = (backend, uri, listener) =>
    new Promise((resolve) => {
        backend.observeNode(uri, listener, resolve);
    });
const observeQueryPromise = (backend, query, listener) =>
    new Promise((resolve, reject) => {
        backend.observeQuery(query, listener, settle(resolve, reject));
    });
const subscribePromise = (store, subject, listener) =>
    new Promise((resolve) => {
        store.subscribe(subject, null, null, null, listener, resolve);
    });

describe("CallbacksBackend", () => {
    describe("#observeQuery()", () => {
        describe("via a query", () => {
            it("... should call the ready callback after the initial result", async () => {
                const store = await Store.promises.create();
                // more solutions than the iteration helpers handle without yielding
                const objects = Array.from({ length: 300 }, (_, i) => "<http://o" + i + ">").join(" , ");
                await store.promises.execute("INSERT DATA { <http://a> <http://p> " + objects + " }");
                const listener = jasmine.createSpy("listener");

                await observeQueryPromise(store.engine.callbacksBackend, QUERY_A, listener);
                const sizes = listener.calls.allArgs().map(([results]) => results.length);

                expect(sizes).toEqual([300]);
            });

            it("... should call the ready callback when the listener throws on the initial result", async () => {
                const store = await Store.promises.create();
                const error = new Error("thrown by the listener");
                const listener = jasmine.createSpy("listener").and.throwError(error);
                const ready = jasmine.createSpy("ready");

                await jasmine.spyOnGlobalErrorsAsync(async () => {
                    try {
                        store.engine.callbacksBackend.observeQuery(QUERY_A, listener, ready);
                    } catch (e) {
                        expect(e).toBe(error);
                    }
                    await new Promise((resolve) => {
                        setTimeout(resolve, 50);
                    });
                });

                expect(ready).toHaveBeenCalledOnceWith(null);
            });

            it("... should pass the error of the initial query to the ready callback", async () => {
                const store = await Store.promises.create();
                await store.promises.execute(INSERT_AB);
                const backend = store.engine.callbacksBackend;
                const failing = jasmine.createSpy("failing listener");
                const listener = jasmine.createSpy("listener");

                // parses, but fails when it runs: ?o is neither grouped nor aggregated
                const err = await rejection(
                    observeQueryPromise(backend, "SELECT ?o { ?s ?p ?o } GROUP BY ?s", failing),
                );

                expect(err).toEqual(jasmine.any(Error));
                expect(err && err.message).toBe("Incompatible Group and Projection variables");
                expect(failing).not.toHaveBeenCalled();

                await observeQueryPromise(backend, "SELECT ?o { ?s ?p ?o }", listener);

                expect(listener).toHaveBeenCalledTimes(1);
            });

            // errorName: the name of the error the ready callback receives
            describe("... should pass the error to the ready callback and register nothing", () => {
                [
                    {
                        name: "for a syntax error",
                        query: "SELECT ?o { ?s ?p ?o",
                        errorName: "SyntaxError",
                    },
                    {
                        name: "for an unsupported feature",
                        query: "SELECT ?o { ?s ?p ?o MINUS { ?s ?p <http://o1> } }",
                        errorName: "NonSupportedSparqlFeatureError",
                    },
                    {
                        name: "for an unregistered custom function",
                        query: "SELECT ?o { ?s ?p ?o FILTER(custom:missing(?o)) }",
                        errorName: "NonSupportedSparqlFeatureError",
                    },
                    {
                        name: "for an update",
                        query: "INSERT DATA { <http://a> <http://p> <http://o3> }",
                        errorName: "Error",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create();
                        const backend = store.engine.callbacksBackend;
                        const listener = jasmine.createSpy("listener");
                        const ready = jasmine.createSpy("ready");

                        backend.observeQuery(testCase.query, listener, ready);

                        await store.promises.execute(INSERT_AB);

                        expect(ready).toHaveBeenCalledOnceWith(jasmine.objectContaining({ name: testCase.errorName }));
                        expect(listener).not.toHaveBeenCalled();
                        expect(backend.queriesList).toEqual([]);
                    });
                });
            });

            it("... should throw the error without a ready callback and register nothing", async () => {
                const store = await Store.promises.create();
                const backend = store.engine.callbacksBackend;

                const observe = () => backend.observeQuery("SELECT ?o { ?s ?p ?o", () => {});

                expect(observe).toThrowMatching((e) => e.name === "SyntaxError");
                expect(backend.queriesList).toEqual([]);
            });

            it("... should notify a query with PREFIX and BASE declarations", async () => {
                const store = await Store.promises.create();
                const listener = jasmine.createSpy("listener");
                const query = "BASE <http://a/dir/> PREFIX ex: <http://example/> SELECT ?o { <s> ex:p ?o }";
                await observeQueryPromise(store.engine.callbacksBackend, query, listener);

                await store.promises.execute("INSERT DATA { <http://a/dir/s> <http://example/p> <http://o1> }");
                const values = objectValues(listener);

                expect(values).toEqual([[], ["http://o1"]]);
            });
        });
    });

    describe("#stopObservingNode()", () => {
        describe("via a query", () => {
            it("... should keep notifying the other nodes", async () => {
                const store = await Store.promises.create();
                const backend = store.engine.callbacksBackend;
                const listenerA = jasmine.createSpy("listenerA");
                const listenerB = jasmine.createSpy("listenerB");
                await observeNodePromise(backend, "http://a", listenerA);
                await observeNodePromise(backend, "http://b", listenerB);

                backend.stopObservingNode(listenerA);

                await store.promises.execute(INSERT_AB);
                const nodeB = listenerB.calls.mostRecent().args[0].toArray();

                // each listener first received its node when it was registered
                expect(listenerA).toHaveBeenCalledTimes(1);
                expect(listenerB).toHaveBeenCalledTimes(2);
                expect(nodeB.length).toBe(1);
            });

            it("... should remove a listener of several nodes from all of them", async () => {
                const store = await Store.promises.create();
                const backend = store.engine.callbacksBackend;
                const listener = jasmine.createSpy("listener");
                await observeNodePromise(backend, "http://a", listener);
                await observeNodePromise(backend, "http://b", listener);

                backend.stopObservingNode(listener);

                await store.promises.execute(INSERT_AB);

                // only the two calls with the nodes when they were registered
                expect(listener).toHaveBeenCalledTimes(2);
            });
        });
    });

    describe("#stopObservingQuery()", () => {
        describe("via a query", () => {
            it("... should keep notifying the other queries", async () => {
                const store = await Store.promises.create();
                const backend = store.engine.callbacksBackend;
                const listenerA = jasmine.createSpy("listenerA");
                const listenerB = jasmine.createSpy("listenerB");
                await observeQueryPromise(backend, QUERY_A, listenerA);
                await observeQueryPromise(backend, QUERY_B, listenerB);

                backend.stopObservingQuery(QUERY_A);

                await store.promises.execute(INSERT_AB);
                const valuesA = objectValues(listenerA);
                const valuesB = objectValues(listenerB);

                expect(valuesA).toEqual([[]]);
                expect(valuesB).toEqual([[], ["http://o2"]]);
            });

            it("... should stop every observation of a query observed more than once", async () => {
                const store = await Store.promises.create();
                const backend = store.engine.callbacksBackend;
                const first = jasmine.createSpy("first listener");
                const second = jasmine.createSpy("second listener");
                await observeQueryPromise(backend, QUERY_A, first);
                await observeQueryPromise(backend, QUERY_A, second);

                backend.stopObservingQuery(QUERY_A);

                await store.promises.execute(INSERT_AB);

                // only the calls with the initial result
                expect(first).toHaveBeenCalledTimes(1);
                expect(second).toHaveBeenCalledTimes(1);
            });
        });
    });

    describe("#unsubscribe()", () => {
        // through the store, which subscribes an adapter per call: unsubscribing removes exactly the listener passed
        // in, told apart by identity, not by its source text
        describe("via a query", () => {
            it("... should remove only the given listener when listeners share their source text", async () => {
                const store = await Store.promises.create();
                // spies are closures with the same source text
                const listenerA = jasmine.createSpy("listenerA");
                const listenerB = jasmine.createSpy("listenerB");
                await subscribePromise(store, "http://a", listenerA);
                await subscribePromise(store, "http://b", listenerB);

                store.unsubscribe(listenerA);

                await store.promises.execute(INSERT_AB);

                expect(listenerA).not.toHaveBeenCalled();
                expect(listenerB).toHaveBeenCalledOnceWith("added", [jasmine.any(Object)]);
            });

            it("... should remove a listener of several patterns from all of them", async () => {
                const store = await Store.promises.create();
                const listener = jasmine.createSpy("listener");
                await subscribePromise(store, "http://a", listener);
                await subscribePromise(store, "http://b", listener);

                store.unsubscribe(listener);

                await store.promises.execute(INSERT_AB);

                expect(listener).not.toHaveBeenCalled();
            });
        });
    });
});
