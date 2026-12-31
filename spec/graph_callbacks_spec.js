const Callbacks = require("../src/graph_callbacks");
const Utils = require("../src/utils");

const { createEngine, engineWith, queryResults } = require("./helpers/engine_helper");
const { blankOids, lexiconTermCount, resolveUri } = require("./helpers/lexicon_helper");
const { moduleNames } = require("./helpers/module_helper");
const { rejection, settle } = require("./helpers/promises_helper");
const { iri, literal, NS, quad, unknownTerm, variable } = require("./helpers/term_helper");
const { synchronously, uncaughtExceptions } = require("./helpers/utils_helper");

// the queries the specs observe, the objects of :a :p and of :b :p; with full IRIs, as observeQuery gets the query as
// it is written
const OBSERVED_A = "SELECT ?o { <http://example/a> <http://example/p> ?o }";
const OBSERVED_B = "SELECT ?o { <http://example/b> <http://example/p> ?o }";

// the component order of SPOG, and a quad with made-up OIDs, for the specs of _searchCallbacksInIndex and
// _searchQueriesInIndex
const SPOG_ORDER = ["subject", "predicate", "object", "graph"];
const SEARCHED_QUAD = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + "o"));
const SEARCHED_OIDS = { subject: 5, predicate: 6, object: 7, graph: 0 };

// the update the via-a-query specs run to change the observed nodes, queries and patterns
const INSERT_AB = "INSERT DATA { :a :p :o1 . :b :p :o2 }";

// a quad :a :p :o (or another object) of the default graph with its OIDs, as an update passes it on to
// nextGraphModification; the engine must hold its terms
const quadPair = async (engine, object = "o") => {
    const oid = (uri) => resolveUri(engine.lexicon, uri);
    return [
        quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + object)),
        {
            subject: await oid(NS.ex + "a"),
            predicate: await oid(NS.ex + "p"),
            object: await oid(NS.ex + object),
            graph: await oid(engine.lexicon.defaultGraphUri),
        },
    ];
};

// lets the next query the engine runs fail with error, as a query that fails at run time would: every query that
// parses and passes the checks of the AQT runs without an error
const failNextRun = (engine, error) => {
    const spy = spyOn(engine, "execute").and.callFake((query, callback) => {
        spy.and.callThrough();
        callback(error);
    });
};

// the ?o values of each result a query listener received, in the order of its calls
const objectValues = (listener) =>
    listener.calls.allArgs().map(([results]) => results.map((solution) => solution.o.value));

// the objects of the triples in the node a node listener received last, sorted
const nodeObjects = (listener) =>
    listener.calls
        .mostRecent()
        .args[0].toArray()
        .map((triple) => triple.object.valueOf())
        .sort();

// the callback methods as promises: observeNodePromise resolves with what the backend calls back once the listener
// has received the node, observeQueryPromise once the listener has received the query's first result;
// subscribePromise subscribes through the backend
const dispatchQueriesPromise = (backend) =>
    new Promise((resolve) => {
        backend.dispatchQueries(resolve);
    });
const endGraphModificationPromise = (backend) =>
    new Promise((resolve) => {
        backend.endGraphModification(resolve);
    });
const observeNodePromise = (backend, ...args) =>
    new Promise((resolve) => {
        backend.observeNode(...args, resolve);
    });
const observeQueryPromise = (backend, query, listener) =>
    new Promise((resolve, reject) => {
        backend.observeQuery(query, listener, settle(resolve, reject));
    });
const releasePendingTermsPromise = (backend) =>
    new Promise((resolve) => {
        backend.releasePendingTerms(resolve);
    });
const subscribePromise = (backend, s, p, o, g, listener) =>
    new Promise((resolve) => {
        backend.subscribe(s, p, o, g, listener, resolve);
    });
const registerQueryPatternsPromise = (backend, id, quads) =>
    new Promise((resolve) => {
        backend._registerQueryPatterns(id, quads, resolve);
    });

