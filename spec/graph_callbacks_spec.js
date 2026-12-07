const Store = require("../src/store");

// Unsubscribing from the events API removes exactly the listener passed in. Listeners are told
// apart by identity: closures with the same source text (from a factory, or the store's own
// adapters and node observers) must not collide.

const withStore = function (cb) {
    new Store.Store(function (err, store) {
        expect(err).toBe(null);
        cb(store);
    });
};

const insertAB = function (store, cb) {
    store.execute(
        "INSERT DATA { <http://a> <http://p> <http://o1> . <http://b> <http://p> <http://o2> }",
        function (err) {
            expect(err).toBe(null);
            cb();
        },
    );
};

describe("Events API", function () {
    describe("unsubscribing", function () {
        it("should keep notifying the other queries after stopObservingQuery", function (done) {
            withStore(function (store) {
                const queryA = "SELECT ?o { <http://a> <http://p> ?o }";
                const queryB = "SELECT ?o { <http://b> <http://p> ?o }";
                let resultsA = [];
                let resultsB = [];
                store.startObservingQuery(
                    queryA,
                    function (results) {
                        resultsA.push(results);
                    },
                    function () {
                        store.startObservingQuery(
                            queryB,
                            function (results) {
                                resultsB.push(results);
                            },
                            function () {
                                store.stopObservingQuery(queryA);
                                resultsA = [];
                                resultsB = [];
                                insertAB(store, function () {
                                    expect(resultsA.length).toBe(0);
                                    expect(resultsB.length).toBe(1);
                                    expect(resultsB[0].length).toBe(1);
                                    expect(resultsB[0][0].o.value).toBe("http://o2");
                                    done();
                                });
                            },
                        );
                    },
                );
            });
        });

        it("should keep notifying the other nodes after stopObservingNode", function (done) {
            withStore(function (store) {
                let nodesA = [];
                const nodesB = [];
                let started = false;
                // each observer is first called with the current node, once it is registered
                const listenerA = function (node) {
                    nodesA.push(node);
                    if (!started) {
                        started = true;
                        store.startObservingNode("http://b", listenerB);
                    }
                };
                const listenerB = function (node) {
                    nodesB.push(node);
                    if (nodesB.length === 1) {
                        store.stopObservingNode(listenerA);
                        nodesA = [];
                        insertAB(store, function () {
                            expect(nodesA.length).toBe(0);
                            expect(nodesB.length).toBe(2);
                            expect(nodesB[1].toArray().length).toBe(1);
                            done();
                        });
                    }
                };
                store.startObservingNode("http://a", listenerA);
            });
        });

        it("should remove only the given listener when listeners share their source text", function (done) {
            withStore(function (store) {
                const makeListener = function (log) {
                    return function (event, triples) {
                        log.push(event);
                    };
                };
                const eventsA = [];
                const eventsB = [];
                const listenerA = makeListener(eventsA);
                const listenerB = makeListener(eventsB);
                store.subscribe("http://a", null, null, null, listenerA, function () {
                    store.subscribe("http://b", null, null, null, listenerB, function () {
                        store.unsubscribe(listenerA);
                        insertAB(store, function () {
                            expect(eventsA).toEqual([]);
                            expect(eventsB).toEqual(["added"]);
                            done();
                        });
                    });
                });
            });
        });

        describe("a listener registered more than once", function () {
            it("should be removed from every pattern by unsubscribe", function (done) {
                withStore(function (store) {
                    const events = [];
                    const listener = function (event) {
                        events.push(event);
                    };
                    store.subscribe("http://a", null, null, null, listener, function () {
                        store.subscribe("http://b", null, null, null, listener, function () {
                            store.unsubscribe(listener);
                            insertAB(store, function () {
                                expect(events).toEqual([]);
                                done();
                            });
                        });
                    });
                });
            });

            it("should be removed from every node by stopObservingNode", function (done) {
                withStore(function (store) {
                    let calls = 0;
                    const listener = function () {
                        calls++;
                        if (calls === 1) {
                            store.startObservingNode("http://b", listener);
                        } else if (calls === 2) {
                            store.stopObservingNode(listener);
                            insertAB(store, function () {
                                expect(calls).toBe(2);
                                done();
                            });
                        }
                    };
                    store.startObservingNode("http://a", listener);
                });
            });

            it("should be removed by stopObservingQuery, with every callback of the query", function (done) {
                withStore(function (store) {
                    const query = "SELECT ?o { <http://a> <http://p> ?o }";
                    let calls = [];
                    store.startObservingQuery(
                        query,
                        function () {
                            calls.push(1);
                        },
                        function () {
                            store.startObservingQuery(
                                query,
                                function () {
                                    calls.push(2);
                                },
                                function () {
                                    store.stopObservingQuery(query);
                                    calls = [];
                                    insertAB(store, function () {
                                        expect(calls).toEqual([]);
                                        done();
                                    });
                                },
                            );
                        },
                    );
                });
            });
        });
    });

    describe("deleted events", function () {
        it("should report only quads the store had", function (done) {
            withStore(function (store) {
                const events = [];
                insertAB(store, function () {
                    store.subscribe(
                        "http://a",
                        null,
                        null,
                        null,
                        function (event, triples) {
                            events.push(event + " " + triples.length);
                        },
                        function () {
                            store.execute("DELETE DATA { <http://a> <http://p> <http://none> }", function (err) {
                                expect(err).toBe(null);
                                store.execute(
                                    "DELETE { ?s <http://p> <http://o1> . ?s <http://p> <http://none> } WHERE { ?s <http://p> ?o }",
                                    function (err) {
                                        expect(err).toBe(null);
                                        expect(events).toEqual(["deleted 1"]);
                                        done();
                                    },
                                );
                            });
                        },
                    );
                });
            });
        });
    });

    describe("observed queries", function () {
        it("should call the ready callback after the initial result", function (done) {
            withStore(function (store) {
                // more solutions than the iteration helpers handle without yielding
                const triples = [];
                for (let i = 0; i < 300; i++) {
                    triples.push("<http://a> <http://p> <http://o" + i + "> .");
                }
                store.execute("INSERT DATA { " + triples.join(" ") + " }", function (err) {
                    expect(err).toBe(null);
                    const calls = [];
                    store.startObservingQuery(
                        "SELECT ?o { <http://a> <http://p> ?o }",
                        function (results) {
                            calls.push(results.length);
                        },
                        function () {
                            expect(calls).toEqual([300]);
                            done();
                        },
                    );
                });
            });
        });

        it("should call the ready callback when the listener throws on the initial result", async function () {
            const store = await new Promise(withStore);
            await jasmine.spyOnGlobalErrorsAsync(async function (globalErrorSpy) {
                const sentinel = new Error("thrown by the listener");
                let ready = 0;
                try {
                    store.startObservingQuery(
                        "SELECT ?o { <http://a> <http://p> ?o }",
                        function () {
                            throw sentinel;
                        },
                        function () {
                            ready++;
                        },
                    );
                } catch (e) {
                    expect(e).toBe(sentinel);
                }
                await new Promise(function (resolve) {
                    setTimeout(resolve, 50);
                });
                expect(ready).toBe(1);
            });
        });

        it("should pass the error of the initial query to the ready callback", function (done) {
            withStore(function (store) {
                insertAB(store, function () {
                    let calls = 0;
                    store.startObservingQuery(
                        // parses, but fails when it runs: ?o is neither grouped nor aggregated
                        "SELECT ?o { ?s ?p ?o } GROUP BY ?s",
                        function () {
                            calls++;
                        },
                        function (err) {
                            expect(err instanceof Error).toBe(true);
                            expect(err.message).toBe("Incompatible Group and Projection variables");
                            expect(calls).toBe(0);
                            store.startObservingQuery(
                                "SELECT ?o { ?s ?p ?o }",
                                function () {
                                    calls++;
                                },
                                function (err) {
                                    expect(err).toBe(null);
                                    expect(calls).toBe(1);
                                    done();
                                },
                            );
                        },
                    );
                });
            });
        });

        describe("should pass the error to the ready callback and register nothing", function () {
            const expectRejectedObservation = async function (query, errorName) {
                const store = await new Promise(withStore);
                const backend = store.engine.callbacksBackend;
                let calls = 0;
                const errors = [];
                store.startObservingQuery(
                    query,
                    function () {
                        calls++;
                    },
                    function (err) {
                        errors.push(err);
                    },
                );
                await new Promise(function (resolve) {
                    insertAB(store, resolve);
                });
                expect(errors.length).toBe(1);
                expect(errors[0]).toEqual(jasmine.any(Error));
                expect(errors[0].name).toBe(errorName);
                expect(calls).toBe(0);
                expect(backend.queriesList).toEqual([]);
            };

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
            ].forEach(function (testCase) {
                it(testCase.name, async function () {
                    await expectRejectedObservation(testCase.query, testCase.errorName);
                });
            });
        });

        it("should throw the error without a ready callback and register nothing", async function () {
            const store = await new Promise(withStore);

            expect(function () {
                store.startObservingQuery("SELECT ?o { ?s ?p ?o", function () {});
            }).toThrowMatching(function (e) {
                return e.name === "SyntaxError";
            });
            expect(store.engine.callbacksBackend.queriesList).toEqual([]);
        });

        it("should notify a query with PREFIX and BASE declarations", function (done) {
            withStore(function (store) {
                const query = "BASE <http://a/dir/> PREFIX ex: <http://example/> SELECT ?o { <s> ex:p ?o }";
                const calls = [];
                store.startObservingQuery(query, function (results) {
                    calls.push(
                        results.map(function (solution) {
                            return solution.o.value;
                        }),
                    );
                    if (calls.length === 1) {
                        // insert only after the first call, or the two calls may swap
                        expect(calls[0]).toEqual([]);
                        store.execute(
                            "INSERT DATA { <http://a/dir/s> <http://example/p> <http://o1> }",
                            function (err) {
                                expect(err).toBe(null);
                            },
                        );
                    } else {
                        expect(calls[1]).toEqual(["http://o1"]);
                        done();
                    }
                });
            });
        });
    });
});
