const QueryEngineUpdate = require("../src/query_engine_update");
const Store = require("../src/store");
const { checkQueries, createEngine, execute } = require("./helpers/engine_helper");
const { lexiconTermCount, registeredGraphs } = require("./helpers/lexicon_helper");

describe("QueryEngineUpdate", () => {
    // the title of book3 alone, or with its page count; book4 likewise
    const book3Title = "<http://example/book3> <http://example.com/vocab#title> <http://test.com/example>";
    const book3WithPages = book3Title + "; <http://example.com/vocab#pages> 95";
    const book4WithPages =
        "<http://example/book4> <http://example.com/vocab#title> <http://test.com/example>; <http://example.com/vocab#pages> 96";

    // given and family name of the presidents the update specs insert
    const presidents = {
        22: { givenName: "Grover", familyName: "Cleveland" },
        25: { givenName: "Bill", familyName: "McKinley" },
        27: { givenName: "Bill", familyName: "Taft" },
        42: { givenName: "Bill", familyName: "Clinton" },
    };

    // inserts the two name triples of a president into the given graph, or into the default graph
    const insertPresident = async function (engine, number, graph) {
        const president = "<http://example/president" + number + ">";
        const name = presidents[number];
        const triples = `${president} foaf:givenName "${name.givenName}" . ${president} foaf:familyName "${name.familyName}" .`;
        const data = graph ? "GRAPH <" + graph + "> { " + triples + " }" : triples;
        await execute(engine, "PREFIX foaf: <http://xmlns.com/foaf/0.1/> INSERT DATA { " + data + " }");
    };

    it("... should provide its functions", () => {
        // the methods first, then the internal ones ("_"), each in alphabetical order
        const names = Object.keys(QueryEngineUpdate).sort(
            (a, b) => Number(a.startsWith("_")) - Number(b.startsWith("_")) || a.localeCompare(b),
        );

        expect(names).toEqual([
            "batchLoad",
            "executeUpdate",
            "instantiateTemplate",
            "_batchLoadQuads",
            "_blankOids",
            "_executeClearGraph",
            "_executeModifyQuery",
            "_executeNestedUpdate",
            "_executeQuadDelete",
            "_executeQuadInsert",
            "_executeUpdateUnit",
            "_executeUpdateUnits",
            "_releaseBlanks",
        ]);
    });

    describe("#instantiateTemplate()", () => {
        describe("via a query", () => {
            it("should create new blank nodes per solution from an INSERT template (InsertTemplateBlankNodes)", async () => {
                // a blank node of an INSERT template is a new blank node per solution, shared by the quads of one solution
                await checkQueries(":a :p 1 . :b :p 2 . :c :p 3", [
                    ["INSERT { [] :q ?o } WHERE { ?s :p ?o }"],
                    ["SELECT (COUNT(DISTINCT ?b) AS ?n) { ?b :q ?o FILTER(isBlank(?b)) }", ["n"], ["n=3^^integer"]],
                    ["INSERT { _:x :r ?o . _:x :t ?s } WHERE { ?s :p ?o }"],
                    [
                        "SELECT ?s ?o { ?b :r ?o ; :t ?s } ORDER BY ?o",
                        ["s", "o"],
                        ["s=a o=1^^integer", "s=b o=2^^integer", "s=c o=3^^integer"],
                    ],
                    ["SELECT (COUNT(DISTINCT ?b) AS ?n) { ?b :r ?o }", ["n"], ["n=3^^integer"]],
                    // the same label in a second operation of the request is another blank node
                    ["INSERT { _:y :u ?o } WHERE { :a :p ?o } ; INSERT { _:y :u ?o } WHERE { :b :p ?o }"],
                    ["SELECT (COUNT(DISTINCT ?b) AS ?n) { ?b :u ?o }", ["n"], ["n=2^^integer"]],
                    // a quad with an unbound variable is skipped, the other quads of the solution are inserted
                    ["INSERT { :n :w ?x . :n :v ?o } WHERE { ?s :p ?o OPTIONAL { ?s :none ?x } }"],
                    ["SELECT ?o { :n :v ?o } ORDER BY ?o", ["o"], ["o=1^^integer", "o=2^^integer", "o=3^^integer"]],
                    ["ASK { :n :w ?x }", null, false],
                ]);
            });

            it("should create a new blank node for a template label that the store already has (InsertTemplateBlankLabels)", async () => {
                // a template label equal to the label of a blank node of the store is still a new blank node
                const engine = await createEngine();

                const prefix = "PREFIX : <http://example/> ";
                await execute(engine, prefix + "INSERT DATA { _:d :p 1 }");

                let results = await execute(engine, prefix + "SELECT ?b { ?b :p 1 }");

                const label = results[0].b.value;
                await execute(engine, prefix + "INSERT { " + label + " :q ?o } WHERE { ?b :p ?o }");

                const result = await execute(engine, prefix + "ASK { ?b :p 1 ; :q 1 }");
                expect(result).toBe(false);

                results = await execute(engine, prefix + "SELECT ?b { ?b :q 1 FILTER(isBlank(?b)) }");
                expect(results.length).toBe(1);
                expect(results[0].b.value).not.toBe(label);
            });

            it("should use a blank node bound by WHERE as that blank node in the templates (ModifyBoundBlankNodes)", async () => {
                // a blank node of the store bound by WHERE is that blank node in the templates, also after a BIND, and
                // deleting one of its quads keeps it for the others
                await checkQueries('_:x :p 1 . _:x :k "keep" . :a :p 2', [
                    ["INSERT { ?b :r ?z } WHERE { ?b :p 1 BIND(5 AS ?z) }"],
                    ["SELECT ?k { ?b :r 5 ; :k ?k }", ["k"], ["k=keep"]],
                    ["DELETE { ?b :r ?z } WHERE { ?b :p 1 BIND(5 AS ?z) }"],
                    ["ASK { ?b :r 5 }", null, false],
                    ["DELETE { ?b :p 1 } WHERE { ?b :p 1 }"],
                    ["SELECT ?k { ?b :k ?k }", ["k"], ["k=keep"]],
                    // deleting a quad the store does not have changes nothing
                    ["DELETE { ?b :none 1 } WHERE { ?b :k ?k }"],
                    ["SELECT ?k { ?b :k ?k }", ["k"], ["k=keep"]],
                    // the insert still finds a blank node whose last quad the delete removed
                    ["DELETE { ?b :k ?k } INSERT { ?b :k2 ?k } WHERE { ?b :k ?k }"],
                    ["SELECT ?k { ?b :k2 ?k FILTER(isBlank(?b)) }", ["k"], ["k=keep"]],
                    ["DELETE { _:t :p ?o } WHERE { ?s :p ?o }"],
                    ["SELECT ?s ?o { ?s :p ?o }", ["s", "o"], ["s=a o=2^^integer"]],
                ]);
            });
        });
    });

    describe("#_executeClearGraph()", () => {
        describe("via a query", () => {
            [
                {
                    name: "should clear one named graph with CLEAR GRAPH (ClearGraph1)",
                    update: "CLEAR GRAPH <http://example/president27>",
                    triplesLeft: { default: 2, president25: 2, president27: 0 },
                },
                {
                    name: "should clear the default graph with CLEAR DEFAULT (ClearGraph2)",
                    update: "CLEAR DEFAULT",
                    triplesLeft: { default: 0, president25: 2, president27: 2 },
                },
                {
                    name: "should clear all named graphs with CLEAR NAMED (ClearGraph3)",
                    update: "CLEAR NAMED",
                    triplesLeft: { default: 2, president25: 0, president27: 0 },
                },
                {
                    name: "should clear all graphs with CLEAR ALL (ClearGraph4)",
                    update: "CLEAR ALL",
                    triplesLeft: { default: 0, president25: 0, president27: 0 },
                    registeredGraphs: 0,
                },
                {
                    name: "should drop one named graph with DROP GRAPH (Drop1)",
                    update: "DROP GRAPH <http://example/president27>",
                    triplesLeft: { default: 2, president25: 2, president27: 0 },
                },
                {
                    name: "should drop the default graph with DROP DEFAULT (Drop2)",
                    update: "DROP DEFAULT",
                    triplesLeft: { default: 0, president25: 2, president27: 2 },
                },
                {
                    name: "should drop all named graphs with DROP NAMED (Drop3)",
                    update: "DROP NAMED",
                    triplesLeft: { default: 2, president25: 0, president27: 0 },
                },
                {
                    name: "should drop all graphs with DROP ALL (Drop4)",
                    update: "DROP ALL",
                    triplesLeft: { default: 0, president25: 0, president27: 0 },
                    registeredGraphs: 0,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    await insertPresident(engine, 22);
                    await insertPresident(engine, 25, "http://example/president25");
                    await insertPresident(engine, 27, "http://example/president27");

                    await execute(engine, testCase.update);

                    let results = await execute(engine, "SELECT *  { ?s ?p ?o } ");
                    expect(results.length).toBe(testCase.triplesLeft.default);

                    results = await execute(engine, "SELECT * { GRAPH <http://example/president25> { ?s ?p ?o } }");
                    expect(results.length).toBe(testCase.triplesLeft.president25);

                    results = await execute(engine, "SELECT * { GRAPH <http://example/president27> { ?s ?p ?o } }");
                    expect(results.length).toBe(testCase.triplesLeft.president27);

                    if (testCase.registeredGraphs !== undefined) {
                        const graphs = await registeredGraphs(engine.lexicon);
                        expect(graphs.length).toBe(testCase.registeredGraphs);
                    }
                });
            });
        });
    });

    describe("#_executeModifyQuery()", () => {
        describe("via a query", () => {
            it("should modify a named graph with WITH, DELETE and INSERT (Modify1)", async () => {
                const engine = await createEngine();

                await insertPresident(engine, 25, "http://example/addresses");
                await insertPresident(engine, 27, "http://example/addresses");
                await insertPresident(engine, 42, "http://example/addresses");

                await execute(
                    engine,
                    "PREFIX foaf:  <http://xmlns.com/foaf/0.1/>\
                              WITH <http://example/addresses>\
                              DELETE { ?person foaf:givenName 'Bill' }\
                              INSERT { ?person foaf:givenName 'William' }\
                              WHERE  { ?person foaf:givenName 'Bill' }",
                );

                const results = await execute(
                    engine,
                    "PREFIX foaf:<http://xmlns.com/foaf/0.1/>\
                              SELECT * FROM NAMED <http://example/addresses> { \
                              GRAPH <http://example/addresses> { ?s ?p ?o } }\
                              ORDER BY ?s ?p",
                );
                expect(results[0].s.value).toBe("http://example/president25");
                expect(results[1].s.value).toBe("http://example/president25");
                expect(results[0].o.value).toBe("McKinley");
                expect(results[1].o.value).toBe("William");

                expect(results[2].s.value).toBe("http://example/president27");
                expect(results[3].s.value).toBe("http://example/president27");
                expect(results[2].o.value).toBe("Taft");
                expect(results[3].o.value).toBe("William");

                expect(results[4].s.value).toBe("http://example/president42");
                expect(results[5].s.value).toBe("http://example/president42");
                expect(results[4].o.value).toBe("Clinton");
                expect(results[5].o.value).toBe("William");
            });

            it("should modify the default graph with DELETE and INSERT (ModifyDefaultGraph)", async () => {
                const engine = await createEngine();

                await insertPresident(engine, 25);
                await insertPresident(engine, 27);
                await insertPresident(engine, 42);

                await execute(
                    engine,
                    "PREFIX foaf:  <http://xmlns.com/foaf/0.1/>\
                              DELETE { ?person foaf:givenName 'Bill' }\
                              INSERT { ?person foaf:givenName 'William' }\
                              WHERE  { ?person foaf:givenName 'Bill' }",
                );

                const results = await execute(
                    engine,
                    "PREFIX foaf:<http://xmlns.com/foaf/0.1/>\
                              SELECT * { ?s ?p ?o }\
                              ORDER BY ?s ?p",
                );
                expect(results[0].s.value).toBe("http://example/president25");
                expect(results[1].s.value).toBe("http://example/president25");
                expect(results[0].o.value).toBe("McKinley");
                expect(results[1].o.value).toBe("William");

                expect(results[2].s.value).toBe("http://example/president27");
                expect(results[3].s.value).toBe("http://example/president27");
                expect(results[2].o.value).toBe("Taft");
                expect(results[3].o.value).toBe("William");

                expect(results[4].s.value).toBe("http://example/president42");
                expect(results[5].s.value).toBe("http://example/president42");
                expect(results[4].o.value).toBe("Clinton");
                expect(results[5].o.value).toBe("William");
            });

            it("should insert into another graph with WITH and USING (ModifyOnlyInsert)", async () => {
                const engine = await createEngine();

                await insertPresident(engine, 25, "http://example/addresses");
                await insertPresident(engine, 27, "http://example/addresses");
                await insertPresident(engine, 42, "http://example/addresses");

                await execute(
                    engine,
                    "PREFIX foaf:  <http://xmlns.com/foaf/0.1/>\
                              WITH <http://example/addresses_bis>\
                              INSERT { ?person foaf:givenName 'William' }\
                              USING <http://example/addresses>\
                              WHERE  { ?person foaf:givenName 'Bill' }",
                );

                const results = await execute(
                    engine,
                    "PREFIX foaf:<http://xmlns.com/foaf/0.1/>\
                              SELECT * FROM <http://example/addresses_bis> \
                              { ?s ?p ?o }\
                              ORDER BY ?s ?p",
                );
                expect(results[0].s.value).toBe("http://example/president25");
                expect(results[0].o.value).toBe("William");

                expect(results[1].s.value).toBe("http://example/president27");
                expect(results[1].o.value).toBe("William");

                expect(results[2].s.value).toBe("http://example/president42");
                expect(results[2].o.value).toBe("William");
            });

            it("should delete with WITH and USING (ModifyOnlyDelete)", async () => {
                const engine = await createEngine();

                await insertPresident(engine, 25, "http://example/addresses");
                await insertPresident(engine, 27, "http://example/addresses");
                await insertPresident(engine, 42, "http://example/addresses");

                await execute(
                    engine,
                    "PREFIX foaf:  <http://xmlns.com/foaf/0.1/>\
                              WITH <http://example/addresses>\
                              DELETE { ?person foaf:givenName 'Bill' }\
                              USING <http://example/addresses>\
                              WHERE  { ?person foaf:givenName 'Bill' }",
                );

                const results = await execute(
                    engine,
                    "PREFIX foaf:<http://xmlns.com/foaf/0.1/>\
                              SELECT * FROM <http://example/addresses> \
                              { ?s ?p ?o }\
                              ORDER BY ?s ?p",
                );
                expect(results.length).toBe(3);
            });

            it("should delete the matching triples with DELETE WHERE (DeleteWhere1)", async () => {
                const engine = await createEngine();

                await insertPresident(engine, 25);
                await insertPresident(engine, 27);
                await insertPresident(engine, 42);

                await execute(
                    engine,
                    "PREFIX foaf:  <http://xmlns.com/foaf/0.1/>\
                              DELETE WHERE  { ?person foaf:givenName 'Bill'}",
                );

                const results = await execute(
                    engine,
                    "PREFIX foaf:<http://xmlns.com/foaf/0.1/>\
                              SELECT *  \
                              { ?s ?p ?o }\
                              ORDER BY ?s ?p",
                );
                expect(results.length).toBe(3);
            });
        });
    });

    describe("#_executeQuadDelete()", () => {
        describe("via a query", () => {
            it("should delete an inserted triple with DELETE DATA (InsertionDeletionTrivial1)", async () => {
                const engine = await createEngine();

                await execute(engine, "INSERT DATA { " + book3Title + " }");

                let result = await execute(engine, "SELECT * { ?s ?p ?o }");
                expect(result.length).toBe(1);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[0]["p"].value).toBe("http://example.com/vocab#title");
                expect(result[0]["o"].value).toBe("http://test.com/example");

                await execute(engine, "DELETE DATA { " + book3Title + " }");

                result = await execute(engine, "SELECT * { ?s ?p ?o }");
                expect(result.length).toBe(0);

                const count = await lexiconTermCount(engine.lexicon);
                expect(count).toBe(0);
            });

            it("should delete a triple from one named graph only (InsertionDeletion2)", async () => {
                const engine = await createEngine();

                await execute(engine, "INSERT DATA { GRAPH <a> { " + book3Title + " } }");

                await execute(engine, "INSERT DATA { GRAPH <b> { " + book3Title + " } }");

                let result = await execute(engine, "SELECT * FROM NAMED <a> { GRAPH <a> { ?s ?p ?o } }");
                expect(result.length).toBe(1);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[0]["p"].value).toBe("http://example.com/vocab#title");
                expect(result[0]["o"].value).toBe("http://test.com/example");

                result = await execute(engine, "SELECT * FROM NAMED <b> { GRAPH <b> { ?s ?p ?o } }");
                expect(result.length).toBe(1);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[0]["p"].value).toBe("http://example.com/vocab#title");
                expect(result[0]["o"].value).toBe("http://test.com/example");

                await execute(engine, "DELETE DATA { GRAPH <a> { " + book3Title + " } }");

                result = await execute(engine, "SELECT * FROM NAMED <a> { GRAPH <a> { ?s ?p ?o } }");
                expect(result.length).toBe(0);

                result = await execute(engine, "SELECT * FROM NAMED <b> { GRAPH <b> { ?s ?p ?o } }");
                expect(result.length).toBe(1);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[0]["p"].value).toBe("http://example.com/vocab#title");
                expect(result[0]["o"].value).toBe("http://test.com/example");

                const count = await lexiconTermCount(engine.lexicon);
                expect(count).toBe(8);
            });

            it("should leave no terms behind after deleting quads the store does not have (DeleteMissingQuadsLeaveNoTerms)", async () => {
                // deleting quads the store does not have leaves no graph and no blank node in the lexicon
                const engine = await createEngine();

                const lexicon = engine.lexicon;
                let registered = 0,
                    released = 0;
                const registerBlank = lexicon.registerBlank.bind(lexicon);
                const unregisterTerm = lexicon._unregisterTerm.bind(lexicon);
                lexicon.registerBlank = function (cb) {
                    registered++;
                    registerBlank(cb);
                };
                lexicon._unregisterTerm = function (kind, oid, cb) {
                    if (kind === "blank") released++;
                    unregisterTerm(kind, oid, cb);
                };
                const prefix = "PREFIX : <http://example/> ";
                await execute(engine, prefix + "DELETE DATA { GRAPH :g { :a :b :c } }");
                expect(await registeredGraphs(lexicon)).toEqual([]);

                await execute(engine, prefix + "INSERT DATA { :a :p 1 . :b :p 2 }");
                await execute(engine, prefix + "DELETE { ?x :p 1 } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }");
                // a new blank node from BNODE() is in no quad, so there is nothing to delete
                expect(registered).toBe(0);
                expect(released).toBe(0);
            });
        });
    });

    describe("#_executeQuadInsert()", () => {
        describe("via a query", () => {
            it("should insert a triple with INSERT DATA (InsertDataTrivialRecovery)", async () => {
                const engine = await createEngine();

                await execute(engine, "INSERT DATA { " + book3Title + " }");

                const result = await execute(engine, "SELECT * { ?s ?p ?o }");
                expect(result.length).toBe(1);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[0]["p"].value).toBe("http://example.com/vocab#title");
                expect(result[0]["o"].value).toBe("http://test.com/example");
            });

            it("should insert triples with a shared subject (InsertDataTrivialRecovery2)", async () => {
                const engine = await createEngine();

                await execute(engine, "INSERT DATA { " + book3WithPages + " }");

                const result = await execute(engine, "SELECT * { ?s ?p ?o }");
                expect(result.length).toBe(2);
                expect(result[0]["s"].value).toBe("http://example/book3");
                expect(result[1]["s"].value).toBe("http://example/book3");

                if (result[0]["p"].value === "http://example.com/vocab#title") {
                    expect(result[0]["o"].value).toBe("http://test.com/example");
                } else if (result[0]["p"].value === "http://example.com/vocab#pages") {
                    expect(result[0]["o"].value).toBe("95");
                    expect(result[0]["o"].type).toBe("http://www.w3.org/2001/XMLSchema#integer");
                } else {
                    fail("unexpected solution");
                }

                if (result[1]["p"].value === "http://example.com/vocab#title") {
                    expect(result[1]["o"].value).toBe("http://test.com/example");
                } else if (result[1]["p"].value === "http://example.com/vocab#pages") {
                    expect(result[1]["o"].value).toBe("95");
                    expect(result[1]["o"].type).toBe("http://www.w3.org/2001/XMLSchema#integer");
                } else {
                    fail("unexpected solution");
                }
            });

            it("should insert data in two requests (InsertDataTrivialRecovery3)", async () => {
                const engine = await createEngine();

                await execute(engine, "INSERT DATA { " + book3WithPages + " }");

                await execute(engine, "INSERT DATA { " + book4WithPages + " }");

                const result = await execute(engine, "SELECT * { <http://example/book3> ?p ?o }");
                expect(result.length).toBe(2);

                if (result[0]["p"].value === "http://example.com/vocab#title") {
                    expect(result[0]["o"].value).toBe("http://test.com/example");
                } else if (result[0]["p"].value === "http://example.com/vocab#pages") {
                    expect(result[0]["o"].value).toBe("95");
                    expect(result[0]["o"].type).toBe("http://www.w3.org/2001/XMLSchema#integer");
                } else {
                    fail("unexpected solution");
                }

                if (result[1]["p"].value === "http://example.com/vocab#title") {
                    expect(result[1]["o"].value).toBe("http://test.com/example");
                } else if (result[1]["p"].value === "http://example.com/vocab#pages") {
                    expect(result[1]["o"].value).toBe("95");
                    expect(result[1]["o"].type).toBe("http://www.w3.org/2001/XMLSchema#integer");
                } else {
                    fail("unexpected solution");
                }
            });

            it("should store a triple inserted twice once (DuplicatedInsert)", async () => {
                const store = await Store.promises.create({ name: "test", overwrite: true });

                await store.promises.execute("INSERT DATA { " + book3Title + " }");

                await store.promises.execute("INSERT DATA { " + book3Title + " }");

                const results = await store.promises.execute("SELECT * { ?s ?p ?o }");
                expect(results.length).toBe(1);
                expect(results[0].s.value).toBe("http://example/book3");
                expect(results[0].p.value).toBe("http://example.com/vocab#title");
                expect(results[0].o.value).toBe("http://test.com/example");

                await store.promises.close();
            });
        });
    });

    describe("#_executeUpdateUnit()", () => {
        describe("via a query", () => {
            it("should accept CREATE GRAPH (Create)", async () => {
                const engine = await createEngine();

                const result = await execute(engine, "CREATE GRAPH <a>");
                expect(result).toBe(true);
            });

            it("should handle several GRAPH blocks in one update (QuadsWithSeveralGraphs)", async () => {
                // every GRAPH block of INSERT DATA, DELETE DATA and update templates counts, and so do the triples between them
                const named =
                    "FROM NAMED <http://example/g1> FROM NAMED <http://example/g2> FROM NAMED <http://example/g3> ";
                await checkQueries(
                    ":a :p 1 . GRAPH :g1 { :a :p 2 } :a :p 3 . GRAPH :g2 { :a :p 4 } GRAPH :g3 { :a :p 5 } :a :p 6",
                    [
                        ["SELECT ?o { :a :p ?o } ORDER BY ?o", ["o"], ["o=1^^integer", "o=3^^integer", "o=6^^integer"]],
                        [
                            "SELECT ?g ?o " + named + "{ GRAPH ?g { :a :p ?o } } ORDER BY ?o",
                            ["g", "o"],
                            ["g=g1 o=2^^integer", "g=g2 o=4^^integer", "g=g3 o=5^^integer"],
                        ],
                        ["DELETE DATA { GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 4 } :a :p 6 }"],
                        ["SELECT ?o { :a :p ?o } ORDER BY ?o", ["o"], ["o=1^^integer", "o=3^^integer"]],
                        [
                            "SELECT ?g ?o " + named + "{ GRAPH ?g { :a :p ?o } } ORDER BY ?o",
                            ["g", "o"],
                            ["g=g3 o=5^^integer"],
                        ],
                        ["INSERT { GRAPH :h1 { ?s :q ?o } GRAPH :h2 { ?s :q ?o } } WHERE { ?s :p ?o FILTER(?o = 1) }"],
                        [
                            "SELECT ?g FROM NAMED <http://example/h1> FROM NAMED <http://example/h2> { GRAPH ?g { :a :q 1 } } ORDER BY ?g",
                            ["g"],
                            ["g=h1", "g=h2"],
                        ],
                        ["DELETE WHERE { :a :p 1 . GRAPH :g3 { :a :p ?o } GRAPH :h1 { ?s :q ?x } }"],
                        ["SELECT ?o { :a :p ?o }", ["o"], ["o=3^^integer"]],
                        [
                            "SELECT ?g ?o FROM NAMED <http://example/g3> FROM NAMED <http://example/h1> FROM NAMED <http://example/h2> { GRAPH ?g { ?s ?p ?o } }",
                            ["g", "o"],
                            ["g=h2 o=1^^integer"],
                        ],
                    ],
                );
            });
        });
    });
});
