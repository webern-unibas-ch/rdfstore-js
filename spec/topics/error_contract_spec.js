const path = require("node:path");
const url = require("node:url");

const Store = require("../../src/store");
const Utils = require("../../src/utils");

const { termRows } = require("../helpers/engine_helper");
const { iri, NS, quad } = require("../helpers/term_helper");
const { synchronously, uncaughtExceptions } = require("../helpers/utils_helper");

// The error contract, at the store's execute and load: each calls its callback exactly once, an error arrives as its first
// argument (an Error), and nothing is thrown, neither by the method nor from inside async code. Only an exception of the
// callback itself is left to the caller; one of an event listener is thrown asynchronously.

// long enough for a second call of a callback to arrive
const pause = () =>
    new Promise((resolve) => {
        setTimeout(resolve, 50);
    });

// passes a callback to the function; resolves with the callback, a spy, once it was called and had time for a second
// call; rejects if the function throws, also after it called the callback
const calledBack = async (run) => {
    const callback = jasmine.createSpy("callback");
    const called = new Promise((resolve) => {
        callback.and.callFake(resolve);
    });
    run(callback);
    await called;
    await pause();
    return callback;
};

// a store with the triples :a :p "1" and :b :p "2"
const loadedStore = async () => {
    const store = await Store.promises.create();
    await store.promises.execute(
        'INSERT DATA { <http://example/a> <http://example/p> "1" . <http://example/b> <http://example/p> "2" }',
    );
    return store;
};

