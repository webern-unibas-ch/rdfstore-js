const QueryEngineUpdate = require("../../src/query_engine/query_engine_update");

const {
    createEngine,
    engineWith,
    executableUnit,
    execute,
    queryEnv,
    queryResults,
    queryRows,
    syntaxTree,
    withPrefixes,
} = require("../helpers/engine_helper");
const {
    blankOids,
    lexiconTermCount,
    registerBlank,
    registeredGraphs,
    resolveUri,
} = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { blank, iri, literal, NS, quad, unknownTerm, variable } = require("../helpers/term_helper");

const prefixed = withPrefixes("foaf");

// the OID of a blank node in a query result ("_:7" -> 7)
const blankOid = (term) => Number(term.value.slice(2));

// the number of blank nodes in the engine's lexicon
const blankCount = async (engine) => (await blankOids(engine.lexicon)).length;

// a quad as a parser gives it to batchLoad: an IRI as { uri }, a literal as { literal } in N-Triples form
const loadedQuad = (value, graph) => ({
    subject: { uri: NS.ex + "a" },
    predicate: { uri: NS.ex + "p" },
    object: { literal: '"' + value + '"^^<' + NS.xsd + "integer>" },
    graph: { uri: graph },
});

// subscribes to the quads with the subject and stops the subscription: the engine releases its terms with the next
// update or load
const stopSubscription = async (engine, subject) => {
    const listener = () => {};
    await new Promise((resolve) => {
        engine.callbacksBackend.subscribe(subject, null, null, null, listener, resolve);
    });
    engine.callbacksBackend.unsubscribe(listener);
};

// subscribes to every change of the engine's quads; resolves with the list it fills ("added 2", "deleted 1", …)
const announcements = (engine) =>
    new Promise((resolve) => {
        const events = [];
        engine.callbacksBackend.subscribe(
            null,
            null,
            null,
            null,
            (event, quads) => events.push(event + " " + quads.length),
            () => resolve(events),
        );
    });

// the values of :a and the predicate (:p if not given), as rows: in the default graph and in the named graphs
const graphValues = async (engine, predicate = ":p") => ({
    default: await queryRows(engine, "SELECT ?o { :a " + predicate + " ?o } ORDER BY ?o", ["o"]),
    named: await queryRows(engine, "SELECT ?g ?o { GRAPH ?g { :a " + predicate + " ?o } } ORDER BY ?g ?o", ["g", "o"]),
});

// runs an update function as execute does: inside a graph modification, announced at its end, dropped on an error
const inModification = (engine, run) =>
    new Promise((resolve, reject) => {
        engine.callbacksBackend.startGraphModification();
        run((err, result) => {
            if (err == null) {
                engine.callbacksBackend.endGraphModification(() => resolve(result));
            } else {
                engine.callbacksBackend.cancelGraphModification();
                reject(err);
            }
        });
    });

// the callback methods as promises
const batchLoadPromise = (engine, quads) =>
    new Promise((resolve, reject) => {
        engine.batchLoad(quads, settle(resolve, reject));
    });
const clearGraphPromise = (engine, graph) =>
    new Promise((resolve, reject) => {
        engine.clearGraph(graph, settle(resolve, reject));
    });
const deleteQuadsPromise = (engine, quads) =>
    new Promise((resolve, reject) => {
        engine.deleteQuads(quads, settle(resolve, reject));
    });
const executeUpdatePromise = (engine, tree) =>
    inModification(engine, (callback) => {
        engine.executeUpdate(tree, callback);
    });
const insertQuadsPromise = (engine, quads) =>
    new Promise((resolve, reject) => {
        engine.insertQuads(quads, settle(resolve, reject));
    });
const instantiateTemplatePromise = (engine, template, solutions, bindings, defaultGraph, newBlanks) =>
    new Promise((resolve) => {
        engine.instantiateTemplate(template, solutions, bindings, defaultGraph, newBlanks, queryEnv(), resolve);
    });
const loadIntoPromise = (engine, source, graph) =>
    new Promise((resolve, reject) => {
        engine.loadInto(source, graph, null, settle(resolve, reject));
    });
const batchLoadQuadsPromise = (engine, quads) =>
    new Promise((resolve, reject) => {
        engine._batchLoadQuads(quads, settle(resolve, reject));
    });
const deleteGraphTriplesPromise = (engine, graph) =>
    inModification(engine, (callback) => {
        engine._deleteGraphTriples(graph, callback);
    });
const executeClearGraphPromise = (engine, destinyGraph) =>
    inModification(engine, (callback) => {
        engine._executeClearGraph(destinyGraph, queryEnv(), callback);
    });
const executeModifyQueryPromise = (engine, unit) =>
    inModification(engine, (callback) => {
        engine._executeModifyQuery(unit, queryEnv(), callback);
    });
const executeQuadDeletePromise = (engine, quadToDelete, env, deletedBlanks) =>
    inModification(engine, (callback) => {
        engine._executeQuadDelete(quadToDelete, env, deletedBlanks, callback);
    });
const executeQuadInsertPromise = (engine, quadToInsert) =>
    inModification(engine, (callback) => {
        engine._executeQuadInsert(quadToInsert, queryEnv(), callback);
    });
// a loader that calls back with the same arguments for every document
const loaderCallingBack = (...result) => ({ load: (source, graph, options, callback) => callback(...result) });
const executeUpdateUnitPromise = (engine, unit) =>
    inModification(engine, (callback) => {
        engine._executeUpdateUnit(unit, queryEnv(), callback);
    });
const executeUpdateUnitsPromise = (engine, units) =>
    inModification(engine, (callback) => {
        engine._executeUpdateUnits(units, queryEnv(), callback);
    });
const releaseBlanksPromise = (engine, oids) =>
    new Promise((resolve) => {
        engine._releaseBlanks(oids, resolve);
    });

