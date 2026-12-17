const path = require("node:path");
const url = require("node:url");

const { NetworkTransport } = require("../src/network_transport");
const Store = require("../src/store");

const { rejection } = require("./helpers/promises_helper");
const { iri, literal, NS, parsedLiteral, quad } = require("./helpers/term_helper");

// the callback method as a promise
const subscribePromise = (store, subject, listener) =>
    new Promise((resolve) => {
        store.subscribe(subject, null, null, null, listener, resolve);
    });

describe("Store", () => {
    // two people who know each other
    const people = {
        alice: ':alice rdf:type foaf:Person ; foaf:name "Alice" ; foaf:mbox <mailto:alice@work> ; foaf:knows :bob .',
        bob: ':bob rdf:type foaf:Person ; foaf:name "Bob" ; foaf:knows :alice ; foaf:mbox <mailto:bob@home> .',
    };

    // inserts the triples of a person into the given graph, or into the default graph
    const insertPerson = async function (store, name, graph) {
        const prefixes =
            "PREFIX foaf: <http://xmlns.com/foaf/0.1/> PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> PREFIX : <http://example.org/people/> ";
        const data = graph ? "GRAPH <" + graph + "> { " + people[name] + " }" : people[name];
        await store.promises.execute(prefixes + "INSERT DATA { " + data + " }");
    };

    // two triples about ex:Alice; the store must map the prefix ex to http://example.org/people/
    const aliceGraph = function (store) {
        const graph = store.rdf.createGraph();
        graph.add(
            store.rdf.createTriple(
                store.rdf.createNamedNode(store.rdf.resolve("ex:Alice")),
                store.rdf.createNamedNode(store.rdf.resolve("foaf:name")),
                store.rdf.createLiteral("alice"),
            ),
        );

        graph.add(
            store.rdf.createTriple(
                store.rdf.createNamedNode(store.rdf.resolve("ex:Alice")),
                store.rdf.createNamedNode(store.rdf.resolve("foaf:knows")),
                store.rdf.createNamedNode(store.rdf.resolve("ex:Bob")),
            ),
        );
        return graph;
    };

    describe("#promises.create()", () => {
        it("should resolve to a store with promise methods", async () => {
            const store = await Store.promises.create();

            expect(store).toEqual(jasmine.any(Store.Store));
            expect(store.promises.execute).toEqual(jasmine.any(Function));
        });

        it("should pass options to the store", async () => {
            const store = await Store.promises.create({ unionDefaultGraph: true });
            await store.promises.execute(
                "INSERT DATA { GRAPH <http://example/g> { <http://example/a> <http://example/p> 1 } }",
            );

            const result = await store.promises.execute("ASK { <http://example/a> ?p ?o }");

            expect(result).toBe(true);
        });

        it("should leave the caller's options unchanged", async () => {
            const options = { treeOrder: 4 };

            await Store.promises.create(options);

            expect(options).toEqual({ treeOrder: 4 });
        });
    });

    describe("#clear()", () => {
        it("should clear the default graph (Clear)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            await store.promises.insert(aliceGraph(store), "ex:alice");

            let graph = await store.promises.node("ex:Alice", "ex:alice");
            expect(graph.toArray().length).toBe(2);

            await store.promises.clear("ex:alice");

            graph = await store.promises.node("ex:Alice");
            expect(graph.toArray().length).toBe(0);

            await store.promises.close();
        });
    });

    describe("#delete()", () => {
        it("should delete a graph from the default graph (Delete1)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            await store.promises.insert(aliceGraph(store));

            let graph = await store.promises.node("ex:Alice");
            expect(graph.toArray().length).toBe(2);

            await store.promises.delete(graph);

            graph = await store.promises.node("ex:Alice");
            expect(graph.toArray().length).toBe(0);

            await store.promises.close();
        });

        it("should delete a graph from a named graph (Delete2)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            await store.promises.insert(aliceGraph(store), "ex:alice");

            let graph = await store.promises.node("ex:Alice", "ex:alice");
            expect(graph.toArray().length).toBe(2);

            await store.promises.delete(graph, "ex:alice");

            graph = await store.promises.node("ex:Alice");
            expect(graph.toArray().length).toBe(0);

            await store.promises.close();
        });
    });

    describe("#execute()", () => {
        // the title of book3
        const book3Title = "<http://example/book3> <http://example.com/vocab#title> <http://test.com/example>";

        it("should insert a triple and select it", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.execute("INSERT DATA { " + book3Title + " }");

            const results = await store.promises.execute("SELECT * { ?s ?p ?o }");
            expect(results.length).toBe(1);
            expect(results[0].s.value).toBe("http://example/book3");
            expect(results[0].p.value).toBe("http://example.com/vocab#title");
            expect(results[0].o.value).toBe("http://test.com/example");

            await store.promises.close();
        });

        it("should insert a triple and select it with B-tree order 50", async () => {
            const store = await Store.promises.create({ treeOrder: 50, name: "test", overwrite: true });

            await store.promises.execute("INSERT DATA { " + book3Title + " }");

            const results = await store.promises.execute("SELECT * { ?s ?p ?o }");
            expect(results.length).toBe(1);
            expect(results[0].s.value).toBe("http://example/book3");
            expect(results[0].p.value).toBe("http://example.com/vocab#title");
            expect(results[0].o.value).toBe("http://test.com/example");

            await store.promises.close();
        });

        it("should execute requests that end in whitespace", async () => {
            const store = await Store.promises.create();
            const requests = [
                "INSERT DATA { <http://example/s> <http://example/p> <http://example/o> }\n",
                "CREATE SILENT GRAPH <http://example/g> ;\n# comment\n",
                "DELETE WHERE { ?s ?p ?o }\n",
                "CLEAR DEFAULT\n",
                "DROP SILENT GRAPH <http://example/g>\t\n",
                "CREATE GRAPH <http://example/g2> ;\nCLEAR SILENT GRAPH <http://example/g2>\n\n",
            ];
            for (let i = 0; i < requests.length; i++) {
                await expectAsync(store.promises.execute(requests[i]))
                    .withContext(JSON.stringify(requests[i]))
                    .toBeResolved();
            }
        });

        it("should report a VALUES block after the query as not supported, not as a syntax error", async () => {
            const store = await Store.promises.create();
            await store.promises.execute(
                "INSERT DATA { <http://example/a> <http://example/p> 1 . <http://example/b> <http://example/p> 2 }",
            );
            const queries = [
                "SELECT ?s { ?s ?p ?o } VALUES ?s { <http://example/a> }\n",
                "SELECT ?s { ?s ?p ?o } VALUES (?s) { (<http://example/a>) }",
                "PREFIX ex: <http://example/> SELECT ?s { ?s ?p ?o } VALUES ?s { ex:a }",
                "PREFIX ex: <http://example/> SELECT ?s { ?s ?p ?o } VALUES (?s) { (ex:a) }",
            ];
            for (let i = 0; i < queries.length; i++) {
                await expectAsync(store.promises.execute(queries[i]))
                    .withContext(JSON.stringify(queries[i]))
                    .toBeRejectedWith(jasmine.objectContaining({ name: "NonSupportedSparqlFeatureError" }));
            }
        });

        it("should report an inline VALUES block as not supported, not as a syntax error", async () => {
            const store = await Store.promises.create();
            const queries = [
                "SELECT ?s { VALUES ?s { <http://example/a> } ?s ?p ?o }",
                "PREFIX ex: <http://example/> SELECT ?s { VALUES ?s { ex:a } ?s ?p ?o }",
                "PREFIX ex: <http://example/> SELECT ?s { VALUES (?s) { (ex:a) } ?s ?p ?o }",
            ];
            for (let i = 0; i < queries.length; i++) {
                await expectAsync(store.promises.execute(queries[i]))
                    .withContext(JSON.stringify(queries[i]))
                    .toBeRejectedWith(jasmine.objectContaining({ name: "NonSupportedSparqlFeatureError" }));
            }
        });

        it("should report the position of a syntax error in the query text", async () => {
            const store = await Store.promises.create();

            const err = await rejection(store.promises.execute("# comment\n\nSELECT ?s WHERE { ?s ?p }"));

            expect(err && err.name).toBe("SyntaxError");
            expect(err && err.location && err.location.start).toEqual(
                jasmine.objectContaining({ offset: 35, line: 3, column: 25 }),
            );
        });

        it("should report the position of a syntax error after \\u escapes in the query text", async () => {
            const store = await Store.promises.create();

            const sameLine = await rejection(store.promises.execute('SELECT ?s { ?s ?p "\\u00e9\\u00e9" . ?s ?p }'));

            expect(sameLine && sameLine.location && sameLine.location.start).toEqual(
                jasmine.objectContaining({ offset: 41, line: 1, column: 42 }),
            );

            const nextLine = await rejection(store.promises.execute('SELECT ?s { ?s ?p "\\u00e9" .\n?s ?p }'));

            expect(nextLine && nextLine.location && nextLine.location.start).toEqual(
                jasmine.objectContaining({ offset: 35, line: 2, column: 7 }),
            );
        });

        it("should bind GRAPH variables to the graph names", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.load(
                "text/n3",
                '@prefix dc: <http://purl.org/dc/elements/1.1/> .\
                 <http://example.org/bob>    dc:publisher  "Bob Hacker" .\
                <http://example.org/alice>  dc:publisher  "Alice Hacker" .',
            );

            await store.promises.load(
                "text/n3",
                '@prefix foaf: <http://xmlns.com/foaf/0.1/> .\
                            _:a foaf:name "Bob" .\
                        _:a foaf:mbox <mailto:bob@oldcorp.example.org> .',
                "http://example.org/bob",
            );

            await store.promises.load(
                "text/n3",
                '@prefix foaf: <http://xmlns.com/foaf/0.1/> .\
                                _:a foaf:name "Alice" .\
                                _:a foaf:mbox <mailto:alice@work.example.org> .',
                "http://example.org/alice",
            );

            const results = await store.promises.execute(
                "PREFIX foaf: <http://xmlns.com/foaf/0.1/>\
                                            PREFIX dc: <http://purl.org/dc/elements/1.1/>\
                                            SELECT ?who ?g ?mbox\
                                        FROM <http://example.org/dft.ttl>\
                                            FROM NAMED <http://example.org/alice>\
                                            FROM NAMED <http://example.org/bob>\
                                            WHERE\
                                        {\
                                            ?g dc:publisher ?who .\
                                            GRAPH ?g { ?x foaf:mbox ?mbox }\
                                    }",
                ["https://github.com/antoniogarrote/rdfstore-js#default_graph"],
                ["http://example.org/alice", "http://example.org/bob"],
            );
            expect(results.length).toBe(2);

            // no ORDER BY: the order of the rows is not defined
            results.sort((a, b) => (a.who.value < b.who.value ? -1 : 1));
            expect(results[0].who.value).toBe("Alice Hacker");
            expect(results[0].g.value).toBe("http://example.org/alice");
            expect(results[0].mbox.value).toBe("mailto:alice@work.example.org");

            expect(results[1].who.value).toBe("Bob Hacker");
            expect(results[1].g.value).toBe("http://example.org/bob");
            expect(results[1].mbox.value).toBe("mailto:bob@oldcorp.example.org");
        });
    });

    describe("#getNetworkTransport()", () => {
        it("should be the default transport until one is set", async () => {
            const store = await Store.promises.create();

            const transport = store.getNetworkTransport();

            expect(transport).toBe(NetworkTransport);
        });
    });

    describe("#graph()", () => {
        it("should return the default graph and filter it", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice");
            await insertPerson(store, "bob");

            const graph = await store.promises.graph();

            const results = graph.filter(store.rdf.filters.describes("http://example.org/people/alice"));

            const resultsCount = results.toArray().length;

            const resultsSubject = results.filter(store.rdf.filters.s("http://example.org/people/alice"));
            const resultsObject = results.filter(store.rdf.filters.o("http://example.org/people/alice"));

            expect(resultsObject.toArray().length).toBe(1);
            expect(resultsObject.toArray().length + resultsSubject.toArray().length).toBe(resultsCount);

            await store.promises.close();
        });

        it("should return the default graph and a named graph", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice", "http://example.org/people/alice");
            await insertPerson(store, "bob", "http://example.org/people/bob");

            const graph = await store.promises.graph();
            expect(graph.toArray().length).toBe(0);

            const results = await store.promises.graph("http://example.org/people/alice");
            expect(results.toArray().length).toBe(4);

            await store.promises.close();
        });
    });

    describe("#insert()", () => {
        it("should insert a graph into the default graph (Insert1)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            await store.promises.insert(aliceGraph(store));

            const graph = await store.promises.node("ex:Alice");
            expect(graph.toArray().length).toBe(2);

            await store.promises.close();
        });

        it("should insert a graph into a named graph (Insert2)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            await store.promises.insert(aliceGraph(store), "ex:alice");

            const graph = await store.promises.node("ex:Alice", "ex:alice");
            expect(graph.toArray().length).toBe(2);

            await store.promises.close();
        });
    });

    describe("#load()", () => {
        it("should load JSON-LD into a named graph (Load1)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            store.setPrefix("ex", "http://example.org/people/");

            const input = {
                "@context": {
                    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
                    xsd: "http://www.w3.org/2001/XMLSchema#",
                    name: "http://xmlns.com/foaf/0.1/name",
                    age: { "@id": "http://xmlns.com/foaf/0.1/age", "@type": "xsd:integer" },
                    homepage: { "@id": "http://xmlns.com/foaf/0.1/homepage", "@type": "@id" },
                    ex: "http://example.org/people/",
                },
                "@id": "ex:john_smith",
                name: "John Smith",
                age: "41",
                homepage: "http://example.org/home/",
            };
            await store.promises.load("application/json", input, "ex:test");

            const graph = await store.promises.node("ex:john_smith", "ex:test");
            expect(graph.toArray().length).toBe(3);

            await store.promises.close();
        });

        // data: two subjects, as blank nodes or IRIs; loadArgs: the arguments after the data
        [
            {
                name: "should load N3 into a named graph (Load3)",
                data: '_:a <http://test.com/p1> "test". _:a <http://test.com/p2> "test2". _:b <http://test.com/p1> "test" .',
                loadArgs: ["ex:test"],
                query: "select ?s { GRAPH <http://example.org/examples/test> { ?s ?p ?o } }",
            },
            {
                name: "should load N3 into the graph given in the options (Load5)",
                data: '_:a <http://test.com/p1> "test". _:a <http://test.com/p2> "test2". _:b <http://test.com/p1> "test" .',
                loadArgs: [{ graph: "ex:test" }],
                query: "select ?s { GRAPH <http://example.org/examples/test> { ?s ?p ?o } }",
            },
            {
                name: "should resolve relative IRIs against the baseURI option (Load5b)",
                data: '<#me> <http://test.com/p1> "test". <http://test.com/something#me> <http://test.com/p2> "test2". _:b <http://test.com/p1> "test" .',
                loadArgs: [{ baseURI: "http://test.com/something" }],
                query: "select ?s { ?s ?p ?o }",
            },
            {
                name: "should load N3 with the baseURI and graph options (Load5c)",
                data: '<#me> <http://test.com/p1> "test". <http://test.com/something#me> <http://test.com/p2> "test2". _:b <http://test.com/p1> "test" .',
                loadArgs: [{ baseURI: "http://test.com/something", graph: "ex:test" }],
                query: "select ?s { GRAPH <http://example.org/examples/test> { ?s ?p ?o }  }",
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await Store.promises.create({ name: "test", overwrite: true });

                store.setPrefix("ex", "http://example.org/examples/");

                await store.promises.load("text/n3", testCase.data, ...testCase.loadArgs);

                const results = await store.promises.execute(testCase.query);
                const subjects = new Set(results.map((result) => result.s.value));
                expect(subjects.size).toBe(2);

                await store.promises.close();
            });
        });

        it("should store a JSON-LD triple loaded twice once (DuplicatedParsing)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            const data = { "@id": "http://test.com/me", "http://somproperty.org/prop": "data" };
            await store.promises.load("application/json", data);

            await store.promises.load("application/json", data);

            const results = await store.promises.execute("SELECT * { ?s ?p ?o }");
            expect(results.length).toBe(1);
            expect(results[0].s.value).toBe("http://test.com/me");

            await store.promises.close();
        });

        it("should load JSON-LD with every JSON-LD media type (ShouldLoadJSONLDWithAllMediaTypes)", async () => {
            const input = {
                "@type": "foaf:Person",
                "foaf:name": "Manu Sporny",
                "foaf:homepage": "http://manu.sporny.org/",
                "sioc:avatar": "http://twitter.com/account/profile_image/manusporny",
                "@context": {
                    "sioc:avatar": { "@type": "@id" },
                    "foaf:homepage": { "@type": "@id" },
                },
            };

            let jsonmedia = 0,
                jsonldmedia = 0;
            let store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.load("application/ld+json", input);

            let results = await store.promises.execute("SELECT * { ?s ?p ?o }");

            jsonmedia = results.length;
            expect(jsonmedia).toBeGreaterThan(0);

            store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.load("application/json", input);

            results = await store.promises.execute("SELECT * { ?s ?p ?o }");

            jsonldmedia = results.length;
            expect(jsonldmedia).toBeGreaterThan(0);

            expect(jsonldmedia).toBe(jsonmedia);
        });

        describe("should keep the quotes inside a literal", () => {
            [
                {
                    name: "for Turtle",
                    mediaType: "text/turtle",
                    data: '<http://example/s> <http://example/p> "say \\u0022hi\\u0022" .',
                },
                {
                    name: "for JSON-LD",
                    mediaType: "application/ld+json",
                    data: '{ "@id": "http://example/s", "http://example/p": "say \\u0022hi\\u0022" }',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();

                    await store.promises.load(testCase.mediaType, testCase.data);

                    const results = await store.promises.execute("SELECT ?o { ?s ?p ?o }");
                    const values = results.map((result) => result.o.value);

                    expect(values).toEqual(['say "hi"']);
                });
            });
        });

        // loadArgs: the arguments after the URI; query: the triples of the graph they name
        describe("should fetch a remote document", () => {
            [
                { name: "into the default graph", loadArgs: [], query: "SELECT * { ?s ?p ?o }" },
                {
                    name: "into the given graph",
                    loadArgs: ["http://example/g"],
                    query: "SELECT * { GRAPH <http://example/g> { ?s ?p ?o } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await Store.promises.create();
                    const transport = {
                        load: jasmine.createSpy("load").and.callFake((uri, accept, callback) => {
                            callback(null, {
                                headers: { "content-type": "text/turtle" },
                                data: "<http://example/s> <http://example/p> <http://example/o> .",
                            });
                        }),
                    };
                    store.setNetworkTransport(transport);

                    await store.promises.load("remote", "http://example/data", ...testCase.loadArgs);

                    const results = await store.promises.execute(testCase.query);

                    expect(transport.load).toHaveBeenCalledOnceWith(
                        "http://example/data",
                        jasmine.stringContaining("text/turtle"),
                        jasmine.any(Function),
                    );
                    expect(results.length).toBe(1);
                });
            });
        });

        it("should load a local file given as a file:// URL", async () => {
            const store = await Store.promises.create();
            const file = path.join(__dirname, "data", "with_comments.n3");

            await store.promises.load("text/n3", url.pathToFileURL(file).href);

            const results = await store.promises.execute("SELECT * { ?s ?p ?o }");

            expect(results.length).toBe(9);
        });

        it("should leave the caller's options unchanged", async () => {
            const store = await Store.promises.create();
            const options = { graph: NS.ex + "g", baseURI: NS.ex };

            await store.promises.load("text/turtle", '<d> <p> "4" .', options);

            expect(options).toEqual({ graph: NS.ex + "g", baseURI: NS.ex });
        });
    });

    describe("#node()", () => {
        it("should return the triples of a node", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice");
            await insertPerson(store, "bob");

            const graph = await store.promises.node("http://example.org/people/alice");
            expect(graph.toArray().length).toBe(4);

            await store.promises.close();
        });

        it("should return the triples of a node in a named graph", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice", "http://example.org/people/alice");
            await insertPerson(store, "bob", "http://example.org/people/bob");

            const graph = await store.promises.graph();
            expect(graph.toArray().length).toBe(0);

            const results = await store.promises.node(
                "http://example.org/people/alice",
                "http://example.org/people/alice",
            );
            expect(results.toArray().length).toBe(4);

            await store.promises.close();
        });
    });

    describe("#promises", () => {
        it("should be built once per store", async () => {
            const store = await Store.promises.create();
            const other = await Store.promises.create();

            const first = store.promises;
            const second = store.promises;

            expect(second).toBe(first);
            expect(other.promises).not.toBe(first);
        });

        it("should leave the callback methods working", (done) => {
            Store.create((err, store) => {
                expect(err).toBe(null);
                expect(store.promises.execute).toEqual(jasmine.any(Function));
                store.load("text/turtle", "<http://example/a> <http://example/p> 1 .", (loadErr, count) => {
                    expect(loadErr).toBe(null);
                    expect(count).toBe(1);
                    store.execute("ASK { <http://example/a> ?p ?o }", (askErr, result) => {
                        expect(askErr).toBe(null);
                        expect(result).toBe(true);
                        done();
                    });
                });
            });
        });
    });

    describe("#registerCustomFunction()", () => {
        // functionName: the name the function is registered under; call: how the FILTER calls it
        [
            {
                name: "should call a registered custom function in a FILTER (RegisterCustomFunction)",
                functionName: "my_addition",
                call: "custom:my_addition(?v1,?v2)",
            },
            {
                name: "should call a custom function registered under a URI",
                functionName: "http://test.com/my_addition",
                call: "<http://test.com/my_addition>(?v1,?v2)",
            },
            {
                name: "should call a custom function registered under a URI by its CURIE",
                functionName: "http://test.com/my_addition2",
                call: "test:my_addition2(?v1,?v2)",
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await Store.promises.create({ name: "test", overwrite: true });

                await store.promises.load(
                    "text/n3",
                    "@prefix test: <http://test.com/> .\
                     test:A test:prop 5.\
                     test:B test:prop 4.\
                     test:C test:prop 1.\
                     test:D test:prop 3.",
                );

                store.registerCustomFunction(testCase.functionName, (engine, args) => {
                    const v1 = engine.effectiveTypeValue(args[0]);
                    const v2 = engine.effectiveTypeValue(args[1]);
                    return engine.ebvBoolean(v1 + v2 < 5);
                });
                const results = await store.promises.execute(
                    "PREFIX test: <http://test.com/> SELECT * { ?x test:prop ?v1 . ?y test:prop ?v2 . filter(" +
                        testCase.call +
                        ") }",
                );
                expect(results.length).toBe(3);

                for (let i = 0; i < results.length; i++) {
                    expect(Number.parseInt(results[i].v1.value) + Number.parseInt(results[i].v2.value)).toBeLessThan(5);
                }
            });
        });

        it("should call a custom function inside an aggregate", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.load(
                "text/n3",
                "@prefix test: <http://test.com/> .\
                 test:A test:prop 1.\
                 test:A test:prop 2.\
                 test:B test:prop 5.",
            );

            store.registerCustomFunction("http://test.com/my_double", (engine, args) => {
                const v = engine.effectiveTypeValue(args[0]);
                return {
                    token: "literal",
                    type: "http://www.w3.org/2001/XMLSchema#integer",
                    value: "" + v * 2,
                };
            });
            const results = await store.promises.execute(
                "PREFIX test: <http://test.com/> SELECT ?x (SUM(test:my_double(?v)) AS ?sum) { ?x test:prop ?v } GROUP BY ?x",
            );
            expect(results.length).toBe(2);

            const sums = {};
            for (let i = 0; i < results.length; i++) {
                sums[results[i].x.value] = results[i].sum.value;
            }
            expect(sums["http://test.com/A"]).toBe("6");
            expect(sums["http://test.com/B"]).toBe("10");
        });

        it("should evaluate a custom function in a BIND expression", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: false });

            await store.promises.load(
                "text/n3",
                "@prefix test: <http://test.com/> .\
                 test:A test:prop 5.\
                 test:B test:prop 4.\
                 test:C test:prop 1.\
                 test:D test:prop 3.",
            );

            store.registerCustomFunction("http://test.com/my_default_value", (engine, args) => ({
                token: "literal",
                value: "test_value",
                type: "http://www.w3.org/2001/XMLSchema#string",
            }));
            const results = await store.promises.execute(
                "PREFIX test: <http://test.com/> SELECT * { OPTIONAL { ?x test:prop ?v1 . BIND(test:my_default_value(?v1) AS ?default_value) } }",
            );
            expect(results.length).toBe(4);

            for (let i = 0; i < results.length; i++) {
                expect(results[i].default_value.value).toBe("test_value");
            }
        });

        it("should reject a query with an unregistered custom function, also without solutions", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });
            store.registerCustomFunction("registered", (engine, args) => args[0]);

            const err = await rejection(
                store.promises.execute("SELECT * { ?x ?p ?v FILTER(custom:registered(?v) || custom:missing(?v)) }"),
            );

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
            expect(err && err.message).toBe("custom:missing is not supported");
        });

        it("should reject an unregistered custom function named like an Object method", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            const err = await rejection(store.promises.execute("SELECT * { ?x ?p ?v FILTER(custom:toString(?v)) }"));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
            expect(err && err.message).toBe("custom:toString is not supported");
        });

        it("should return the literal of a custom function without null lang or type", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });
            store.registerCustomFunction("constant", (engine, args) => ({
                token: "literal",
                value: "ok",
                lang: null,
                type: null,
            }));

            const results = await store.promises.execute("SELECT ?r { BIND(custom:constant(1) AS ?r) }");
            expect(results.length).toBe(1);
            expect(results[0].r).toEqual({ token: "literal", value: "ok" });
        });

        it("should not call a custom function registered under the name of an unimplemented builtin", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });
            await store.promises.load("text/n3", "<http://test.com/A> <http://test.com/prop> 1.");
            let calls = 0;
            store.registerCustomFunction("coalesce", (engine, args) => {
                calls++;
                return args[0];
            });

            const err = await rejection(store.promises.execute("SELECT (COALESCE(?v) AS ?c) { ?x ?p ?v }"));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
            expect(calls).toBe(0);
        });
    });

    describe("#registerDefaultProfileNamespaces()", () => {
        it("should register the default profile namespaces (DefaultPrefixes)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.execute(
                'INSERT DATA {  <http://example/person1> <http://xmlns.com/foaf/0.1/name> "Celia" }',
            );

            let results = await store.promises.execute("SELECT * { ?s foaf:name ?name }");
            expect(results.length).toBe(0);

            store.registerDefaultProfileNamespaces();

            results = await store.promises.execute("SELECT * { ?s foaf:name ?name }");
            expect(results.length).toBe(1);
            expect(results[0].name.value).toBe("Celia");

            await store.promises.close();
        });
    });

    describe("#registeredGraphs()", () => {
        it("should list the registered graphs (RegisteredGraph)", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice", "http://example.org/people/alice");
            await insertPerson(store, "bob", "http://example.org/people/bob");

            const graphs = await store.promises.registeredGraphs();
            expect(graphs.length).toBe(2);

            const values = [];
            for (let i = 0; i < graphs.length; i++) {
                values.push(graphs[i].valueOf());
            }
            values.sort();
            expect(values[0]).toBe("http://example.org/people/alice");
            expect(values[1]).toBe("http://example.org/people/bob");

            await store.promises.close();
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

        // object: the object a custom parser gives, as a string or as a token; term: the object in the store
        describe("should store the literal of a custom parser with its tag in lower case and its datatype", () => {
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
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const store = await storeWithParsedObject(testCase.object);

                    const results = await store.promises.execute("SELECT ?o { ?s ?p ?o }");

                    expect(results).toEqual([{ o: testCase.term }]);
                });
            });
        });

        it("should find the literal of a custom parser by its language tag in lower case", async () => {
            const store = await storeWithParsedObject(parsedLiteral('"x"@EN-GB'));

            const results = await store.promises.execute('SELECT ?s { ?s <http://example/p> "x"@en-gb }');

            expect(results).toEqual([{ s: iri(NS.ex + "s") }]);
        });
    });

    describe("#setDefaultPrefix()", () => {
        it("should resolve CURIEs with the default prefix", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice", "http://example.org/people/alice");
            await insertPerson(store, "bob", "http://example.org/people/bob");

            store.setDefaultPrefix("http://example.org/people/");
            const graph = await store.promises.graph();
            expect(graph.toArray().length).toBe(0);

            const results = await store.promises.node(":alice", ":alice");
            expect(results.toArray().length).toBe(4);

            await store.promises.close();
        });
    });

    describe("#setNetworkTransport()", () => {
        it("should apply to that store only", async () => {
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
        it("should resolve CURIEs with the prefixes set by setPrefix", async () => {
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await insertPerson(store, "alice", "http://example.org/people/alice");
            await insertPerson(store, "bob", "http://example.org/people/bob");

            store.setPrefix("ex", "http://example.org/people/");
            const graph = await store.promises.graph();
            expect(graph.toArray().length).toBe(0);

            const results = await store.promises.node("ex:alice", "ex:alice");
            expect(results.toArray().length).toBe(4);

            await store.promises.close();
        });
    });

    describe("#startObservingNode()", () => {
        it("should notify a node observer of changes (EventsAPI1)", async () => {
            let counter = 0;
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.execute(
                "INSERT DATA {  <http://example/book> <http://example.com/vocab#title> <http://test.com/example> }",
            );

            await new Promise((resolve) => {
                store.startObservingNode("http://example/book", function observerFn(graph) {
                    if (counter === 0) {
                        counter++;
                        expect(graph.toArray().length).toBe(1);
                        store.execute(
                            "INSERT DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2> }",
                        );
                    } else if (counter === 1) {
                        counter++;
                        expect(graph.toArray().length).toBe(2);
                        store.execute(
                            "DELETE DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2> }",
                        );
                    } else if (counter === 2) {
                        counter++;
                        expect(graph.toArray().length).toBe(1);
                        store.stopObservingNode(observerFn);
                        store.execute(
                            "INSERT DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example3> }",
                        );
                        store.close(resolve);
                    } else if (counter === 3) {
                        expect(false).toBe(true);
                    }
                });
            });
        });

        it("should notify a node observer of changes in a named graph (EventsAPI2)", async () => {
            let counter = 0;
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await store.promises.execute(
                "INSERT DATA { GRAPH <http://example/graph> { <http://example/book> <http://example.com/vocab#title> <http://test.com/example> } }",
            );

            await new Promise((resolve) => {
                store.startObservingNode("http://example/book", "http://example/graph", function observerFn(graph) {
                    if (counter === 0) {
                        counter++;
                        expect(graph.toArray().length).toBe(1);
                        store.execute(
                            "INSERT DATA { GRAPH <http://example/graph> { <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2> } }",
                        );
                    } else if (counter === 1) {
                        counter++;
                        expect(graph.toArray().length).toBe(2);
                        store.execute(
                            "DELETE DATA { GRAPH <http://example/graph> { <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2> } }",
                        );
                    } else if (counter === 2) {
                        counter++;
                        expect(graph.toArray().length).toBe(1);
                        store.stopObservingNode(observerFn);
                        store.execute(
                            "INSERT DATA { GRAPH <http://example/graph> { <http://example/book> <http://example.com/vocab#title2> <http://test.com/example3> } }",
                        );
                        store.close(resolve);
                    } else if (counter === 3) {
                        expect(false).toBe(true);
                    }
                });
            });
        });
    });

    describe("#subscribe()", () => {
        it("should notify a subscription of matching changes (EventsAPI3)", async () => {
            let counter = 0;
            const store = await Store.promises.create({ name: "test", overwrite: true });

            await new Promise((resolve) => {
                store.subscribe(
                    "http://example/book",
                    null,
                    null,
                    null,
                    function observerFn(event, triples) {
                        if (counter === 0) {
                            counter++;
                            expect(event).toBe("added");
                            expect(triples.length).toBe(1);

                            expect(triples[0].subject.valueOf()).toBe("http://example/book");
                            expect(triples[0].object.valueOf()).toBe("http://test.com/example");
                        } else if (counter === 1) {
                            counter++;
                            expect(event).toBe("added");
                            expect(triples.length).toBe(2);
                        } else if (counter === 2) {
                            counter++;
                            expect(event).toBe("deleted");
                            expect(triples.length).toBe(1);
                            store.unsubscribe(observerFn);
                        } else if (counter === 3) {
                            expect(false).toBe(true);
                        }
                    },
                    resolve,
                );
            });
            await store.promises.execute(
                "INSERT DATA {  <http://example/book> <http://example.com/vocab#title> <http://test.com/example> }",
            );
            await store.promises.execute(
                "INSERT DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2>.\
                                              <http://example/book> <http://example.com/vocab#title3> <http://test.com/example3> }",
            );
            await store.promises.execute(
                "DELETE DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example2> }",
            );
            await store.promises.execute(
                "INSERT DATA {  <http://example/book> <http://example.com/vocab#title2> <http://test.com/example3> }",
            );
            expect(counter).toBe(3);

            await store.promises.close();
        });
    });

    describe("#unsubscribe()", () => {
        // the store subscribes an adapter per call: unsubscribe removes exactly the listener passed in, told apart by
        // identity, not by its source text
        const insertAB =
            "INSERT DATA { <http://example/a> <http://example/p> <http://example/o1> . <http://example/b> <http://example/p> <http://example/o2> }";

        it("... should remove only the given listener when listeners share their source text", async () => {
            const store = await Store.promises.create();
            // spies are closures with the same source text
            const listenerA = jasmine.createSpy("listenerA");
            const listenerB = jasmine.createSpy("listenerB");
            await subscribePromise(store, "http://example/a", listenerA);
            await subscribePromise(store, "http://example/b", listenerB);

            store.unsubscribe(listenerA);

            await store.promises.execute(insertAB);

            expect(listenerA).not.toHaveBeenCalled();
            expect(listenerB).toHaveBeenCalledOnceWith("added", [jasmine.any(Object)]);
        });

        it("... should remove a listener of several patterns from all of them", async () => {
            const store = await Store.promises.create();
            const listener = jasmine.createSpy("listener");
            await subscribePromise(store, "http://example/a", listener);
            await subscribePromise(store, "http://example/b", listener);

            store.unsubscribe(listener);

            await store.promises.execute(insertAB);

            expect(listener).not.toHaveBeenCalled();
        });
    });
});
