const Store = require("../src/store");

// Unsubscribing from the events API removes exactly the listener passed in. Listeners are told
// apart by identity: closures with the same source text (from a factory, or the store's own
// adapters and node observers) must not collide.

const withStore = function (cb) {
    new Store.Store((err, store) => {
        expect(err).toBe(null);
        cb(store);
    });
};

const insertAB = function (store, cb) {
    store.execute("INSERT DATA { <http://a> <http://p> <http://o1> . <http://b> <http://p> <http://o2> }", (err) => {
        expect(err).toBe(null);
        cb();
    });
};

describe("CallbacksBackend", () => {
    describe("#observeQuery()", () => {
        describe("via a query", () => {
            it("should call the ready callback after the initial result", (done) => {
                withStore((store) => {
                    // more solutions than the iteration helpers handle without yielding
                    const triples = [];
                    for (let i = 0; i < 300; i++) {
                        triples.push("<http://a> <http://p> <http://o" + i + "> .");
                    }
                    store.execute("INSERT DATA { " + triples.join(" ") + " }", (err) => {
                        expect(err).toBe(null);
                        const calls = [];
                        store.startObservingQuery(
                            "SELECT ?o { <http://a> <http://p> ?o }",
                            (results) => {
                                calls.push(results.length);
                            },
                            () => {
                                expect(calls).toEqual([300]);
                                done();
                            },
                        );
                    });
                });
            });

            it("should call the ready callback when the listener throws on the initial result", async () => {
                const store = await new Promise(withStore);
                await jasmine.spyOnGlobalErrorsAsync(async (globalErrorSpy) => {
                    const sentinel = new Error("thrown by the listener");
                    let ready = 0;
                    try {
                        store.startObservingQuery(
                            "SELECT ?o { <http://a> <http://p> ?o }",
                            () => {
                                throw sentinel;
                            },
                            () => {
                                ready++;
                            },
                        );
                    } catch (e) {
                        expect(e).toBe(sentinel);
                    }
                    await new Promise((resolve) => {
                        setTimeout(resolve, 50);
                    });
                    expect(ready).toBe(1);
                });
            });

            it("should pass the error of the initial query to the ready callback", (done) => {
                withStore((store) => {
                    insertAB(store, () => {
                        let calls = 0;
                        store.startObservingQuery(
                            // parses, but fails when it runs: ?o is neither grouped nor aggregated
                            "SELECT ?o { ?s ?p ?o } GROUP BY ?s",
                            () => {
                                calls++;
                            },
                            (err) => {
                                expect(err instanceof Error).toBe(true);
                                expect(err.message).toBe("Incompatible Group and Projection variables");
                                expect(calls).toBe(0);
                                store.startObservingQuery(
                                    "SELECT ?o { ?s ?p ?o }",
                                    () => {
                                        calls++;
                                    },
                                    (observeErr) => {
                                        expect(observeErr).toBe(null);
                                        expect(calls).toBe(1);
                                        done();
                                    },
                                );
                            },
                        );
                    });
                });
            });

            describe("should pass the error to the ready callback and register nothing", () => {
                const expectRejectedObservation = async function (query, errorName) {
                    const store = await new Promise(withStore);
                    const backend = store.engine.callbacksBackend;
                    let calls = 0;
                    const errors = [];
                    store.startObservingQuery(
                        query,
                        () => {
                            calls++;
                        },
                        (err) => {
                            errors.push(err);
                        },
                    );
                    await new Promise((resolve) => {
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
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        await expectRejectedObservation(testCase.query, testCase.errorName);
                    });
                });
            });

            it("should throw the error without a ready callback and register nothing", async () => {
                const store = await new Promise(withStore);

                expect(() => {
                    store.startObservingQuery("SELECT ?o { ?s ?p ?o", () => {});
                }).toThrowMatching((e) => e.name === "SyntaxError");
                expect(store.engine.callbacksBackend.queriesList).toEqual([]);
            });

            it("should notify a query with PREFIX and BASE declarations", (done) => {
                withStore((store) => {
                    const query = "BASE <http://a/dir/> PREFIX ex: <http://example/> SELECT ?o { <s> ex:p ?o }";
                    const calls = [];
                    store.startObservingQuery(query, (results) => {
                        calls.push(results.map((solution) => solution.o.value));
                        if (calls.length === 1) {
                            // insert only after the first call, or the two calls may swap
                            expect(calls[0]).toEqual([]);
                            store.execute("INSERT DATA { <http://a/dir/s> <http://example/p> <http://o1> }", (err) => {
                                expect(err).toBe(null);
                            });
                        } else {
                            expect(calls[1]).toEqual(["http://o1"]);
                            done();
                        }
                    });
                });
            });
        });
    });

    describe("#sendNotification()", () => {
        describe("via a query", () => {
            it("should report only quads the store had", (done) => {
                withStore((store) => {
                    const events = [];
                    insertAB(store, () => {
                        store.subscribe(
                            "http://a",
                            null,
                            null,
                            null,
                            (event, triples) => {
                                events.push(event + " " + triples.length);
                            },
                            () => {
                                store.execute("DELETE DATA { <http://a> <http://p> <http://none> }", (err) => {
                                    expect(err).toBe(null);
                                    store.execute(
                                        "DELETE { ?s <http://p> <http://o1> . ?s <http://p> <http://none> } WHERE { ?s <http://p> ?o }",
                                        (deleteWhereErr) => {
                                            expect(deleteWhereErr).toBe(null);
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
    });

    describe("#stopObservingNode()", () => {
        describe("via a query", () => {
            it("should keep notifying the other nodes after stopObservingNode", (done) => {
                withStore((store) => {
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
                            insertAB(store, () => {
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

            it("should be removed from every node by stopObservingNode", (done) => {
                withStore((store) => {
                    let calls = 0;
                    const listener = function () {
                        calls++;
                        if (calls === 1) {
                            store.startObservingNode("http://b", listener);
                        } else if (calls === 2) {
                            store.stopObservingNode(listener);
                            insertAB(store, () => {
                                expect(calls).toBe(2);
                                done();
                            });
                        }
                    };
                    store.startObservingNode("http://a", listener);
                });
            });
        });
    });

    describe("#stopObservingQuery()", () => {
        describe("via a query", () => {
            it("should keep notifying the other queries after stopObservingQuery", (done) => {
                withStore((store) => {
                    const queryA = "SELECT ?o { <http://a> <http://p> ?o }";
                    const queryB = "SELECT ?o { <http://b> <http://p> ?o }";
                    let resultsA = [];
                    let resultsB = [];
                    store.startObservingQuery(
                        queryA,
                        (results) => {
                            resultsA.push(results);
                        },
                        () => {
                            store.startObservingQuery(
                                queryB,
                                (results) => {
                                    resultsB.push(results);
                                },
                                () => {
                                    store.stopObservingQuery(queryA);
                                    resultsA = [];
                                    resultsB = [];
                                    insertAB(store, () => {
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

            it("should be removed by stopObservingQuery, with every callback of the query", (done) => {
                withStore((store) => {
                    const query = "SELECT ?o { <http://a> <http://p> ?o }";
                    let calls = [];
                    store.startObservingQuery(
                        query,
                        () => {
                            calls.push(1);
                        },
                        () => {
                            store.startObservingQuery(
                                query,
                                () => {
                                    calls.push(2);
                                },
                                () => {
                                    store.stopObservingQuery(query);
                                    calls = [];
                                    insertAB(store, () => {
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

    describe("#unsubscribe()", () => {
        describe("via a query", () => {
            it("should remove only the given listener when listeners share their source text", (done) => {
                withStore((store) => {
                    const makeListener = function (log) {
                        return function (event, triples) {
                            log.push(event);
                        };
                    };
                    const eventsA = [];
                    const eventsB = [];
                    const listenerA = makeListener(eventsA);
                    const listenerB = makeListener(eventsB);
                    store.subscribe("http://a", null, null, null, listenerA, () => {
                        store.subscribe("http://b", null, null, null, listenerB, () => {
                            store.unsubscribe(listenerA);
                            insertAB(store, () => {
                                expect(eventsA).toEqual([]);
                                expect(eventsB).toEqual(["added"]);
                                done();
                            });
                        });
                    });
                });
            });

            it("should be removed from every pattern by unsubscribe", (done) => {
                withStore((store) => {
                    const events = [];
                    const listener = function (event) {
                        events.push(event);
                    };
                    store.subscribe("http://a", null, null, null, listener, () => {
                        store.subscribe("http://b", null, null, null, listener, () => {
                            store.unsubscribe(listener);
                            insertAB(store, () => {
                                expect(events).toEqual([]);
                                done();
                            });
                        });
                    });
                });
            });
        });
    });
});