describe("QueryEngineUpdate", () => {
    // given and family name of the presidents the update specs insert
    const presidents = {
        22: { givenName: "Grover", familyName: "Cleveland" },
        25: { givenName: "Bill", familyName: "McKinley" },
        27: { givenName: "Bill", familyName: "Taft" },
        42: { givenName: "Bill", familyName: "Clinton" },
    };

    // inserts the two name triples of a president into the given graph (":addresses"), or into the default graph
    const insertPresident = async (engine, number, graph) => {
        const president = ":president" + number;
        const name = presidents[number];
        const triples = `${president} foaf:givenName "${name.givenName}" . ${president} foaf:familyName "${name.familyName}" .`;
        const data = graph ? "GRAPH " + graph + " { " + triples + " }" : triples;
        await prefixed.queryResults(engine, "INSERT DATA { " + data + " }");
    };

    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineUpdate);

        expect(names).toEqual({
            exported: [
                "batchLoad",
                "clearGraph",
                "deleteQuads",
                "executeUpdate",
                "insertQuads",
                "instantiateTemplate",
                "loadInto",
                "_batchLoadQuads",
                "_blankOids",
                "_deleteGraphTriples",
                "_executeClearGraph",
                "_executeModifyQuery",
                "_executeQuadDelete",
                "_executeQuadInsert",
                "_executeUpdateUnit",
                "_executeUpdateUnits",
                "_releaseBlanks",
            ],
        });
    });

    describe("#batchLoad()", () => {
        // component: the term the broken quad lacks; value: the term in its place (none if not given)
        describe("... should reject a batch with a quad that lacks a term, and store none of its quads", () => {
            [
                { name: "for a quad without a subject", component: "subject" },
                { name: "for a quad without a predicate", component: "predicate" },
                { name: "for a quad without an object", component: "object" },
                { name: "for a quad without a graph", component: "graph" },
                { name: "for a term that is no object", component: "subject", value: NS.ex + "b" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const broken = loadedQuad(2, NS.ex + "g");
                    broken[testCase.component] = testCase.value;

                    const err = await rejection(batchLoadPromise(engine, [loadedQuad(1, NS.ex + "g"), broken]));

                    expect(err && err.message).toBe("Cannot load a quad without a " + testCase.component);

                    const values = await graphValues(engine);

                    expect(values).toEqual({ default: [], named: [] });
                });
            });
        });

        // quads: what the parser calls back with instead of a list
        describe("... should reject what is no list of quads", () => {
            [
                { name: "for null", quads: null },
                { name: "for undefined", quads: undefined },
                { name: "for a single quad", quads: loadedQuad(1, NS.ex + "g") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = await rejection(batchLoadPromise(engine, testCase.quads));

                    expect(err && err.message).toBe("A parser must call back with a list of quads");
                });
            });
        });

        // quad: the broken quad after a good one
        describe("... should reject a batch with a quad that is no object, and store none of its quads", () => {
            [
                { name: "for null", quad: null },
                { name: "for a string", quad: "<http://example/a> <http://example/p> 2 ." },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = await rejection(batchLoadPromise(engine, [loadedQuad(1, NS.ex + "g"), testCase.quad]));

                    expect(err && err.message).toBe("Cannot load a quad that is no object");

                    const values = await graphValues(engine);

                    expect(values).toEqual({ default: [], named: [] });
                });
            });
        });

        // graph: the graph of the broken quad
        describe("... should reject a batch with a quad whose graph is no IRI, and store none of its quads", () => {
            [
                { name: "for a blank node", graph: { blank: "_:g" } },
                { name: "for a blank node as a term object", graph: { token: "blank", value: "_:g" } },
                { name: "for a literal", graph: { literal: '"g"' } },
                { name: "for an IRI term without a value", graph: { token: "uri" } },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const broken = loadedQuad(2, NS.ex + "g");
                    broken.graph = testCase.graph;

                    const err = await rejection(batchLoadPromise(engine, [loadedQuad(1, NS.ex + "g"), broken]));

                    expect(err && err.message).toBe("Cannot load a quad whose graph is no IRI");

                    const values = await graphValues(engine);

                    expect(values).toEqual({ default: [], named: [] });
                });
            });
        });

        it("... should store the quads and give the number of new ones", async () => {
            const engine = await createEngine();
            const quads = [loadedQuad(1, NS.ex + "g"), loadedQuad(2, NS.ex + "g"), loadedQuad(1, NS.ex + "g")];

            const count = await batchLoadPromise(engine, quads);

            expect(count).toBe(2);

            const rows = await queryRows(engine, "SELECT ?o { GRAPH :g { :a :p ?o } } ORDER BY ?o", ["o"]);

            expect(rows).toEqual(["o=1^^integer", "o=2^^integer"]);
        });

        it("... should first release the terms of a stopped subscription", async () => {
            const engine = await createEngine();
            await stopSubscription(engine, NS.ex + "watched");

            await batchLoadPromise(engine, [loadedQuad(1, NS.ex + "g")]);

            const oid = await resolveUri(engine.lexicon, NS.ex + "watched");

            expect(oid).toBe(-1);
        });
    });

    describe("#clearGraph()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same request
        it("... should run the parser's tree of CLEAR GRAPH", async () => {
            const engine = await createEngine();
            const tree = syntaxTree("CLEAR GRAPH <http://example/g>");
            const executeTree = spyOn(engine, "executeTree");
            const callback = jasmine.createSpy("callback");

            engine.clearGraph(tree.units[0].destinyGraph, callback);

            expect(executeTree).toHaveBeenCalledOnceWith(tree, callback);
        });

        it("... should remove the triples of the graph, announce it and call back with true", async () => {
            const engine = await engineWith(":a :p 1 . GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 3 }");
            const events = await announcements(engine);

            const result = await clearGraphPromise(engine, iri(NS.ex + "g1"));

            const values = await graphValues(engine);

            expect(result).toBe(true);
            expect(events).toEqual(["deleted 1"]);
            expect(values).toEqual({ default: ["o=1^^integer"], named: ["g=g2 o=3^^integer"] });
        });
    });

    describe("#deleteQuads()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same request
        it("... should run the parser's tree of DELETE DATA", async () => {
            const engine = await createEngine();
            const tree = syntaxTree(
                "DELETE DATA { <http://example/a> <http://example/p> 1 . GRAPH <http://example/g> { <http://example/a> <http://example/p> 2 } }",
            );
            const executeTree = spyOn(engine, "executeTree");
            const callback = jasmine.createSpy("callback");

            engine.deleteQuads(tree.units[0].quads, callback);

            expect(executeTree).toHaveBeenCalledOnceWith(tree, callback);
        });

        it("... should delete the quads, announce it and call back with true", async () => {
            const engine = await engineWith(":a :p 1 . :a :p 2 . GRAPH :g { :a :p 1 }");
            const events = await announcements(engine);
            const quads = [quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"))];

            const result = await deleteQuadsPromise(engine, quads);

            const values = await graphValues(engine);

            expect(result).toBe(true);
            expect(events).toEqual(["deleted 1"]);
            expect(values).toEqual({ default: ["o=2^^integer"], named: ["g=g o=1^^integer"] });
        });
    });

    describe("#executeUpdate()", () => {
        // prologues: whether the syntax tree keeps the prologue of each operation (as the parser gives it), or only
        // the prologue of the request
        it("... should first release the terms of a stopped subscription", async () => {
            const engine = await createEngine();
            await stopSubscription(engine, NS.ex + "watched");
            const tree = syntaxTree("INSERT DATA { <http://example/a> <http://example/p> 1 }");

            await executeUpdatePromise(engine, tree);

            const oid = await resolveUri(engine.lexicon, NS.ex + "watched");

            expect(oid).toBe(-1);
        });
    });

    describe("#insertQuads()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same request
        it("... should run the parser's tree of INSERT DATA", async () => {
            const engine = await createEngine();
            const tree = syntaxTree(
                "INSERT DATA { <http://example/a> <http://example/p> 1 . GRAPH <http://example/g> { <http://example/a> <http://example/p> 2 } }",
            );
            const executeTree = spyOn(engine, "executeTree");
            const callback = jasmine.createSpy("callback");

            engine.insertQuads(tree.units[0].quads, callback);

            expect(executeTree).toHaveBeenCalledOnceWith(tree, callback);
        });

        it("... should insert the quads, announce it and call back with true", async () => {
            const engine = await createEngine();
            const events = await announcements(engine);
            const quads = [
                quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1", NS.xsd + "integer")),
                quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("2", NS.xsd + "integer"), iri(NS.ex + "g")),
            ];

            const result = await insertQuadsPromise(engine, quads);

            const values = await graphValues(engine);

            expect(result).toBe(true);
            expect(events).toEqual(["added 2"]);
            expect(values).toEqual({ default: ["o=1^^integer"], named: ["g=g o=2^^integer"] });
        });
    });

    describe("#instantiateTemplate()", () => {
        // the bindings of two solutions of ?s ?o, and their OIDs (the OIDs only count for blank nodes)
        const bindings = [
            { s: iri(NS.ex + "a"), o: literal("1", NS.xsd + "integer") },
            { s: iri(NS.ex + "b"), o: literal("2", NS.xsd + "integer") },
        ];
        const solutions = [
            { s: 1, o: 2 },
            { s: 3, o: 4 },
        ];

        it("... should build the quads of every solution, a quad without a graph in the default graph it is given", async () => {
            const engine = await createEngine();
            const template = [
                quad(variable("s"), iri(NS.ex + "q"), variable("o")),
                quad(variable("s"), iri(NS.ex + "q"), variable("o"), iri(NS.ex + "h")),
            ];

            const instances = await instantiateTemplatePromise(engine, template, solutions, bindings, iri(NS.ex + "g"));
            const quads = instances.map((instance) => instance.quad);

            expect(quads).toEqual([
                quad(iri(NS.ex + "a"), iri(NS.ex + "q"), literal("1", NS.xsd + "integer"), iri(NS.ex + "g")),
                quad(iri(NS.ex + "a"), iri(NS.ex + "q"), literal("1", NS.xsd + "integer"), iri(NS.ex + "h")),
                quad(iri(NS.ex + "b"), iri(NS.ex + "q"), literal("2", NS.xsd + "integer"), iri(NS.ex + "g")),
                quad(iri(NS.ex + "b"), iri(NS.ex + "q"), literal("2", NS.xsd + "integer"), iri(NS.ex + "h")),
            ]);
        });

        it("... should skip a quad with an unbound variable", async () => {
            const engine = await createEngine();
            const template = [
                quad(variable("s"), iri(NS.ex + "q"), variable("unbound")),
                quad(variable("s"), iri(NS.ex + "q"), variable("o")),
            ];

            const instances = await instantiateTemplatePromise(engine, template, solutions, bindings, null);
            const quads = instances.map((instance) => instance.quad);

            expect(quads).toEqual([
                quad(iri(NS.ex + "a"), iri(NS.ex + "q"), literal("1", NS.xsd + "integer")),
                quad(iri(NS.ex + "b"), iri(NS.ex + "q"), literal("2", NS.xsd + "integer")),
            ]);
        });

        it("... should keep a blank node of the data that the solution binds", async () => {
            const engine = await createEngine();
            const template = [quad(variable("b"), iri(NS.ex + "q"), literal("1", NS.xsd + "integer"))];
            const newBlanks = [];

            const instances = await instantiateTemplatePromise(
                engine,
                template,
                [{ b: 7 }],
                [{ b: blank("_:7") }],
                null,
                newBlanks,
            );

            expect(instances[0].quad.subject).toEqual(blank("_:7"));
            expect(instances[0].env.blanks).toEqual({ "_:7": 7 });
            expect(newBlanks).toEqual([]);
        });

        // subject: the subject of the template quads, a blank node of the template, or the variable x, which the
        // solutions bind to a blank node that is not in the data (as BNODE() gives one)
        const newBlankCases = [
            { name: "for a blank node of the template", subject: blank("n") },
            { name: "for a blank node that the solution doesn't take from the data", subject: variable("x") },
        ];
        const blankBindings = [
            { x: blank("b0"), o: literal("1", NS.xsd + "integer") },
            { x: blank("b1"), o: literal("2", NS.xsd + "integer") },
        ];

        describe("... should skip a quad with a new blank node without newBlanks, as for a DELETE template", () => {
            newBlankCases.forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const template = [quad(testCase.subject, iri(NS.ex + "q"), variable("o"))];

                    const instances = await instantiateTemplatePromise(engine, template, [{}, {}], blankBindings, null);

                    expect(instances).toEqual([]);
                });
            });
        });

        describe("... should give every solution a new blank node, shared by its quads, and add it to newBlanks", () => {
            newBlankCases.forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const template = [
                        quad(testCase.subject, iri(NS.ex + "q"), variable("o")),
                        quad(testCase.subject, iri(NS.ex + "r"), variable("o")),
                    ];
                    const newBlanks = [];

                    const instances = await instantiateTemplatePromise(
                        engine,
                        template,
                        [{}, {}],
                        blankBindings,
                        null,
                        newBlanks,
                    );
                    const subjects = instances.map((instance) => instance.quad.subject.value);
                    const first = "_:" + newBlanks[0];
                    const second = "_:" + newBlanks[1];

                    expect(newBlanks.length).toBe(2);
                    expect(subjects).toEqual([first, first, second, second]);
                    expect(instances[0].env.blanks).toEqual({ [first]: newBlanks[0] });
                    expect(instances[2].env.blanks).toEqual({ [second]: newBlanks[1] });
                });
            });
        });

        describe("via a query", () => {
            // update: runs on ":a :p 1 . :b :p 2 . :c :p 3"; rows: the results of the query after it
            describe("... should create new blank nodes per solution from an INSERT template (InsertTemplateBlankNodes)", () => {
                [
                    {
                        name: "for an anonymous blank node",
                        update: "INSERT { [] :q ?o } WHERE { ?s :p ?o }",
                        query: "SELECT (COUNT(DISTINCT ?b) AS ?n) { ?b :q ?o FILTER(isBlank(?b)) }",
                        variables: ["n"],
                        rows: ["n=3^^integer"],
                    },
                    {
                        name: "for a label, shared by the quads of a solution",
                        update: "INSERT { _:x :r ?o . _:x :t ?s } WHERE { ?s :p ?o }",
                        query: "SELECT ?s ?o { ?b :r ?o ; :t ?s } ORDER BY ?o",
                        variables: ["s", "o"],
                        rows: ["s=a o=1^^integer", "s=b o=2^^integer", "s=c o=3^^integer"],
                    },
                    {
                        name: "for a label in two operations of one request",
                        update: "INSERT { _:y :u ?o } WHERE { :a :p ?o } ; INSERT { _:y :u ?o } WHERE { :b :p ?o }",
                        query: "SELECT (COUNT(DISTINCT ?b) AS ?n) { ?b :u ?o }",
                        variables: ["n"],
                        rows: ["n=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :b :p 2 . :c :p 3");
                        await queryResults(engine, testCase.update);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should skip a template quad with an unbound variable and insert the others", async () => {
                const engine = await engineWith(":a :p 1 . :b :p 2 . :c :p 3");
                await queryResults(
                    engine,
                    "INSERT { :n :w ?x . :n :v ?o } WHERE { ?s :p ?o OPTIONAL { ?s :none ?x } }",
                );

                const rows = await queryRows(engine, "SELECT ?p ?o { :n ?p ?o } ORDER BY ?o", ["p", "o"]);

                expect(rows).toEqual(["p=v o=1^^integer", "p=v o=2^^integer", "p=v o=3^^integer"]);
            });

            it("... should create a new blank node for a template label that the store already has (InsertTemplateBlankLabels)", async () => {
                const engine = await engineWith("_:d :p 1");
                const stored = await queryResults(engine, "SELECT ?b { ?b :p 1 }");
                const label = stored[0].b.value;
                await queryResults(engine, "INSERT { " + label + " :q ?o } WHERE { ?b :p ?o }");

                const results = await queryResults(engine, "SELECT ?b ?c { ?b :p 1 . ?c :q 1 }");

                expect(results.length).toBe(1);
                expect(results[0].c.token).toBe("blank");
                expect(results[0].c.value).not.toBe(label);
            });

            // update: runs on '_:x :p 1 . _:x :k "keep" . :a :p 2' and the extra triples; rows: the results of the
            // query after it
            describe("... should use a blank node bound by WHERE as that blank node in the templates (ModifyBoundBlankNodes)", () => {
                [
                    {
                        name: "for an INSERT template, also after a BIND",
                        update: "INSERT { ?b :r ?z } WHERE { ?b :p 1 BIND(5 AS ?z) }",
                        query: "SELECT ?k { ?b :r 5 ; :k ?k }",
                        variables: ["k"],
                        rows: ["k=keep"],
                    },
                    {
                        name: "for a DELETE template, also after a BIND",
                        extra: "_:x :r 5",
                        update: "DELETE { ?b :r ?z } WHERE { ?b :p 1 BIND(5 AS ?z) }",
                        query: "SELECT ?b { ?b :r 5 }",
                        variables: ["b"],
                        rows: [],
                    },
                    {
                        name: "for a DELETE template that leaves other quads of the blank node",
                        update: "DELETE { ?b :p 1 } WHERE { ?b :p 1 }",
                        query: "SELECT ?k { ?b :k ?k }",
                        variables: ["k"],
                        rows: ["k=keep"],
                    },
                    {
                        name: "for a DELETE template with a quad the store doesn't have",
                        update: "DELETE { ?b :none 1 } WHERE { ?b :k ?k }",
                        query: "SELECT ?k { ?b :k ?k }",
                        variables: ["k"],
                        rows: ["k=keep"],
                    },
                    {
                        name: "for an INSERT template after a DELETE template that removed the last quad of the blank node",
                        update: "DELETE { ?b :p 1 . ?b :k ?k } INSERT { ?b :k2 ?k } WHERE { ?b :p 1 ; :k ?k }",
                        query: "SELECT ?k { ?b :k2 ?k FILTER(isBlank(?b)) }",
                        variables: ["k"],
                        rows: ["k=keep"],
                    },
                    {
                        name: "but not for a new blank node in a DELETE template, which deletes nothing",
                        update: "DELETE { ?t :p ?o } WHERE { ?s :p ?o BIND(BNODE() AS ?t) }",
                        query: "SELECT ?s ?o { ?s :p ?o } ORDER BY ?o",
                        variables: ["s", "o"],
                        rows: ["s=_: o=1^^integer", "s=a o=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(
                            '_:x :p 1 . _:x :k "keep" . :a :p 2 . ' + (testCase.extra ?? ""),
                        );
                        await queryResults(engine, testCase.update);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#loadInto()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same request; graph: the graph
        // argument, taken from that tree
        describe("... should run the parser's tree of LOAD", () => {
            [
                { name: "for a graph", update: "LOAD <http://example/src> INTO GRAPH <http://example/g>" },
                { name: "for the default graph, without INTO GRAPH", update: "LOAD <http://example/src>" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.update);
                    const unit = tree.units[0];
                    const executeTree = spyOn(engine, "executeTree");
                    const callback = jasmine.createSpy("callback");

                    engine.loadInto(unit.sourceGraph, unit.destinyGraph ?? null, null, callback);

                    expect(executeTree).toHaveBeenCalledOnceWith(tree, callback);
                });
            });
        });

        it("... should load the document into the graph and call back with the number of new quads", async () => {
            const engine = await createEngine();
            // a loader that gives the quad a 1 for every source, in the graph LOAD names
            engine.rdfLoader = {
                load: (source, graph, options, callback) => callback(null, [loadedQuad(1, graph.value)]),
            };

            const result = await loadIntoPromise(engine, iri(NS.ex + "src"), iri(NS.ex + "g"));

            const values = await graphValues(engine);

            expect(result).toBe(1);
            expect(values).toEqual({ default: [], named: ["g=g o=1^^integer"] });
        });
    });

    describe("#_batchLoadQuads()", () => {
        // quad: the quad in one of the forms a parser gives
        describe("... should store the terms of a quad in each form", () => {
            [
                {
                    name: "for terms as strings ({ uri }, { literal }, { blank })",
                    quad: {
                        subject: { blank: "_:b" },
                        predicate: { uri: NS.ex + "p" },
                        object: { literal: '"1"^^<' + NS.xsd + "integer>" },
                        graph: { uri: NS.ex + "g" },
                    },
                },
                {
                    name: "for terms as tokens",
                    quad: {
                        subject: blank("_:b"),
                        predicate: iri(NS.ex + "p"),
                        object: literal("1", NS.xsd + "integer"),
                        graph: iri(NS.ex + "g"),
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    await batchLoadQuadsPromise(engine, [testCase.quad]);

                    const rows = await queryRows(engine, "SELECT ?s ?o { GRAPH :g { ?s :p ?o } }", ["s", "o"]);

                    expect(rows).toEqual(["s=_: o=1^^integer"]);
                });
            });
        });

        // subject: the blank node of both quads in one of the forms a parser gives
        describe("... should give a blank node label one blank node in the whole batch", () => {
            [
                { name: "for labels as strings ({ blank })", subject: () => ({ blank: "_:b" }) },
                { name: "for labels as tokens", subject: () => blank("_:b") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const quads = [loadedQuad(1, NS.ex + "g"), loadedQuad(2, NS.ex + "g")];
                    quads.forEach((loaded) => {
                        loaded.subject = testCase.subject();
                    });

                    await batchLoadQuadsPromise(engine, quads);

                    const results = await queryResults(engine, "SELECT ?s { GRAPH :g { ?s :p ?o } }");
                    const labels = new Set(results.map((result) => result.s.value));

                    expect(results.length).toBe(2);
                    expect(labels.size).toBe(1);
                });
            });
        });

        // object: the loaded literal; pattern: the literal in the query
        describe("... should store a literal under the key a query looks it up by", () => {
            [
                {
                    name: "for a language tag in upper case",
                    object: literal("x", null, "EN"),
                    pattern: '"x"@en',
                },
                {
                    name: "for an xsd:hexBinary value in upper case",
                    object: literal("0A", NS.xsd + "hexBinary"),
                    pattern: '"0a"^^xsd:hexBinary',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const loaded = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), testCase.object, iri(NS.ex + "g"));

                    await batchLoadQuadsPromise(engine, [loaded]);

                    const rows = await queryRows(engine, "SELECT ?s { GRAPH :g { ?s :p " + testCase.pattern + " } }", [
                        "s",
                    ]);

                    expect(rows).toEqual(["s=a"]);
                });
            });
        });

        it("... should give the number of new quads", async () => {
            const engine = await createEngine();

            const count = await batchLoadQuadsPromise(engine, [loadedQuad(1, NS.ex + "g"), loadedQuad(1, NS.ex + "g")]);

            expect(count).toBe(1);
        });

        it("... should release the terms it registered again for a quad the store already has", async () => {
            const engine = await createEngine();
            await batchLoadQuadsPromise(engine, [loadedQuad(1, NS.ex + "g"), loadedQuad(1, NS.ex + "g")]);

            await queryResults(engine, "DELETE DATA { GRAPH :g { :a :p 1 } }");

            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should register the graph of a quad", async () => {
            const engine = await createEngine();

            await batchLoadQuadsPromise(engine, [loadedQuad(1, NS.ex + "g")]);

            const graphs = await registeredGraphs(engine.lexicon);

            expect(graphs).toEqual([NS.ex + "g"]);
        });

        // eventsOnBatchLoad: the engine's option; events: what a subscriber gets
        describe("... should announce the stored quads only with eventsOnBatchLoad", () => {
            [
                { name: "for eventsOnBatchLoad set", eventsOnBatchLoad: true, events: ["added 1"] },
                { name: "for eventsOnBatchLoad not set", eventsOnBatchLoad: false, events: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    engine.eventsOnBatchLoad = testCase.eventsOnBatchLoad;
                    const events = await announcements(engine);

                    await batchLoadQuadsPromise(engine, [loadedQuad(1, NS.ex + "g")]);

                    expect(events).toEqual(testCase.events);
                });
            });
        });

        it("... should call the updateAfterWrite hook of a lexicon that has one", async () => {
            const engine = await createEngine();
            engine.lexicon.updateAfterWrite = jasmine.createSpy("updateAfterWrite");

            await batchLoadQuadsPromise(engine, [loadedQuad(1, NS.ex + "g")]);

            expect(engine.lexicon.updateAfterWrite).toHaveBeenCalledTimes(1);
        });
    });

    describe("#_blankOids()", () => {
        // the OIDs of subject, predicate, object and graph of the quad
        const normalized = { subject: 1, predicate: 2, object: 3, graph: 4 };

        describe("... should give the OIDs of the blank nodes of a quad", () => {
            [
                { name: "for a blank subject", subject: blank("s"), object: iri(NS.ex + "o"), oids: [1] },
                { name: "for a blank object", subject: iri(NS.ex + "s"), object: blank("o"), oids: [3] },
                { name: "for a blank subject and object", subject: blank("s"), object: blank("o"), oids: [1, 3] },
                {
                    name: "for no blank node",
                    subject: iri(NS.ex + "s"),
                    object: literal("1", NS.xsd + "integer"),
                    oids: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const blankQuad = quad(testCase.subject, iri(NS.ex + "p"), testCase.object, iri(NS.ex + "g"));

                    const oids = QueryEngineUpdate._blankOids(blankQuad, normalized);

                    expect(oids).toEqual(testCase.oids);
                });
            });
        });
    });

    describe("#_deleteGraphTriples()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same request; graph: the
        // argument, taken from that tree
        describe("... should run the parser's tree of DELETE { ?s ?p ?o } WHERE { ?s ?p ?o }", () => {
            [
                { name: "for the default graph", update: "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o }" },
                {
                    name: "for a named graph, with WITH and USING",
                    update: "WITH <http://example/g> DELETE { ?s ?p ?o } USING <http://example/g> WHERE { ?s ?p ?o }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.update);
                    const executeUpdate = spyOn(engine, "executeUpdate");
                    const callback = jasmine.createSpy("callback");

                    engine._deleteGraphTriples(tree.units[0].with, callback);

                    expect(executeUpdate).toHaveBeenCalledOnceWith(tree, callback);
                });
            });
        });

        // graph: the argument; values: the values of :a :p left
        describe("... should delete the triples of the graph and call back with true", () => {
            [
                {
                    name: "for null, the default graph",
                    graph: null,
                    values: { default: [], named: ["g=g1 o=2^^integer", "g=g2 o=3^^integer"] },
                },
                {
                    name: "for a named graph",
                    graph: iri(NS.ex + "g1"),
                    values: { default: ["o=1^^integer"], named: ["g=g2 o=3^^integer"] },
                },
                {
                    name: "for a graph the store doesn't have, which deletes nothing",
                    graph: iri(NS.ex + "none"),
                    values: { default: ["o=1^^integer"], named: ["g=g1 o=2^^integer", "g=g2 o=3^^integer"] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1 . GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 3 }");

                    const result = await deleteGraphTriplesPromise(engine, testCase.graph);

                    const values = await graphValues(engine);

                    expect(result).toBe(true);
                    expect(values).toEqual(testCase.values);
                });
            });
        });

        // CLEAR NAMED and DROP ALL delete graph after graph: listing the store's graphs each time would be quadratic
        it("... should not list the graphs of the store for a named graph", async () => {
            const engine = await engineWith("GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 3 }");
            const listGraphs = spyOn(engine.lexicon, "registeredGraphs").and.callThrough();

            await deleteGraphTriplesPromise(engine, iri(NS.ex + "g1"));

            expect(listGraphs).not.toHaveBeenCalled();
        });

        it("... should leave announcing its changes to the update around it", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2");
            const events = await announcements(engine);
            engine.callbacksBackend.startGraphModification();

            await new Promise((resolve, reject) => {
                engine._deleteGraphTriples(null, settle(resolve, reject));
            });
            engine.callbacksBackend.cancelGraphModification();

            expect(events).toEqual([]);
        });
    });

    describe("#_executeClearGraph()", () => {
        const data = ":a :p 1 . GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 3 }";

        // destinyGraph: what the operation names; values: the values of :a :p left
        describe("... should remove the quads of the graphs it is given", () => {
            [
                {
                    name: 'for "default"',
                    destinyGraph: "default",
                    values: { default: [], named: ["g=g1 o=2^^integer", "g=g2 o=3^^integer"] },
                },
                { name: 'for "named"', destinyGraph: "named", values: { default: ["o=1^^integer"], named: [] } },
                { name: 'for "all"', destinyGraph: "all", values: { default: [], named: [] } },
                {
                    name: "for a graph IRI",
                    destinyGraph: iri(NS.ex + "g1"),
                    values: { default: ["o=1^^integer"], named: ["g=g2 o=3^^integer"] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);

                    const result = await executeClearGraphPromise(engine, testCase.destinyGraph);

                    expect(result).toBe(true);

                    const values = await graphValues(engine);

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        it("... should forget the named graphs it clears, also one whose IRI the store still uses", async () => {
            const engine = await engineWith(":g1 :p 0 . GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 3 }");

            await executeClearGraphPromise(engine, "named");

            const graphs = await registeredGraphs(engine.lexicon);

            expect(graphs).toEqual([]);
        });

        it("... should reject a graph that is no IRI", async () => {
            const engine = await engineWith(data);

            const err = await rejection(executeClearGraphPromise(engine, variable("g")));

            expect(err && err.message).toBe("wrong graph URI");
        });

        it("... should report that it can't list the named graphs", async () => {
            const engine = await engineWith(data);
            spyOn(engine.lexicon, "registeredGraphs").and.callFake((returnUris, callback) => callback(null));

            const err = await rejection(executeClearGraphPromise(engine, "named"));

            expect(err && err.message).toBe("Error deleting named graphs");
        });

        // destinyGraph: what the operation names; the first nested update that clears a graph fails
        describe("... should stop at the first graph it can't clear", () => {
            [
                { name: 'for "named"', destinyGraph: "named" },
                { name: 'for "all"', destinyGraph: "all" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const nested = spyOn(engine, "_deleteGraphTriples").and.callFake((graph, callback) =>
                        callback(new Error("failed")),
                    );

                    const err = await rejection(executeClearGraphPromise(engine, testCase.destinyGraph));

                    expect(err && err.message).toBe("failed");
                    expect(nested).toHaveBeenCalledTimes(1);
                });
            });
        });

        describe("via a query", () => {
            // the subjects of the triples in the default graph, and the graph of each triple in the named graphs
            const presidentGraphs = async (engine) => ({
                default: await queryRows(engine, "SELECT ?s { ?s ?p ?o }", ["s"]),
                named: await queryRows(
                    engine,
                    "SELECT ?g FROM NAMED :president25 FROM NAMED :president27 { GRAPH ?g { ?s ?p ?o } } ORDER BY ?g",
                    ["g"],
                ),
            });
            const president22 = ["s=president22", "s=president22"];
            const president25 = ["g=president25", "g=president25"];
            const president27 = ["g=president27", "g=president27"];

            // runs on the triples of president 22 in the default graph and of 25 and 27 in graphs of their own;
            // left: what presidentGraphs gives after the update; graphs: the named graphs the lexicon still knows
            [
                {
                    name: "... should clear one named graph with CLEAR GRAPH (ClearGraph1)",
                    update: "CLEAR GRAPH :president27",
                    left: { default: president22, named: president25 },
                    graphs: [NS.ex + "president25"],
                },
                {
                    name: "... should clear the default graph with CLEAR DEFAULT (ClearGraph2)",
                    update: "CLEAR DEFAULT",
                    left: { default: [], named: [...president25, ...president27] },
                    graphs: [NS.ex + "president25", NS.ex + "president27"],
                },
                {
                    name: "... should clear all named graphs with CLEAR NAMED (ClearGraph3)",
                    update: "CLEAR NAMED",
                    left: { default: president22, named: [] },
                    graphs: [],
                },
                {
                    name: "... should clear all graphs with CLEAR ALL (ClearGraph4)",
                    update: "CLEAR ALL",
                    left: { default: [], named: [] },
                    graphs: [],
                },
                {
                    name: "... should drop one named graph with DROP GRAPH (Drop1)",
                    update: "DROP GRAPH :president27",
                    left: { default: president22, named: president25 },
                    graphs: [NS.ex + "president25"],
                },
                {
                    name: "... should drop the default graph with DROP DEFAULT (Drop2)",
                    update: "DROP DEFAULT",
                    left: { default: [], named: [...president25, ...president27] },
                    graphs: [NS.ex + "president25", NS.ex + "president27"],
                },
                {
                    name: "... should drop all named graphs with DROP NAMED (Drop3)",
                    update: "DROP NAMED",
                    left: { default: president22, named: [] },
                    graphs: [],
                },
                {
                    name: "... should drop all graphs with DROP ALL (Drop4)",
                    update: "DROP ALL",
                    left: { default: [], named: [] },
                    graphs: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    await insertPresident(engine, 22);
                    await insertPresident(engine, 25, ":president25");
                    await insertPresident(engine, 27, ":president27");

                    await queryResults(engine, testCase.update);

                    const left = await presidentGraphs(engine);
                    const graphs = await registeredGraphs(engine.lexicon);

                    expect(left).toEqual(testCase.left);
                    expect(graphs).toEqual(testCase.graphs);
                });
            });

            // the name would end the GRAPH clause of a query early
            describe("... should clear a graph whose name a query can't hold", () => {
                [
                    { name: "for CLEAR NAMED", update: "CLEAR NAMED" },
                    { name: "for CLEAR ALL", update: "CLEAR ALL" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        await batchLoadPromise(engine, [loadedQuad("1", NS.ex + "g>h")]);

                        await queryResults(engine, testCase.update);

                        const graphs = await registeredGraphs(engine.lexicon);
                        const terms = await lexiconTermCount(engine.lexicon);

                        expect(graphs).toEqual([]);
                        expect(terms).toBe(0);
                    });
                });
            });

            it("... should announce the triples it removes, and go on announcing later updates", async () => {
                const engine = await engineWith(":a :p 1 . :b :p 2");
                const events = await announcements(engine);

                await queryResults(engine, "CLEAR DEFAULT");

                expect(events).toEqual(["deleted 2"]);

                await queryResults(engine, "INSERT DATA { :a :p 3 }");

                expect(events).toEqual(["deleted 2", "added 1"]);
            });
        });
    });

    describe("#_executeModifyQuery()", () => {
        const data = ":a :p 1 . GRAPH :g { :a :p 2 } GRAPH :d { :a :p 3 } GRAPH :n { :a :p 4 }";

        // update: an INSERT of :a :q from the values of :a :p; values: the values of :a :q after it
        describe("... should evaluate WHERE over the graphs that WITH and USING name", () => {
            [
                {
                    name: "for neither",
                    update: "INSERT { <http://example/a> <http://example/q> ?o } WHERE { <http://example/a> <http://example/p> ?o }",
                    values: { default: ["o=1^^integer"], named: [] },
                },
                {
                    name: "for WITH",
                    update: "WITH <http://example/g> INSERT { <http://example/a> <http://example/q> ?o } WHERE { <http://example/a> <http://example/p> ?o }",
                    values: { default: [], named: ["g=g o=2^^integer"] },
                },
                {
                    // USING alone gives the dataset of WHERE; WITH names only the graph of the template
                    name: "for USING, over WITH",
                    update: "WITH <http://example/g> INSERT { <http://example/a> <http://example/q> ?o } USING <http://example/d> WHERE { <http://example/a> <http://example/p> ?o }",
                    values: { default: [], named: ["g=g o=3^^integer"] },
                },
                {
                    name: "for USING NAMED",
                    update: "WITH <http://example/h> INSERT { <http://example/a> <http://example/q> ?o } USING NAMED <http://example/n> WHERE { GRAPH ?x { <http://example/a> <http://example/p> ?o } }",
                    values: { default: [], named: ["g=h o=4^^integer"] },
                },
                {
                    // USING NAMED without USING: the default graph of WHERE is empty
                    name: "for USING NAMED, over WITH",
                    update: "WITH <http://example/g> INSERT { <http://example/a> <http://example/q> ?o } USING NAMED <http://example/n> WHERE { <http://example/a> <http://example/p> ?o }",
                    values: { default: [], named: [] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);

                    await executeModifyQueryPromise(engine, executableUnit(testCase.update));

                    const values = await graphValues(engine, ":q");

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        // template: the template removed from the update; values: the values of :a :p after it
        describe("... should take a missing template as an empty one", () => {
            const update =
                "DELETE { <http://example/a> <http://example/p> ?o } INSERT { <http://example/a> <http://example/q> ?o } WHERE { <http://example/a> <http://example/p> ?o }";
            const named = ["g=d o=3^^integer", "g=g o=2^^integer", "g=n o=4^^integer"];
            [
                {
                    name: "for a missing DELETE template",
                    template: "delete",
                    values: { default: ["o=1^^integer"], named },
                },
                {
                    name: "for a missing INSERT template",
                    template: "insert",
                    values: { default: [], named },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const unit = executableUnit(update);
                    delete unit[testCase.template];

                    const result = await executeModifyQueryPromise(engine, unit);

                    expect(result).toBe(true);

                    const values = await graphValues(engine);

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        it("... should pass on an error of the WHERE pattern and change nothing", async () => {
            const engine = await engineWith(":a :p 1");
            const unit = executableUnit(
                "DELETE { <http://example/a> <http://example/p> ?o } WHERE { <http://example/a> <http://example/p> ?o }",
            );
            const executeSelect = spyOn(engine, "executeSelect").and.callFake(
                (aqt, env, defaultGraphs, namedGraphs, callback) => callback(new Error("failed")),
            );

            const err = await rejection(executeModifyQueryPromise(engine, unit));

            expect(err && err.message).toBe("failed");

            // the query that checks the data selects as usual
            executeSelect.and.callThrough();
            const rows = await queryRows(engine, "SELECT ?o { :a :p ?o }", ["o"]);

            expect(rows).toEqual(["o=1^^integer"]);
        });

        // method: the method that fails for the quads of its template
        describe("... should pass on the error of a quad of a template and insert no quad after it", () => {
            [
                { name: "for a DELETE template", method: "_executeQuadDelete" },
                { name: "for an INSERT template", method: "_executeQuadInsert" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1");
                    const unit = executableUnit(
                        "DELETE { <http://example/a> <http://example/p> ?o } INSERT { <http://example/a> <http://example/q> ?o } WHERE { <http://example/a> <http://example/p> ?o }",
                    );
                    spyOn(engine, testCase.method).and.callFake((...args) => args.at(-1)(new Error("quad failed")));

                    const err = await rejection(executeModifyQueryPromise(engine, unit));

                    expect(err && err.message).toBe("quad failed");

                    const rows = await queryRows(engine, "SELECT ?o { :a :q ?o }", ["o"]);

                    expect(rows).toEqual([]);
                });
            });
        });

        // data: the blank nodes before the update; blanks: the number of blank nodes the lexicon keeps
        describe("... should release the blank nodes of the deleted quads that no quad uses anymore", () => {
            [
                {
                    name: "for blank nodes without other quads, and one with",
                    data: "_:x :p 1 . _:y :p 2 . _:y :k 3",
                    update: "DELETE { ?b <http://example/p> ?o } WHERE { ?b <http://example/p> ?o }",
                    blanks: 1,
                },
                {
                    name: "for a blank node that the INSERT template uses",
                    data: "_:x :p 1",
                    update: "DELETE { ?b <http://example/p> ?o } INSERT { ?b <http://example/q> ?o } WHERE { ?b <http://example/p> ?o }",
                    blanks: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    await executeModifyQueryPromise(engine, executableUnit(testCase.update));

                    const blanks = await blankCount(engine);

                    expect(blanks).toBe(testCase.blanks);
                });
            });
        });

        describe("via a query", () => {
            // runs on the names of presidents 25, 27 and 42 in graph (the default graph if not given); rows: the
            // triples query reads after the update
            [
                {
                    name: "... should modify a named graph with WITH, DELETE and INSERT (Modify1)",
                    graph: ":addresses",
                    update: "WITH :addresses DELETE { ?person foaf:givenName 'Bill' } INSERT { ?person foaf:givenName 'William' } WHERE { ?person foaf:givenName 'Bill' }",
                    query: "SELECT ?s ?o { GRAPH :addresses { ?s ?p ?o } } ORDER BY ?s ?p",
                    rows: [
                        "s=president25 o=McKinley",
                        "s=president25 o=William",
                        "s=president27 o=Taft",
                        "s=president27 o=William",
                        "s=president42 o=Clinton",
                        "s=president42 o=William",
                    ],
                },
                {
                    name: "... should modify the default graph with DELETE and INSERT (ModifyDefaultGraph)",
                    update: "DELETE { ?person foaf:givenName 'Bill' } INSERT { ?person foaf:givenName 'William' } WHERE { ?person foaf:givenName 'Bill' }",
                    query: "SELECT ?s ?o { ?s ?p ?o } ORDER BY ?s ?p",
                    rows: [
                        "s=president25 o=McKinley",
                        "s=president25 o=William",
                        "s=president27 o=Taft",
                        "s=president27 o=William",
                        "s=president42 o=Clinton",
                        "s=president42 o=William",
                    ],
                },
                {
                    name: "... should insert into another graph with WITH and USING (ModifyOnlyInsert)",
                    graph: ":addresses",
                    update: "WITH :addresses_bis INSERT { ?person foaf:givenName 'William' } USING :addresses WHERE { ?person foaf:givenName 'Bill' }",
                    query: "SELECT ?s ?o { GRAPH :addresses_bis { ?s ?p ?o } } ORDER BY ?s",
                    rows: ["s=president25 o=William", "s=president27 o=William", "s=president42 o=William"],
                },
                {
                    name: "... should delete with WITH and USING (ModifyOnlyDelete)",
                    graph: ":addresses",
                    update: "WITH :addresses DELETE { ?person foaf:givenName 'Bill' } USING :addresses WHERE { ?person foaf:givenName 'Bill' }",
                    query: "SELECT ?s ?o { GRAPH :addresses { ?s ?p ?o } } ORDER BY ?s",
                    rows: ["s=president25 o=McKinley", "s=president27 o=Taft", "s=president42 o=Clinton"],
                },
                {
                    name: "... should delete the matching triples with DELETE WHERE (DeleteWhere1)",
                    update: "DELETE WHERE { ?person foaf:givenName 'Bill' }",
                    query: "SELECT ?s ?o { ?s ?p ?o } ORDER BY ?s",
                    rows: ["s=president25 o=McKinley", "s=president27 o=Taft", "s=president42 o=Clinton"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    await insertPresident(engine, 25, testCase.graph);
                    await insertPresident(engine, 27, testCase.graph);
                    await insertPresident(engine, 42, testCase.graph);

                    await prefixed.queryResults(engine, testCase.update);

                    const rows = await queryRows(engine, testCase.query, ["s", "o"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("#_executeQuadDelete()", () => {
        const stored = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"));

        it("... should reject a quad with a term it can't normalize", async () => {
            const engine = await engineWith(":a :p 1");
            const broken = quad(unknownTerm(), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"));

            const err = await rejection(executeQuadDeletePromise(engine, broken, queryEnv(), null));

            expect(err && err.message).toBe("Error normalizing quad.");
        });

        it("... should delete the quad and announce it", async () => {
            const engine = await engineWith(":a :p 1 . :a :p 2");
            const events = await announcements(engine);

            await executeQuadDeletePromise(engine, stored, queryEnv(), null);

            expect(events).toEqual(["deleted 1"]);

            const rows = await queryRows(engine, "SELECT ?o { :a :p ?o }", ["o"]);

            expect(rows).toEqual(["o=2^^integer"]);
        });

        it("... should release the terms of the deleted quad that no other quad uses", async () => {
            const engine = await engineWith(":a :p 1");

            await executeQuadDeletePromise(engine, stored, queryEnv(), null);

            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should leave the store and its terms as they are for a quad it doesn't have", async () => {
            const engine = await engineWith(":a :p 2");
            const countBefore = await lexiconTermCount(engine.lexicon);
            const events = await announcements(engine);

            await executeQuadDeletePromise(engine, stored, queryEnv(), null);

            expect(events).toEqual([]);

            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(countBefore);
        });

        // the stored quad "_:b :p 1" as a quad to delete, with the environment that maps the label of its blank node
        const blankQuad = async (engine) => {
            const results = await queryResults(engine, "SELECT ?b { ?b :p 1 }");
            const oid = blankOid(results[0].b);
            const env = queryEnv();
            env.blanks[results[0].b.value] = oid;
            return { env, oid, quad: quad(results[0].b, iri(NS.ex + "p"), literal("1", NS.xsd + "integer")) };
        };

        it("... should release a blank node of the deleted quad right away without deletedBlanks", async () => {
            const engine = await engineWith("_:b :p 1");
            const toDelete = await blankQuad(engine);

            await executeQuadDeletePromise(engine, toDelete.quad, toDelete.env, null);

            const blanks = await blankCount(engine);

            expect(blanks).toBe(0);
        });

        it("... should add the blank nodes of the deleted quad to deletedBlanks and keep them", async () => {
            const engine = await engineWith("_:b :p 1");
            const toDelete = await blankQuad(engine);
            const deletedBlanks = [];

            await executeQuadDeletePromise(engine, toDelete.quad, toDelete.env, deletedBlanks);

            expect(deletedBlanks).toEqual([toDelete.oid]);

            const blanks = await blankCount(engine);

            expect(blanks).toBe(1);
        });

        describe("via a query", () => {
            it("... should delete an inserted triple with DELETE DATA (InsertionDeletionTrivial1)", async () => {
                const engine = await engineWith(":book3 :title :example");

                await queryResults(engine, "DELETE DATA { :book3 :title :example }");

                const rows = await queryRows(engine, "SELECT ?s { ?s ?p ?o }", ["s"]);

                expect(rows).toEqual([]);

                const count = await lexiconTermCount(engine.lexicon);

                expect(count).toBe(0);
            });

            it("... should delete a triple from one named graph only (InsertionDeletion2)", async () => {
                const engine = await engineWith(
                    "GRAPH :a { :book3 :title :example } GRAPH :b { :book3 :title :example }",
                );

                await queryResults(engine, "DELETE DATA { GRAPH :a { :book3 :title :example } }");

                const rows = await queryRows(
                    engine,
                    "SELECT ?g ?s ?o FROM NAMED :a FROM NAMED :b { GRAPH ?g { ?s :title ?o } }",
                    ["g", "s", "o"],
                );

                expect(rows).toEqual(["g=b s=book3 o=example"]);

                // book3, title, example and b, each in both directions
                const count = await lexiconTermCount(engine.lexicon);

                expect(count).toBe(8);
            });

            it("... should announce only the quads the store had", async () => {
                const engine = await engineWith(":a :p :o1 . :b :p :o2");
                const events = await announcements(engine);

                await queryResults(engine, "DELETE { ?s :p :o1 . ?s :p :none } WHERE { ?s :p ?o }");

                expect(events).toEqual(["deleted 1"]);
            });

            it("... should register no graph for a quad the store does not have (DeleteMissingQuadsLeaveNoTerms)", async () => {
                const engine = await engineWith(":a :p 1 . :b :p 2");

                await queryResults(engine, "DELETE DATA { GRAPH :g { :a :b :c } }");

                const graphs = await registeredGraphs(engine.lexicon);

                expect(graphs).toEqual([]);
            });

            it("... should register no blank node for a new blank node of the solutions (DeleteMissingQuadsLeaveNoTerms)", async () => {
                const engine = await engineWith(":a :p 1 . :b :p 2");
                const registerBlankSpy = spyOn(engine.lexicon, "registerBlank").and.callThrough();

                // a new blank node from BNODE() is in no quad, so there is nothing to delete
                await queryResults(engine, "DELETE { ?x :p 1 } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }");

                expect(registerBlankSpy).not.toHaveBeenCalled();
            });
        });
    });

    describe("#_executeQuadInsert()", () => {
        const toInsert = quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"));

        it("... should reject a quad with a term it can't normalize", async () => {
            const engine = await createEngine();
            const broken = quad(unknownTerm(), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"));

            const err = await rejection(executeQuadInsertPromise(engine, broken));

            expect(err && err.message).toBe("Error normalizing quad.");
        });

        it("... should store the quad and announce it", async () => {
            const engine = await createEngine();
            const events = await announcements(engine);

            await executeQuadInsertPromise(engine, toInsert);

            expect(events).toEqual(["added 1"]);

            const rows = await queryRows(engine, "SELECT ?s ?o { ?s :p ?o }", ["s", "o"]);

            expect(rows).toEqual(["s=a o=1^^integer"]);
        });

        it("... should store a quad the store already has once, without announcing it", async () => {
            const engine = await engineWith(":a :p 1");
            const events = await announcements(engine);

            await executeQuadInsertPromise(engine, toInsert);

            expect(events).toEqual([]);

            const rows = await queryRows(engine, "SELECT ?o { :a :p ?o }", ["o"]);

            expect(rows).toEqual(["o=1^^integer"]);
        });

        it("... should release the terms it registered again for a quad the store already has", async () => {
            const engine = await engineWith(":a :p 1");
            await executeQuadInsertPromise(engine, toInsert);

            await queryResults(engine, "DELETE DATA { :a :p 1 }");

            const count = await lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should register the graph of the quad", async () => {
            const engine = await createEngine();

            await executeQuadInsertPromise(
                engine,
                quad(iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"), iri(NS.ex + "g")),
            );

            const graphs = await registeredGraphs(engine.lexicon);

            expect(graphs).toEqual([NS.ex + "g"]);
        });

        describe("via a query", () => {
            it("... should insert a triple with INSERT DATA (InsertDataTrivialRecovery)", async () => {
                const engine = await createEngine();

                await queryResults(engine, "INSERT DATA { :book3 :title :example }");

                const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "p", "o"]);

                expect(rows).toEqual(["s=book3 p=title o=example"]);
            });

            it("... should insert triples with a shared subject (InsertDataTrivialRecovery2)", async () => {
                const engine = await createEngine();

                await queryResults(engine, "INSERT DATA { :book3 :title :example ; :pages 95 }");

                const rows = await queryRows(engine, "SELECT * { ?s ?p ?o } ORDER BY ?p", ["s", "p", "o"]);

                expect(rows).toEqual(["s=book3 p=pages o=95^^integer", "s=book3 p=title o=example"]);
            });

            it("... should insert data in two requests (InsertDataTrivialRecovery3)", async () => {
                const engine = await engineWith(":book3 :title :example ; :pages 95");

                await queryResults(engine, "INSERT DATA { :book4 :title :example ; :pages 96 }");

                const rows = await queryRows(engine, "SELECT * { ?s ?p ?o } ORDER BY ?s ?p", ["s", "p", "o"]);

                expect(rows).toEqual([
                    "s=book3 p=pages o=95^^integer",
                    "s=book3 p=title o=example",
                    "s=book4 p=pages o=96^^integer",
                    "s=book4 p=title o=example",
                ]);
            });

            it("... should store a triple inserted twice once (DuplicatedInsert)", async () => {
                const engine = await engineWith(":book3 :title :example");

                await queryResults(engine, "INSERT DATA { :book3 :title :example }");

                const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "p", "o"]);

                expect(rows).toEqual(["s=book3 p=title o=example"]);
            });
        });
    });

    describe("#_executeUpdateUnit()", () => {
        // update: runs on ":a :p 1 . GRAPH :g { :a :p 2 }"; values: the values of :a :p after it
        describe("... should run each kind of operation and call back with true", () => {
            [
                {
                    name: "for INSERT DATA",
                    update: "INSERT DATA { <http://example/a> <http://example/p> 3 }",
                    values: { default: ["o=1^^integer", "o=3^^integer"], named: ["g=g o=2^^integer"] },
                },
                {
                    name: "for DELETE DATA",
                    update: "DELETE DATA { <http://example/a> <http://example/p> 1 }",
                    values: { default: [], named: ["g=g o=2^^integer"] },
                },
                {
                    name: "for DELETE ... WHERE",
                    update: "DELETE { <http://example/a> <http://example/p> ?o } WHERE { <http://example/a> <http://example/p> ?o }",
                    values: { default: [], named: ["g=g o=2^^integer"] },
                },
                {
                    name: "for CREATE GRAPH",
                    update: "CREATE GRAPH <http://example/h>",
                    values: { default: ["o=1^^integer"], named: ["g=g o=2^^integer"] },
                },
                {
                    name: "for DROP GRAPH",
                    update: "DROP GRAPH <http://example/g>",
                    values: { default: ["o=1^^integer"], named: [] },
                },
                {
                    name: "for CLEAR DEFAULT",
                    update: "CLEAR DEFAULT",
                    values: { default: [], named: ["g=g o=2^^integer"] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1 . GRAPH :g { :a :p 2 }");

                    const result = await executeUpdateUnitPromise(engine, executableUnit(testCase.update));

                    expect(result).toBe(true);

                    const values = await graphValues(engine);

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        // update: a LOAD; values: the values of :a :p after it
        describe("... should load into the default graph, or into the graph INTO GRAPH names", () => {
            [
                {
                    name: "for LOAD",
                    update: "LOAD <http://example/src>",
                    values: { default: ["o=1^^integer"], named: [] },
                },
                {
                    name: "for LOAD INTO GRAPH",
                    update: "LOAD <http://example/src> INTO GRAPH <http://example/g>",
                    values: { default: [], named: ["g=g o=1^^integer"] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    // a loader that gives the quad a 1 for every source, in the graph LOAD names
                    engine.rdfLoader = {
                        load: (source, graph, options, callback) => callback(null, [loadedQuad(1, graph.value)]),
                    };

                    await executeUpdateUnitPromise(engine, executableUnit(testCase.update));

                    const values = await graphValues(engine);

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        it("... should pass on an error of the loader", async () => {
            const engine = await createEngine();
            engine.rdfLoader = loaderCallingBack(new Error("unreachable"));
            const unit = executableUnit("LOAD <http://example/src>");

            const err = await rejection(executeUpdateUnitPromise(engine, unit));

            expect(err && err.message).toBe("unreachable");
        });

        // result: what the loader calls back with
        describe("... should succeed for LOAD SILENT whose document can't be loaded", () => {
            [
                { name: "for an error of the loader", result: [new Error("unreachable")] },
                { name: "for data that can't be stored", result: [null, "no quads"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    engine.rdfLoader = loaderCallingBack(...testCase.result);
                    const unit = executableUnit("LOAD SILENT <http://example/src>");

                    const result = await executeUpdateUnitPromise(engine, unit);

                    expect(result).toBe(true);
                });
            });
        });

        // kind: an INSERT DATA or DELETE DATA with a quad of a term the engine can't normalize
        describe("... should pass on the error of a quad of the data", () => {
            [
                { name: "for INSERT DATA", kind: "insertdata" },
                { name: "for DELETE DATA", kind: "deletedata" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const unit = {
                        kind: testCase.kind,
                        quads: [quad(unknownTerm(), iri(NS.ex + "p"), literal("1", NS.xsd + "integer"))],
                    };

                    const err = await rejection(executeUpdateUnitPromise(engine, unit));

                    expect(err && err.message).toBe("Error normalizing quad.");
                });
            });
        });

        it("... should reject an operation of a kind it doesn't know", async () => {
            const engine = await createEngine();

            const err = await rejection(executeUpdateUnitPromise(engine, { kind: "move" }));

            expect(err && err.message).toBe("not supported execution unit: move");
        });

        describe("via a query", () => {
            it("... should accept CREATE GRAPH (Create)", async () => {
                const engine = await createEngine();

                const result = await queryResults(engine, "CREATE GRAPH :a");

                expect(result).toBe(true);
            });

            // update: the LOAD request; graph: the graph the loader gets
            describe("... should give the loader the graph of LOAD as an IRI term", () => {
                [
                    {
                        name: "for the default graph",
                        update: "LOAD <http://example/src>",
                        graph: iri("https://github.com/antoniogarrote/rdfstore-js#default_graph"),
                    },
                    {
                        name: "for INTO GRAPH",
                        update: "LOAD <http://example/src> INTO GRAPH <http://example/g>",
                        graph: iri(NS.ex + "g"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        const load = jasmine
                            .createSpy("load")
                            .and.callFake((source, graph, options, callback) => callback(null, []));
                        engine.rdfLoader = { load: load };

                        await queryResults(engine, testCase.update);

                        expect(load).toHaveBeenCalledOnceWith(
                            NS.ex + "src",
                            testCase.graph,
                            jasmine.anything(),
                            jasmine.any(Function),
                        );
                    });
                });
            });

            it("... should run the operations after a LOAD SILENT that fails", async () => {
                const engine = await createEngine();
                engine.rdfLoader = loaderCallingBack(new Error("unreachable"));

                await queryResults(engine, "LOAD SILENT <http://example/src> ; INSERT DATA { :a :p 1 }");
                const values = await graphValues(engine);

                expect(values).toEqual({ default: ["o=1^^integer"], named: [] });
            });

            describe("... should load the source IRI of LOAD", () => {
                [
                    { name: "for a full IRI", update: "LOAD <http://example/src>" },
                    { name: "for a prefixed name", update: "LOAD :src" },
                    { name: "for a relative IRI", update: "BASE <http://example/> LOAD <src>" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        const load = jasmine
                            .createSpy("load")
                            .and.callFake((source, graph, options, callback) => callback(null, []));
                        engine.rdfLoader = { load: load };

                        await queryResults(engine, testCase.update);

                        expect(load).toHaveBeenCalledOnceWith(
                            "http://example/src",
                            jasmine.anything(),
                            {},
                            jasmine.any(Function),
                        );
                    });
                });
            });

            // the values 1 to 6 of :a :p, in the default graph and in the graphs g1, g2 and g3, one GRAPH block after
            // the other, inserted with INSERT DATA; update: runs on them (none for INSERT DATA); values: the values of
            // :a :p after it
            describe("... should handle several GRAPH blocks in one update (QuadsWithSeveralGraphs)", () => {
                const data =
                    ":a :p 1 . GRAPH :g1 { :a :p 2 } :a :p 3 . GRAPH :g2 { :a :p 4 } GRAPH :g3 { :a :p 5 } :a :p 6";
                [
                    {
                        name: "for INSERT DATA",
                        values: {
                            default: ["o=1^^integer", "o=3^^integer", "o=6^^integer"],
                            named: ["g=g1 o=2^^integer", "g=g2 o=4^^integer", "g=g3 o=5^^integer"],
                        },
                    },
                    {
                        name: "for DELETE DATA",
                        update: "DELETE DATA { GRAPH :g1 { :a :p 2 } GRAPH :g2 { :a :p 4 } :a :p 6 }",
                        values: { default: ["o=1^^integer", "o=3^^integer"], named: ["g=g3 o=5^^integer"] },
                    },
                    {
                        name: "for an INSERT template",
                        update: "INSERT { GRAPH :g1 { ?s :p 7 } GRAPH :g2 { ?s :p 7 } } WHERE { ?s :p 1 }",
                        values: {
                            default: ["o=1^^integer", "o=3^^integer", "o=6^^integer"],
                            named: [
                                "g=g1 o=2^^integer",
                                "g=g1 o=7^^integer",
                                "g=g2 o=4^^integer",
                                "g=g2 o=7^^integer",
                                "g=g3 o=5^^integer",
                            ],
                        },
                    },
                    {
                        name: "for DELETE WHERE",
                        update: "DELETE WHERE { :a :p 1 . GRAPH :g3 { :a :p ?o } GRAPH :g1 { ?s :p ?x } }",
                        values: { default: ["o=3^^integer", "o=6^^integer"], named: ["g=g2 o=4^^integer"] },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);
                        if (testCase.update !== undefined) await queryResults(engine, testCase.update);

                        const values = await graphValues(engine);

                        expect(values).toEqual(testCase.values);
                    });
                });
            });
        });
    });

    describe("#_executeUpdateUnits()", () => {
        it("... should go on with the operations after a CLEAR", async () => {
            const engine = await engineWith(":a :p 1");
            const tree = syntaxTree("CLEAR DEFAULT ; INSERT DATA { <http://example/a> <http://example/p> 2 }");

            await executeUpdateUnitsPromise(engine, tree.units);

            const rows = await queryRows(engine, "SELECT ?o { :a :p ?o }", ["o"]);

            expect(rows).toEqual(["o=2^^integer"]);
        });

        it("... should stop at the first operation that fails", async () => {
            const engine = await createEngine();
            engine.rdfLoader = loaderCallingBack(new Error("unreachable"));
            const tree = syntaxTree(
                "INSERT DATA { <http://example/a> <http://example/p> 1 } ; LOAD <http://example/src> ; INSERT DATA { <http://example/a> <http://example/p> 3 }",
            );

            const err = await rejection(executeUpdateUnitsPromise(engine, tree.units));

            expect(err && err.message).toBe("unreachable");

            const rows = await queryRows(engine, "SELECT ?o { :a :p ?o }", ["o"]);

            expect(rows).toEqual(["o=1^^integer"]);
        });

        it("... should reject an operation it can't turn into an executable unit", async () => {
            const engine = await createEngine();

            const err = await rejection(executeUpdateUnitsPromise(engine, [{ kind: "move" }]));

            expect(err && err.message).toBe("unknown executable unit: move");
        });

        it("... should call back with the result of the last operation", async () => {
            const engine = await createEngine();
            const tree = syntaxTree("CREATE GRAPH <http://example/g> ; CREATE GRAPH <http://example/h>");

            const result = await executeUpdateUnitsPromise(engine, tree.units);

            expect(result).toBe(true);
        });

        it("... should call back with true for a request without operations", async () => {
            const engine = await createEngine();
            const tree = syntaxTree("# comment");

            const result = await executeUpdateUnitsPromise(engine, tree.units);

            expect(result).toBe(true);
        });

        describe("via a query", () => {
            describe("... should accept a request without operations and change nothing", () => {
                [
                    { name: "for an empty text", query: "" },
                    { name: "for a prologue", query: "PREFIX ex: <http://example/>" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1");

                        const result = await execute(engine, testCase.query);

                        expect(result).toBe(true);

                        const rows = await queryRows(engine, "SELECT ?s ?o { ?s :p ?o }", ["s", "o"]);

                        expect(rows).toEqual(["s=a o=1^^integer"]);
                    });
                });
            });
        });
    });

    describe("#_releaseBlanks()", () => {
        // data: a quad with the blank node; query: finds it as ?b
        describe("... should keep a blank node that a quad still uses", () => {
            [
                { name: "as its subject", data: "_:b :p 1", query: "SELECT ?b { ?b :p 1 }" },
                { name: "as its object", data: ":a :p _:b", query: "SELECT ?b { :a :p ?b }" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);
                    const results = await queryResults(engine, testCase.query);

                    await releaseBlanksPromise(engine, [blankOid(results[0].b)]);

                    const blanks = await blankCount(engine);

                    expect(blanks).toBe(1);
                });
            });
        });

        it("... should remove a blank node that no quad uses", async () => {
            const engine = await createEngine();
            const oid = await registerBlank(engine.lexicon);

            await releaseBlanksPromise(engine, [oid, oid]);

            const blanks = await blankCount(engine);

            expect(blanks).toBe(0);
        });
    });
});