describe("CallbacksBackend", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(Callbacks);

        expect(names).toEqual({
            exported: ["added", "ANYTHING", "CallbacksBackend", "deleted", "eventsFlushed", "NAMED_GRAPHS"],
            CallbacksBackend: {
                statics: ["added", "deleted", "eventsFlushed"],
                methods: [
                    "cancelGraphModification",
                    "dispatchNotifications",
                    "dispatchQueries",
                    "endGraphModification",
                    "nextGraphModification",
                    "observeNode",
                    "observeQuery",
                    "releasePendingTerms",
                    "sendEmptyNotification",
                    "sendNotification",
                    "startGraphModification",
                    "stopObservingNode",
                    "stopObservingQuery",
                    "subscribe",
                    "subscribeEmpty",
                    "unsubscribe",
                    "unsubscribeEmpty",
                    "_addToIndex",
                    "_indexForPattern",
                    "_namedGraphPatterns",
                    "_observedPatterns",
                    "_registerQueryPatterns",
                    "_searchCallbacksInIndex",
                    "_searchQueriesInIndex",
                    "_tokenizeComponents",
                    "_unregisterQuery",
                ],
            },
        });
    });

    describe("#cancelGraphModification()", () => {
        it("... should drop the changes collected since the start", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, null, null, null, null, listener);
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.nextGraphModification("added", pair);

            backend.cancelGraphModification();

            await endGraphModificationPromise(backend);

            expect(listener).not.toHaveBeenCalled();
        });
    });

    describe("#dispatchNotifications()", () => {
        it("... should pass each listener the event with its quads", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const first = jasmine.createSpy("first listener");
            const second = jasmine.createSpy("second listener");
            backend.callbacksMap = { 1: first, 2: second };
            const changed1 = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + "o1"));
            const changed2 = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + "o2"));

            backend.dispatchNotifications("deleted", { 1: [changed1, changed2], 2: [changed2] });

            expect(first).toHaveBeenCalledOnceWith("deleted", [changed1, changed2]);
            expect(second).toHaveBeenCalledOnceWith("deleted", [changed2]);
        });

        it("... should pass on the event to the other listeners when one throws, and throw its exception asynchronously", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const error = new Error("thrown by the listener");
            const throwing = jasmine.createSpy("throwing listener").and.throwError(error);
            const listener = jasmine.createSpy("listener");
            backend.callbacksMap = { 1: throwing, 2: listener };
            const changed = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + "o"));

            const uncaught = await uncaughtExceptions(() =>
                backend.dispatchNotifications("added", { 1: [changed], 2: [changed] }),
            );

            expect(throwing).toHaveBeenCalledOnceWith("added", [changed]);
            expect(listener).toHaveBeenCalledOnceWith("added", [changed]);
            expect(uncaught).toEqual([error]);
        });

        describe("via a query", () => {
            it("... should skip the other subscriptions of a listener that unsubscribes while the events are dispatched", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listener = jasmine.createSpy("listener").and.callFake(() => backend.unsubscribe(listener));
                await subscribePromise(backend, NS.ex + "a", null, null, null, listener);
                await subscribePromise(backend, null, NS.ex + "p", null, null, listener);

                const uncaught = await uncaughtExceptions(() => queryResults(engine, "INSERT DATA { :a :p :o }"));

                expect(listener).toHaveBeenCalledTimes(1);
                expect(uncaught).toEqual([]);
            });
        });
    });

    describe("#dispatchQueries()", () => {
        it("... should run each matched query and pass its result to the listener", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await observeQueryPromise(backend, OBSERVED_A, listener);
            listener.calls.reset();
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.sendNotification("added", [pair]);

            await dispatchQueriesPromise(backend);
            const values = objectValues(listener);

            expect(values).toEqual([[NS.ex + "o"]]);
        });

        it("... should run the other queries when one fails, and throw its error asynchronously", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const error = new Error("failed run");
            const failing = jasmine.createSpy("failing listener");
            const listener = jasmine.createSpy("listener");
            await observeQueryPromise(backend, OBSERVED_A, failing);
            await observeQueryPromise(backend, "SELECT ?s { ?s <http://example/p> <http://example/o> }", listener);
            failing.calls.reset();
            listener.calls.reset();
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.sendNotification("added", [pair]);
            failNextRun(engine, error);

            const uncaught = await uncaughtExceptions(() => dispatchQueriesPromise(backend));

            expect(failing).not.toHaveBeenCalled();
            expect(listener).toHaveBeenCalledTimes(1);
            expect(uncaught).toEqual([error]);
        });

        it("... should run the other queries when a listener throws, and throw its exception asynchronously", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const error = new Error("thrown by the listener");
            const throwing = jasmine.createSpy("throwing listener");
            const listener = jasmine.createSpy("listener");
            await observeQueryPromise(backend, OBSERVED_A, throwing);
            await observeQueryPromise(backend, "SELECT ?s { ?s <http://example/p> <http://example/o> }", listener);
            throwing.and.throwError(error);
            listener.calls.reset();
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.sendNotification("added", [pair]);

            const uncaught = await uncaughtExceptions(() => dispatchQueriesPromise(backend));

            expect(throwing).toHaveBeenCalledTimes(2);
            expect(listener).toHaveBeenCalledTimes(1);
            expect(uncaught).toEqual([error]);
        });

        it("... should skip a query stopped by the listener of an earlier one", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const otherQuery = "SELECT ?s { ?s <http://example/p> <http://example/o> }";
            const stopping = jasmine.createSpy("stopping listener");
            const stopped = jasmine.createSpy("stopped listener");
            await observeQueryPromise(backend, OBSERVED_A, stopping);
            await observeQueryPromise(backend, otherQuery, stopped);
            stopping.and.callFake(() => backend.stopObservingQuery(otherQuery));
            stopped.calls.reset();
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.sendNotification("added", [pair]);

            const uncaught = await uncaughtExceptions(() => dispatchQueriesPromise(backend));

            expect(stopping).toHaveBeenCalledTimes(2);
            expect(stopped).not.toHaveBeenCalled();
            expect(uncaught).toEqual([]);
        });
    });

    describe("#endGraphModification()", () => {
        it("... should only call back true without a modification in progress", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            backend.subscribeEmpty("eventsFlushed", listener);

            const result = await endGraphModificationPromise(backend);

            expect(result).toBe(true);
            expect(listener).not.toHaveBeenCalled();
        });

        it("... should announce the deleted quads, the added ones, eventsFlushed and the matched queries", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            // one spy for all listeners, so that it records their order
            const log = jasmine.createSpy("log");
            await subscribePromise(backend, null, null, null, null, (event) => log(event));
            backend.subscribeEmpty("eventsFlushed", (event) => log(event));
            await observeQueryPromise(backend, OBSERVED_A, () => log("query"));
            log.calls.reset();
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.nextGraphModification("added", pair);
            backend.nextGraphModification("deleted", pair);

            const result = await endGraphModificationPromise(backend);
            const calls = log.calls.allArgs();

            expect(result).toBe(true);
            expect(calls).toEqual([["deleted"], ["added"], ["eventsFlushed"], ["query"]]);
        });

        it("... should announce the changes once", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, null, null, null, null, listener);
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.nextGraphModification("added", pair);

            await endGraphModificationPromise(backend);
            await endGraphModificationPromise(backend);

            expect(listener).toHaveBeenCalledOnceWith("added", [pair[0]]);
        });
    });

    describe("#nextGraphModification()", () => {
        it("... should collect the quad with its OIDs under its event", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const pair = await quadPair(engine);
            backend.startGraphModification();

            backend.nextGraphModification("deleted", pair);

            expect(backend.updateInProgress).toEqual({ added: [], deleted: [pair] });
        });

        // object: of the quad :a :p object; collected: the object collected, as the lexicon gives it back
        describe("... should collect a literal of the quad as the lexicon gives it back", () => {
            [
                {
                    name: "for xsd:string, without it",
                    object: literal("x", NS.xsd + "string"),
                    collected: literal("x"),
                },
                {
                    name: "for a language tag, in lower case",
                    object: literal("x", null, "EN"),
                    collected: literal("x", null, "en"),
                },
                { name: "for a literal in that form", object: literal("x"), collected: literal("x") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine()).callbacksBackend;
                    const collectedQuad = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), testCase.object);
                    backend.startGraphModification();

                    backend.nextGraphModification("added", [collectedQuad, SEARCHED_OIDS]);

                    const [collected] = backend.updateInProgress.added;

                    expect(collected).toEqual([
                        quad(iri(NS.ex + "a"), iri(NS.ex + "p"), testCase.collected),
                        SEARCHED_OIDS,
                    ]);
                });
            });
        });

        describe("via a query", () => {
            it("... should notify a subscriber of an inserted xsd:string literal as a simple literal", async () => {
                const engine = await createEngine();
                const listener = jasmine.createSpy("listener");
                await subscribePromise(engine.callbacksBackend, NS.ex + "a", null, null, null, listener);

                await queryResults(engine, 'INSERT DATA { :a :p "x"^^xsd:string }');

                const [event, quads] = listener.calls.mostRecent().args;

                expect(event).toBe("added");
                expect(quads.map((notified) => notified.object)).toEqual([literal("x")]);
            });
        });
    });

    describe("#observeNode()", () => {
        // args: the arguments before the listener
        describe("... should pass the listener the node with its triples in the graph, then call back null", () => {
            [
                { name: "for the default graph", args: [NS.ex + "a"], objects: [NS.ex + "o1"] },
                { name: "for a named graph", args: [NS.ex + "a", NS.ex + "g"], objects: [NS.ex + "o2"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :o1 . GRAPH :g { :a :p :o2 }");
                    const listener = jasmine.createSpy("listener");

                    const result = await observeNodePromise(engine.callbacksBackend, ...testCase.args, listener);
                    const objects = nodeObjects(listener);

                    expect(result).toBe(null);
                    expect(listener).toHaveBeenCalledTimes(1);
                    expect(objects).toEqual(testCase.objects);
                });
            });
        });

        it("... should pass on the node of a graph whose name a query can't hold", async () => {
            const engine = await createEngine();
            const listener = jasmine.createSpy("listener");
            const triple = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), iri(NS.ex + "o1"), iri(NS.ex + "g>h"));
            await new Promise((resolve) => {
                engine.batchLoad([triple], resolve);
            });

            const result = await observeNodePromise(engine.callbacksBackend, NS.ex + "a", NS.ex + "g>h", listener);
            const objects = nodeObjects(listener);

            expect(result).toBe(null);
            expect(objects).toEqual([NS.ex + "o1"]);
        });

        it("... should call back the error and register nothing when the node's query fails", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            const error = new Error("failed");
            spyOn(engine, "tripleGraph").and.callFake((subject, graph, callback) => callback(error));

            const result = await observeNodePromise(backend, NS.ex + "a", listener);

            expect(result).toBe(error);
            expect(listener).not.toHaveBeenCalled();
            expect(backend.observersMap.size).toBe(0);
        });

        it("... should call back a TypeError and register nothing for a blank node", async () => {
            const engine = await engineWith("_:b :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");

            const result = await observeNodePromise(backend, "_:b", listener);

            expect(result).toEqual(jasmine.any(TypeError));
            expect(listener).not.toHaveBeenCalled();
            expect(backend.observersMap.size).toBe(0);
            expect(backend.callbacksMap).toEqual({});
        });

        it("... should throw the error of the node's query asynchronously without a done callback and register nothing", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            const error = new Error("failed");
            spyOn(engine, "tripleGraph").and.callFake((subject, graph, callback) => callback(error));

            const uncaught = await uncaughtExceptions(() => backend.observeNode(NS.ex + "a", listener));

            expect(uncaught).toEqual([error]);
            expect(listener).not.toHaveBeenCalled();
            expect(backend.observersMap.size).toBe(0);
        });

        it("... should throw a TypeError for a blank node asynchronously without a done callback and register nothing", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");

            const uncaught = await uncaughtExceptions(() => backend.observeNode("_:b", listener));

            expect(uncaught).toEqual([jasmine.any(TypeError)]);
            expect(listener).not.toHaveBeenCalled();
            expect(backend.observersMap.size).toBe(0);
        });

        it("... should leave out a quad with a term it can't build and add the others", async () => {
            const engine = await engineWith(":a :p :o1 . :b :p :o2");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await observeNodePromise(backend, NS.ex + "a", listener);
            const [, oids] = await quadPair(engine, "o1");
            const added = await quadPair(engine, "o2");
            backend.startGraphModification();
            backend.nextGraphModification("added", [quad(unknownTerm(), iri(NS.ex + "p"), iri(NS.ex + "o1")), oids]);
            backend.nextGraphModification("added", added);

            await endGraphModificationPromise(backend);
            const objects = nodeObjects(listener);

            expect(listener).toHaveBeenCalledTimes(2);
            expect(objects).toEqual([NS.ex + "o1", NS.ex + "o2"]);
        });

        describe("via a query", () => {
            // update: an INSERT DATA of :a :p :o2 with IRIs of its own prologue
            describe("... should add the triple of an update with the IRIs resolved", () => {
                [
                    {
                        name: "for a prefixed name",
                        update: "PREFIX ex: <http://example/> INSERT DATA { ex:a ex:p ex:o2 }",
                    },
                    { name: "for a relative IRI", update: "BASE <http://example/> INSERT DATA { <a> <p> <o2> }" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :o1");
                        const listener = jasmine.createSpy("listener");
                        await observeNodePromise(engine.callbacksBackend, NS.ex + "a", listener);

                        await queryResults(engine, testCase.update);
                        const triples = listener.calls
                            .mostRecent()
                            .args[0].toArray()
                            .map((triple) => triple.toString().trim());

                        expect(triples).toEqual([
                            "<http://example/a> <http://example/p> <http://example/o1> .",
                            "<http://example/a> <http://example/p> <http://example/o2> .",
                        ]);
                    });
                });
            });

            it("... should update the node and pass it on after each update that changes it", async () => {
                const engine = await engineWith(":a :p :o1");
                const listener = jasmine.createSpy("listener");
                await observeNodePromise(engine.callbacksBackend, NS.ex + "a", listener);

                await queryResults(engine, "INSERT DATA { :a :p :o2 }");
                const inserted = nodeObjects(listener);

                expect(listener).toHaveBeenCalledTimes(2);
                expect(inserted).toEqual([NS.ex + "o1", NS.ex + "o2"]);

                await queryResults(engine, "DELETE DATA { :a :p :o1 }");
                const deleted = nodeObjects(listener);

                expect(listener).toHaveBeenCalledTimes(3);
                expect(deleted).toEqual([NS.ex + "o2"]);
            });

            // data: the literals of :a :p; deleted: the literal DELETE DATA removes; objects: the literals left
            describe("... should drop only the deleted literal from the node", () => {
                [
                    { name: "for a language tag", data: '"x"@en, "x"@de', deleted: '"x"@de', objects: ['"x"@en'] },
                    {
                        name: "for a datatype",
                        data: '"1"^^xsd:integer, "1"',
                        deleted: '"1"^^<http://www.w3.org/2001/XMLSchema#integer>',
                        objects: ['"1"'],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p " + testCase.data);
                        const listener = jasmine.createSpy("listener");
                        await observeNodePromise(engine.callbacksBackend, NS.ex + "a", listener);

                        await queryResults(engine, `DELETE DATA { :a :p ${testCase.deleted} }`);
                        const objects = listener.calls
                            .mostRecent()
                            .args[0].toArray()
                            .map((triple) => triple.object.toString());

                        expect(objects).toEqual(testCase.objects);
                    });
                });
            });

            it("... should not pass on the node after an update that leaves it unchanged", async () => {
                const engine = await engineWith(":a :p :o1");
                const listener = jasmine.createSpy("listener");
                await observeNodePromise(engine.callbacksBackend, NS.ex + "a", listener);
                await queryResults(engine, "INSERT DATA { :a :p :o2 }");

                await queryResults(engine, "INSERT DATA { :b :p :o }");

                // with the node when it was registered and after the first update
                expect(listener).toHaveBeenCalledTimes(2);
            });

            it("... should go on passing on the node when the listener throws, and throw its exceptions asynchronously", async () => {
                const engine = await engineWith(":a :p :o1");
                const error = new Error("thrown by the listener");
                const listener = jasmine.createSpy("listener").and.throwError(error);
                const ready = jasmine.createSpy("ready");

                const registered = await uncaughtExceptions(() =>
                    engine.callbacksBackend.observeNode(NS.ex + "a", listener, ready),
                );

                expect(ready).toHaveBeenCalledOnceWith(null);
                expect(registered).toEqual([error]);

                const updated = await uncaughtExceptions(() => queryResults(engine, "INSERT DATA { :a :p :o2 }"));

                expect(updated).toEqual([error]);
                expect(listener).toHaveBeenCalledTimes(2);
            });
        });
    });

    describe("#observeQuery()", () => {
        it("... should register the query and pass its first result to the listener", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");

            await observeQueryPromise(backend, OBSERVED_A, listener);
            const values = objectValues(listener);

            expect(values).toEqual([[NS.ex + "o"]]);
            expect(backend.queriesList).toEqual([0]);
        });

        it("... should decode the escapes of the query", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            // OBSERVED_A with \u and \U escapes
            const query = "SELECT ?o { <http://example/\\u0061> <http://example/\\U00000070> ?o }";

            await observeQueryPromise(backend, query, listener);
            const values = objectValues(listener);

            expect(values).toEqual([[NS.ex + "o"]]);
        });

        it("... should pass a computed xsd:string to the listener as a simple literal", async () => {
            const engine = await createEngine();
            const listener = jasmine.createSpy("listener");
            const query = `SELECT ?v { BIND("x"^^<${NS.xsd}string> AS ?v) }`;

            await observeQueryPromise(engine.callbacksBackend, query, listener);

            expect(listener).toHaveBeenCalledOnceWith([{ v: literal("x") }]);
        });

        it("... should register no blank node for the blank nodes of its patterns", async () => {
            const engine = await createEngine();
            const query = "SELECT ?o { _:x <http://example/p> [ <http://example/q> ?o ] }";

            await observeQueryPromise(engine.callbacksBackend, query, () => {});
            const blanks = await blankOids(engine.lexicon);

            expect(blanks).toEqual([]);
        });

        it("... should call the ready callback after the initial result", async () => {
            // more solutions than the iteration helpers handle without yielding
            const objects = Array.from({ length: 300 }, (_, i) => ":o" + i).join(" , ");
            const engine = await engineWith(":a :p " + objects);
            const listener = jasmine.createSpy("listener");

            await observeQueryPromise(engine.callbacksBackend, OBSERVED_A, listener);
            const sizes = listener.calls.allArgs().map(([results]) => results.length);

            expect(sizes).toEqual([300]);
        });

        it("... should call the ready callback when the listener throws on the initial result, and throw the exception asynchronously", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const error = new Error("thrown by the listener");
            const listener = jasmine.createSpy("listener").and.throwError(error);
            const ready = jasmine.createSpy("ready");

            const uncaught = await uncaughtExceptions(() =>
                synchronously(() => backend.observeQuery(OBSERVED_A, listener, ready)),
            );

            expect(ready).toHaveBeenCalledOnceWith(null);
            expect(uncaught).toEqual([error]);
        });

        it("... should pass the error of the initial query to the ready callback and register nothing", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            const error = new Error("failed run");
            failNextRun(engine, error);

            const err = await rejection(observeQueryPromise(backend, OBSERVED_A, listener));

            expect(err).toBe(error);
            expect(listener).not.toHaveBeenCalled();
            expect(backend.queriesList).toEqual([]);

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);

            await queryResults(engine, INSERT_AB);

            expect(listener).not.toHaveBeenCalled();
        });

        it("... should throw the error of the initial query asynchronously without a ready callback and register nothing", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            const error = new Error("failed run");
            failNextRun(engine, error);

            const uncaught = await uncaughtExceptions(() =>
                synchronously(() => backend.observeQuery(OBSERVED_A, listener)),
            );

            expect(uncaught).toEqual([error]);
            expect(listener).not.toHaveBeenCalled();
            expect(backend.queriesList).toEqual([]);
        });

        it("... should keep the other observations of a query whose initial run fails", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const observing = jasmine.createSpy("observing listener");
            const failing = jasmine.createSpy("failing listener");
            await observeQueryPromise(backend, OBSERVED_A, observing);
            failNextRun(engine, new Error("failed run"));
            await rejection(observeQueryPromise(backend, OBSERVED_A, failing));

            await queryResults(engine, INSERT_AB);
            const values = objectValues(observing);

            expect(values).toEqual([[], [NS.ex + "o1"]]);
            expect(failing).not.toHaveBeenCalled();
            expect(backend.queriesList).toEqual([0]);
        });

        it("... should observe a query again after its initial run failed", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const failing = jasmine.createSpy("failing listener");
            const listener = jasmine.createSpy("listener");
            failNextRun(engine, new Error("failed run"));
            await rejection(observeQueryPromise(backend, OBSERVED_A, failing));
            await observeQueryPromise(backend, OBSERVED_A, listener);

            await queryResults(engine, INSERT_AB);
            const values = objectValues(listener);

            expect(values).toEqual([[], [NS.ex + "o1"]]);
            expect(failing).not.toHaveBeenCalled();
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
                    name: "for an undeclared prefix",
                    query: "SELECT ?o { ex:a ex:p ?o }",
                    errorName: "SyntaxError",
                },
                {
                    name: "for a BIND to a variable in scope in the pattern of an EXISTS",
                    query: "SELECT ?o { ?s ?p ?o FILTER EXISTS { ?s ?p ?x BIND(1 AS ?x) } }",
                    errorName: "SparqlParserError",
                },
                {
                    name: "for a SELECT that can't be grouped",
                    query: "SELECT ?o { ?s ?p ?o } GROUP BY ?s",
                    errorName: "SparqlParserError",
                },
                {
                    name: "for an unsupported feature",
                    query: "SELECT ?o { ?s ?p ?o SERVICE <http://example/s> { ?s ?p ?o } }",
                    errorName: "NonSupportedSparqlFeatureError",
                },
                {
                    name: "for DESCRIBE",
                    query: "DESCRIBE <http://example/a>",
                    errorName: "NonSupportedSparqlFeatureError",
                },
                {
                    name: "for a CONSTRUCT that can't be grouped",
                    query: "CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o } GROUP BY ?s",
                    errorName: "SparqlParserError",
                },
                {
                    name: "for an unregistered custom function",
                    query: "SELECT ?o { ?s ?p ?o FILTER(custom:missing(?o)) }",
                    errorName: "NonSupportedSparqlFeatureError",
                },
                {
                    name: "for an update",
                    query: "INSERT DATA { <http://example/a> <http://example/p> <http://example/o3> }",
                    errorName: "Error",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const backend = engine.callbacksBackend;
                    const listener = jasmine.createSpy("listener");

                    const err = await rejection(observeQueryPromise(backend, testCase.query, listener));

                    expect(err).toEqual(jasmine.any(Error));
                    expect(err && err.name).toBe(testCase.errorName);

                    await queryResults(engine, INSERT_AB);

                    expect(listener).not.toHaveBeenCalled();
                    expect(backend.queriesList).toEqual([]);
                });
            });
        });

        it("... should throw the error without a ready callback and register nothing", async () => {
            const backend = (await createEngine()).callbacksBackend;

            const observe = () => backend.observeQuery("SELECT ?o { ?s ?p ?o", () => {});

            expect(observe).toThrowMatching((e) => e.name === "SyntaxError");
            expect(backend.queriesList).toEqual([]);
        });

        describe("while its patterns are registered", () => {
            // every step of the iteration helpers waits for the next tick, so that stopObservingQuery runs before the
            // patterns are registered
            beforeEach(() => {
                Utils.yieldFrequency(1);
            });

            afterEach(() => {
                Utils.yieldFrequency(100);
            });

            it("... should release the terms of a query stopped meanwhile with the next release", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const registered = observeQueryPromise(backend, OBSERVED_A, () => {});
                backend.stopObservingQuery(OBSERVED_A);
                await registered;

                await releasePendingTermsPromise(backend);
                const count = await lexiconTermCount(engine.lexicon);

                expect(count).toBe(0);
            });

            it("... should pass the error of the initial query of a query stopped meanwhile to the ready callback", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const error = new Error("failed run");
                failNextRun(engine, error);
                const registered = observeQueryPromise(backend, OBSERVED_A, () => {});
                backend.stopObservingQuery(OBSERVED_A);

                const err = await rejection(registered);

                expect(err).toBe(error);
                expect(backend.queriesList).toEqual([]);
            });
        });

        describe("via a query", () => {
            it("... should notify a query with PREFIX and BASE declarations", async () => {
                const engine = await createEngine();
                const listener = jasmine.createSpy("listener");
                const query = "BASE <http://example/dir/> PREFIX ex: <http://example/> SELECT ?o { <s> ex:p ?o }";
                await observeQueryPromise(engine.callbacksBackend, query, listener);

                await queryResults(engine, "INSERT DATA { <http://example/dir/s> :p :o1 }");
                const values = objectValues(listener);

                expect(values).toEqual([[], [NS.ex + "o1"]]);
            });

            // the new triple is not about :a, only its predicate matches
            it("... should notify a query of a change to the predicate of its property path", async () => {
                const engine = await engineWith(":a :p :b");
                const listener = jasmine.createSpy("listener");
                const query = "SELECT ?o { <http://example/a> <http://example/p>+ ?o } ORDER BY ?o";
                await observeQueryPromise(engine.callbacksBackend, query, listener);

                await queryResults(engine, "INSERT DATA { :b :p :c }");
                const values = objectValues(listener);

                expect(values).toEqual([[NS.ex + "b"], [NS.ex + "b", NS.ex + "c"]]);
            });

            it("... should pass an observed ASK query its boolean result and notify it of a change", async () => {
                const engine = await createEngine();
                const listener = jasmine.createSpy("listener");
                const query = "ASK { <http://example/a> <http://example/p> <http://example/o1> }";
                await observeQueryPromise(engine.callbacksBackend, query, listener);

                await queryResults(engine, INSERT_AB);
                const results = listener.calls.allArgs();

                expect(results).toEqual([[false], [true]]);
            });

            it("... should pass every variable in scope of SELECT * to the listener, null where a solution doesn't bind it", async () => {
                const engine = await engineWith(":a :p :o1");
                const listener = jasmine.createSpy("listener");
                const query =
                    "SELECT * { { <http://example/a> <http://example/p> ?o } UNION { <http://example/b> <http://example/p> ?x } }";
                await observeQueryPromise(engine.callbacksBackend, query, listener);

                await queryResults(engine, INSERT_AB);
                const results = listener.calls.allArgs();

                expect(results).toEqual([
                    [[{ o: iri(NS.ex + "o1"), x: null }]],
                    [
                        [
                            { o: iri(NS.ex + "o1"), x: null },
                            { o: null, x: iri(NS.ex + "o2") },
                        ],
                    ],
                ]);
            });

            // options: of createEngine; update: the change after the query's first result
            describe("... should notify the query of a change it matches", () => {
                [
                    {
                        name: "for a pattern without variables",
                        options: {},
                        query: "SELECT * { <http://example/a> <http://example/p> <http://example/o1> }",
                        update: INSERT_AB,
                    },
                    {
                        name: "for a pattern with a blank node, like a variable",
                        options: {},
                        query: "SELECT ?o { _:x <http://example/p> ?o }",
                        update: INSERT_AB,
                    },
                    {
                        name: "for a blank node property list",
                        options: {},
                        query: "SELECT ?o { <http://example/s> <http://example/p> [ <http://example/q> ?o ] }",
                        update: "INSERT DATA { :s :p [ :q :o1 ] }",
                    },
                    {
                        name: "for a collection",
                        options: {},
                        query: "SELECT ?o { <http://example/s> <http://example/p> ( ?o ) }",
                        update: "INSERT DATA { :s :p ( :o1 ) }",
                    },
                    {
                        name: "for a GRAPH pattern, of a change in its graph",
                        options: {},
                        query: "SELECT ?o { GRAPH <http://example/g> { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for GRAPH ?g, of a change in a graph created after the query was observed",
                        options: {},
                        query: "SELECT ?o { GRAPH ?g { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for GRAPH ?g with FROM NAMED, of a change in its graph created after the query was observed",
                        options: {},
                        query: "SELECT ?o FROM NAMED <http://example/g> { GRAPH ?g { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for a query without a dataset and a union default graph, of a change in a named graph",
                        options: { unionDefaultGraph: true },
                        query: OBSERVED_A,
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for a query with FROM, of a change in its graph",
                        options: {},
                        query: "SELECT ?o FROM <http://example/g> { <http://example/a> <http://example/p> ?o }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for a query with two FROM, of a change in the second graph",
                        options: {},
                        query: "SELECT ?o FROM <http://example/g> FROM <http://example/h> { <http://example/a> <http://example/p> ?o }",
                        update: "INSERT DATA { GRAPH :h { :a :p :o1 } }",
                    },
                    {
                        name: "for a query with FROM and a union default graph, of a change in its graph",
                        options: { unionDefaultGraph: true },
                        query: "SELECT ?o FROM <http://example/g> { <http://example/a> <http://example/p> ?o }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for the pattern of a FILTER NOT EXISTS",
                        options: {},
                        query: "SELECT ?o { <http://example/a> <http://example/p> ?o FILTER NOT EXISTS { <http://example/a> <http://example/q> ?x } }",
                        update: "INSERT DATA { :a :q :x }",
                    },
                    {
                        name: "for the pattern of an EXISTS in the pattern of an EXISTS",
                        options: {},
                        query: "SELECT ?o { <http://example/a> <http://example/p> ?o FILTER EXISTS { ?o <http://example/q> ?x FILTER NOT EXISTS { ?x <http://example/r> ?y } } }",
                        update: "INSERT DATA { :x :r :y }",
                    },
                    {
                        name: "for the pattern of an EXISTS inside GRAPH, of a change in its graph",
                        options: {},
                        query: "SELECT * { GRAPH <http://example/g> { FILTER EXISTS { <http://example/a> <http://example/p> ?o } } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for the pattern of an EXISTS in a BIND inside GRAPH, of a change in its graph",
                        options: {},
                        query: "SELECT * { GRAPH <http://example/g> { BIND(EXISTS { <http://example/a> <http://example/p> ?o } AS ?e) } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for the pattern of an EXISTS in a query with FROM, of a change in its graph",
                        options: {},
                        query: "SELECT * FROM <http://example/g> { FILTER NOT EXISTS { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine(testCase.options);
                        const listener = jasmine.createSpy("listener");
                        await observeQueryPromise(engine.callbacksBackend, testCase.query, listener);

                        await queryResults(engine, testCase.update);

                        expect(listener).toHaveBeenCalledTimes(2);
                    });
                });
            });

            // a change in a named graph; options: of createEngine
            describe("... should not notify a query of the default graph of a change in a named graph", () => {
                [
                    {
                        name: "for a query without a dataset",
                        options: {},
                        query: OBSERVED_A,
                    },
                    {
                        name: "for a query with FROM and a union default graph",
                        options: { unionDefaultGraph: true },
                        query: "SELECT ?o FROM <http://example/h> { <http://example/a> <http://example/p> ?o }",
                    },
                    {
                        name: "for a query with FROM NAMED and a union default graph",
                        options: { unionDefaultGraph: true },
                        query: "SELECT ?o FROM NAMED <http://example/g> { <http://example/a> <http://example/p> ?o }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine(testCase.options);
                        const listener = jasmine.createSpy("listener");
                        await observeQueryPromise(engine.callbacksBackend, testCase.query, listener);

                        await queryResults(engine, "INSERT DATA { GRAPH :g { :a :p :o1 } }");

                        expect(listener).toHaveBeenCalledTimes(1);
                    });
                });
            });

            // a change in the default graph; options: of createEngine
            describe("... should not notify a query with a dataset of a change in the default graph", () => {
                [
                    {
                        name: "for a query with FROM",
                        options: {},
                        query: "SELECT ?o FROM <http://example/g> { <http://example/a> <http://example/p> ?o }",
                    },
                    {
                        name: "for a query with FROM and a union default graph",
                        options: { unionDefaultGraph: true },
                        query: "SELECT ?o FROM <http://example/g> { <http://example/a> <http://example/p> ?o }",
                    },
                    {
                        name: "for a query with only FROM NAMED, whose default graph is empty",
                        options: {},
                        query: "SELECT ?o FROM NAMED <http://example/g> { <http://example/a> <http://example/p> ?o }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine(testCase.options);
                        const listener = jasmine.createSpy("listener");
                        await observeQueryPromise(engine.callbacksBackend, testCase.query, listener);

                        await queryResults(engine, INSERT_AB);

                        expect(listener).toHaveBeenCalledTimes(1);
                    });
                });
            });

            // update: a change outside the named graphs of the query's dataset
            describe("... should not notify a GRAPH pattern of a change outside the named graphs of the dataset", () => {
                [
                    {
                        name: "for GRAPH ?g without a dataset, of a change in the default graph",
                        query: "SELECT ?o { GRAPH ?g { <http://example/a> <http://example/p> ?o } }",
                        update: INSERT_AB,
                    },
                    {
                        name: "for GRAPH with the store's default graph IRI, of a change in the default graph",
                        query: "SELECT ?o { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { <http://example/a> <http://example/p> ?o } }",
                        update: INSERT_AB,
                    },
                    {
                        name: "for GRAPH ?g with FROM only, of a change in a named graph",
                        query: "SELECT ?o FROM <http://example/h> { GRAPH ?g { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for GRAPH ?g with FROM NAMED, of a change in another graph",
                        query: "SELECT ?o FROM NAMED <http://example/h> { GRAPH ?g { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                    {
                        name: "for GRAPH with an IRI outside FROM NAMED, of a change in its graph",
                        query: "SELECT ?o FROM NAMED <http://example/h> { GRAPH <http://example/g> { <http://example/a> <http://example/p> ?o } }",
                        update: "INSERT DATA { GRAPH :g { :a :p :o1 } }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        const listener = jasmine.createSpy("listener");
                        await observeQueryPromise(engine.callbacksBackend, testCase.query, listener);

                        await queryResults(engine, testCase.update);

                        expect(listener).toHaveBeenCalledTimes(1);
                    });
                });
            });
        });
    });

    describe("#releasePendingTerms()", () => {
        it("... should call back at once without terms to release", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const callback = jasmine.createSpy("callback");

            backend.releasePendingTerms(callback);

            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should release the terms of the stopped listeners", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, NS.ex + "a", NS.ex + "p", null, null, listener);
            backend.unsubscribe(listener);

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
            expect(backend.termsToRelease).toEqual([]);
        });
    });

    describe("#sendEmptyNotification()", () => {
        it("... should call each listener of the event with the event and the value", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const first = jasmine.createSpy("first listener");
            const second = jasmine.createSpy("second listener");
            const other = jasmine.createSpy("listener of another event");
            backend.subscribeEmpty("eventsFlushed", first);
            backend.subscribeEmpty("eventsFlushed", second);
            backend.subscribeEmpty("other", other);

            backend.sendEmptyNotification("eventsFlushed", "value");

            expect(first).toHaveBeenCalledOnceWith("eventsFlushed", "value");
            expect(second).toHaveBeenCalledOnceWith("eventsFlushed", "value");
            expect(other).not.toHaveBeenCalled();
        });

        it("... should do nothing for an event without listeners", async () => {
            const backend = (await createEngine()).callbacksBackend;

            const send = () => backend.sendEmptyNotification("eventsFlushed", null);

            expect(send).not.toThrow();
        });
    });

    describe("#sendNotification()", () => {
        it("... should notify the listeners whose pattern the quad matches", async () => {
            const engine = await engineWith(":a :p :o . :b :p :o");
            const backend = engine.callbacksBackend;
            const matching = jasmine.createSpy("matching listener");
            const other = jasmine.createSpy("other listener");
            await subscribePromise(backend, NS.ex + "a", null, null, null, matching);
            await subscribePromise(backend, NS.ex + "b", null, null, null, other);
            const pair = await quadPair(engine);

            backend.sendNotification("added", [pair]);

            expect(matching).toHaveBeenCalledOnceWith("added", [pair[0]]);
            expect(other).not.toHaveBeenCalled();
        });

        it("... should pass a listener the quads its pattern matches in one call", async () => {
            const engine = await engineWith(":a :p :o , :o2");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, null, NS.ex + "p", null, null, listener);
            const pair1 = await quadPair(engine);
            const pair2 = await quadPair(engine, "o2");

            backend.sendNotification("deleted", [pair1, pair2]);

            expect(listener).toHaveBeenCalledOnceWith("deleted", [pair1[0], pair2[0]]);
        });

        it("... should move the pending queries the quad matches to the matched ones", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});
            await observeQueryPromise(backend, "SELECT ?o { <http://example/b> ?p ?o }", () => {});
            const pair = await quadPair(engine);
            backend.startGraphModification();

            backend.sendNotification("added", [pair]);

            expect(backend.pendingQueries).toEqual([1]);
            expect(backend.matchedQueries).toEqual([0]);
        });
    });

    describe("#startGraphModification()", () => {
        it("... should start collecting changes and make every observed query pending", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.sendNotification("added", [pair]);

            backend.startGraphModification();

            expect(backend.updateInProgress).toEqual({ added: [], deleted: [] });
            expect(backend.pendingQueries).toEqual([0]);
            expect(backend.matchedQueries).toEqual([]);
        });

        it("... should keep the changes collected since an earlier start", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const pair = await quadPair(engine);
            backend.startGraphModification();
            backend.nextGraphModification("added", pair);

            backend.startGraphModification();

            expect(backend.updateInProgress).toEqual({ added: [pair], deleted: [] });
        });
    });

    describe("#stopObservingNode()", () => {
        it("... should remove every observer of the listener and give true", async () => {
            const engine = await engineWith(":a :p :o");
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await observeNodePromise(backend, NS.ex + "a", listener);
            await observeNodePromise(backend, NS.ex + "b", listener);

            const result = backend.stopObservingNode(listener);

            expect(result).toBe(true);
            expect(backend.observersMap.size).toBe(0);
            expect(backend.emptyNotificationsMap.eventsFlushed).toEqual([]);
            expect(backend.callbacksMap).toEqual({});
        });

        it("... should give false for a listener it doesn't know", async () => {
            const backend = (await createEngine()).callbacksBackend;

            const result = backend.stopObservingNode(() => {});

            expect(result).toBe(false);
        });

        describe("via a query", () => {
            it("... should keep notifying the other nodes", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listenerA = jasmine.createSpy("listenerA");
                const listenerB = jasmine.createSpy("listenerB");
                await observeNodePromise(backend, NS.ex + "a", listenerA);
                await observeNodePromise(backend, NS.ex + "b", listenerB);

                backend.stopObservingNode(listenerA);

                await queryResults(engine, INSERT_AB);
                const objectsB = nodeObjects(listenerB);

                // each listener first received its node when it was registered
                expect(listenerA).toHaveBeenCalledTimes(1);
                expect(listenerB).toHaveBeenCalledTimes(2);
                expect(objectsB).toEqual([NS.ex + "o2"]);
            });

            it("... should remove a listener of several nodes from all of them", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listener = jasmine.createSpy("listener");
                await observeNodePromise(backend, NS.ex + "a", listener);
                await observeNodePromise(backend, NS.ex + "b", listener);

                backend.stopObservingNode(listener);

                await queryResults(engine, INSERT_AB);

                // only the two calls with the nodes when they were registered
                expect(listener).toHaveBeenCalledTimes(2);
            });
        });
    });

    describe("#stopObservingQuery()", () => {
        it("... should remove every observation of the query and release its terms with the next release", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});
            await observeQueryPromise(backend, OBSERVED_A, () => {});

            backend.stopObservingQuery(OBSERVED_A);

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(backend.queriesList).toEqual([]);
            expect(backend.queriesMap).toEqual({});
            expect(backend.queriesCallbacksMap).toEqual({});
            expect(count).toBe(0);
        });

        it("... should leave the queries for a query it doesn't observe", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});

            backend.stopObservingQuery(OBSERVED_B);

            expect(backend.queriesList).toEqual([0]);
            expect(backend.termsToRelease).toEqual([]);
        });

        describe("via a query", () => {
            it("... should keep notifying the other queries", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listenerA = jasmine.createSpy("listenerA");
                const listenerB = jasmine.createSpy("listenerB");
                await observeQueryPromise(backend, OBSERVED_A, listenerA);
                await observeQueryPromise(backend, OBSERVED_B, listenerB);

                backend.stopObservingQuery(OBSERVED_A);

                await queryResults(engine, INSERT_AB);
                const valuesA = objectValues(listenerA);
                const valuesB = objectValues(listenerB);

                expect(valuesA).toEqual([[]]);
                expect(valuesB).toEqual([[], [NS.ex + "o2"]]);
            });

            it("... should stop every observation of a query observed more than once", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const first = jasmine.createSpy("first listener");
                const second = jasmine.createSpy("second listener");
                await observeQueryPromise(backend, OBSERVED_A, first);
                await observeQueryPromise(backend, OBSERVED_A, second);

                backend.stopObservingQuery(OBSERVED_A);

                await queryResults(engine, INSERT_AB);

                // only the calls with the initial result
                expect(first).toHaveBeenCalledTimes(1);
                expect(second).toHaveBeenCalledTimes(1);
            });
        });
    });

    describe("#subscribe()", () => {
        it("... should register the IRIs of the pattern in the lexicon", async () => {
            const engine = await createEngine();

            await subscribePromise(engine.callbacksBackend, NS.ex + "a", NS.ex + "p", null, null, () => {});
            const oid = await resolveUri(engine.lexicon, NS.ex + "p");

            expect(oid).not.toBe(-1);
        });

        it("... should call back null once the subscription is registered", async () => {
            const engine = await createEngine();

            const result = await subscribePromise(engine.callbacksBackend, NS.ex + "a", null, null, null, () => {});

            expect(result).toBe(null);
        });

        it("... should register no blank node for a blank node subject", async () => {
            const engine = await createEngine();

            await subscribePromise(engine.callbacksBackend, "_:b", null, null, null, () => {});
            const blanks = await blankOids(engine.lexicon);

            expect(blanks).toEqual([]);
        });

        it("... should subscribe without a done callback", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");

            synchronously(() => backend.subscribe(NS.ex + "a", null, null, null, listener));

            await queryResults(engine, "INSERT DATA { :a :p :o }");

            expect(listener).toHaveBeenCalledTimes(1);
        });

        describe("while its pattern is registered", () => {
            // every step of the iteration helpers waits for the next tick, so that unsubscribe runs before the pattern
            // is registered
            beforeEach(() => {
                Utils.yieldFrequency(1);
            });

            afterEach(() => {
                Utils.yieldFrequency(100);
            });

            it("... should drop a subscription unsubscribed meanwhile and release its terms with the next release", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listener = jasmine.createSpy("listener");
                const subscribed = subscribePromise(backend, NS.ex + "a", null, null, null, listener);
                backend.unsubscribe(listener);
                const result = await subscribed;

                await releasePendingTermsPromise(backend);
                const count = await lexiconTermCount(engine.lexicon);

                expect(result).toBe(null);
                expect(backend.callbacksMap).toEqual({});
                expect(count).toBe(0);
            });

            it("... should drop the subscription without a done callback", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listener = jasmine.createSpy("listener");
                const other = jasmine.createSpy("other listener");
                backend.subscribe(NS.ex + "a", null, null, null, listener);
                backend.unsubscribe(listener);

                // set up after the dropped one, which takes as many steps
                await subscribePromise(backend, NS.ex + "a", null, null, null, other);
                const listeners = Object.values(backend.callbacksMap);

                expect(backend.subscriptions.has(listener)).toBe(false);
                expect(listeners).toEqual([other]);
            });

            it("... should drop every subscription of a listener subscribed twice and unsubscribed meanwhile", async () => {
                const engine = await createEngine();
                const backend = engine.callbacksBackend;
                const listener = jasmine.createSpy("listener");
                const subscribedA = subscribePromise(backend, NS.ex + "a", null, null, null, listener);
                const subscribedB = subscribePromise(backend, NS.ex + "b", null, null, null, listener);
                backend.unsubscribe(listener);
                await Promise.all([subscribedA, subscribedB]);

                await releasePendingTermsPromise(backend);
                const count = await lexiconTermCount(engine.lexicon);

                expect(backend.callbacksMap).toEqual({});
                expect(backend.subscriptions.size).toBe(0);
                expect(count).toBe(0);
            });
        });

        describe("via a query", () => {
            // pattern: subject, predicate, object and graph of the subscription (null for any)
            describe("... should notify the listener of a change in GRAPH :g { :a :p :o } its pattern matches", () => {
                [
                    { name: "for any quad", pattern: [null, null, null, null] },
                    { name: "for the subject", pattern: [NS.ex + "a", null, null, null] },
                    { name: "for the predicate", pattern: [null, NS.ex + "p", null, null] },
                    { name: "for the object", pattern: [null, null, NS.ex + "o", null] },
                    { name: "for the graph", pattern: [null, null, null, NS.ex + "g"] },
                    { name: "for subject and object", pattern: [NS.ex + "a", null, NS.ex + "o", null] },
                    { name: "for the whole quad", pattern: [NS.ex + "a", NS.ex + "p", NS.ex + "o", NS.ex + "g"] },
                    { name: "for a blank node subject, like any subject", pattern: ["_:b", NS.ex + "p", null, null] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        const listener = jasmine.createSpy("listener");
                        await subscribePromise(engine.callbacksBackend, ...testCase.pattern, listener);

                        await queryResults(engine, "INSERT DATA { GRAPH :g { :a :p :o } }");

                        expect(listener).toHaveBeenCalledOnceWith("added", [jasmine.any(Object)]);
                    });
                });
            });

            // pattern: as above; each differs from GRAPH :g { :a :p :o } in one component
            describe("... should not notify the listener of a change in GRAPH :g { :a :p :o } its pattern doesn't match", () => {
                [
                    { name: "for another subject", pattern: [NS.ex + "b", null, null, null] },
                    { name: "for another predicate", pattern: [null, NS.ex + "q", null, null] },
                    { name: "for another object", pattern: [NS.ex + "a", null, NS.ex + "x", null] },
                    { name: "for another graph", pattern: [NS.ex + "a", NS.ex + "p", NS.ex + "o", NS.ex + "h"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        const listener = jasmine.createSpy("listener");
                        await subscribePromise(engine.callbacksBackend, ...testCase.pattern, listener);

                        await queryResults(engine, "INSERT DATA { GRAPH :g { :a :p :o } }");

                        expect(listener).not.toHaveBeenCalled();
                    });
                });
            });
        });
    });

    describe("#subscribeEmpty()", () => {
        it("... should add the listener to those of the event", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const first = () => {};
            const second = () => {};

            backend.subscribeEmpty("eventsFlushed", first);
            backend.subscribeEmpty("eventsFlushed", second);

            expect(backend.emptyNotificationsMap.eventsFlushed).toEqual([first, second]);
        });
    });

    describe("#unsubscribe()", () => {
        it("... should remove the listener and release its terms with the next release", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, NS.ex + "a", NS.ex + "p", NS.ex + "o", NS.ex + "g", listener);

            backend.unsubscribe(listener);

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(backend.callbacksMap).toEqual({});
            expect(count).toBe(0);
        });

        it("... should ignore a listener it doesn't know", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, NS.ex + "a", null, null, null, listener);

            backend.unsubscribe(() => {});
            const listeners = Object.values(backend.callbacksMap);

            expect(listeners).toEqual([listener]);
            expect(backend.termsToRelease).toEqual([]);
        });

        it("... should remove every pattern of a listener subscribed more than once and release their terms with the next release", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const listener = jasmine.createSpy("listener");
            await subscribePromise(backend, NS.ex + "a", null, null, null, listener);
            await subscribePromise(backend, NS.ex + "b", null, null, null, listener);

            backend.unsubscribe(listener);

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(backend.callbacksMap).toEqual({});
            expect(count).toBe(0);
        });
    });

    describe("#unsubscribeEmpty()", () => {
        it("... should remove only the given listener of the event", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const first = () => {};
            const second = () => {};
            backend.subscribeEmpty("eventsFlushed", first);
            backend.subscribeEmpty("eventsFlushed", second);

            backend.unsubscribeEmpty("eventsFlushed", first);

            expect(backend.emptyNotificationsMap.eventsFlushed).toEqual([second]);
        });

        it("... should leave an event without listeners without listeners", async () => {
            const backend = (await createEngine()).callbacksBackend;

            backend.unsubscribeEmpty("other", () => {});

            expect(backend.emptyNotificationsMap.other).toBe(undefined);
        });
    });

    describe("#_addToIndex()", () => {
        // normalized: the OIDs of the pattern, a variable as its name; indexKey: the index it goes into; index: that
        // index afterwards
        describe("... should add the id along the bound components, up to the first variable", () => {
            [
                {
                    name: "for a pattern of variables only, at the root",
                    normalized: { subject: "_", predicate: "_", object: "_", graph: "_" },
                    indexKey: "SPOG",
                    index: { _: [9] },
                },
                {
                    name: "for a bound subject and predicate, in the order of SPOG",
                    normalized: { subject: 5, predicate: 6, object: "o", graph: "_" },
                    indexKey: "SPOG",
                    index: { 5: { 6: { _: [9] } } },
                },
                {
                    name: "for a bound object and graph, in the order of OGS",
                    normalized: { subject: "s", predicate: "_", object: 7, graph: 0 },
                    indexKey: "OGS",
                    index: { 7: { 0: { _: [9] } } },
                },
                {
                    name: "for a pattern without variables, at the end of the path",
                    normalized: { subject: 5, predicate: 6, object: 7, graph: 0 },
                    indexKey: "SPOG",
                    index: { 5: { 6: { 7: { 0: { _: [9] } } } } },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine()).callbacksBackend;
                    const indexMap = { SPOG: {}, GP: {}, OGS: {}, POG: {}, GSP: {}, OS: {} };

                    backend._addToIndex(indexMap, testCase.normalized, 9);

                    expect(indexMap[testCase.indexKey]).toEqual(testCase.index);
                });
            });
        });

        it("... should add the id to those of the node", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const indexMap = { SPOG: { 5: { _: [1] } } };

            backend._addToIndex(indexMap, { subject: 5, predicate: "_", object: "_", graph: "_" }, 9);

            expect(indexMap.SPOG).toEqual({ 5: { _: [1, 9] } });
        });

        it("... should add the id of a pattern for any named graph to the named ids of the node", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const indexMap = { SPOG: { 5: { 6: { _: [1] } } } };
            const normalized = { subject: 5, predicate: 6, object: "o", graph: Callbacks.NAMED_GRAPHS.value };

            backend._addToIndex(indexMap, normalized, 9);

            expect(indexMap.SPOG).toEqual({ 5: { 6: { _: [1], named: [9] } } });
        });
    });

    describe("#_indexForPattern()", () => {
        // bound: the components of the pattern bound to an OID, as its indexKey lists them
        describe("... should give the index whose order starts with the bound components", () => {
            [
                { name: "for the subject", bound: ["subject"], index: "SPOG" },
                { name: "for subject and predicate", bound: ["subject", "predicate"], index: "SPOG" },
                { name: "for subject, predicate and object", bound: ["subject", "predicate", "object"], index: "SPOG" },
                { name: "for all components", bound: ["subject", "predicate", "object", "graph"], index: "SPOG" },
                { name: "for the graph", bound: ["graph"], index: "GP" },
                { name: "for predicate and graph", bound: ["predicate", "graph"], index: "GP" },
                { name: "for the object", bound: ["object"], index: "OGS" },
                { name: "for object and graph", bound: ["object", "graph"], index: "OGS" },
                { name: "for the predicate", bound: ["predicate"], index: "POG" },
                { name: "for predicate and object", bound: ["predicate", "object"], index: "POG" },
                { name: "for subject and graph", bound: ["subject", "graph"], index: "GSP" },
                { name: "for subject and object", bound: ["subject", "object"], index: "OS" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine()).callbacksBackend;

                    const index = backend._indexForPattern({ indexKey: testCase.bound });

                    expect(index).toBe(testCase.index);
                });
            });
        });

        it("... should give SPOG for no bound component", async () => {
            const backend = (await createEngine()).callbacksBackend;

            const index = backend._indexForPattern({ indexKey: [] });

            expect(index).toBe("SPOG");
        });
    });

    describe("#_namedGraphPatterns()", () => {
        // options: of createEngine; dataset: of the unit; graph: of the triple inside GRAPH; graphs: those of the
        // patterns it gives
        describe("... should give the triple once for each named graph of the dataset its graph matches", () => {
            [
                {
                    name: "for a graph variable with FROM NAMED, each graph once",
                    options: {},
                    dataset: { implicit: [], named: [iri(NS.ex + "g"), iri(NS.ex + "h"), iri(NS.ex + "g")] },
                    graph: variable("g"),
                    graphs: [iri(NS.ex + "g"), iri(NS.ex + "h")],
                },
                {
                    name: "for an IRI among the FROM NAMED graphs",
                    options: {},
                    dataset: { implicit: [], named: [iri(NS.ex + "g"), iri(NS.ex + "h")] },
                    graph: iri(NS.ex + "g"),
                    graphs: [iri(NS.ex + "g")],
                },
                {
                    name: "for an IRI outside the FROM NAMED graphs, none",
                    options: {},
                    dataset: { implicit: [], named: [iri(NS.ex + "h")] },
                    graph: iri(NS.ex + "g"),
                    graphs: [],
                },
                {
                    name: "for FROM alone, none",
                    options: {},
                    dataset: { implicit: [iri(NS.ex + "h")], named: [] },
                    graph: variable("g"),
                    graphs: [],
                },
                {
                    name: "for the store's default graph IRI among the FROM NAMED graphs, none",
                    options: {},
                    dataset: {
                        implicit: [],
                        named: [iri("https://github.com/antoniogarrote/rdfstore-js#default_graph")],
                    },
                    graph: variable("g"),
                    graphs: [],
                },
                {
                    name: "for a graph variable without a dataset, the marker for any named graph",
                    options: {},
                    dataset: { implicit: [], named: [] },
                    graph: variable("g"),
                    graphs: [Callbacks.NAMED_GRAPHS],
                },
                {
                    name: "for a graph variable with a union default graph, the marker for any named graph",
                    options: { unionDefaultGraph: true },
                    dataset: { implicit: [], named: [] },
                    graph: variable("g"),
                    graphs: [Callbacks.NAMED_GRAPHS],
                },
                {
                    name: "for an IRI without a dataset",
                    options: {},
                    dataset: { implicit: [], named: [] },
                    graph: iri(NS.ex + "g"),
                    graphs: [iri(NS.ex + "g")],
                },
                {
                    name: "for the store's default graph IRI without a dataset, none",
                    options: {},
                    dataset: { implicit: [], named: [] },
                    graph: iri("https://github.com/antoniogarrote/rdfstore-js#default_graph"),
                    graphs: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine(testCase.options)).callbacksBackend;
                    const unit = { kind: "select", dataset: testCase.dataset };
                    const triple = quad(variable("s"), iri(NS.ex + "p"), variable("o"), testCase.graph);

                    const patterns = backend._namedGraphPatterns(unit, triple);
                    const graphs = patterns.map((pattern) => pattern.graph);

                    expect(graphs).toEqual(testCase.graphs);
                });
            });
        });
    });

    describe("#_observedPatterns()", () => {
        it("... should give the triple patterns of the query with their IRIs resolved, in the default graph", async () => {
            const engine = await createEngine();
            const query = "PREFIX ex: <http://example/> SELECT * { ex:a ex:p ?o }";

            const patterns = engine.callbacksBackend._observedPatterns(query);

            expect(patterns).toEqual([
                quad(iri(NS.ex + "a"), iri(NS.ex + "p"), variable("o"), engine.lexicon.defaultGraphUriTerm),
            ]);
        });

        it("... should give a pattern outside GRAPH once for each FROM graph, and none inside GRAPH, as FROM alone names no graphs", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const query = `SELECT * FROM <${NS.ex}g> FROM <${NS.ex}h> { ?s <${NS.ex}p> ?o GRAPH <${NS.ex}n> { ?s <${NS.ex}q> ?o } }`;

            const patterns = backend._observedPatterns(query);

            expect(patterns).toEqual([
                quad(variable("s"), iri(NS.ex + "p"), variable("o"), iri(NS.ex + "g")),
                quad(variable("s"), iri(NS.ex + "p"), variable("o"), iri(NS.ex + "h")),
            ]);
        });

        // dataset: the dataset clauses of the query; graph: the graph of its GRAPH pattern; patterns: those it gives
        describe("... should give a pattern inside GRAPH once for each named graph of the dataset its graph matches", () => {
            [
                {
                    name: "for GRAPH ?g with FROM NAMED, one for each graph",
                    dataset: `FROM NAMED <${NS.ex}g> FROM NAMED <${NS.ex}h>`,
                    graph: "?g",
                    patterns: [
                        quad(variable("s"), iri(NS.ex + "q"), variable("o"), iri(NS.ex + "g")),
                        quad(variable("s"), iri(NS.ex + "q"), variable("o"), iri(NS.ex + "h")),
                    ],
                },
                {
                    name: "for GRAPH with an IRI among the FROM NAMED graphs, one",
                    dataset: `FROM NAMED <${NS.ex}g> FROM NAMED <${NS.ex}h>`,
                    graph: `<${NS.ex}g>`,
                    patterns: [quad(variable("s"), iri(NS.ex + "q"), variable("o"), iri(NS.ex + "g"))],
                },
                {
                    name: "for GRAPH with an IRI outside the FROM NAMED graphs, none",
                    dataset: `FROM NAMED <${NS.ex}g>`,
                    graph: `<${NS.ex}x>`,
                    patterns: [],
                },
                {
                    name: "for GRAPH ?g with FROM alone, none",
                    dataset: `FROM <${NS.ex}g>`,
                    graph: "?g",
                    patterns: [],
                },
                {
                    name: "for GRAPH ?g without a dataset, one for any named graph",
                    dataset: "",
                    graph: "?g",
                    patterns: [quad(variable("s"), iri(NS.ex + "q"), variable("o"), Callbacks.NAMED_GRAPHS)],
                },
                {
                    name: "for GRAPH with the store's default graph IRI without a dataset, none",
                    dataset: "",
                    graph: "<https://github.com/antoniogarrote/rdfstore-js#default_graph>",
                    patterns: [],
                },
                {
                    name: "for GRAPH with an IRI without a dataset, one",
                    dataset: "",
                    graph: `<${NS.ex}g>`,
                    patterns: [quad(variable("s"), iri(NS.ex + "q"), variable("o"), iri(NS.ex + "g"))],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine()).callbacksBackend;
                    const query = `SELECT * ${testCase.dataset} { GRAPH ${testCase.graph} { ?s <${NS.ex}q> ?o } }`;

                    const patterns = backend._observedPatterns(query);

                    expect(patterns).toEqual(testCase.patterns);
                });
            });
        });

        it("... should give a pattern outside GRAPH a variable graph, which matches every graph, in a store with a union default graph", async () => {
            const backend = (await createEngine({ unionDefaultGraph: true })).callbacksBackend;
            const query = `SELECT * { ?s <${NS.ex}p> ?o }`;

            const patterns = backend._observedPatterns(query);

            expect(patterns).toEqual([quad(variable("s"), iri(NS.ex + "p"), variable("o"), variable("_"))]);
        });

        it("... should give a blank node of a pattern as a variable that matches anything", async () => {
            const backend = (await createEngine()).callbacksBackend;
            const query = `SELECT * FROM <${NS.ex}g> { _:x <${NS.ex}p> [] }`;

            const patterns = backend._observedPatterns(query);

            expect(patterns).toEqual([quad(variable("_"), iri(NS.ex + "p"), variable("_"), iri(NS.ex + "g"))]);
        });

        it("... should throw for an update", async () => {
            const backend = (await createEngine()).callbacksBackend;

            const observe = () => backend._observedPatterns(`INSERT DATA { <${NS.ex}a> <${NS.ex}p> <${NS.ex}o> }`);

            expect(observe).toThrowError("Only queries can be observed, not updates");
        });
    });

    describe("#_registerQueryPatterns()", () => {
        it("... should add the id to the index for each pattern and keep the terms of the patterns, then call back", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            backend.queriesMap[7] = OBSERVED_A;
            const pattern = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), variable("o"), engine.lexicon.defaultGraphUriTerm);

            await registerQueryPatternsPromise(backend, 7, [pattern]);
            const key = backend.queriesTerms[7][0].key;

            expect(backend.queriesTerms[7]).toEqual([{ quad: pattern, key: key }]);
            expect(key).toEqual({
                subject: jasmine.any(Number),
                predicate: jasmine.any(Number),
                object: "o",
                graph: 0,
            });
            // subject, predicate and graph bound: in GP
            expect(backend.queriesIndexMap.GP).toEqual({ 0: { [key.predicate]: { [key.subject]: { _: [7] } } } });
            expect(backend.termsToRelease).toEqual([]);
        });

        it("... should give the terms of a query stopped meanwhile to the next release", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const pattern = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), variable("o"), engine.lexicon.defaultGraphUriTerm);

            await registerQueryPatternsPromise(backend, 7, [pattern]);

            expect(backend.queriesTerms[7]).toBe(undefined);
            expect(backend.termsToRelease).toEqual([{ quad: pattern, key: jasmine.any(Object) }]);
        });
    });

    describe("#_searchCallbacksInIndex()", () => {
        it("... should collect the quad for the listeners on the path of its OIDs", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.callbacksMap = { 1: () => {}, 2: () => {}, 3: () => {}, 4: () => {}, 5: () => {} };
            // 1 for any quad, 2 for subject 5, 3 for 5 6, 4 for the whole quad, 5 for subject 8
            const index = { _: [1], 5: { _: [2], 6: { _: [3], 7: { 0: { _: [4] } } } }, 8: { _: [5] } };
            const notifications = {};

            backend._searchCallbacksInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS], notifications);

            expect(notifications).toEqual({
                1: [SEARCHED_QUAD],
                2: [SEARCHED_QUAD],
                3: [SEARCHED_QUAD],
                4: [SEARCHED_QUAD],
            });
        });

        it("... should add the quad to what the notifications hold for the listener", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.callbacksMap = { 1: () => {} };
            const earlier = quad(iri(NS.ex + "b"), iri(NS.ex + "p"), iri(NS.ex + "o"));
            const notifications = { 1: [earlier] };

            backend._searchCallbacksInIndex({ _: [1] }, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS], notifications);

            expect(notifications).toEqual({ 1: [earlier, SEARCHED_QUAD] });
        });

        it("... should drop the IDs of removed listeners from the index", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.callbacksMap = { 2: () => {} };
            // 1 and 2 for any quad, 1 for subject 5
            const index = { _: [1, 2], 5: { _: [1] } };
            const notifications = {};

            backend._searchCallbacksInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS], notifications);

            expect(index).toEqual({ _: [2], 5: { _: [] } });
            expect(notifications).toEqual({ 2: [SEARCHED_QUAD] });
        });
    });

    describe("#_searchQueriesInIndex()", () => {
        it("... should move the pending queries on the path of the quad's OIDs to the matched ones, once each", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.queriesMap = { 0: OBSERVED_A, 1: OBSERVED_A, 2: OBSERVED_A, 3: OBSERVED_A };
            backend.pendingQueries = [0, 1, 2, 3];
            // 0 for any quad, 1 for subject 5 and again for 5 6 7 0, 2 for 5 6, 3 for subject 8
            const index = { _: [0], 5: { _: [1], 6: { _: [2], 7: { 0: { _: [1] } } } }, 8: { _: [3] } };

            backend._searchQueriesInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS]);

            expect(backend.pendingQueries).toEqual([3]);
            expect(backend.matchedQueries).toEqual([0, 1, 2]);
        });

        it("... should drop the IDs of stopped queries from the index", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.queriesMap = { 1: OBSERVED_A };
            const index = { _: [0, 1] };

            backend._searchQueriesInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS]);

            expect(index).toEqual({ _: [1] });
            expect(backend.matchedQueries).toEqual([]);
        });

        it("... should move a pending query for any named graph to the matched ones for a quad in a named graph", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.queriesMap = { 0: OBSERVED_A };
            backend.pendingQueries = [0];
            const index = { 5: { named: [0] } };

            backend._searchQueriesInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, { ...SEARCHED_OIDS, graph: 3 }]);

            expect(backend.pendingQueries).toEqual([]);
            expect(backend.matchedQueries).toEqual([0]);
        });

        it("... should leave a pending query for any named graph pending for a quad in the default graph", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.queriesMap = { 0: OBSERVED_A };
            backend.pendingQueries = [0];
            const index = { 5: { named: [0] } };

            backend._searchQueriesInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, SEARCHED_OIDS]);

            expect(backend.pendingQueries).toEqual([0]);
            expect(backend.matchedQueries).toEqual([]);
        });

        it("... should drop the IDs of stopped queries for any named graph from the index for a quad in a named graph", async () => {
            const backend = (await createEngine()).callbacksBackend;
            backend.queriesMap = { 1: OBSERVED_A };
            const index = { 5: { named: [0, 1] } };

            backend._searchQueriesInIndex(index, SPOG_ORDER, [SEARCHED_QUAD, { ...SEARCHED_OIDS, graph: 3 }]);

            expect(index).toEqual({ 5: { named: [1] } });
        });
    });

    describe("#_tokenizeComponents()", () => {
        // args: subject, predicate, object and graph
        describe("... should give the pattern of the components", () => {
            [
                {
                    name: "for null, a variable that matches anything",
                    args: [null, null, null, null],
                    pattern: {
                        subject: variable("_"),
                        predicate: variable("_"),
                        object: variable("_"),
                        graph: variable("_"),
                    },
                },
                {
                    name: "for IRIs",
                    args: [NS.ex + "a", NS.ex + "p", NS.ex + "o", NS.ex + "g"],
                    pattern: {
                        subject: iri(NS.ex + "a"),
                        predicate: iri(NS.ex + "p"),
                        object: iri(NS.ex + "o"),
                        graph: iri(NS.ex + "g"),
                    },
                },
                {
                    name: "for a subject with a blank node label, a variable that matches anything",
                    args: ["_:b", null, null, null],
                    pattern: {
                        subject: variable("_"),
                        predicate: variable("_"),
                        object: variable("_"),
                        graph: variable("_"),
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = (await createEngine()).callbacksBackend;

                    const pattern = backend._tokenizeComponents(...testCase.args);

                    expect(pattern).toEqual(testCase.pattern);
                });
            });
        });
    });

    describe("#_unregisterQuery()", () => {
        it("... should remove only the observation with the id", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            const removed = jasmine.createSpy("removed listener");
            const kept = jasmine.createSpy("kept listener");
            await observeQueryPromise(backend, OBSERVED_A, removed);
            await observeQueryPromise(backend, OBSERVED_A, kept);
            removed.calls.reset();
            kept.calls.reset();

            backend._unregisterQuery(0);

            expect(backend.queriesList).toEqual([1]);
            expect(backend.queriesInverseMap).toEqual({ [OBSERVED_A]: [1] });

            await queryResults(engine, INSERT_AB);

            expect(removed).not.toHaveBeenCalled();
            expect(kept).toHaveBeenCalledTimes(1);
        });

        it("... should remove the query with its last observation", async () => {
            const engine = await createEngine();
            const backend = engine.callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});

            backend._unregisterQuery(0);

            expect(backend.queriesList).toEqual([]);
            expect(backend.queriesInverseMap).toEqual({});

            await releasePendingTermsPromise(backend);
            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should leave the observations as they are for an id that is not observed", async () => {
            const backend = (await createEngine()).callbacksBackend;
            await observeQueryPromise(backend, OBSERVED_A, () => {});

            backend._unregisterQuery(1);

            expect(backend.queriesList).toEqual([0]);
            expect(backend.queriesInverseMap).toEqual({ [OBSERVED_A]: [0] });
        });
    });
});