describe("Error contract", () => {
    describe("#execute()", () => {
        // some specs let every step of the iteration helpers wait for the next tick
        afterEach(() => {
            Utils.yieldFrequency(100);
        });

        describe("... should call back once with the error", () => {
            [
                { name: "for a syntax error in a query", query: "SELECT * { ?s ", errorName: "SyntaxError" },
                {
                    name: "for a syntax error in an update",
                    query: "INSERT DATA { <http://example/c> <http://example/p> ",
                    errorName: "SyntaxError",
                },
                {
                    name: "for an unsupported feature in a query",
                    query: "SELECT * { ?s ?p ?o SERVICE <http://example/s> { ?s ?p ?o } }",
                    errorName: "NonSupportedSparqlFeatureError",
                },
                {
                    name: "for an unsupported feature in an update, found while it runs",
                    query: "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o SERVICE <http://example/s> { ?s ?p ?o } }",
                    errorName: "NonSupportedSparqlFeatureError",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const callback = await calledBack((cb) => store.execute(testCase.query, cb));
                    const err = callback.calls.first().args[0];

                    expect(callback).toHaveBeenCalledTimes(1);
                    expect(err).toEqual(jasmine.any(Error));
                    expect(err && err.name).toBe(testCase.errorName);
                });
            });
        });

        describe("... should call back once with true", () => {
            [
                { name: "for CREATE GRAPH", update: "CREATE GRAPH <http://example/g>" },
                { name: "for CLEAR ALL", update: "CLEAR ALL" },
                {
                    name: "for INSERT ... WHERE",
                    update: "INSERT { ?s <http://example/q> ?o } WHERE { ?s <http://example/p> ?o }",
                },
                {
                    name: "for an update of several operations",
                    update: 'CLEAR DEFAULT ; INSERT DATA { <http://example/c> <http://example/p> "3" }',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();

                    const callback = await calledBack((cb) => store.execute(testCase.update, cb));

                    expect(callback).toHaveBeenCalledOnceWith(null, true);
                });
            });
        });

        // the function throws for both solutions; rows: the results for variables, sorted
        describe("... should call back once with the results when a custom function throws", () => {
            // so that the function throws in async code
            beforeEach(() => {
                Utils.yieldFrequency(1);
            });

            [
                {
                    name: "in a FILTER, without the solutions",
                    query: "SELECT ?o { ?s ?p ?o FILTER(custom:broken(?o)) }",
                    variables: ["o"],
                    rows: [],
                },
                {
                    name: "in a BIND, with its variable unbound",
                    query: "SELECT ?o ?x { ?s ?p ?o BIND(custom:broken(?o) AS ?x) }",
                    variables: ["o", "x"],
                    rows: ["o=1 x=-", "o=2 x=-"],
                },
                {
                    name: "in a projected expression, with its alias unbound",
                    query: "SELECT ?o (custom:broken(?o) AS ?x) { ?s ?p ?o }",
                    variables: ["o", "x"],
                    rows: ["o=1 x=-", "o=2 x=-"],
                },
                {
                    name: "in ORDER BY, with every solution",
                    query: "SELECT ?o { ?s ?p ?o } ORDER BY custom:broken(?o)",
                    variables: ["o"],
                    rows: ["o=1", "o=2"],
                },
                {
                    name: "in COUNT, which skips the values",
                    query: "SELECT (COUNT(custom:broken(?o)) AS ?x) { ?s ?p ?o }",
                    variables: ["x"],
                    rows: ["x=0^^integer"],
                },
                {
                    name: "in GROUP BY, without the solutions",
                    query: "SELECT ?k { ?s ?p ?o } GROUP BY (custom:broken(?o) AS ?k)",
                    variables: ["k"],
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await loadedStore();
                    const broken = jasmine.createSpy("broken").and.throwError(new Error("bug in a custom function"));
                    store.registerCustomFunction("broken", broken);

                    const callback = await calledBack((cb) => store.execute(testCase.query, cb));
                    const results = callback.calls.first().args[1];
                    const rows = termRows(results ?? [], testCase.variables);
                    const sorted = [...rows].sort();

                    expect(broken).toHaveBeenCalled();
                    expect(callback).toHaveBeenCalledOnceWith(null, jasmine.any(Array));
                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should call back once with true when an event listener throws, and throw its exception asynchronously", async () => {
            const store = await loadedStore();
            const thrown = new Error("thrown by the listener");
            const listener = jasmine.createSpy("listener").and.throwError(thrown);
            await new Promise((resolve) => {
                store.subscribe(NS.ex + "c", null, null, null, listener, resolve);
            });
            const callback = jasmine.createSpy("callback");

            const uncaught = await uncaughtExceptions(() =>
                synchronously(() =>
                    store.execute('INSERT DATA { <http://example/c> <http://example/p> "3" }', callback),
                ),
            );

            expect(callback).toHaveBeenCalledOnceWith(null, true);
            expect(uncaught).toEqual([thrown]);
            expect(listener).toHaveBeenCalledTimes(1);

            const results = await store.promises.execute("SELECT ?o { <http://example/c> ?p ?o }");
            const rows = termRows(results, ["o"]);

            expect(rows).toEqual(["o=3"]);
        });

        it("... should throw an exception of the callback instead of calling back again", async () => {
            const store = await loadedStore();
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);

            const call = () => synchronously(() => store.execute("SELECT * { ?s ?p ?o }", callback));

            expect(call).toThrow(thrown);
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it("... should leave an exception of the callback uncaught if it runs after execute returned", async () => {
            const store = await loadedStore();
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);
            Utils.yieldFrequency(1);

            const uncaught = await uncaughtExceptions(() => store.execute("SELECT * { ?s ?p ?o }", callback));

            expect(callback).toHaveBeenCalledTimes(1);
            expect(uncaught.length).toBe(1);
            expect(uncaught[0]).toBe(thrown);
        });
    });

    describe("#load()", () => {
        // message: a part of the error's message
        describe("... should call back once with the error", () => {
            [
                {
                    name: "for data that is no Turtle",
                    mediaType: "text/turtle",
                    data: "not turtle @@",
                    message: 'Unexpected "not" on line 1',
                },
                {
                    name: "for invalid JSON-LD",
                    mediaType: "application/ld+json",
                    data: '{ "@context": 5, "@id": "http://example/a" }',
                    message: "@context must be an object",
                },
                {
                    name: "for a missing file",
                    mediaType: "text/turtle",
                    data: url.pathToFileURL(path.join(__dirname, "does-not-exist.ttl")).href,
                    message: "ENOENT",
                },
                {
                    name: "for a quad of the parser that can't be stored",
                    mediaType: "x-test/broken",
                    data: "data",
                    message: "Cannot load a quad without a predicate",
                },
                {
                    name: "for a parser that calls back without a list of quads",
                    mediaType: "x-test/none",
                    data: "data",
                    message: "A parser must call back with a list of quads",
                },
                {
                    name: "for an unknown media type",
                    mediaType: "x-test/unknown",
                    data: "data",
                    message: "Cannot find parser for the provided media type:x-test/unknown",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    store.registerParser("x-test/broken", {
                        parse: (data, graph, options, callback) => {
                            callback(null, [quad(iri(NS.ex + "a"), null, iri(NS.ex + "b"), graph)]);
                        },
                    });
                    store.registerParser("x-test/none", { parse: (data, graph, options, callback) => callback(null) });

                    const callback = await calledBack((cb) => store.load(testCase.mediaType, testCase.data, cb));
                    const err = callback.calls.first().args[0];

                    expect(callback).toHaveBeenCalledTimes(1);
                    expect(err).toEqual(jasmine.any(Error));
                    expect(err && err.message).toContain(testCase.message);
                });
            });
        });

        it("... should throw an exception of the callback instead of calling back again", async () => {
            const store = await Store.promises.create();
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);
            // calls back at once; the parser of Turtle does so after a tick
            store.registerParser("x-test/empty", { parse: (data, graph, options, done) => done(null, []) });

            const call = () => synchronously(() => store.load("x-test/empty", "data", callback));

            expect(call).toThrow(thrown);
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it("... should leave an exception of the callback uncaught if it runs after load returned", async () => {
            const store = await Store.promises.create();
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);
            const data = '<http://example/a> <http://example/p> "1" .';

            const uncaught = await uncaughtExceptions(() => store.load("text/turtle", data, callback));

            expect(callback).toHaveBeenCalledOnceWith(null, 1);
            expect(uncaught.length).toBe(1);
            expect(uncaught[0]).toBe(thrown);
        });
    });
});
