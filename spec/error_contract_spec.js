const Store = require("../src/store");

// The error contract: every operation calls its callback exactly once, errors arrive as `err`
// (an Error instance), and nothing is thrown synchronously or from inside async code.

const XSD_INTEGER = "<http://www.w3.org/2001/XMLSchema#integer>";

const withStore = function (data, cb) {
    new Store.Store((err, store) => {
        expect(err).toBe(null);
        if (data == null) {
            cb(store);
        } else {
            store.execute("INSERT DATA { " + data + " }", (insertErr) => {
                expect(insertErr).toBe(null);
                cb(store);
            });
        }
    });
};

// Runs `run(callback)`, then checks that `callback` was invoked exactly once and hands its arguments to `verify`.
const callsBackOnce = function (run, verify, done) {
    let calls = 0;
    let args = null;
    const guard = setTimeout(() => {
        fail("callback was never called");
        done();
    }, 2000);
    const finish = function () {
        clearTimeout(guard);
        expect(calls).toBe(1);
        verify.apply(null, args);
        done();
    };
    try {
        run(function () {
            calls++;
            if (calls === 1) {
                args = arguments;
                setTimeout(finish, 50);
            }
        });
    } catch (e) {
        clearTimeout(guard);
        fail("threw instead of calling back: " + (e && e.message));
        done();
    }
};

// enough rows that the engine yields to the event loop (utils.nextTick) while evaluating expressions
const manyTriples = (function () {
    const triples = [];
    for (let i = 0; i < 300; i++) {
        triples.push("<http://s" + i + '> <http://p> "' + i + '"');
    }
    return triples.join(" . ");
})();

const expectError = function (err) {
    expect(err instanceof Error).toBe(true);
};

const expectNoError = function (err) {
    expect(err == null).toBe(true);
};

