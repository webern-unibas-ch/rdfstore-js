const { PropertyPaths } = require("../../src/query_engine/property_paths");
const QueryEnginePatterns = require("../../src/query_engine/query_engine_patterns");
const { QueryFilters } = require("../../src/query_filters/query_filters");
const { QueryPlan } = require("../../src/query_plan/query_plan");

const {
    createEngine,
    engineWith,
    execute,
    patternInput,
    queryEnv,
    queryResults,
    queryRows,
    solutionRows,
    termRows,
    withPrefixes,
} = require("../helpers/engine_helper");
const { registerBlank, resolveUri, retrieve } = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { blank, iri, literal, NS, parsedIri, quad, unknownTerm, variable } = require("../helpers/term_helper");

// engineWith, queryResults and queryRows for the upstream specs: Dublin Core 1.0 and 1.1, FOAF, and the vocabularies
// of the W3C negation tests and the BIND example
const prefixed = withPrefixes("dc10", "dc11", "foaf", "neg", "ns");

// a pattern of a kind the engine doesn't know: executeSelectUnit rejects it
const unknownPattern = { kind: "UNKNOWN" };

// the callback methods as promises
const computeCostsPromise = (engine, quads) =>
    new Promise((resolve) => {
        engine.computeCosts(quads, queryEnv(), resolve);
    });
const executeAndBGPPromise = (engine, input) =>
    new Promise((resolve, reject) => {
        engine.executeAndBGP(null, input.dataset, input.pattern, input.env, settle(resolve, reject));
    });
const executeBGPScopePromise = (engine, input, parts) =>
    new Promise((resolve, reject) => {
        engine.executeBGPScope(null, input.dataset, parts, input.env, settle(resolve, reject));
    });
