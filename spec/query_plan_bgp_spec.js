const QueryPlan = require("../src/query_plan").QueryPlan;
const QueryPlanBgp = require("../src/query_plan_bgp");
const { engineWith, patternInput, queryResults, solutionRows } = require("./helpers/engine_helper");
const { blank, iri, NS, quad, unknownTerm, variable } = require("./helpers/term_helper");

// a triple in the default graph and in two named graphs, :d in both
const DATA = `
    :a :p :b .
    GRAPH :g1 { :a :p :c . :a :p :d }
    GRAPH :g2 { :a :p :d . :a :p :e }
`;

// the triple pattern ?s :p ?o, in the default graph or in the given graph (term)
const triplePattern = (graph) => quad(variable("s"), iri(NS.ex + "p"), variable("o"), graph);

// the callback functions as promises
const executeBGPDatasetsPromise = (engine, bgp, input) =>
    new Promise((resolve) => {
        QueryPlan.executeBGPDatasets(bgp, input.dataset, engine, input.env, resolve);
    });
const executeEmptyJoinBGPPromise = (engine, bgp, input) =>
    new Promise((resolve) => {
        QueryPlan.executeEmptyJoinBGP(bgp, input.dataset, engine, input.env, resolve);
    });

describe("QueryPlanBgp", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryPlanBgp).sort();

        expect(names).toEqual([
            "buildBindingsFromRange",
            "executeBGPDatasets",
            "executeEmptyJoinBGP",
            "variablesInBGP",
        ]);
    });

    describe("#buildBindingsFromRange()", () => {
        // range keys as the index gives them: the OIDs of a quad's components
        const RANGE = [
            { subject: 1, predicate: 2, object: 3, graph: 0 },
            { subject: 4, predicate: 2, object: 4, graph: 0 },
        ];

        it("... should bind the variables of the pattern to the OIDs of each range key", () => {
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"), variable("g"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([
                { s: 1, o: 3, g: 0 },
                { s: 4, o: 4, g: 0 },
            ]);
        });

        it("... should bind an unbound blank node as the variable blank:<label>", () => {
            const bgp = quad(blank("x"), iri(NS.ex + "p"), variable("o"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([
                { "blank:x": 1, o: 3 },
                { "blank:x": 4, o: 4 },
            ]);
        });

        it("... should not bind a blank node of the store (EXISTS)", () => {
            const bgp = quad({ ...blank("x"), oid: 1 }, iri(NS.ex + "p"), variable("o"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([{ o: 3 }, { o: 4 }]);
        });

        it("... should keep only the range keys with the same value for a repeated variable", () => {
            const bgp = quad(variable("x"), iri(NS.ex + "p"), variable("x"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([{ x: 4 }]);
        });

        it("... should give no bindings for no range keys (null)", () => {
            const bgp = triplePattern();

            const bindings = QueryPlan.buildBindingsFromRange(null, bgp);

            expect(bindings).toEqual([]);
        });

        it("... should take the triple pattern from its value (a form no caller passes)", () => {
            const bgp = { value: triplePattern() };

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([
                { s: 1, o: 3 },
                { s: 4, o: 4 },
            ]);
        });

        describe("via a query", () => {
            // a variable used twice in a triple pattern matches only equal terms; count: the solutions of a SELECT or
            // the triples of a CONSTRUCT (its graph has a length)
            [
                {
                    name: "... should match a variable used twice in a pattern only to equal terms (RedundantVars1)",
                    data: "<http://A> <http://B> <http://C>",
                    query: "SELECT * WHERE { ?x ?p ?x }",
                    count: 0,
                },
                {
                    name: "... should select the triples whose subject equals their object (RedundantVars2)",
                    data: "<http://C> <http://B> <http://C> . <http://D> <http://E> <http://F>",
                    query: "SELECT * WHERE { ?x ?p ?x }",
                    count: 1,
                },
                {
                    name: "... should construct nothing when a repeated variable matches no triple (RedundantVars3)",
                    data: "<http://A> <http://B> <http://C>",
                    query: "CONSTRUCT { ?x ?p ?x } WHERE { ?x ?p ?x }",
                    count: 0,
                },
                {
                    name: "... should construct the triples whose subject equals their object (RedundantVars4)",
                    data: "<http://C> <http://B> <http://C> . <http://D> <http://E> <http://F>",
                    query: "CONSTRUCT { ?x ?p ?x } WHERE { ?x ?p ?x }",
                    count: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const results = await queryResults(engine, testCase.query);

                    expect(results.length).toBe(testCase.count);
                });
            });
        });
    });

    describe("#executeBGPDatasets()", () => {
        it("... should match the pattern in the default graph", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(), input);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=a o=b"]);
        });

        it("... should match the pattern in the merge of the FROM graphs, each triple once", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * FROM <http://example/g1> FROM <http://example/g2> {}");

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(), input);
            const rows = await solutionRows(engine, solutions, ["o"]);

            expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c", "o=d", "o=e"]));
        });

        it("... should match a FROM graph given twice once", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * FROM <http://example/g1> FROM <http://example/g1> {}");

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(), input);
            const rows = await solutionRows(engine, solutions, ["o"]);

            expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c", "o=d"]));
        });

        it("... should give no solutions in the default graph for a term it can't normalize", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");
            const bgp = quad(variable("s"), unknownTerm(), variable("o"));

            const solutions = await executeBGPDatasetsPromise(engine, bgp, input);

            expect(solutions).toEqual([]);
        });

        it("... should match the pattern in each FROM NAMED graph and bind the graph variable to it", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(
                engine,
                "SELECT * FROM NAMED <http://example/g1> FROM NAMED <http://example/g2> {}",
            );

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(variable("g")), input);
            const rows = await solutionRows(engine, solutions, ["o", "g"]);

            expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c g=g1", "o=d g=g1", "o=d g=g2", "o=e g=g2"]));
        });

        it("... should match a FROM NAMED graph given twice once", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(
                engine,
                "SELECT * FROM NAMED <http://example/g1> FROM NAMED <http://example/g1> {}",
            );

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(variable("g")), input);
            const rows = await solutionRows(engine, solutions, ["o", "g"]);

            expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c g=g1", "o=d g=g1"]));
        });

        it("... should give no solutions for a graph variable without FROM NAMED graphs", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(variable("g")), input);

            expect(solutions).toEqual([]);
        });

        // the FROM clauses of the dataset; union: the dataset of a store with the union default graph
        describe("... should match the pattern in a graph IRI", () => {
            [
                { name: "for a dataset without FROM NAMED graphs", from: "", union: false },
                {
                    name: "for a graph among the FROM NAMED graphs",
                    from: "FROM NAMED <http://example/g1>",
                    union: false,
                },
                {
                    name: "for a graph outside the FROM NAMED graphs of a union dataset",
                    from: "FROM NAMED <http://example/g2>",
                    union: true,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * " + testCase.from + " {}");
                    input.dataset.union = testCase.union;

                    const solutions = await executeBGPDatasetsPromise(engine, triplePattern(iri(NS.ex + "g1")), input);
                    const rows = await solutionRows(engine, solutions, ["o"]);

                    expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c", "o=d"]));
                });
            });
        });

        it("... should give no solutions for a graph IRI outside the FROM NAMED graphs", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * FROM NAMED <http://example/g2> {}");

            const solutions = await executeBGPDatasetsPromise(engine, triplePattern(iri(NS.ex + "g1")), input);

            expect(solutions).toEqual([]);
        });

        // no query reaches these: the parser gives no term that the engine can't normalize
        describe("... should call back with null for a term it can't normalize", () => {
            [
                { name: "for a pattern under a graph variable", graph: variable("g") },
                { name: "for a pattern under a graph IRI", graph: iri(NS.ex + "g1") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(
                        engine,
                        "SELECT * FROM NAMED <http://example/g1> FROM NAMED <http://example/g2> {}",
                    );
                    const bgp = quad(variable("s"), unknownTerm(), variable("o"), testCase.graph);

                    const solutions = await executeBGPDatasetsPromise(engine, bgp, input);

                    expect(solutions).toBeNull();
                });
            });
        });
    });

    describe("#executeEmptyJoinBGP()", () => {
        it("... should match the pattern in the dataset", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * FROM <http://example/g1> {}");

            const solutions = await executeEmptyJoinBGPPromise(engine, triplePattern(), input);
            const rows = await solutionRows(engine, solutions, ["o"]);

            expect(rows).toEqual(jasmine.arrayWithExactContents(["o=c", "o=d"]));
        });
    });

    describe("#variablesInBGP()", () => {
        it("... should give the variables of the triple pattern", () => {
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"), variable("g"));

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["s", "o", "g"]);
        });

        it("... should give an unbound blank node as the variable blank:<label>", () => {
            const bgp = quad(blank("x"), iri(NS.ex + "p"), variable("o"));

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["blank:x", "o"]);
        });

        it("... should skip a blank node of the store (EXISTS)", () => {
            const bgp = quad({ ...blank("x"), oid: 1 }, iri(NS.ex + "p"), variable("o"));

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["o"]);
        });

        it("... should store the variables in the pattern", () => {
            const bgp = triplePattern();

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(bgp.variables).toBe(variables);
        });

        it("... should give the variables stored in the pattern", () => {
            const bgp = { ...triplePattern(), variables: ["stored"] };

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["stored"]);
        });

        it("... should take the triple pattern from its value (a form no caller passes)", () => {
            const bgp = { value: triplePattern() };

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["s", "o"]);
        });
    });
});