describe("Error contract", () => {
    describe("query errors", () => {
        it("should report a syntax error via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute("SELECT * WHERE { ?s ", cb);
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should report a syntax error in an update via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute("INSERT DATA { <http://c> <http://p> ", cb);
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should report an unsupported feature via the callback", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('SELECT * { ?s ?p ?o MINUS { ?s ?p "1" } }', cb);
                    },
                    (err) => {
                        expectError(err);
                        expect(err.name).toBe("NonSupportedSparqlFeatureError");
                    },
                    done,
                );
            });
        });

        it("should report a query error issued from inside a load callback", (done) => {
            withStore(null, (store) => {
                store.load("text/turtle", '<http://a> <http://p> "1" .', (err) => {
                    expectNoError(err);
                    callsBackOnce(
                        (cb) => {
                            store.execute("SELECT * WHERE { ?s ", cb);
                        },
                        expectError,
                        done,
                    );
                });
            });
        });

        it("should reset the pending graph modification when an update fails", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('DELETE { ?s ?p ?o } WHERE { ?s ?p ?o MINUS { ?s ?p "1" } }', cb);
                    },
                    (err) => {
                        expectError(err);
                        expect(store.engine.callbacksBackend.updateInProgress == null).toBe(true);
                    },
                    done,
                );
            });
        });

        it("should not call back a second time when the user callback throws", async () => {
            const store = await new Promise((resolve) => {
                withStore('<http://a> <http://p> "1"', resolve);
            });
            await jasmine.spyOnGlobalErrorsAsync(async (globalErrorSpy) => {
                let calls = 0;
                const sentinel = new Error("thrown by the user callback");
                let caught = null;
                try {
                    store.execute("SELECT * { ?s ?p ?o }", () => {
                        calls++;
                        throw sentinel;
                    });
                } catch (e) {
                    caught = e;
                }
                await new Promise((resolve) => {
                    setTimeout(resolve, 50);
                });
                expect(calls).toBe(1);
                // the exception surfaces from execute() or, if the engine yielded to the event loop first, as an uncaught error
                const uncaught = globalErrorSpy.calls.allArgs().map((args) => args[0]);
                expect(caught === sentinel || uncaught.indexOf(sentinel) !== -1).toBe(true);
            });
        });
    });

    describe("event handlers", () => {
        // graph_callbacks.js catches exceptions from subscribe/observe handlers; the update must still succeed
        it("should report the update as successful when an event handler throws", (done) => {
            withStore(null, (store) => {
                let handlerCalls = 0;
                store.subscribe(
                    "http://a",
                    null,
                    null,
                    null,
                    () => {
                        handlerCalls++;
                        throw new Error("thrown by an event handler");
                    },
                    () => {
                        callsBackOnce(
                            (cb) => {
                                store.execute('INSERT DATA { <http://a> <http://p> "1" }', cb);
                            },
                            (err, result) => {
                                expectNoError(err);
                                expect(result).toBe(true);
                                expect(handlerCalls).toBe(1);
                                store.execute("SELECT * { ?s ?p ?o }", (queryErr, results) => {
                                    expect(results.length).toBe(1);
                                });
                            },
                            done,
                        );
                    },
                );
            });
        });
    });

    describe("OPTIONAL with a filter", () => {
        it("should keep the left rows when the optional part's filter fails", (done) => {
            withStore('<http://a> <http://p> "1" . <http://a> <http://q> "2" . <http://b> <http://p> "3"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute(
                            'SELECT * { ?s <http://p> ?o OPTIONAL { ?s <http://q> ?z FILTER(?z = "nope") } }',
                            cb,
                        );
                    },
                    (err, results) => {
                        expectNoError(err);
                        expect(results.map((r) => r.s.value).sort()).toEqual(["http://a", "http://b"]);
                        results.forEach((row) => {
                            expect(row.z == null).toBe(true);
                        });
                    },
                    done,
                );
            });
        });
    });

    describe("events around CLEAR", () => {
        it("should announce the triples removed by CLEAR and keep announcing later updates", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                const events = [];
                store.subscribe(
                    "http://a",
                    null,
                    null,
                    null,
                    (event, triples) => {
                        events.push(event + ":" + triples.length);
                    },
                    () => {
                        store.execute("CLEAR DEFAULT", (err) => {
                            expectNoError(err);
                            store.execute('INSERT DATA { <http://a> <http://p> "2" }', (insertErr) => {
                                expectNoError(insertErr);
                                expect(events).toEqual(["deleted:1", "added:1"]);
                                done();
                            });
                        });
                    },
                );
            });
        });
    });

    describe("update operations", () => {
        const namedData = '<http://a> <http://p> "1" . GRAPH <http://g> { <http://b> <http://p> "2" }';

        it("should call back with (null, true) for CREATE GRAPH", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute("CREATE GRAPH <http://g>", cb);
                    },
                    (err, result) => {
                        expectNoError(err);
                        expect(result).toBe(true);
                    },
                    done,
                );
            });
        });

        [
            "CLEAR GRAPH <http://g>",
            "CLEAR DEFAULT",
            "CLEAR NAMED",
            "CLEAR ALL",
            "DROP GRAPH <http://g>",
            "DROP DEFAULT",
            "DROP NAMED",
            "DROP ALL",
        ].forEach((query) => {
            it("should call back once without an error for " + query, (done) => {
                withStore(namedData, (store) => {
                    callsBackOnce(
                        (cb) => {
                            store.execute(query, cb);
                        },
                        expectNoError,
                        done,
                    );
                });
            });
        });

        it("should call back with (null, true) for INSERT ... WHERE", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute("INSERT { ?s <http://q> ?o } WHERE { ?s <http://p> ?o }", cb);
                    },
                    (err, result) => {
                        expectNoError(err);
                        expect(result).toBe(true);
                    },
                    done,
                );
            });
        });

        it("should continue a multi-operation update after CLEAR DEFAULT", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('CLEAR DEFAULT ; INSERT DATA { <http://c> <http://p> "3" }', cb);
                    },
                    (err) => {
                        expectNoError(err);
                        store.execute("SELECT ?s { ?s ?p ?o }", (queryErr, results) => {
                            expectNoError(queryErr);
                            expect(results.map((r) => r.s.value)).toEqual(["http://c"]);
                        });
                    },
                    done,
                );
            });
        });

        it("should run a multi-operation update in order and call back once", (done) => {
            withStore('<http://a> <http://p> "1"', (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute(
                            'INSERT DATA { <http://c> <http://p> "3" } ; DELETE DATA { <http://a> <http://p> "1" }',
                            cb,
                        );
                    },
                    (err) => {
                        expectNoError(err);
                        store.execute("SELECT ?s { ?s ?p ?o }", (queryErr, results) => {
                            expectNoError(queryErr);
                            expect(results.map((r) => r.s.value)).toEqual(["http://c"]);
                        });
                    },
                    done,
                );
            });
        });
    });

    describe("loading", () => {
        it("should report unparseable data via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.load("text/turtle", "not turtle @@", cb);
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should report invalid JSON-LD via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.load("application/ld+json", '{"@context": 5, "@id": "http://a"}', cb);
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should report a missing file via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.load(
                            "text/turtle",
                            require("url").pathToFileURL(__dirname + "/does-not-exist.ttl").href,
                            cb,
                        );
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should report a failure while storing parsed quads via the callback", (done) => {
            withStore(null, (store) => {
                // a parser that produces a quad without predicate and object
                store.registerParser("x-test/broken", {
                    parse: function (data, graph, options, callback) {
                        callback(null, [{ subject: { token: "uri", value: "http://a" }, graph: graph }]);
                    },
                });
                callsBackOnce(
                    (cb) => {
                        store.load("x-test/broken", "data", cb);
                    },
                    expectError,
                    done,
                );
            });
        });

        it("should store nothing when one quad of the batch is broken", (done) => {
            withStore(null, (store) => {
                store.registerParser("x-test/half-broken", {
                    parse: function (data, graph, options, callback) {
                        callback(null, [
                            {
                                subject: { token: "uri", value: "http://a" },
                                predicate: { token: "uri", value: "http://p" },
                                object: { token: "uri", value: "http://o" },
                                graph: graph,
                            },
                            { subject: { token: "uri", value: "http://b" }, graph: graph },
                        ]);
                    },
                });
                callsBackOnce(
                    (cb) => {
                        store.load("x-test/half-broken", "data", cb);
                    },
                    (err) => {
                        expectError(err);
                        store.execute("SELECT * { ?s ?p ?o }", (queryErr, results) => {
                            expect(results.length).toBe(0);
                        });
                    },
                    done,
                );
            });
        });

        it("should report an unknown media type via the callback", (done) => {
            withStore(null, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.load("foo/bar", "data", cb);
                    },
                    expectError,
                    done,
                );
            });
        });
    });

    // SPARQL 1.1 §17.3: an expression error in a FILTER removes the row; unsupported builtins are reported
    describe("FILTER expression errors", () => {
        const data = manyTriples;

        it("should drop the rows when a builtin fails on an unbound variable", (done) => {
            withStore(data, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('SELECT * { ?s ?p ?o FILTER(LANG(?nope) = "en") }', cb);
                    },
                    (err, results) => {
                        expectNoError(err);
                        expect(results.length).toBe(0);
                    },
                    done,
                );
            });
        });

        it("should drop the rows when a custom function throws", (done) => {
            withStore(data, (store) => {
                store.registerCustomFunction("broken", () => {
                    throw new TypeError("bug in a custom function");
                });
                callsBackOnce(
                    (cb) => {
                        store.execute("SELECT * { ?s ?p ?o FILTER(custom:broken(?o)) }", cb);
                    },
                    (err, results) => {
                        expectNoError(err);
                        expect(results.length).toBe(0);
                    },
                    done,
                );
            });
        });

        it("should report an unsupported builtin as an error", (done) => {
            withStore(data, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('SELECT * { ?s ?p ?o FILTER(COALESCE(?o) = "1") }', cb);
                    },
                    (err) => {
                        expectError(err);
                        expect(err.name).toBe("NonSupportedSparqlFeatureError");
                    },
                    done,
                );
            });
        });

        it("should report an unsupported builtin in a BIND as an error", (done) => {
            withStore(data, (store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute("SELECT * { ?s ?p ?o BIND(COALESCE(?o) AS ?x) }", cb);
                    },
                    (err) => {
                        expectError(err);
                        expect(err.name).toBe("NonSupportedSparqlFeatureError");
                    },
                    done,
                );
            });
        });
    });

    describe("expression errors outside FILTER and BIND", () => {
        const withBrokenFunction = function (cb) {
            withStore(manyTriples, (store) => {
                store.registerCustomFunction("broken", () => {
                    throw new Error("bug in a custom function");
                });
                cb(store);
            });
        };

        const noErrorCases = {
            "in a projected expression": "SELECT (LANG(?nope) AS ?x) { ?s ?p ?o }",
            "in ORDER BY": "SELECT ?s { ?s ?p ?o } ORDER BY LANG(?nope)",
            "from a custom function in ORDER BY": "SELECT ?s { ?s ?p ?o } ORDER BY custom:broken(?o)",
            "from a custom function in an aggregate": "SELECT (SUM(custom:broken(?o)) AS ?x) { ?s ?p ?o }",
            "from a custom function in GROUP BY": "SELECT ?k { ?s ?p ?o } GROUP BY (custom:broken(?o) AS ?k)",
        };

        Object.keys(noErrorCases).forEach((name) => {
            it("should call back without an error " + name, (done) => {
                withBrokenFunction((store) => {
                    callsBackOnce(
                        (cb) => {
                            store.execute(noErrorCases[name], cb);
                        },
                        expectNoError,
                        done,
                    );
                });
            });
        });

        // SPARQL 1.1 §17.2: true || error is true
        it("should keep a row when the other operand of || is true", (done) => {
            withBrokenFunction((store) => {
                callsBackOnce(
                    (cb) => {
                        store.execute('SELECT ?o { ?s ?p ?o FILTER(?o = "1" || custom:broken(?o)) }', cb);
                    },
                    (err, results) => {
                        expectNoError(err);
                        expect(results.map((r) => r.o.value)).toEqual(["1"]);
                    },
                    done,
                );
            });
        });

        const unsupportedCases = {
            "in a projected expression": "SELECT (COALESCE(?o) AS ?x) { ?s ?p ?o }",
            "in ORDER BY": "SELECT ?s { ?s ?p ?o } ORDER BY COALESCE(?o)",
        };

        Object.keys(unsupportedCases).forEach((name) => {
            it("should report an unsupported builtin " + name, (done) => {
                withStore(manyTriples, (store) => {
                    callsBackOnce(
                        (cb) => {
                            store.execute(unsupportedCases[name], cb);
                        },
                        (err) => {
                            expectError(err);
                            expect(err.name).toBe("NonSupportedSparqlFeatureError");
                        },
                        done,
                    );
                });
            });
        });
    });

    // SPARQL 1.1 §18.5 (Extend): an error in a BIND expression leaves the variable unbound
    describe("BIND expression errors", () => {
        const data = '<http://a> <http://p> "1" . <http://b> <http://p> "2"';

        const expectRowsWithUnboundX = function (err, results) {
            expectNoError(err);
            expect(results.length).toBe(2);
            results.forEach((row) => {
                expect(row.x == null).toBe(true);
            });
        };

        const cases = {
            "in a basic graph pattern": "SELECT * { ?s ?p ?o BIND(" + XSD_INTEGER + '("abc") AS ?x) }',
            "from an unbound variable": "SELECT * { ?s ?p ?o BIND(LANG(?nope) AS ?x) }",
            "after OPTIONAL":
                "SELECT * { ?s ?p ?o OPTIONAL { ?s <http://q> ?z } BIND(" + XSD_INTEGER + '("abc") AS ?x) }',
            "after UNION": 'SELECT * { { ?s ?p "1" } UNION { ?s ?p "2" } BIND(' + XSD_INTEGER + '("abc") AS ?x) }',
            "after a JOIN": "SELECT * { { ?s ?p ?o } { ?s ?p ?o2 } BIND(" + XSD_INTEGER + '("abc") AS ?x) }',
        };

        Object.keys(cases).forEach((name) => {
            it("should keep the rows and leave the variable unbound " + name, (done) => {
                withStore(data, (store) => {
                    callsBackOnce(
                        (cb) => {
                            store.execute(cases[name], cb);
                        },
                        expectRowsWithUnboundX,
                        done,
                    );
                });
            });
        });
    });
});