const executeEMPTY_PATTERNPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeEMPTY_PATTERN(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeEXTENDPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeEXTEND(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeFILTERPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeFILTER(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeGRAPHPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeGRAPH(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeJOINPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeJOIN(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeLEFT_JOINPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeLEFT_JOIN(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeMINUSPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeMINUS(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeSelectUnitPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeSelectUnit(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
// resolves with both solution lists, { set1, set2 }
const executeSelectUnitsPromise = (engine, input, pattern1, pattern2, skipIfFirstEmpty) =>
    new Promise((resolve, reject) => {
        engine.executeSelectUnits(
            null,
            input.dataset,
            pattern1,
            pattern2,
            input.env,
            skipIfFirstEmpty,
            (err, set1, set2) => (err == null ? resolve({ set1: set1, set2: set2 }) : reject(err)),
        );
    });
const executeSUBSELECTPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeSUBSELECT(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const executeUNIONPromise = (engine, input, patterns) =>
    new Promise((resolve, reject) => {
        engine.executeUNION(null, input.dataset, patterns, input.env, settle(resolve, reject));
    });
const executeVALUESPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeVALUES(null, input.dataset, pattern, input.env, settle(resolve, reject));
    });
const rangeQueryPromise = (engine, pattern) =>
    new Promise((resolve) => {
        engine.rangeQuery(pattern, queryEnv(), resolve);
    });
const replaceTermsByOidsPromise = (engine, entries, env = queryEnv()) =>
    new Promise((resolve) => {
        engine.replaceTermsByOids(entries, env, resolve);
    });
const runBindsPromise = (engine, input, bindings) =>
    new Promise((resolve, reject) => {
        engine.runBinds(input.pattern.binds, bindings, input.dataset, input.env, settle(resolve, reject));
    });

describe("QueryEnginePatterns", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEnginePatterns);

        expect(names).toEqual({
            exported: [
                "computeCosts",
                "executeAndBGP",
                "executeBGPScope",
                "executeEMPTY_PATTERN",
                "executeEXTEND",
                "executeFILTER",
                "executeGRAPH",
                "executeJOIN",
                "executeLEFT_JOIN",
                "executeMINUS",
                "executeSelectUnit",
                "executeSelectUnits",
                "executeSUBSELECT",
                "executeUNION",
                "executeVALUES",
                "quadCost",
                "rangeQuery",
                "replaceTermsByOids",
                "runBinds",
            ],
        });
    });

    describe("#computeCosts()", () => {
        it("... should give each quad its cost and call back with the quads", async () => {
            const engine = await createEngine();
            const quads = [
                quad(variable("s"), iri(NS.ex + "p"), variable("o")),
                quad(iri(NS.ex + "a"), iri(NS.ex + "q"), variable("o")),
            ];

            const result = await computeCostsPromise(engine, quads);
            const costs = result.map((q) => q._cost);

            expect(result).toBe(quads);
            expect(costs).toEqual([1, 1]);
        });
    });

    describe("#executeAndBGP()", () => {
        it("... should give the solutions of the triple patterns without their blank nodes", async () => {
            const engine = await engineWith(":a :p :b . :b :p :c");
            const input = await patternInput(engine, "SELECT * { _:x <http://example/p> ?o }");

            const solutions = await executeAndBGPPromise(engine, input);
            const variables = solutions.map((solution) => Object.keys(solution));

            expect(variables).toEqual([["o"], ["o"]]);
        });

        it("... should keep the blank nodes of a part of a BGP_SCOPE for the join with the other parts", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * { _:x <http://example/p> ?o }");
            input.pattern.scoped = true;

            const solutions = await executeAndBGPPromise(engine, input);
            const variables = solutions.map((solution) => Object.keys(solution).sort());

            expect(variables).toEqual([["blank:x", "o"]]);
        });

        it("... should call back with null for a pattern without triples", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            input.pattern = { kind: "BGP", value: [] };

            const solutions = await executeAndBGPPromise(engine, input);

            expect(solutions).toBe(null);
        });

        it("... should pass on an error of the planner", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o }");
            spyOn(QueryPlan, "executeAndBGPsDPSize").and.callFake((bgps, dataset, queryEngine, env, callback) => {
                callback(new Error("plan failed"));
            });

            const err = await rejection(executeAndBGPPromise(engine, input));

            expect(err && err.message).toBe("plan failed");
        });

        describe("via a query", () => {
            it("... should join two triple patterns on their subject (SimpleJoin1)", async () => {
                const engine = await engineWith(`
                    :book3 :title :example ; :pages 95 .
                    :book4 :title :example ; :pages 96 .
                `);

                const rows = await queryRows(engine, "SELECT * { ?s :title ?o . ?s :pages 95 }", ["s"]);

                expect(rows).toEqual(["s=book3"]);
            });

            it("... should match a collection in a collection", async () => {
                const engine = await engineWith(":s1 :p (1 (2)) . :s2 :p (1 (3)) . :s3 :p (1 2)");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p (1 (2)) }", ["s"]);

                expect(rows).toEqual(["s=s1"]);
            });

            // a blank node in a query pattern matches like a variable that is not returned
            describe("... should match a blank node in a pattern like a variable that is not returned (BlankNodesInPatterns)", () => {
                [
                    {
                        name: "for an anonymous blank node",
                        query: "SELECT ?o { [ :p ?s ] :p ?o } ORDER BY ?o",
                        variables: ["o"],
                        rows: ["o=b", "o=c"],
                    },
                    {
                        name: "for a labelled blank node",
                        query: "SELECT ?o { _:x :p ?o } ORDER BY ?o",
                        variables: ["o"],
                        rows: ["o=b", "o=c"],
                    },
                    // only ?o is in scope, also for COUNT(DISTINCT *)
                    {
                        name: "for COUNT(DISTINCT *)",
                        query: "SELECT (COUNT(DISTINCT *) AS ?c) { _:x :q ?o }",
                        variables: ["c"],
                        rows: ["c=1^^integer"],
                    },
                    {
                        name: "for a blank node in two triple patterns",
                        query: "SELECT ?y ?z { _:x :p ?y . _:x :q ?z }",
                        variables: ["y", "z"],
                        rows: ["y=c z=d"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b . :b :p :c . :b :q :d . :e :q :d");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });

                it("for SELECT *", async () => {
                    const engine = await engineWith(":a :p :b . :b :p :c . :b :q :d . :e :q :d");

                    const results = await queryResults(engine, "SELECT * { _:x :q ?o }");

                    expect(results).toEqual([{ o: iri(NS.ex + "d") }, { o: iri(NS.ex + "d") }]);
                });
            });

            it("... should leave the internal variables of a sequence out of SELECT *", async () => {
                const engine = await engineWith(":x1 :p :x2 . :x2 :p :x3");

                const results = await queryResults(engine, "SELECT * { ?a :p/:p ?b }");

                expect(results).toEqual([{ a: iri(NS.ex + "x1"), b: iri(NS.ex + "x3") }]);
            });

            // two ways from :a to :c, which differ only in the internal variable
            it("... should leave the internal variables of a sequence out of COUNT(DISTINCT *)", async () => {
                const engine = await engineWith(":a :p :b1 , :b2 . :b1 :p :c . :b2 :p :c");

                const rows = await queryRows(engine, "SELECT (COUNT(DISTINCT *) AS ?n) { ?a :p/:p ?b }", ["n"]);

                expect(rows).toEqual(["n=1^^integer"]);
            });
        });
    });

    describe("#executeBGPScope()", () => {
        // :a :p :b :p :c, a path of :p from :a
        const chain = ":a :p :b . :b :p :c . :a :q :b";

        it("... should join the parts in order and drop their blank nodes and internal variables", async () => {
            const engine = await engineWith(chain);
            const input = await patternInput(
                engine,
                "SELECT * { _:x <http://example/q> ?s . ?s <http://example/p>+ ?o }",
            );

            const solutions = await executeBGPScopePromise(engine, input, input.pattern.value);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);
            const variables = solutions.map((solution) => Object.keys(solution).sort());

            expect(rows).toEqual(["s=b o=c"]);
            expect(variables).toEqual([["o", "s"]]);
        });

        // query: a BGP part, then a path; candidates: the start and end values the path gets (rows of the values)
        describe("... should start and end a path at the values the parts before bind", () => {
            [
                {
                    name: "for a variable, each value once",
                    query: "SELECT * { ?s ?p ?m . ?m <http://example/p>+ ?o }",
                    starts: ["v=b", "v=c"],
                    ends: undefined,
                },
                {
                    name: "for a blank node",
                    query: "SELECT * { _:x <http://example/q> ?o . _:x <http://example/p>+ ?o }",
                    starts: ["v=a"],
                    ends: ["v=b"],
                },
                {
                    name: "for an IRI subject, only at the end",
                    query: "SELECT * { ?s <http://example/q> ?o . <http://example/a> <http://example/p>+ ?o }",
                    starts: undefined,
                    ends: ["v=b"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(chain);
                    const input = await patternInput(engine, testCase.query);
                    spyOn(PropertyPaths, "execute").and.callThrough();

                    await executeBGPScopePromise(engine, input, input.pattern.value);
                    const candidates = PropertyPaths.execute.calls.mostRecent().args[4];
                    const toRows = (values) =>
                        values == null
                            ? values
                            : solutionRows(
                                  engine,
                                  values.map((v) => ({ v: v })),
                                  ["v"],
                              );
                    const starts = await toRows(candidates.starts);
                    const ends = await toRows(candidates.ends);

                    expect(starts).toEqual(testCase.starts);
                    expect(ends).toEqual(testCase.ends);
                });
            });
        });

        it("... should give a path no candidates if it is the first part", async () => {
            const engine = await engineWith(chain);
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p>+ ?o . ?o <http://example/q> ?x }",
            );
            input.pattern.value.reverse();
            spyOn(PropertyPaths, "execute").and.callThrough();

            await executeBGPScopePromise(engine, input, input.pattern.value);
            const candidates = PropertyPaths.execute.calls.mostRecent().args[4];

            expect(candidates).toEqual({});
        });

        it("... should give a path no candidates for a variable that a solution leaves unbound", async () => {
            const engine = await engineWith(chain);
            const path = (await patternInput(engine, "SELECT * { ?s <http://example/p>+ ?o }")).pattern.value[0];
            const input = await patternInput(
                engine,
                "SELECT * { { ?s <http://example/q> ?x } UNION { ?x <http://example/p> ?y } }",
            );
            spyOn(PropertyPaths, "execute").and.callThrough();

            await executeBGPScopePromise(engine, input, [input.pattern, path]);
            const candidates = PropertyPaths.execute.calls.mostRecent().args[4];

            expect(candidates).toEqual({ starts: undefined, ends: undefined });
        });

        it("... should give a path the terms that a part binds as candidates, each once", async () => {
            const engine = await engineWith(chain);
            const path = (await patternInput(engine, "SELECT * { ?s <http://example/p>+ ?o }")).pattern.value[0];
            const input = await patternInput(
                engine,
                "SELECT * { { BIND(<http://example/new> AS ?s) } UNION { BIND(<http://example/new> AS ?s) } }",
            );
            spyOn(PropertyPaths, "execute").and.callThrough();

            await executeBGPScopePromise(engine, input, [input.pattern, path]);
            const candidates = PropertyPaths.execute.calls.mostRecent().args[4];

            expect(candidates).toEqual({ starts: [iri(NS.ex + "new")], ends: undefined });
        });

        it("... should not evaluate the parts after a part without solutions", async () => {
            const engine = await engineWith(chain);
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/nothing> ?o . ?o <http://example/p>+ ?x }",
            );
            spyOn(PropertyPaths, "execute").and.callThrough();

            const solutions = await executeBGPScopePromise(engine, input, input.pattern.value);

            expect(solutions).toEqual([]);
            expect(PropertyPaths.execute).not.toHaveBeenCalled();
        });

        it("... should pass on an error of a part", async () => {
            const engine = await engineWith(chain);
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(executeBGPScopePromise(engine, input, [unknownPattern]));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        describe("via a query", () => {
            // results: the expected solutions, in any order, with all their variables
            describe("... should join a path with triple patterns and give only the variables of the query", () => {
                [
                    {
                        name: "for a blank node at the start of the path",
                        query: "SELECT * { [ :p+ :x4 ; :q ?y ] }",
                        results: [{ y: iri(NS.ex + "y1") }, { y: iri(NS.ex + "y2") }],
                    },
                    {
                        name: "for a blank node at the end of the path",
                        query: "SELECT * { ?x :p+ [ a :C ] }",
                        results: [{ x: iri(NS.ex + "x1") }, { x: iri(NS.ex + "x2") }],
                    },
                    {
                        name: "for a variable at the end of a path with a +",
                        query: "SELECT * { ?x :p/:p+ ?y . ?y a :C }",
                        results: [{ x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3") }],
                    },
                    {
                        name: "for a variable at the end of a path with a *",
                        query: "SELECT * { ?x :p/:p* ?y . ?y a :C }",
                        results: [
                            { x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3") },
                            { x: iri(NS.ex + "x2"), y: iri(NS.ex + "x3") },
                        ],
                    },
                    {
                        name: "for a triple pattern at each end of the path",
                        query: "SELECT * { ?x :q :y1 . ?x :p+ ?y . ?y a ?c }",
                        results: [{ x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3"), c: iri(NS.ex + "C") }],
                    },
                    {
                        // the sequence becomes triple patterns with an internal variable
                        name: "for a sequence before the path",
                        query: "SELECT * { ?x :p/:p ?y . ?y :p+ ?z }",
                        results: [{ x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3"), z: iri(NS.ex + "x4") }],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            :x1 :p :x2 ; :q :y1 .
                            :x2 :p :x3 ; :q :y2 .
                            :x3 :p :x4 ; a :C
                        `);

                        const results = await queryResults(engine, testCase.query);

                        expect(results).toEqual(jasmine.arrayWithExactContents(testCase.results));
                    });
                });
            });

            it("... should join a path with the triple patterns of the same graph only", async () => {
                const engine = await engineWith("GRAPH :g1 { :s :q :x1 . :x1 :p :x2 } GRAPH :g2 { :x2 :p :x3 }");

                const rows = await queryRows(
                    engine,
                    "SELECT ?g ?o FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?s :q ?m . ?m :p* ?o } }",
                    ["g", "o"],
                );
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["g=g1 o=x1", "g=g1 o=x2"]);
            });
        });
    });

    describe("#executeEMPTY_PATTERN()", () => {
        // query: gives the dataset; graph: the active graph of the empty group, if any; rows: its solutions for g
        describe("... should give one solution, or under GRAPH one per graph of the dataset", () => {
            [
                { name: "for no active graph", query: "SELECT * {}", graph: undefined, rows: ["g=-"] },
                {
                    name: "for a graph variable, each named graph once",
                    query: "SELECT * FROM NAMED <http://example/g> FROM NAMED <http://example/g> FROM NAMED <http://example/h> {}",
                    graph: variable("g"),
                    rows: ["g=g", "g=h"],
                },
                {
                    name: "for an IRI of the dataset",
                    query: "SELECT * FROM NAMED <http://example/g> {}",
                    graph: iri(NS.ex + "g"),
                    rows: ["g=-"],
                },
                {
                    name: "for an IRI not in the dataset",
                    query: "SELECT * FROM NAMED <http://example/h> {}",
                    graph: iri(NS.ex + "g"),
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith("GRAPH :g { :a :p :b } GRAPH :h { :c :p :d }");
                    const input = await patternInput(engine, testCase.query);
                    const pattern = { kind: "EMPTY_PATTERN", graph: testCase.graph };

                    const solutions = await executeEMPTY_PATTERNPromise(engine, input, pattern);
                    const rows = await solutionRows(engine, solutions, ["g"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should give an IRI of the dataset the solution without variables", async () => {
            const engine = await engineWith("GRAPH :g { :a :p :b }");
            const input = await patternInput(engine, "SELECT * FROM NAMED <http://example/g> {}");
            const pattern = { kind: "EMPTY_PATTERN", graph: iri(NS.ex + "g") };

            const solutions = await executeEMPTY_PATTERNPromise(engine, input, pattern);

            expect(solutions).toEqual([{}]);
        });

        describe("via a query", () => {
            // the empty group has one solution, without variables
            describe("... should give the empty group one solution without variables (EmptyGroupPattern)", () => {
                [
                    { name: "for SELECT *", query: "SELECT * {}", variables: [], rows: [""] },
                    {
                        name: "for a FILTER that passes",
                        query: "SELECT ?x { FILTER(true) }",
                        variables: ["x"],
                        rows: ["x=-"],
                    },
                    {
                        name: "for a FILTER that fails",
                        query: "SELECT ?x { FILTER(false) }",
                        variables: ["x"],
                        rows: [],
                    },
                    // ?v is not in scope inside the inner group (W3C algebra/filter-nested-2)
                    {
                        name: "for a FILTER in an inner group",
                        query: "SELECT ?v { :x :p ?v . { FILTER(?v = 1) } }",
                        variables: ["v"],
                        rows: [],
                    },
                    {
                        name: "for an OPTIONAL without a match",
                        query: "SELECT * { OPTIONAL { :nothing :p ?o } }",
                        variables: ["o"],
                        rows: ["o=-"],
                    },
                    {
                        name: "for a BIND",
                        query: "SELECT ?x { BIND(1 AS ?x) }",
                        variables: ["x"],
                        rows: ["x=1^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":x :p 1");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });

                it("for ASK", async () => {
                    const engine = await engineWith(":x :p 1");

                    const answer = await queryResults(engine, "ASK {}");

                    expect(answer).toBe(true);
                });
            });

            it("... should insert the template once for the empty group (EmptyGroupPattern)", async () => {
                const engine = await engineWith(":x :p 1");

                await queryResults(engine, "INSERT { :n :p :m } WHERE {}");

                const rows = await queryRows(engine, "SELECT ?o { :n :p ?o }", ["o"]);

                expect(rows).toEqual(["o=m"]);
            });

            // like GRAPH over triple patterns: a variable takes each named graph of the dataset, an IRI must be one of
            // them; without a dataset, the named graphs are all graphs of the store
            describe("... should match an empty group in GRAPH like a triple pattern (GraphEmptyGroup)", () => {
                [
                    {
                        name: "for a variable and FROM NAMED",
                        query: "SELECT ?g FROM NAMED :g1 { GRAPH ?g {} }",
                        variables: ["g"],
                        rows: ["g=g1"],
                    },
                    {
                        name: "for a variable without a dataset",
                        query: "SELECT ?g { GRAPH ?g {} }",
                        variables: ["g"],
                        rows: ["g=g1"],
                    },
                    {
                        name: "for a variable and FROM only, without named graphs",
                        query: "SELECT ?g FROM :g1 { GRAPH ?g {} }",
                        variables: ["g"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("GRAPH :g1 { :x :y :z }");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });

                it("for a graph of the store", async () => {
                    const engine = await engineWith("GRAPH :g1 { :x :y :z }");

                    const answer = await queryResults(engine, "ASK { GRAPH :g1 {} }");

                    expect(answer).toBe(true);
                });

                // query: GRAPH with an IRI that is no named graph of the dataset
                [
                    { name: "for a graph not in the store", query: "ASK { GRAPH :nothing {} }" },
                    { name: "for a graph of the store and FROM only", query: "ASK FROM :g1 { GRAPH :g1 {} }" },
                    {
                        name: "for the IRI of the store's default graph",
                        query: "ASK { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> {} }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("GRAPH :g1 { :x :y :z }");

                        const answer = await queryResults(engine, testCase.query);

                        expect(answer).toBe(false);
                    });
                });
            });
        });
    });

    describe("#executeEXTEND()", () => {
        it("... should extend the solutions of the inner pattern with its BINDs", async () => {
            const engine = await engineWith(":a :q 1 . :b :q 2");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/q> ?x BIND(?x + 1 AS ?o) }");

            const solutions = await executeEXTENDPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);
            const sorted = [...rows].sort();

            expect(sorted).toEqual(["s=a o=2^^integer", "s=b o=3^^integer"]);
        });

        // inside EXISTS, AbstractQueryTree.bind keeps the outer value of a BIND variable as outerBindings
        it("... should keep only the solutions compatible with the outer values of its variables", async () => {
            const engine = await engineWith(":a :q 1 . :b :q 2");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/q> ?x BIND(?x + 1 AS ?o) }");
            const pattern = { ...input.pattern, outerBindings: { o: literal("2", NS.xsd + "integer") } };

            const solutions = await executeEXTENDPromise(engine, input, pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=a o=2^^integer"]);
        });

        it("... should pass on an error of the inner pattern", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "EXTEND", value: unknownPattern, binds: [] };

            const err = await rejection(executeEXTENDPromise(engine, input, pattern));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        // the inner pattern is a BGP without triples, which calls back with null
        it("... should give no solutions for an inner pattern without solutions (null)", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "EXTEND", value: { kind: "BGP", value: [] }, binds: [] };

            const solutions = await executeEXTENDPromise(engine, input, pattern);

            expect(solutions).toEqual([]);
        });

        describe("via a query", () => {
            describe("... should evaluate BIND inside GRAPH (BindInGraph)", () => {
                [
                    {
                        name: "for a BIND alone",
                        query: "SELECT ?g ?x FROM NAMED :g1 { GRAPH ?g { BIND(1 AS ?x) } }",
                        variables: ["g", "x"],
                        rows: ["g=g1 x=1^^integer"],
                    },
                    {
                        name: "for a BIND after a triple pattern",
                        query: "SELECT ?g ?k FROM NAMED :g1 { GRAPH ?g { ?s :p ?o BIND(STR(?o) AS ?k) } }",
                        variables: ["g", "k"],
                        rows: ["g=g1 k=1"],
                    },
                    {
                        name: "for a BIND alone without a dataset",
                        query: "SELECT ?g ?x { GRAPH ?g { BIND(1 AS ?x) } }",
                        variables: ["g", "x"],
                        rows: ["g=g1 x=1^^integer"],
                    },
                    {
                        name: "for a BIND alone in the IRI of the store's default graph, without solutions",
                        query: "SELECT ?x { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { BIND(1 AS ?x) } }",
                        variables: ["x"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("GRAPH :g1 { :a :p 1 }");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should compare the variable of a BIND inside EXISTS with the outer value", async () => {
                const engine = await engineWith(":a :p 1 ; :count 5 . :b :p 1 ; :count 1");

                const rows = await queryRows(
                    engine,
                    "SELECT ?s { ?s :count ?n FILTER EXISTS { ?s :p ?o BIND(1 AS ?n) } }",
                    ["s"],
                );

                expect(rows).toEqual(["s=b"]);
            });
        });
    });

    describe("#executeFILTER()", () => {
        it("... should keep the solutions of the inner pattern that pass its filters", async () => {
            const engine = await engineWith(":a :p :b . :b :p :c");
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p> ?o FILTER(?s = <http://example/b>) }",
            );

            const solutions = await executeFILTERPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=b o=c"]);
        });

        it("... should pass on an error of the inner pattern", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "FILTER", value: unknownPattern, filter: [] };

            const err = await rejection(executeFILTERPromise(engine, input, pattern));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        // the inner pattern is a BGP without triples, which calls back with null
        it("... should give no solutions for an inner pattern without solutions (null)", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "FILTER", value: { kind: "BGP", value: [] }, filter: [] };

            const solutions = await executeFILTERPromise(engine, input, pattern);

            expect(solutions).toEqual([]);
        });
    });

    describe("#executeGRAPH()", () => {
        it("... should pass on an error of the inner pattern", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = {
                kind: "GRAPH",
                value: unknownPattern,
                graph: variable("g"),
                internal: variable("graph:0"),
            };

            const err = await rejection(executeGRAPHPromise(engine, input, pattern));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        // the inner pattern is a BGP without triples, which calls back with null
        it("... should pass on null for an inner pattern without solutions", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = {
                kind: "GRAPH",
                value: { kind: "BGP", value: [] },
                graph: variable("g"),
                internal: variable("graph:0"),
            };

            const solutions = await executeGRAPHPromise(engine, input, pattern);

            expect(solutions).toBe(null);
        });

        it("... should return the solutions of GRAPH <iri> as they are", async () => {
            const engine = await engineWith("GRAPH :g { :a :p :b }");
            const input = await patternInput(
                engine,
                "SELECT * { GRAPH <http://example/g> { ?s <http://example/p> ?o } }",
            );

            const solutions = await executeGRAPHPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=a o=b"]);
        });

        // GRAPH ?g over a BIND to ?g inside: the graph the inner patterns matched joins with that value
        describe("... should join the graph of GRAPH ?g with the value of ?g inside", () => {
            [
                { name: "for ?g unbound inside", bind: "", rows: ["g=g s=a"] },
                { name: "for ?g bound to the same graph", bind: "BIND(<http://example/g> AS ?g)", rows: ["g=g s=a"] },
                { name: "for ?g bound to another graph", bind: "BIND(<http://example/h> AS ?g)", rows: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith("GRAPH :g { :a :p :b } GRAPH :h { :c :p :d }");
                    const input = await patternInput(
                        engine,
                        "SELECT * FROM NAMED <http://example/g> { GRAPH ?g { ?s <http://example/p> ?o " +
                            testCase.bind +
                            " } }",
                    );

                    const solutions = await executeGRAPHPromise(engine, input, input.pattern);
                    const rows = await solutionRows(engine, solutions, ["g", "s"]);
                    const internal = solutions.flatMap((solution) =>
                        Object.keys(solution).filter((v) => v.startsWith("graph:")),
                    );

                    expect(rows).toEqual(testCase.rows);
                    expect(internal).toEqual([]);
                });
            });
        });

        describe("via a query", () => {
            // every pattern inside GRAPH matches the active graph, and EXISTS inside GRAPH does too
            describe("... should match every nested pattern against the active graph (GraphNestedPatterns)", () => {
                const named = "FROM NAMED :g1 FROM NAMED :g2 FROM NAMED :g3 ";
                [
                    {
                        name: "for an OPTIONAL",
                        query:
                            "SELECT ?g ?s ?q " +
                            named +
                            "{ GRAPH ?g { ?s :p ?o OPTIONAL { ?s :q ?q } } } ORDER BY ?g ?s",
                        variables: ["g", "s", "q"],
                        rows: ["g=g1 s=a q=q1", "g=g1 s=x q=-", "g=g2 s=a q=q2", "g=g2 s=b q=-"],
                    },
                    {
                        name: "for a UNION",
                        query:
                            "SELECT ?g ?o " + named + "{ GRAPH ?g { { :a :p ?o } UNION { :b :p ?o } } } ORDER BY ?g ?o",
                        variables: ["g", "o"],
                        rows: ["g=g1 o=a1", "g=g2 o=a2", "g=g2 o=b2"],
                    },
                    {
                        name: "for an inner group",
                        query: "SELECT ?g ?o " + named + "{ GRAPH ?g { { :a :p ?o } } } ORDER BY ?g",
                        variables: ["g", "o"],
                        rows: ["g=g1 o=a1", "g=g2 o=a2"],
                    },
                    // a graph without a match keeps its solution
                    {
                        name: "for an OPTIONAL alone",
                        query: "SELECT ?g ?q " + named + "{ GRAPH ?g { OPTIONAL { :a :q ?q } } } ORDER BY ?g",
                        variables: ["g", "q"],
                        rows: ["g=g1 q=q1", "g=g2 q=q2", "g=g3 q=-"],
                    },
                    {
                        name: "for an OPTIONAL in GRAPH <iri>",
                        query: "SELECT ?s ?q { GRAPH :g2 { ?s :p ?o OPTIONAL { ?s :q ?q } } } ORDER BY ?s",
                        variables: ["s", "q"],
                        rows: ["s=a q=q2", "s=b q=-"],
                    },
                    // an inner GRAPH keeps its own graph
                    {
                        name: "for an inner GRAPH",
                        query: "SELECT ?g ?o " + named + "{ GRAPH ?g { :a :p ?x GRAPH :g3 { :b :q ?o } } } ORDER BY ?g",
                        variables: ["g", "o"],
                        rows: ["g=g1 o=q3", "g=g2 o=q3"],
                    },
                    {
                        name: "for FILTER EXISTS",
                        query:
                            "SELECT ?g ?s " +
                            named +
                            "{ GRAPH ?g { ?s :p ?o FILTER EXISTS { ?s :q ?q } } } ORDER BY ?g ?s",
                        variables: ["g", "s"],
                        rows: ["g=g1 s=a", "g=g2 s=a"],
                    },
                    {
                        name: "for FILTER NOT EXISTS",
                        query:
                            "SELECT ?g ?s " +
                            named +
                            "{ GRAPH ?g { ?s :p ?o FILTER NOT EXISTS { ?s :q ?q } } } ORDER BY ?g ?s",
                        variables: ["g", "s"],
                        rows: ["g=g1 s=x", "g=g2 s=b"],
                    },
                    {
                        name: "for a nested FILTER EXISTS",
                        query:
                            "SELECT ?g ?s " +
                            named +
                            "{ GRAPH ?g { ?s :q ?q FILTER EXISTS { ?s :p ?o FILTER EXISTS { :b :p ?y } } } }",
                        variables: ["g", "s"],
                        rows: ["g=g2 s=a"],
                    },
                    // GRAPH inside EXISTS, also without an outer GRAPH
                    {
                        name: "for GRAPH inside EXISTS with a match",
                        query: "SELECT ?o { :d :p ?o FILTER EXISTS { GRAPH :g2 { :b :p ?x } } }",
                        variables: ["o"],
                        rows: ["o=d"],
                    },
                    {
                        name: "for GRAPH inside EXISTS without a match",
                        query: "SELECT ?o { :d :p ?o FILTER EXISTS { GRAPH :g2 { :d :q ?x } } }",
                        variables: ["o"],
                        rows: [],
                    },
                    // ?g is bound only after the patterns inside: a BIND to it there must give the same graph
                    {
                        name: "for a BIND to the graph variable that gives its graph",
                        query: "SELECT ?g ?s " + named + "{ GRAPH ?g { ?s :p ?o BIND(:g1 AS ?g) } } ORDER BY ?s",
                        variables: ["g", "s"],
                        rows: ["g=g1 s=a", "g=g1 s=x"],
                    },
                    {
                        name: "for a BIND to the graph variable that gives no graph",
                        query: "SELECT ?g ?s " + named + "{ GRAPH ?g { ?s :p ?o BIND(1 AS ?g) } }",
                        variables: ["g", "s"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            GRAPH :g1 {
                                :a :p "a1" .
                                :a :q "q1" .
                                :x :p "x1" .
                            }
                            GRAPH :g2 {
                                :a :p "a2" .
                                :b :p "b2" .
                                :a :q "q2" .
                            }
                            GRAPH :g3 { :b :q "q3" }
                            :d :p "d" .
                            :d :q "dq" .
                        `);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // W3C rdf-tests sparql10/graph (graph-nested-1…4, graph-variable-scope, graph-variable-join, graph-optional)
            // and sparql11/exists (exists03, exists-graph-variable), with graph names in http://example/
            describe("... should pass the W3C GRAPH and EXISTS cases (GraphW3C)", () => {
                const nested = "FROM NAMED :n1 FROM NAMED :n2 ";
                [
                    {
                        name: "for graph-nested-1",
                        query: "SELECT ?g ?s ?o " + nested + "{ GRAPH ?g { GRAPH ?g { ?s :p ?o } } } ORDER BY ?g ?s",
                        variables: ["g", "s", "o"],
                        rows: ["g=n1 s=s o=o", "g=n1 s=s1 o=o1", "g=n2 s=s o=o", "g=n2 s=s2 o=o2"],
                    },
                    {
                        name: "for graph-nested-2",
                        query:
                            "SELECT ?g1 ?g0 ?s " +
                            nested +
                            "{ GRAPH ?g1 { GRAPH ?g0 { ?s :p ?o } } } ORDER BY ?g1 ?g0 ?s",
                        variables: ["g1", "g0", "s"],
                        rows: [
                            "g1=n1 g0=n1 s=s",
                            "g1=n1 g0=n1 s=s1",
                            "g1=n1 g0=n2 s=s",
                            "g1=n1 g0=n2 s=s2",
                            "g1=n2 g0=n1 s=s",
                            "g1=n2 g0=n1 s=s1",
                            "g1=n2 g0=n2 s=s",
                            "g1=n2 g0=n2 s=s2",
                        ],
                    },
                    {
                        name: "for graph-nested-3",
                        query: "SELECT ?g ?s " + nested + "{ GRAPH ?g { GRAPH :n1 { ?s :p ?o } } } ORDER BY ?g ?s",
                        variables: ["g", "s"],
                        rows: ["g=n1 s=s", "g=n1 s=s1", "g=n2 s=s", "g=n2 s=s1"],
                    },
                    {
                        name: "for graph-nested-4",
                        query: "SELECT ?g ?s " + nested + "{ GRAPH :n1 { GRAPH ?g { ?s :p ?o } } } ORDER BY ?g ?s",
                        variables: ["g", "s"],
                        rows: ["g=n1 s=s", "g=n1 s=s1", "g=n2 s=s", "g=n2 s=s2"],
                    },
                    // ?g is not in scope inside the GRAPH
                    {
                        name: "for graph-variable-scope",
                        query: "SELECT ?g FROM NAMED :w1 FROM NAMED :n1 { GRAPH ?g { FILTER(BOUND(?g)) } }",
                        variables: ["g"],
                        rows: [],
                    },
                    {
                        name: "for graph-variable-join",
                        query: "SELECT ?g FROM NAMED :vj FROM NAMED :w1 { GRAPH ?g { ?g :p ?o } }",
                        variables: ["g"],
                        rows: ["g=vj"],
                    },
                    {
                        name: "for graph-optional",
                        query: "SELECT ?g ?s FROM NAMED :opt FROM NAMED :w1 { GRAPH ?g { ?s ?p ?o OPTIONAL { ?s ?p ?g } } }",
                        variables: ["g", "s"],
                        rows: ["g=opt s=s2"],
                    },
                    {
                        name: "for exists03",
                        query: "SELECT ?s { GRAPH :e2 { ?s ?p :o1 FILTER EXISTS { ?s ?p :o2 } } }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for exists-graph-variable",
                        query: "SELECT ?s { ?s :p ?g FILTER EXISTS { GRAPH ?g { ?s2 :p ?o2 } } }",
                        variables: ["s"],
                        rows: ["s=s1"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            GRAPH :n1 {
                                :s :p :o .
                                :s1 :p :o1 .
                            }
                            GRAPH :n2 {
                                :s :p :o .
                                :s2 :p :o2 .
                            }
                            GRAPH :opt {
                                :s :p :o .
                                :s2 :p :opt .
                            }
                            GRAPH :vj { :vj :p :o }
                            GRAPH :w1 {
                                :x :p 1 .
                                :a :p 9 .
                            }
                            GRAPH :e2 {
                                :a :p :o1 .
                                :b :p :o1, :o2 .
                            }
                            :a :p :o2 .
                            :s1 :p :eg .
                            :s2 :p :o2 .
                            GRAPH :eg {
                                :s1 :p :eg .
                                :s2 :p :o2 .
                            }
                        `);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // if the query names named graphs, GRAPH <iri> matches only one of them; without, any graph of the store
            describe("... should restrict GRAPH <iri> to the named graphs of FROM NAMED (GraphIriInDataset)", () => {
                [
                    {
                        name: "for a graph not named",
                        query: "SELECT ?o FROM NAMED :g2 { GRAPH :g1 { :a :p ?o } }",
                        variables: ["o"],
                        rows: [],
                    },
                    {
                        name: "for a named graph",
                        query: "SELECT ?o FROM NAMED :g1 { GRAPH :g1 { :a :p ?o } }",
                        variables: ["o"],
                        rows: ["o=1^^integer"],
                    },
                    {
                        name: "for no named graphs",
                        query: "SELECT ?o { GRAPH :g1 { :a :p ?o } }",
                        variables: ["o"],
                        rows: ["o=1^^integer"],
                    },
                    {
                        name: "for an OPTIONAL in a graph not named",
                        query: "SELECT ?o FROM NAMED :g2 { GRAPH :g1 { OPTIONAL { :a :p ?o } } }",
                        variables: ["o"],
                        rows: [],
                    },
                    {
                        name: "for a graph not named inside EXISTS",
                        query: "SELECT ?o FROM NAMED :g2 { GRAPH :g2 { :a :p ?o FILTER EXISTS { GRAPH :g1 { :a :p 1 } } } }",
                        variables: ["o"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });

                it("for an empty group in a named graph", async () => {
                    const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

                    const answer = await queryResults(engine, "ASK FROM NAMED :g1 { GRAPH :g1 {} }");

                    expect(answer).toBe(true);
                });

                it("for an empty group in a graph not named", async () => {
                    const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

                    const answer = await queryResults(engine, "ASK FROM NAMED :g2 { GRAPH :g1 {} }");

                    expect(answer).toBe(false);
                });
            });

            it("... should restrict GRAPH <iri> in the WHERE of an update to the named graphs of USING NAMED (GraphIriInDataset)", async () => {
                const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

                await queryResults(
                    engine,
                    "DELETE { GRAPH :g1 { :a :p ?o } } USING NAMED :g2 WHERE { GRAPH :g1 { :a :p ?o } }",
                );

                const rows = await queryRows(engine, "SELECT ?o { GRAPH :g1 { :a :p ?o } }", ["o"]);

                expect(rows).toEqual(["o=1^^integer"]);
            });

            it("... should match GRAPH <iri> in the WHERE of an update without named graphs (GraphIriInDataset)", async () => {
                const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

                await queryResults(engine, "DELETE WHERE { GRAPH :g1 { :a :p ?o } }");

                const rows = await queryRows(engine, "SELECT ?o { GRAPH :g1 { :a :p ?o } }", ["o"]);

                expect(rows).toEqual([]);
            });

            // the named graphs passed to execute restrict GRAPH <iri> like FROM NAMED
            describe("... should restrict GRAPH <iri> to the named graphs passed to execute (GraphIriInDatasetArguments)", () => {
                [
                    { name: "for another graph", named: "g2", count: 0 },
                    { name: "for the graph", named: "g1", count: 1 },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("GRAPH :g1 { :a :p 1 }");
                        const query = "SELECT ?o { GRAPH <http://example/g1> { ?s ?p ?o } }";

                        const results = await execute(engine, query, [], [iri(NS.ex + testCase.named)]);

                        expect(results.length).toBe(testCase.count);
                    });
                });
            });
        });
    });

    describe("#executeJOIN()", () => {
        it("... should join the solutions of both patterns", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2 . :a :q 3");
            const input = await patternInput(
                engine,
                "SELECT * { { ?s <http://example/p> ?o } { ?s <http://example/q> ?x } }",
            );

            const solutions = await executeJOINPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o", "x"]);

            expect(rows).toEqual(["s=a o=1^^integer x=3^^integer"]);
        });

        describe("... should give no solutions if a pattern has none", () => {
            [
                {
                    name: "for the left pattern",
                    query: "SELECT * { { ?s <http://example/nothing> ?o } { ?s <http://example/q> ?x } }",
                },
                {
                    name: "for the right pattern",
                    query: "SELECT * { { ?s <http://example/p> ?o } { ?s <http://example/nothing> ?x } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1 . :a :q 3");
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeJOINPromise(engine, input, input.pattern);

                    expect(solutions).toEqual([]);
                });
            });
        });

        it("... should pass on an error of a pattern", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(
                executeJOINPromise(engine, input, { kind: "JOIN", lvalue: unknownPattern, rvalue: input.pattern }),
            );

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        describe("via a query", () => {
            // an unbound variable is compatible with any value, on either side; BIND results join as RDF terms
            describe("... should treat an unbound variable as compatible in a join (JoinUnboundVariables)", () => {
                [
                    {
                        name: "for an unbound variable on the left",
                        query: "SELECT ?s ?x ?t { { ?s :p ?o OPTIONAL { ?s :q ?x } } { ?t :r ?x } } ORDER BY ?s ?t",
                        variables: ["s", "x", "t"],
                        rows: ["s=a x=1^^integer t=t1", "s=b x=1^^integer t=t1", "s=b x=2^^integer t=t2"],
                    },
                    {
                        name: "for an unbound variable on the right",
                        query: "SELECT ?s ?x { { ?s :q ?x } { ?s :p ?o OPTIONAL { ?s :zz ?x } } }",
                        variables: ["s", "x"],
                        rows: ["s=a x=1^^integer"],
                    },
                    {
                        name: "for values of a BIND",
                        query: "SELECT ?k { { :a :p ?o BIND(STR(?o) AS ?k) } { ?s :p ?o2 BIND(STR(?o2) AS ?k) } }",
                        variables: ["k"],
                        rows: ["k=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b . :b :p :c . :a :q 1 . :t1 :r 1 . :t2 :r 2");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#executeLEFT_JOIN()", () => {
        it("... should keep a left solution without a match, with the right variables unbound", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2 . :a :q 3");
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x } }",
            );

            const solutions = await executeLEFT_JOINPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "x"]);

            expect(rows).toEqual(["s=a x=3^^integer", "s=b x=-"]);
        });

        // query: an OPTIONAL with a filter, over :a :p 1 . :b :p 2 . :b :q 5 . :b :q 30 (:a has no match); rows: the
        // solutions for s, x (sorted); unbound: the restored left solutions, which bind the right variables to null
        describe("... should keep a left solution none of whose solutions passes the filter once, with the right variables unbound", () => {
            [
                {
                    name: "for a passing and a failing match",
                    query: "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x FILTER(?x > 10) } }",
                    rows: ["s=a x=-", "s=b x=30^^integer"],
                    unbound: 1,
                },
                {
                    name: "for several failing matches",
                    query: "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x FILTER(?x > 100) } }",
                    rows: ["s=a x=-", "s=b x=-"],
                    unbound: 2,
                },
                {
                    name: "for a filter on a left variable",
                    query: "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x FILTER(?o > 1) } }",
                    rows: ["s=a x=-", "s=b x=30^^integer", "s=b x=5^^integer"],
                    unbound: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q 5 . :b :q 30");
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeLEFT_JOINPromise(engine, input, input.pattern);
                    const rows = await solutionRows(engine, solutions, ["s", "x"]);
                    const sorted = [...rows].sort();
                    const unbound = solutions.filter((solution) => solution.x === null).length;

                    expect(sorted).toEqual(testCase.rows);
                    expect(unbound).toBe(testCase.unbound);
                });
            });
        });

        it("... should pass on an error of a pattern", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(
                executeLEFT_JOINPromise(engine, input, {
                    kind: "LEFT_JOIN",
                    lvalue: input.pattern,
                    rvalue: unknownPattern,
                }),
            );

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        it("... should pass on an error of the filter", async () => {
            const engine = await engineWith(":a :p 1 . :a :q 2");
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x FILTER(?x > 1) } }",
            );
            // only the OPTIONAL's filter (nullifyFailures) fails, not the filters of the BGPs
            const checkFilters = QueryFilters.checkFilters;
            spyOn(QueryFilters, "checkFilters").and.callFake((...args) => {
                if (args[2] === true) {
                    args[6](new Error("filter failed"));
                } else {
                    checkFilters.apply(QueryFilters, args);
                }
            });

            const err = await rejection(executeLEFT_JOINPromise(engine, input, input.pattern));

            expect(err && err.message).toBe("filter failed");
        });

        describe("via a query", () => {
            // Alice knows Bob (no nick) and Clare (nick "CT")
            const people = `
                _:a foaf:name 'Alice' .
                _:a foaf:knows _:b .
                _:a foaf:knows _:c .
                _:b foaf:name 'Bob' .
                _:c foaf:name 'Clare' .
                _:c foaf:nick 'CT' .
            `;

            it("... should keep a solution without a match for the optional part (OptionalBasic1)", async () => {
                const engine = await prefixed.engineWith(people);
                const query =
                    "SELECT ?nameX ?nameY ?nickY { ?x foaf:knows ?y ; foaf:name ?nameX . ?y foaf:name ?nameY . OPTIONAL { ?y foaf:nick ?nickY } }";

                const results = await prefixed.queryResults(engine, query);
                const sorted = termRows(results, ["nameX", "nameY", "nickY"]).sort();
                const unbound = results.filter((result) => result.nickY === null).length;

                expect(sorted).toEqual(["nameX=Alice nameY=Bob nickY=-", "nameX=Alice nameY=Clare nickY=CT"]);
                expect(unbound).toBe(1);
            });

            it("... should evaluate two OPTIONALs without a pattern before them (OptionalBasic2)", async () => {
                const engine = await prefixed.engineWith(people);
                const query = "SELECT * { OPTIONAL { ?x foaf:knows ?y } OPTIONAL { ?y foaf:nick ?nickY } }";

                const results = await prefixed.queryResults(engine, query);
                // the order of the two solutions is not fixed
                const nicks = results.map((result) => result.nickY && result.nickY.value).sort();
                const xs = results.map((result) => result.x);
                const ys = results.map((result) => result.y);
                const blankTerm = blank(jasmine.any(String));

                expect(nicks).toEqual(["CT", null]);
                expect(xs).toEqual([blankTerm, blankTerm]);
                expect(xs[1].value).toBe(xs[0].value);
                expect(ys).toEqual([blankTerm, blankTerm]);
                expect(ys[1].value).not.toBe(ys[0].value);
            });

            it("... should unbind the optional variables of a solution that fails the filter (OptionalFilterUnmatchedSolution)", async () => {
                // :a has no :q, so the left join adds ?x to its solution; ?x must still be unbound again for :b, whose
                // only ?x fails the OPTIONAL's filter. The store's default tree order yields :a's solution first.
                const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q 5 . :c :p 3 . :c :q 20", { treeOrder: 15 });
                const query = "SELECT ?s ?x { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } }";

                const rows = await queryRows(engine, query, ["s", "x"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a x=-", "s=b x=-", "s=c x=20^^integer"]);
            });

            // the UNION's solutions bind different variables: all of them must be unbound again when a solution fails
            // the OPTIONAL's filter, not only the first one's
            describe("... should unbind every variable of a UNION that fails the filter (OptionalFilterUnionVariables)", () => {
                [
                    {
                        name: "for a filter on the second alternative's variable",
                        query: "SELECT ?s ?x ?y { ?s :p ?o OPTIONAL { { ?s :q ?x } UNION { ?s :r ?y } FILTER(!BOUND(?y)) } }",
                        rows: ["s=a x=- y=-", "s=b x=x1 y=-"],
                    },
                    {
                        name: "for a filter on the first alternative's variable",
                        query: "SELECT ?s ?x ?y { ?s :p ?o OPTIONAL { { ?s :r ?y } UNION { ?s :q ?x } FILTER(!BOUND(?x)) } }",
                        rows: ["s=a x=- y=-", "s=b x=- y=y1"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q :x1 . :b :r :y1");

                        const rows = await queryRows(engine, testCase.query, ["s", "x", "y"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            it("... should unbind a variable bound only by the optional part when it fails the filter (OptionalFilterVariableBoundOnlyInSomeLeftSolutions)", async () => {
                // the left UNION binds ?x for :a only: :b's ?x comes from the OPTIONAL alone and must be unbound again
                // when it fails the OPTIONAL's filter
                const engine = await engineWith(":a :q 1 . :b :p 2 . :b :r 5 . :c :p 3 . :c :r 20");
                const query =
                    "SELECT ?s ?x { { { ?s :q ?x } UNION { ?s :p ?o } } OPTIONAL { ?s :r ?x FILTER(?x > 10) } }";

                const rows = await queryRows(engine, query, ["s", "x"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a x=1^^integer", "s=b x=-", "s=c x=20^^integer"]);
            });

            it("... should keep the value of a BIND after an OPTIONAL whose filter fails (OptionalFilterKeepsOuterBind)", async () => {
                // the BIND after the OPTIONAL is evaluated on the joined solutions: a solution whose OPTIONAL part
                // fails the filter keeps the BIND's value
                const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q 5 . :c :p 3 . :c :q 20");
                const query = "SELECT ?s ?x ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } BIND(STR(?o) AS ?z) }";

                const rows = await queryRows(engine, query, ["s", "x", "z"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a x=- z=1", "s=b x=- z=2", "s=c x=20^^integer z=3"]);
            });

            // :b has a passing and a failing ?x: only the passing one is kept
            describe("... should keep a left solution once if no optional match passes the filter (OptionalFilterKeepsLeftSolutionOnceIfNoneMatches)", () => {
                [
                    {
                        name: "for a BIND after the OPTIONAL",
                        query: "SELECT ?s ?o ?x ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } BIND(1 AS ?z) }",
                        rows: ["s=b o=2^^integer x=30^^integer z=1^^integer"],
                    },
                    // {?s=:b} from the second branch fails the filter (?o unbound): it is kept, although its bindings
                    // are a subset of the passing solution's
                    {
                        name: "for a left solution whose bindings are a subset of another's",
                        query: "SELECT ?s ?o ?x ?z { { { ?s :p ?o } UNION { ?s :t :u } } OPTIONAL { ?s :q ?x FILTER(?x > ?o) } }",
                        rows: [
                            "s=b o=- x=- z=-",
                            "s=b o=2^^integer x=30^^integer z=-",
                            "s=b o=2^^integer x=5^^integer z=-",
                        ],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":b :p 2 . :b :q 5 . :b :q 30 . :b :t :u");

                        const rows = await queryRows(engine, testCase.query, ["s", "o", "x", "z"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            it("... should keep duplicate left solutions (OptionalFilterKeepsDuplicateLeftSolutions)", async () => {
                // the UNION yields every left solution twice (a bag): the OPTIONAL keeps both copies
                const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q 5");
                const query =
                    "SELECT ?s ?x { { { ?s :p ?o } UNION { ?s :p ?o } } OPTIONAL { ?s :q ?x FILTER(?x > 100) } }";

                const rows = await queryRows(engine, query, ["s", "x"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a x=-", "s=a x=-", "s=b x=-", "s=b x=-"]);
            });
        });
    });

    describe("#executeMINUS()", () => {
        it("... should remove the left solutions a right solution is compatible with and shares a variable with", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2 . :b :q 3");
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p> ?o MINUS { ?s <http://example/q> ?x } }",
            );

            const solutions = await executeMINUSPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o", "x"]);

            expect(rows).toEqual(["s=a o=1^^integer x=-"]);
        });

        it("... should not evaluate the right pattern if the left one has no solutions", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/nothing> ?o }");

            const solutions = await executeMINUSPromise(engine, input, {
                kind: "MINUS",
                lvalue: input.pattern,
                rvalue: unknownPattern,
            });

            expect(solutions).toEqual([]);
        });

        // inside EXISTS (env.existsBindings: the outer solution). In SPARQL 1.1 MINUS loses its variables (a bug, by
        // the EXISTS report): rdfstore-js lets both sides share them (as the SPARQL 1.2 draft)
        it("... should remove the left solutions a right one is compatible with inside EXISTS, as sharing the outer variables", async () => {
            const engine = await engineWith(":y :q :z . :w :r :v");
            const input = await patternInput(
                engine,
                "SELECT * { ?y <http://example/q> ?z MINUS { ?w <http://example/r> ?v } }",
            );
            const existsInput = { ...input, env: { ...input.env, existsBindings: { x: iri(NS.ex + "d") } } };

            const solutions = await executeMINUSPromise(engine, existsInput, input.pattern);

            expect(solutions).toEqual([]);
        });

        it("... should not count an unbound variable of the outer solution as shared inside EXISTS", async () => {
            const engine = await engineWith(":y :q :z . :w :r :v");
            const input = await patternInput(
                engine,
                "SELECT * { ?y <http://example/q> ?z MINUS { ?w <http://example/r> ?v } }",
            );
            const existsInput = { ...input, env: { ...input.env, existsBindings: { x: null } } };

            const solutions = await executeMINUSPromise(engine, existsInput, input.pattern);
            const rows = await solutionRows(engine, solutions, ["y", "z"]);

            expect(rows).toEqual(["y=y z=z"]);
        });

        // pattern: the MINUS evaluated, built from the parsed pattern
        describe("... should pass on an error of a pattern", () => {
            [
                {
                    name: "for the left pattern",
                    pattern: (parsed) => ({ kind: "MINUS", lvalue: unknownPattern, rvalue: parsed }),
                },
                {
                    name: "for the right pattern",
                    pattern: (parsed) => ({ kind: "MINUS", lvalue: parsed, rvalue: unknownPattern }),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p 1");
                    const input = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o }");

                    const err = await rejection(executeMINUSPromise(engine, input, testCase.pattern(input.pattern)));

                    expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                });
            });
        });

        describe("via a query", () => {
            // data: the triples inserted before the query; rows: the expected results, sorted
            [
                {
                    name: "... should not count the graph of GRAPH ?g as a shared variable (graph-minus)",
                    data: "GRAPH :g { :a :p :o }",
                    query: "SELECT ?a FROM NAMED :g { GRAPH ?g { ?a :p :o MINUS { ?b :p :o } } }",
                    variables: ["a"],
                    rows: ["a=a"],
                },
                {
                    name: "... should remove only the solutions that match the MINUS pattern inside GRAPH ?g",
                    data: "GRAPH :g { :a :p 1 . :b :p 2 . :b :q 3 } GRAPH :h { :a :q 4 }",
                    query: "SELECT ?g ?s FROM NAMED :g FROM NAMED :h { GRAPH ?g { ?s :p ?o MINUS { ?s :q ?x } } }",
                    variables: ["g", "s"],
                    rows: ["g=g s=a"],
                },
                {
                    name: "... should apply the filters of the MINUS group to its right side",
                    data: ":a :p 1 . :a :q 1 . :b :p 2 . :b :q 9",
                    query: "SELECT ?s { ?s :p ?o MINUS { ?s :q ?x FILTER(?x > 5) } }",
                    variables: ["s"],
                    rows: ["s=a"],
                },
                {
                    name: "... should not count a variable an OPTIONAL left unbound as shared",
                    data: ":a :p 1 . :b :p 2 . :b :r 7 . :c :q 7",
                    query: "SELECT ?s { ?s :p ?o OPTIONAL { ?s :r ?x } MINUS { ?y :q ?x } }",
                    variables: ["s"],
                    rows: ["s=a"],
                },
                {
                    name: "... should keep the empty solution for a MINUS at the start of a group",
                    data: ":a :p 1",
                    query: "SELECT ?s { MINUS { ?s :p ?o } }",
                    variables: ["s"],
                    rows: ["s=-"],
                },
                {
                    name: "... should apply each of several MINUS",
                    data: ":a :p 1 . :b :p 2 . :c :p 3 . :a :q 1 . :b :r 1",
                    query: "SELECT ?s { ?s :p ?o MINUS { ?s :q ?x } MINUS { ?s :r ?y } }",
                    variables: ["s"],
                    rows: ["s=c"],
                },
                // SPARQL 1.1 gives x=d, as MINUS loses the outer variables (a bug, by the EXISTS report): rdfstore-js
                // lets both sides share them (as the SPARQL 1.2 draft)
                {
                    name: "... should share the outer variables with a right side of a MINUS inside EXISTS without them",
                    data: ":d :p :c . :y :q :z . :w :r :v",
                    query: "SELECT ?x { ?x :p :c FILTER EXISTS { ?y :q ?z MINUS { ?w :r ?v } } }",
                    variables: ["x"],
                    rows: [],
                },
                {
                    name: "... should share the outer variables with each branch of a UNION on the right side of a MINUS inside EXISTS",
                    data: ":d :p :c . :y :q :z",
                    query: "SELECT ?x { ?x :p :c FILTER EXISTS { ?x :p :c MINUS { { ?x :r :c } UNION { ?y :q ?z } } } }",
                    variables: ["x"],
                    rows: [],
                },
                {
                    name: "... should match the outer variables of a MINUS inside GRAPH ?g inside EXISTS",
                    data: "GRAPH :g1 { :d :p :c . :d :q :c } GRAPH :g2 { :d :p :c }",
                    query: "SELECT ?g ?x FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?x :p :c } FILTER EXISTS { GRAPH ?g { ?x :p :c MINUS { ?x :q :c } } } }",
                    variables: ["g", "x"],
                    rows: ["g=g2 x=d"],
                },
                {
                    name: "... should not share the internal graph variable of GRAPH ?g with a MINUS inside EXISTS",
                    data: "GRAPH :g1 { :y :q :z . :w :r :v }",
                    query: "SELECT ?g FROM NAMED :g1 { GRAPH ?g { FILTER EXISTS { ?y :q ?z MINUS { ?w :r ?v } } } }",
                    variables: ["g"],
                    rows: ["g=g1"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const rows = await queryRows(engine, testCase.query, testCase.variables);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("#executeSelectUnit()", () => {
        // the store: :a :p :b . :b :p :c . :a :q 1, and :a :p :d in graph :g; rows: the solutions for s, o (sorted)
        describe("... should evaluate each kind of pattern", () => {
            [
                { name: "for a BGP", query: "SELECT * { ?s <http://example/p> ?o }", rows: ["s=a o=b", "s=b o=c"] },
                {
                    name: "for a UNION",
                    query: "SELECT * { { ?s <http://example/p> ?o } UNION { ?s <http://example/q> ?o } }",
                    rows: ["s=a o=1^^integer", "s=a o=b", "s=b o=c"],
                },
                {
                    name: "for a JOIN",
                    query: "SELECT * { { ?s <http://example/p> ?o } { ?s <http://example/q> ?x } }",
                    rows: ["s=a o=b"],
                },
                {
                    name: "for a LEFT_JOIN",
                    query: "SELECT * { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x } }",
                    rows: ["s=a o=b", "s=b o=c"],
                },
                {
                    name: "for a MINUS",
                    query: "SELECT * { ?s <http://example/p> ?o MINUS { ?s <http://example/q> ?x } }",
                    rows: ["s=b o=c"],
                },
                {
                    name: "for a FILTER",
                    query: "SELECT * { ?s <http://example/p> ?o FILTER(?s = <http://example/b>) }",
                    rows: ["s=b o=c"],
                },
                {
                    name: "for an EXTEND",
                    query: "SELECT * { ?s <http://example/q> ?x BIND(?x + 1 AS ?o) }",
                    rows: ["s=a o=2^^integer"],
                },
                {
                    name: "for a GRAPH",
                    query: "SELECT * FROM NAMED <http://example/g> { GRAPH ?g { ?s <http://example/p> ?o } }",
                    rows: ["s=a o=d"],
                },
                { name: "for an EMPTY_PATTERN", query: "SELECT * {}", rows: ["s=- o=-"] },
                {
                    name: "for VALUES",
                    query: "SELECT * { VALUES (?s ?o) { (<http://example/a> <http://example/new>) } }",
                    rows: ["s=a o=new"],
                },
                {
                    name: "for a BGP_SCOPE",
                    query: "SELECT * { ?s <http://example/p>+ ?o . ?s <http://example/q> ?x }",
                    rows: ["s=a o=b", "s=a o=c"],
                },
                {
                    name: "for a SUBSELECT",
                    query: "SELECT * { SELECT ?s ?o { ?s <http://example/p> ?o } ORDER BY DESC(?o) LIMIT 1 }",
                    rows: ["s=b o=c"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b . :b :p :c . :a :q 1 . GRAPH :g { :a :p :d }");
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeSelectUnitPromise(engine, input, input.pattern);
                    const rows = await solutionRows(engine, solutions, ["s", "o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });

            it("for a PATH", async () => {
                const engine = await engineWith(":a :p :b . :b :p :c . :a :q 1 . GRAPH :g { :a :p :d }");
                const input = await patternInput(engine, "SELECT * { ?s <http://example/p>+ ?o }");
                const path = input.pattern.value[0];

                const solutions = await executeSelectUnitPromise(engine, input, path);
                const rows = await solutionRows(engine, solutions, ["s", "o"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a o=b", "s=a o=c", "s=b o=c"]);
            });
        });

        it("... should reject a pattern of a kind it doesn't know", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(executeSelectUnitPromise(engine, input, unknownPattern));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });
    });

    describe("#executeSelectUnits()", () => {
        it("... should call back with the solutions of both patterns", async () => {
            const engine = await engineWith(":a :p 1 . :b :q 2");
            const first = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o }");
            const second = await patternInput(engine, "SELECT * { ?s <http://example/q> ?o }");

            const sets = await executeSelectUnitsPromise(engine, first, first.pattern, second.pattern, false);
            const rows1 = await solutionRows(engine, sets.set1, ["s", "o"]);
            const rows2 = await solutionRows(engine, sets.set2, ["s", "o"]);

            expect(rows1).toEqual(["s=a o=1^^integer"]);
            expect(rows2).toEqual(["s=b o=2^^integer"]);
        });

        it("... should not evaluate the second pattern after a first without solutions with skipIfFirstEmpty", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/nothing> ?o }");

            const sets = await executeSelectUnitsPromise(engine, input, input.pattern, unknownPattern, true);

            expect(sets).toEqual({ set1: [], set2: [] });
        });

        it("... should evaluate the second pattern after a first without solutions without skipIfFirstEmpty", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/nothing> ?o }");

            const err = await rejection(executeSelectUnitsPromise(engine, input, input.pattern, unknownPattern, false));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        it("... should pass on an error of the first pattern", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o }");

            const err = await rejection(executeSelectUnitsPromise(engine, input, unknownPattern, input.pattern, false));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });
    });

    describe("#executeSUBSELECT()", () => {
        it("... should give the solutions of the subquery, projected and limited", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2 . :c :p 3");
            const input = await patternInput(
                engine,
                "SELECT * { SELECT ?s { ?s <http://example/p> ?o } ORDER BY ?o LIMIT 2 }",
            );

            const solutions = await executeSUBSELECTPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=a o=-", "s=b o=-"]);
        });

        // the data: two triples in :g, one in :h; query: the GRAPH <iri> around the subquery; rows: the expected rows
        describe("... should evaluate the subquery inside GRAPH <iri> over that graph", () => {
            [
                {
                    name: "for a graph of the dataset",
                    query: "SELECT * FROM NAMED <http://example/g> { GRAPH <http://example/g> { SELECT (COUNT(*) AS ?n) { ?s ?p ?o } } }",
                    rows: ["n=2^^integer"],
                },
                {
                    name: "for a graph outside the dataset, with no solutions",
                    query: "SELECT * FROM NAMED <http://example/h> { GRAPH <http://example/g> { SELECT (COUNT(*) AS ?n) { ?s ?p ?o } } }",
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith("GRAPH :g { :a :p 1 . :b :p 2 } GRAPH :h { :c :p 3 }");
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeSUBSELECTPromise(engine, input, input.pattern.value);
                    const rows = await solutionRows(engine, solutions, ["n"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        // SPARQL 1.1 18.6: the aggregate and the LIMIT of the subquery apply per graph
        describe("... should evaluate the subquery inside GRAPH ?g once per named graph, binding the internal variable", () => {
            [
                {
                    name: "for an aggregate",
                    query: "SELECT * FROM NAMED <http://example/g> FROM NAMED <http://example/h> { GRAPH ?g { SELECT (COUNT(*) AS ?n) { ?s ?p ?o } } }",
                    rows: ["graph=g n=2^^integer", "graph=h n=1^^integer"],
                },
                {
                    name: "for a LIMIT",
                    query: "SELECT * FROM NAMED <http://example/g> FROM NAMED <http://example/h> { GRAPH ?g { SELECT ?n { ?s ?p ?n } ORDER BY DESC(?n) LIMIT 1 } }",
                    rows: ["graph=g n=2^^integer", "graph=h n=3^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith("GRAPH :g { :a :p 1 . :b :p 2 } GRAPH :h { :c :p 3 }");
                    const input = await patternInput(engine, testCase.query);
                    const internal = input.pattern.internal.value;

                    const solutions = await executeSUBSELECTPromise(engine, input, input.pattern.value);
                    const terms = solutions.map((solution) => ({ graph: solution[internal], n: solution.n }));
                    const rows = await solutionRows(engine, terms, ["graph", "n"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        // query: a subquery whose rows hold terms (grouped, or a SELECT expression)
        describe("... should give a term of the store its OID, as a triple pattern does", () => {
            [
                {
                    name: "for a group of an IRI",
                    query: "SELECT * { SELECT ?s { ?s <http://example/p> ?o } GROUP BY ?s }",
                },
                {
                    name: "for a group of a blank node",
                    query: "SELECT * { SELECT ?b { ?s <http://example/q> ?b } GROUP BY ?b }",
                },
                {
                    name: "for a SELECT expression",
                    query: "SELECT * { SELECT (?o AS ?v) { ?s <http://example/p> ?o } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :c . :a :q _:x");
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeSUBSELECTPromise(engine, input, input.pattern);
                    const values = solutions.flatMap((solution) => Object.values(solution));

                    expect(values).toEqual([jasmine.any(Number)]);
                });
            });
        });

        it("... should keep a term that is not in the store, and leave out an unbound variable", async () => {
            const engine = await engineWith(":a :p :c");
            const input = await patternInput(
                engine,
                "SELECT * { SELECT (STR(?o) AS ?v) (?x AS ?w) { ?s <http://example/p> ?o } }",
            );

            const solutions = await executeSUBSELECTPromise(engine, input, input.pattern);

            expect(solutions).toEqual([{ v: literal(NS.ex + "c") }]);
        });

        // graph: the active graph of the SUBSELECT, whose pattern is replaced by one the engine doesn't know
        describe("... should pass on an error of the subquery", () => {
            [
                { name: "without GRAPH", graph: undefined },
                { name: "inside GRAPH ?g", graph: variable("graph:0") },
                { name: "inside GRAPH <iri>", graph: iri(NS.ex + "g") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith("GRAPH :g { :a :p 1 }");
                    const input = await patternInput(
                        engine,
                        "SELECT * FROM <http://example/g> FROM NAMED <http://example/g> { SELECT ?s { ?s ?p ?o } }",
                    );
                    const unit = { ...input.pattern.unit, pattern: unknownPattern };
                    const pattern = { kind: "SUBSELECT", unit: unit, graph: testCase.graph };

                    const err = await rejection(executeSUBSELECTPromise(engine, input, pattern));

                    expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                });
            });
        });

        describe("via a query", () => {
            // data: the triples inserted before the query; rows: the expected results, sorted
            [
                {
                    name: "... should join the solutions of a subquery with the outer pattern",
                    data: ":a :p 1 ; :name 'A' . :b :p 2 ; :name 'B' . :c :p 3",
                    query: "SELECT ?s ?name { ?s :name ?name { SELECT ?s { ?s :p ?o } ORDER BY DESC(?o) LIMIT 2 } }",
                    variables: ["s", "name"],
                    rows: ["s=b name=B"],
                },
                {
                    name: "... should join a group of a blank node with the outer pattern",
                    data: "_:x :p 1 , 2 ; :name 'X' . _:y :p 3 ; :name 'Y'",
                    query: "SELECT ?name ?n { ?s :name ?name { SELECT ?s (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY ?s } }",
                    variables: ["name", "n"],
                    rows: ["name=X n=2^^integer", "name=Y n=1^^integer"],
                },
                {
                    name: "... should join a SELECT expression of a subquery with the outer pattern",
                    data: ":a :p :b . :b :name 'B'",
                    query: "SELECT ?name { { SELECT (?o AS ?x) { ?s :p ?o } } ?x :name ?name }",
                    variables: ["name"],
                    rows: ["name=B"],
                },
                {
                    name: "... should not share the unprojected variables of a subquery with the outer pattern",
                    data: ":a :p 1 ; :r 9",
                    query: "SELECT ?s ?o { ?s ?p ?o { SELECT ?s { ?s :p ?o } } }",
                    variables: ["s", "o"],
                    rows: ["s=a o=1^^integer", "s=a o=9^^integer"],
                },
                {
                    name: "... should evaluate a subquery inside OPTIONAL",
                    data: ":a :p 1 . :b :p 2 . :a :q 5",
                    query: "SELECT ?s ?m { ?s :p ?o OPTIONAL { SELECT ?s (MAX(?v) AS ?m) { ?s :q ?v } GROUP BY ?s } }",
                    variables: ["s", "m"],
                    rows: ["s=a m=5^^integer", "s=b m=-"],
                },
                {
                    name: "... should evaluate a subquery inside UNION",
                    data: ":a :p 1 . :b :q 2",
                    query: "SELECT ?s { { SELECT ?s { ?s :p ?o } } UNION { ?s :q ?o } }",
                    variables: ["s"],
                    rows: ["s=a", "s=b"],
                },
                {
                    name: "... should evaluate a subquery as the whole WHERE clause",
                    data: ":a :p 1 . :b :p 2",
                    query: "SELECT ?n WHERE { SELECT (COUNT(*) AS ?n) { ?s :p ?o } }",
                    variables: ["n"],
                    rows: ["n=2^^integer"],
                },
                {
                    name: "... should evaluate a subquery inside a subquery",
                    data: ":a :p 1 . :b :p 2 . :c :p 3",
                    query: "SELECT ?s { { SELECT ?s { { SELECT ?s ?o { ?s :p ?o } ORDER BY ?o LIMIT 2 } } ORDER BY DESC(?o) LIMIT 1 } }",
                    variables: ["s"],
                    rows: ["s=b"],
                },
                {
                    name: "... should bind ?g to the graph the subquery inside GRAPH ?g is evaluated over",
                    data: "GRAPH :g { :a :p 1 . :b :p 2 } GRAPH :h { :c :p 3 }",
                    query: "SELECT ?g ?n FROM NAMED :g FROM NAMED :h { GRAPH ?g { SELECT (COUNT(*) AS ?n) { ?s :p ?o } } }",
                    variables: ["g", "n"],
                    rows: ["g=g n=2^^integer", "g=h n=1^^integer"],
                },
                {
                    name: "... should evaluate a subquery inside GRAPH ?g over each graph of the store without a dataset",
                    data: "GRAPH :g { :a :p 1 . :b :p 2 } GRAPH :h { :c :p 3 }",
                    query: "SELECT ?g ?n { GRAPH ?g { SELECT (COUNT(*) AS ?n) { ?s :p ?o } } }",
                    variables: ["g", "n"],
                    rows: ["g=g n=2^^integer", "g=h n=1^^integer"],
                },
                {
                    name: "... should not evaluate a subquery inside GRAPH with the IRI of the store's default graph",
                    data: ":a :p 1",
                    query: "SELECT ?n { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { SELECT (COUNT(*) AS ?n) { ?s :p ?o } } }",
                    variables: ["n"],
                    rows: [],
                },
                {
                    name: "... should keep only the solutions whose projected ?g is the graph of GRAPH ?g",
                    data: "GRAPH :g { :a :in :g . :b :in :h }",
                    query: "SELECT ?s FROM NAMED :g { GRAPH ?g { SELECT ?s ?g { ?s :in ?g } } }",
                    variables: ["s"],
                    rows: ["s=a"],
                },
                {
                    name: "... should compare a SELECT expression of a subquery inside EXISTS with the outer value",
                    data: ":a :p 1 , 2 ; :count 5 . :b :p 1 ; :count 1",
                    query: "SELECT ?s { ?s :count ?n FILTER EXISTS { SELECT ?s (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY ?s } }",
                    variables: ["s"],
                    rows: ["s=b"],
                },
                {
                    name: "... should not give a nested EXISTS inside a subquery the unprojected outer variables",
                    data: ":a :p :z ; :q :o . :o :r :other",
                    query: "SELECT ?s { ?s :p ?z FILTER EXISTS { SELECT ?s { ?s :q ?o FILTER NOT EXISTS { ?o :r ?z } } } }",
                    variables: ["s"],
                    rows: [],
                },
                {
                    name: "... should bind only the projected variables of a subquery inside EXISTS",
                    data: ":a :p 1 . :b :p 2 . :a :q 5",
                    query: "SELECT ?s ?o { ?s :p ?o FILTER EXISTS { SELECT ?s { ?s :q ?o } } }",
                    variables: ["s", "o"],
                    rows: ["s=a o=1^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const rows = await queryRows(engine, testCase.query, testCase.variables);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("#executeUNION()", () => {
        it("... should give the solutions of both patterns", async () => {
            const engine = await engineWith(":a :p 1 . :b :q 2");
            const input = await patternInput(
                engine,
                "SELECT * { { ?s <http://example/p> ?o } UNION { ?s <http://example/q> ?x } }",
            );

            const solutions = await executeUNIONPromise(engine, input, input.pattern.value);
            const rows = await solutionRows(engine, solutions, ["s", "o", "x"]);

            expect(rows).toEqual(["s=a o=1^^integer x=-", "s=b o=- x=2^^integer"]);
        });

        it("... should reject a UNION of more than two patterns", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(
                executeUNIONPromise(engine, input, [input.pattern, input.pattern, input.pattern]),
            );

            expect(err && err.message).toBe("SPARQL algebra UNION with more than two components");
        });

        it("... should pass on an error of a pattern", async () => {
            const engine = await engineWith(":a :p 1");
            const input = await patternInput(engine, "SELECT * {}");

            const err = await rejection(executeUNIONPromise(engine, input, [input.pattern, unknownPattern]));

            expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
        });

        describe("via a query", () => {
            // book _:a uses Dublin Core 1.0 terms, _:b 1.1 terms, _:c has a title in each
            const books = `
                _:a dc10:title 'SPARQL Query Language Tutorial' .
                _:a dc10:creator 'Alice' .
                _:b dc11:title 'SPARQL Protocol Tutorial' .
                _:b dc11:creator 'Bob' .
                _:c dc10:title 'SPARQL' .
                _:c dc11:title 'SPARQL (updated)' .
            `;

            it("... should return the solutions of both alternatives (UnionBasic1)", async () => {
                const engine = await prefixed.engineWith(books);
                const query = "SELECT ?title WHERE { { ?book dc10:title ?title } UNION { ?book dc11:title ?title } }";

                const rows = await prefixed.queryRows(engine, query, ["title"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual([
                    "title=SPARQL",
                    "title=SPARQL (updated)",
                    "title=SPARQL Protocol Tutorial",
                    "title=SPARQL Query Language Tutorial",
                ]);
            });

            it("... should bind a different variable in each alternative (UnionBasic2)", async () => {
                const engine = await prefixed.engineWith(books);
                const query = "SELECT ?x ?y WHERE { { ?book dc10:title ?x } UNION { ?book dc11:title ?y } }";

                const rows = await prefixed.queryRows(engine, query, ["x", "y"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual([
                    "x=- y=SPARQL (updated)",
                    "x=- y=SPARQL Protocol Tutorial",
                    "x=SPARQL Query Language Tutorial y=-",
                    "x=SPARQL y=-",
                ]);
            });

            it("... should match several triple patterns in each alternative (UnionBasic3)", async () => {
                const engine = await prefixed.engineWith(books);
                const query =
                    "SELECT ?title ?author WHERE { { ?book dc10:title ?title . ?book dc10:creator ?author } UNION { ?book dc11:title ?title . ?book dc11:creator ?author } }";

                const rows = await prefixed.queryRows(engine, query, ["author", "title"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual([
                    "author=Alice title=SPARQL Query Language Tutorial",
                    "author=Bob title=SPARQL Protocol Tutorial",
                ]);
            });

            it("... should leave the variables of the other alternative unbound (DisjointUnion)", async () => {
                const engine = await prefixed.engineWith("neg:a neg:p neg:o . neg:d neg:q neg:o2", { treeOrder: 15 });
                const query = "SELECT ?a ?b { { ?a neg:p ?o1 } UNION { ?b neg:q ?o2 } }";

                const results = await prefixed.queryResults(engine, query);
                const rows = termRows(results, ["a", "b"]).map((row) => row.replaceAll(/http:\/\/[^ ]*#/g, ""));
                const sorted = [...rows].sort();
                const unbound = results.map((result) => [result.a, result.b].filter((term) => term === null).length);

                expect(sorted).toEqual(["a=- b=d", "a=a b=-"]);
                expect(unbound).toEqual([1, 1]);
            });
        });
    });

    describe("#executeVALUES()", () => {
        it("... should give one solution per row, without the variables of UNDEF", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(
                engine,
                "SELECT * { VALUES (?s ?o) { (<http://example/a> UNDEF) (UNDEF <http://example/new>) } }",
            );

            const solutions = await executeVALUESPromise(engine, input, input.pattern);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);
            const variables = solutions.map((solution) => Object.keys(solution));

            expect(rows).toEqual(["s=a o=-", "s=- o=new"]);
            expect(variables).toEqual([["s"], ["o"]]);
        });

        // a term of the store gets its OID, as a triple pattern gives it; others stay terms
        it("... should give a term of the store its OID", async () => {
            const engine = await engineWith(':a :p "v"');
            const input = await patternInput(
                engine,
                'SELECT * { VALUES (?s ?o ?x) { (<http://example/a> "v" <http://example/new>) } }',
            );

            const solutions = await executeVALUESPromise(engine, input, input.pattern);

            expect(solutions).toEqual([
                { s: jasmine.any(Number), o: jasmine.any(Number), x: parsedIri(NS.ex + "new") },
            ]);
        });

        // EXISTS binds an outer blank node into a VALUES block as a term with its OID (AbstractQueryTree.bind)
        it("... should give a blank node of the store its OID", async () => {
            const engine = await createEngine();
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "VALUES", variables: [variable("x")], rows: [[blank("b", 7)]] };

            const solutions = await executeVALUESPromise(engine, input, pattern);

            expect(solutions).toEqual([{ x: 7 }]);
        });

        // EXISTS binds a blank node from BNODE() into a VALUES block with the OID -1: it stays a term, as BIND leaves it
        it("... should keep a blank node not in the store as a term", async () => {
            const engine = await createEngine();
            const input = await patternInput(engine, "SELECT * {}");
            const pattern = { kind: "VALUES", variables: [variable("x")], rows: [[blank("b", -1)]] };

            const solutions = await executeVALUESPromise(engine, input, pattern);

            expect(solutions).toEqual([{ x: blank("b", -1) }]);
        });

        // query: the VALUES block; solutions: the expected solutions
        describe("... should give the solutions of a VALUES block without terms", () => {
            [
                { name: "for no rows, none", query: "SELECT * { VALUES ?x { } }", solutions: [] },
                {
                    name: "for a row without variables, the empty one",
                    query: "SELECT * { VALUES () { () } }",
                    solutions: [{}],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const input = await patternInput(engine, testCase.query);

                    const solutions = await executeVALUESPromise(engine, input, input.pattern);

                    expect(solutions).toEqual(testCase.solutions);
                });
            });
        });

        describe("via a query", () => {
            it("... should pass a blank node of the store from VALUES in EXISTS on to a nested EXISTS", async () => {
                const engine = await engineWith("_:b :q 1");

                const rows = await queryRows(
                    engine,
                    "SELECT ?x { ?x :q ?o FILTER EXISTS { VALUES ?x { UNDEF } FILTER EXISTS { ?x :q ?o2 } } }",
                    ["x"],
                );

                expect(rows).toEqual(["x=_:"]);
            });

            // the store: :a :p 1 . :b :p 2 . :c :p "x"; rows: the expected results, sorted
            [
                {
                    name: "... should join VALUES with the triple patterns after it",
                    query: "SELECT ?s ?o { VALUES ?s { :a :b } ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=a o=1^^integer", "s=b o=2^^integer"],
                },
                {
                    name: "... should join VALUES with the triple patterns before it",
                    query: "SELECT ?s { ?s :p ?o VALUES ?o { 2 } }",
                    variables: ["s"],
                    rows: ["s=b"],
                },
                {
                    name: "... should match no triple with a term not in the store",
                    query: "SELECT ?o { VALUES ?s { :new } ?s :p ?o }",
                    variables: ["o"],
                    rows: [],
                },
                {
                    name: "... should join UNDEF with any value",
                    query: "SELECT ?s ?o { VALUES (?s ?o) { (UNDEF 2) (:a UNDEF) } ?s :p ?o }",
                    variables: ["s", "o"],
                    rows: ["s=a o=1^^integer", "s=b o=2^^integer"],
                },
                {
                    name: "... should match a simple literal and an xsd:string as the same term",
                    query: 'SELECT ?s { VALUES ?o { "x"^^<http://www.w3.org/2001/XMLSchema#string> } ?s :p ?o }',
                    variables: ["s"],
                    rows: ["s=c"],
                },
                {
                    name: "... should join VALUES after the query with the solutions of the pattern",
                    query: "SELECT ?s { ?s :p ?o } VALUES ?o { 1 2 3 }",
                    variables: ["s"],
                    rows: ["s=a", "s=b"],
                },
                {
                    name: "... should give the rows of VALUES alone as results",
                    query: "SELECT * { VALUES (?x ?y) { (1 :new) (UNDEF 2) } }",
                    variables: ["x", "y"],
                    rows: ["x=- y=2^^integer", "x=1^^integer y=new"],
                },
                {
                    name: "... should evaluate VALUES inside GRAPH ?g once for each named graph",
                    query: "SELECT ?g ?x FROM NAMED :g FROM NAMED :h { GRAPH ?g { VALUES ?x { 1 } } }",
                    variables: ["g", "x"],
                    rows: ["g=g x=1^^integer", "g=h x=1^^integer"],
                },
                {
                    name: "... should evaluate VALUES inside GRAPH ?g once for each graph of the store without a dataset",
                    query: "SELECT ?g ?x { GRAPH ?g { VALUES ?x { 1 } } }",
                    variables: ["g", "x"],
                    rows: ["g=g x=1^^integer", "g=h x=1^^integer"],
                },
                {
                    name: "... should evaluate VALUES inside GRAPH <iri> only for a graph of the dataset",
                    query: "SELECT ?x FROM NAMED :g { GRAPH :h { VALUES ?x { 1 } } }",
                    variables: ["x"],
                    rows: [],
                },
                {
                    name: "... should not evaluate VALUES inside GRAPH with the IRI of the store's default graph",
                    query: "SELECT ?x { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { VALUES ?x { 1 } } }",
                    variables: ["x"],
                    rows: [],
                },
                {
                    name: "... should join VALUES in EXISTS with the outer solution",
                    query: "SELECT ?s { ?s :p ?o FILTER EXISTS { VALUES ?o { 1 2 } } }",
                    variables: ["s"],
                    rows: ["s=a", "s=b"],
                },
                {
                    name: "... should join VALUES in NOT EXISTS with the outer solution",
                    query: "SELECT ?s { ?s :p ?o FILTER NOT EXISTS { VALUES (?s ?o) { (UNDEF 1) } } }",
                    variables: ["s"],
                    rows: ["s=b", "s=c"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(
                        ':a :p 1 . :b :p 2 . :c :p "x" . GRAPH :g { :a :q 1 } GRAPH :h { :b :q 1 }',
                    );

                    const rows = await queryRows(engine, testCase.query, testCase.variables);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("#quadCost()", () => {
        it("... should give every quad the cost 1", () => {
            const cost = QueryEnginePatterns.quadCost(quad(variable("s"), iri(NS.ex + "p"), variable("o")), queryEnv());

            expect(cost).toBe(1);
        });
    });

    describe("#rangeQuery()", () => {
        it("... should call back with the quads that match the pattern", async () => {
            const engine = await engineWith(":a :p 1 . :b :p 2 . :a :q 3");
            const a = await resolveUri(engine.lexicon, NS.ex + "a");
            const b = await resolveUri(engine.lexicon, NS.ex + "b");
            const p = await resolveUri(engine.lexicon, NS.ex + "p");

            const quads = await rangeQueryPromise(engine, quad(variable("s"), iri(NS.ex + "p"), variable("o")));
            const keys = quads.map((key) => ({ subject: key.subject, predicate: key.predicate, graph: key.graph }));

            expect(keys).toEqual(
                jasmine.arrayWithExactContents([
                    { subject: a, predicate: p, graph: 0 },
                    { subject: b, predicate: p, graph: 0 },
                ]),
            );
        });

        it("... should call back with an empty list if no quad matches", async () => {
            const engine = await engineWith(":a :p 1");

            const quads = await rangeQueryPromise(engine, quad(variable("s"), iri(NS.ex + "nothing"), variable("o")));

            expect(quads).toEqual([]);
        });

        it("... should call back with null for a term it can't normalize", async () => {
            const engine = await engineWith(":a :p 1");

            const quads = await rangeQueryPromise(engine, quad(variable("s"), unknownTerm(), variable("o")));

            expect(quads).toBe(null);
        });
    });

    describe("#replaceTermsByOids()", () => {
        it("... should replace an IRI or literal of the store by its OID and keep the others", async () => {
            const engine = await engineWith(':a :p "v" , _:b');
            const solution = { s: iri(NS.ex + "a"), o: literal("v"), x: iri(NS.ex + "new"), b: blank("b") };
            const entries = ["s", "o", "x", "b"].map((name) => ({
                solution: solution,
                variable: name,
                term: solution[name],
            }));

            await replaceTermsByOidsPromise(engine, entries);

            expect(solution).toEqual({
                s: jasmine.any(Number),
                o: jasmine.any(Number),
                x: iri(NS.ex + "new"),
                b: blank("b"),
            });
        });

        it("... should look up a repeated term in the lexicon only once", async () => {
            const engine = await engineWith(":a :p :b");
            const solutions = [{}, {}];
            const entries = solutions.map((solution) => ({
                solution: solution,
                variable: "x",
                term: iri(NS.ex + "b"),
            }));
            spyOn(engine, "normalizeTerm").and.callThrough();

            await replaceTermsByOidsPromise(engine, entries);

            expect(solutions).toEqual([{ x: jasmine.any(Number) }, { x: jasmine.any(Number) }]);
            expect(engine.normalizeTerm).toHaveBeenCalledTimes(1);
        });

        // the query has read the blank node from the store (env.outCache), as a BIND over a solution gives it back
        it("... should give a blank node of the store read in the query its OID", async () => {
            const engine = await createEngine();
            const oid = await registerBlank(engine.lexicon);
            const term = await retrieve(engine.lexicon, oid);
            const env = queryEnv({ outCache: { [oid]: term } });
            const solution = { x: { ...term } };

            await replaceTermsByOidsPromise(engine, [{ solution: solution, variable: "x", term: solution.x }], env);

            expect(solution).toEqual({ x: oid });
        });

        // a custom function may give a blank node whose label reads as the number of one the query has read
        it("... should keep a blank node whose label only reads as the OID of one of the store", async () => {
            const engine = await createEngine();
            const oid = await registerBlank(engine.lexicon);
            const stored = await retrieve(engine.lexicon, oid);
            const env = queryEnv({ outCache: { [oid]: stored } });
            const solution = { x: blank("_:0" + oid) };

            await replaceTermsByOidsPromise(engine, [{ solution: solution, variable: "x", term: solution.x }], env);

            expect(solution).toEqual({ x: blank("_:0" + oid) });
        });

        // EXISTS binds a blank node of the store into its pattern as a term with its OID
        it("... should give a blank node the OID it carries", async () => {
            const engine = await createEngine();
            const solution = { x: blank("_:b", 7) };

            await replaceTermsByOidsPromise(engine, [{ solution: solution, variable: "x", term: solution.x }]);

            expect(solution).toEqual({ x: 7 });
        });

        // the store holds a blank node the query has read (env.outCache); term: the blank node of the solution
        describe("... should keep a blank node not in the store as a term", () => {
            [
                { name: "for a new one from BNODE()", term: blank("_:bnode1") },
                { name: "for one with the OID -1 (from BNODE(), bound by EXISTS)", term: blank("_:bnode1", -1) },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const oid = await registerBlank(engine.lexicon);
                    const stored = await retrieve(engine.lexicon, oid);
                    const env = queryEnv({ outCache: { [oid]: stored } });
                    const solution = { x: testCase.term };

                    await replaceTermsByOidsPromise(
                        engine,
                        [{ solution: solution, variable: "x", term: solution.x }],
                        env,
                    );

                    expect(solution).toEqual({ x: testCase.term });
                });
            });
        });
    });

    describe("#runBinds()", () => {
        describe("... should return the solutions unchanged without BINDs", () => {
            [
                { name: "for no BINDs", binds: null },
                { name: "for an empty list", binds: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const input = await patternInput(engine, "SELECT * {}");
                    input.pattern = { binds: testCase.binds };
                    const solutions = [{ o: literal("1", NS.xsd + "integer") }];

                    const result = await runBindsPromise(engine, input, solutions);

                    expect(result).toBe(solutions);
                    expect(result).toEqual([{ o: literal("1", NS.xsd + "integer") }]);
                });
            });
        });

        // bind: the BIND of the query, over the solution { o: 1 }; rows: the solution for o, x
        describe("... should extend each solution by the value of the expression", () => {
            [
                { name: "for a computed value", bind: "BIND(?o + 1 AS ?x)", rows: ["o=1^^integer x=2^^integer"] },
                { name: "for an unbound variable, as null", bind: "BIND(?unbound AS ?x)", rows: ["o=1^^integer x=-"] },
                {
                    name: "for a term not in the store, as the term",
                    bind: "BIND(<http://example/new> AS ?x)",
                    rows: ["o=1^^integer x=new"],
                },
                { name: "for a new blank node, as a term", bind: "BIND(BNODE() AS ?x)", rows: ["o=1^^integer x=_:"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b");
                    const input = await patternInput(engine, "SELECT * { " + testCase.bind + " }");

                    const solutions = await runBindsPromise(engine, input, [{ o: literal("1", NS.xsd + "integer") }]);
                    const rows = termRows(solutions, ["o", "x"]);
                    const variables = Object.keys(solutions[0]);

                    expect(rows).toEqual(testCase.rows);
                    expect(variables).toEqual(["o", "x"]);
                });
            });
        });

        it("... should leave the variable unbound if the expression raises an error", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * { BIND(?unbound + 1 AS ?x) }");

            const solutions = await runBindsPromise(engine, input, [{ o: literal("1", NS.xsd + "integer") }]);

            expect(solutions).toEqual([{ o: literal("1", NS.xsd + "integer") }]);
        });

        it("... should let a BIND see the values of the BINDs before it", async () => {
            const engine = await engineWith(":a :p :b");
            const input = await patternInput(engine, "SELECT * { BIND(?o + 1 AS ?x) BIND(?x * 10 AS ?y) }");

            const solutions = await runBindsPromise(engine, input, [{ o: literal("1", NS.xsd + "integer") }]);
            const rows = termRows(solutions, ["x", "y"]);

            expect(rows).toEqual(["x=2^^integer y=20^^integer"]);
        });

        it("... should pass on an error of an EXISTS evaluation", async () => {
            const engine = await createEngine();
            const input = await patternInput(engine, "SELECT * { BIND(EXISTS { ?s ?p ?o } AS ?x) }");
            spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
                callback(new Error("evaluation failed"));
            });

            const err = await rejection(runBindsPromise(engine, input, [{ o: literal("1", NS.xsd + "integer") }]));

            expect(err && err.message).toBe("evaluation failed");
        });

        // the solution binds ?o and ?r to OIDs from the store; bind: the BIND over it, which gives ?r's term
        describe("... should give a term of the store its OID, as a triple pattern does", () => {
            [
                {
                    name: "for a blank node of the solution",
                    data: ":a :p _:x . :a :q _:y",
                    bind: "BIND(?r AS ?x)",
                },
                { name: "for an IRI", data: ":a :p :b . :a :q :c", bind: "BIND(<http://example/c> AS ?x)" },
                { name: "for a literal", data: ':a :p "v" . :a :q "w"', bind: 'BIND("w" AS ?x)' },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);
                    const bgp = await patternInput(
                        engine,
                        "SELECT * { <http://example/a> <http://example/p> ?o . <http://example/a> <http://example/q> ?r }",
                    );
                    const input = await patternInput(engine, "SELECT * { " + testCase.bind + " }");
                    const bindings = await executeSelectUnitPromise(engine, bgp, bgp.pattern);

                    const solutions = await runBindsPromise(engine, input, bindings);

                    expect(solutions[0].x).toEqual(jasmine.any(Number));
                    expect(solutions[0].x).toBe(solutions[0].r);
                });
            });
        });

        describe("via a query", () => {
            // a BIND result that is a term of the store is the same term as one matched by a triple pattern
            describe("... should bind a term of the store as that term (BindStoredTerms)", () => {
                [
                    {
                        name: "for an IRI",
                        query: "SELECT ?o { ?s :p ?o . { BIND(:a AS ?s) } } ORDER BY ?o",
                        variables: ["o"],
                        rows: ["o=b", "o=c"],
                    },
                    {
                        name: "for a plain literal",
                        query: 'SELECT ?s { ?s :p ?o . { BIND("x" AS ?o) } }',
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for a literal with a language",
                        query: 'SELECT ?s { ?s :p ?o . { BIND("x"@en AS ?o) } }',
                        variables: ["s"],
                        rows: ["s=c"],
                    },
                    {
                        name: "for a typed literal",
                        query: "SELECT ?s { ?s :p ?o . { BIND(1 AS ?o) } }",
                        variables: ["s"],
                        rows: ["s=d"],
                    },
                    {
                        name: "for GROUP BY",
                        query: "SELECT ?s (COUNT(*) AS ?n) { { ?s :p ?o } UNION { BIND(:a AS ?s) } } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "n"],
                        rows: ["s=a n=3^^integer", "s=b n=1^^integer", "s=c n=1^^integer", "s=d n=1^^integer"],
                    },
                    {
                        name: "for DISTINCT",
                        query: "SELECT DISTINCT ?s { { ?s :p ?o } UNION { BIND(:a AS ?s) } } ORDER BY ?s",
                        variables: ["s"],
                        rows: ["s=a", "s=b", "s=c", "s=d"],
                    },
                    // a term that is not in the store stays a term
                    {
                        name: "for a term not in the store",
                        query: "SELECT ?s { BIND(:new AS ?s) }",
                        variables: ["s"],
                        rows: ["s=new"],
                    },
                    {
                        name: "for a term not in the store in a join",
                        query: "SELECT ?o { ?s :p ?o . { BIND(:new AS ?s) } }",
                        variables: ["o"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p :b . :a :p :c . :b :p "x" . :c :p "x"@en . :d :p 1');

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // BIND extends the patterns before it in its group; FILTERs apply to the whole group
            describe("... should extend only the patterns before the BIND (BindPosition)", () => {
                [
                    // after an OPTIONAL, BIND sees the solutions its filter left
                    {
                        name: "for BOUND after an OPTIONAL with a filter",
                        query: "SELECT ?s ?b { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 5) } BIND(BOUND(?x) AS ?b) } ORDER BY ?s",
                        variables: ["s", "b"],
                        rows: ["s=a b=false^^boolean", "s=b b=true^^boolean", "s=c b=false^^boolean"],
                    },
                    {
                        name: "for STR after an OPTIONAL with a filter",
                        query: "SELECT ?s ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 5) } BIND(STR(?x) AS ?z) } ORDER BY ?s",
                        variables: ["s", "z"],
                        rows: ["s=a z=-", "s=b z=7", "s=c z=-"],
                    },
                    // the OPTIONAL's filter does not see a later BIND
                    {
                        name: "for a later BIND in the OPTIONAL's filter",
                        query: "SELECT ?s ?x { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > ?m) } BIND(5 AS ?m) } ORDER BY ?s",
                        variables: ["s", "x"],
                        rows: ["s=a x=-", "s=b x=-", "s=c x=-"],
                    },
                    // the patterns after a BIND join with its value
                    {
                        name: "for a triple pattern after the BIND",
                        query: "SELECT ?o { BIND(:a AS ?s) ?s :p ?o }",
                        variables: ["o"],
                        rows: ["o=1^^integer"],
                    },
                    {
                        name: "for a computed value joined after the BIND",
                        query: "SELECT ?s { ?s :p ?o BIND(?o + 2 AS ?y) ?s :q ?y }",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for a FILTER on the BIND",
                        query: "SELECT ?s { ?s :p ?o BIND(?o * 2 AS ?d) FILTER(?d > 4) }",
                        variables: ["s"],
                        rows: ["s=c"],
                    },
                    {
                        name: "for chained BINDs",
                        query: "SELECT ?z { :a :p ?o BIND(?o + 1 AS ?y) BIND(?y * 10 AS ?z) }",
                        variables: ["z"],
                        rows: ["z=20^^integer"],
                    },
                    {
                        name: "for an unbound variable",
                        query: "SELECT ?s ?y { ?s :p ?o BIND(?x AS ?y) } ORDER BY ?s",
                        variables: ["s", "y"],
                        rows: ["s=a y=-", "s=b y=-", "s=c y=-"],
                    },
                    // inside EXISTS, a BIND sees the outer solution
                    {
                        name: "for a BIND inside EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s :q ?z BIND(?o + 2 AS ?w) FILTER(?w = ?z) } }",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for a subject without a match",
                        query: "SELECT ?x { :nothing :p ?o BIND(1 AS ?x) }",
                        variables: ["x"],
                        rows: [],
                    },
                    {
                        name: "for a predicate without a match",
                        query: "SELECT ?x { ?s :nothing ?o BIND(1 AS ?x) }",
                        variables: ["x"],
                        rows: [],
                    },
                    // nested groups keep their BINDs
                    {
                        name: "for a BIND in a nested group",
                        query: "SELECT ?k { { :a :p ?o BIND(STR(?o) AS ?k) } }",
                        variables: ["k"],
                        rows: ["k=1"],
                    },
                    {
                        name: "for a BIND after a nested group with a FILTER",
                        query: "SELECT ?x { { :a :p ?o FILTER(true) } BIND(1 AS ?x) }",
                        variables: ["x"],
                        rows: ["x=1^^integer"],
                    },
                    {
                        name: "for a BIND after a nested group with a BIND",
                        query: "SELECT ?x ?y { { BIND(1 AS ?x) } BIND(2 AS ?y) }",
                        variables: ["x", "y"],
                        rows: ["x=1^^integer y=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 3 . :b :p 2 . :b :q 7 . :c :p 4");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // a blank node of the store from a BIND joins with the same blank node from a triple pattern, and one bound
            // into an EXISTS pattern matches only itself
            describe("... should join a blank node from a BIND with the same blank node from a pattern (BoundBlankNodes)", () => {
                [
                    {
                        name: "for a triple pattern after the BIND",
                        query: "SELECT ?v { :a :p ?o BIND(?o AS ?x) ?x :q ?v }",
                        variables: ["v"],
                        rows: ["v=v"],
                    },
                    {
                        name: "for a join of groups",
                        query: "SELECT ?v { { :a :p ?o BIND(?o AS ?x) } { ?x :q ?v } }",
                        variables: ["v"],
                        rows: ["v=v"],
                    },
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { ?o :q ?v } }",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER NOT EXISTS { ?o :q ?v } }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for NOT EXISTS over a BIND",
                        query: "SELECT ?s { ?s :p ?o BIND(?o AS ?x) FILTER NOT EXISTS { ?x :q ?v } }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for a BIND inside EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { BIND(?o AS ?x) ?x :q ?v } }",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for a BIND inside NOT EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER NOT EXISTS { BIND(?o AS ?x) ?x :q ?v } }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for isBlank inside EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { ?o :q ?v FILTER(isBlank(?o)) } }",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    // a new blank node from BNODE() matches no quad inside EXISTS either
                    {
                        name: "for a new blank node from BNODE()",
                        query: "SELECT ?s { ?s :p ?o BIND(BNODE() AS ?x) FILTER EXISTS { ?x ?q ?v } }",
                        variables: ["s"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p _:x . _:x :q "v" . :b :p _:y');

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should let a BIND use the variables of the BINDs before it (ChainedBinds)", async () => {
                // a BIND sees the variables of the BINDs before it
                const engine = await engineWith(":b :p 2");
                const query = "SELECT ?x ?y ?z { ?s :p ?v BIND(?v + 1 AS ?x) BIND(?x * 10 AS ?y) BIND(STR(?y) AS ?z) }";

                const rows = await queryRows(engine, query, ["x", "y", "z"]);

                expect(rows).toEqual(["x=3^^integer y=30^^integer z=30"]);
            });

            it("... should filter on a value computed by BIND (BIND)", async () => {
                const engine = await prefixed.engineWith(
                    `
                    :book1 dc11:title "SPARQL Tutorial" .
                    :book1 ns:price 42 .
                    :book1 ns:discount 0.2 .
                    :book2 dc11:title "The Semantic Web" .
                    :book2 ns:price 23 .
                    :book2 ns:discount 0.25 .
                `,
                    { treeOrder: 15 },
                );
                const query =
                    "SELECT ?title ?price { ?x ns:price ?p . ?x ns:discount ?discount . FILTER(?price < 20) BIND (?p*(1-?discount) AS ?price) ?x dc11:title ?title . }";

                const rows = await prefixed.queryRows(engine, query, ["title", "price"]);

                expect(rows).toEqual(["title=The Semantic Web price=17.25^^decimal"]);
            });

            // :a has :q 1, :b has no :q
            describe("... should bind the value of EXISTS for each solution", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s ?x { ?s :p ?o BIND(EXISTS { ?s :q ?o } AS ?x) } ORDER BY ?s",
                        rows: ["s=a x=true^^boolean", "s=b x=false^^boolean"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s ?x { ?s :p ?o BIND(NOT EXISTS { ?s :q ?o } AS ?x) } ORDER BY ?s",
                        rows: ["s=a x=false^^boolean", "s=b x=true^^boolean"],
                    },
                    // the EXISTS pattern sees the value of the BIND before it
                    {
                        name: "for an EXISTS on the value of an earlier BIND",
                        query: "SELECT ?s ?x { ?s :p ?o BIND(?o AS ?v) BIND(EXISTS { ?s :q ?v } AS ?x) } ORDER BY ?s",
                        rows: ["s=a x=true^^boolean", "s=b x=false^^boolean"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2");

                        const rows = await queryRows(engine, testCase.query, ["s", "x"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // ?t holds the blank node as a term, which EXISTS matches by its OID in the store
            it("... should match a blank node of the store bound by an earlier BIND in EXISTS", async () => {
                const engine = await engineWith("_:x :p 1 . _:x :q 1 . :b :p 2");
                const query = "SELECT ?o ?x { ?s :p ?o BIND(?s AS ?t) BIND(EXISTS { ?t :q ?o } AS ?x) } ORDER BY ?o";

                const rows = await queryRows(engine, query, ["o", "x"]);

                expect(rows).toEqual(["o=1^^integer x=true^^boolean", "o=2^^integer x=false^^boolean"]);
            });
        });
    });
});
