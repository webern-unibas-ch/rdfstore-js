const { QueryPlan } = require("../../src/query_plan/query_plan");
const QueryPlanBgp = require("../../src/query_plan/query_plan_bgp");

const { engineWith, patternInput, queryResults, queryRows, solutionRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, iri, NS, quad, unknownTerm, variable } = require("../helpers/term_helper");

// a triple in the default graph and in two named graphs, :d in both
const DATA = `
    :a :p :b .
    GRAPH :g1 { :a :p :c . :a :p :d }
    GRAPH :g2 { :a :p :d . :a :p :e }
`;

// the callback functions as promises (they call back with the result only)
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
        const names = moduleNames(QueryPlanBgp);

        expect(names).toEqual({
            exported: ["buildBindingsFromRange", "executeBGPDatasets", "executeEmptyJoinBGP", "variablesInBGP"],
        });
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
            const bgp = quad(blank("x", 1), iri(NS.ex + "p"), variable("o"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([{ o: 3 }, { o: 4 }]);
        });

        it("... should keep only the range keys with the same value for a repeated variable", () => {
            const bgp = quad(variable("x"), iri(NS.ex + "p"), variable("x"));

            const bindings = QueryPlan.buildBindingsFromRange(RANGE, bgp);

            expect(bindings).toEqual([{ x: 4 }]);
        });

        it("... should give no bindings for no range keys (null)", () => {
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"));

            const bindings = QueryPlan.buildBindingsFromRange(null, bgp);

            expect(bindings).toEqual([]);
        });

        describe("via a query", () => {
            // a variable used twice in a triple pattern matches only equal terms; count: the solutions of a SELECT or
            // the triples of a CONSTRUCT (results.length counts both)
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
        const G1 = "FROM NAMED <http://example/g1>";
        const G2 = "FROM NAMED <http://example/g2>";

        // from: the FROM clauses of the dataset; graph: the graph of the pattern (none: the default graph)
        describe("... should match the pattern", () => {
            [
                { name: "in the default graph", from: "", vars: ["s", "o"], rows: ["s=a o=b"] },
                {
                    name: "in the merge of the FROM graphs, each triple once",
                    from: "FROM <http://example/g1> FROM <http://example/g2>",
                    vars: ["o"],
                    rows: ["o=c", "o=d", "o=e"],
                },
                {
                    name: "in a FROM graph given twice once",
                    from: "FROM <http://example/g1> FROM <http://example/g1>",
                    vars: ["o"],
                    rows: ["o=c", "o=d"],
                },
                {
                    name: "in each FROM NAMED graph and bind the graph variable to it",
                    from: G1 + " " + G2,
                    graph: variable("g"),
                    vars: ["o", "g"],
                    rows: ["o=c g=g1", "o=d g=g1", "o=d g=g2", "o=e g=g2"],
                },
                {
                    name: "in a FROM NAMED graph given twice once",
                    from: G1 + " " + G1,
                    graph: variable("g"),
                    vars: ["o", "g"],
                    rows: ["o=c g=g1", "o=d g=g1"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * " + testCase.from + " {}");
                    const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"), testCase.graph);

                    const solutions = await executeBGPDatasetsPromise(engine, bgp, input);
                    const rows = await solutionRows(engine, solutions, testCase.vars);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should match the pattern in the union default graph, each triple once", async () => {
            const engine = await engineWith(DATA, { unionDefaultGraph: true });
            const input = await patternInput(engine, "SELECT * {}");
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"));

            const solutions = await executeBGPDatasetsPromise(engine, bgp, input);
            const rows = await solutionRows(engine, solutions, ["o"]);
            const sorted = [...rows].sort();

            expect(sorted).toEqual(["o=b", "o=c", "o=d", "o=e"]);
        });

        // the shortcut gives the solutions of one range query per graph (see above)
        it("... should match the union default graph with one range query, the graph unbound", async () => {
            const engine = await engineWith(DATA, { unionDefaultGraph: true });
            const input = await patternInput(engine, "SELECT * {}");
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"));
            spyOn(engine, "rangeQuery").and.callThrough();

            await executeBGPDatasetsPromise(engine, bgp, input);

            expect(engine.rangeQuery).toHaveBeenCalledOnceWith(
                { ...bgp, graph: variable("_") },
                input.env,
                jasmine.any(Function),
            );
        });

        // from: the FROM clauses of the dataset
        describe("... should match the pattern in a graph IRI", () => {
            [
                { name: "for a query without a dataset, whose named graphs are those of the store", from: "" },
                { name: "for a graph among the FROM NAMED graphs", from: G1 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * " + testCase.from + " {}");
                    const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"), iri(NS.ex + "g1"));

                    const solutions = await executeBGPDatasetsPromise(engine, bgp, input);
                    const rows = await solutionRows(engine, solutions, ["o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(["o=c", "o=d"]);
                });
            });
        });

        describe("... should give no solutions", () => {
            [
                {
                    name: "in the default graph for a term it can't normalize",
                    from: "",
                    bgp: quad(variable("s"), unknownTerm(), variable("o")),
                },
                {
                    name: "for a graph variable and FROM alone, which gives no named graphs",
                    from: "FROM <http://example/g1>",
                    bgp: quad(variable("s"), iri(NS.ex + "p"), variable("o"), variable("g")),
                },
                {
                    name: "for a graph IRI outside the FROM NAMED graphs",
                    from: G2,
                    bgp: quad(variable("s"), iri(NS.ex + "p"), variable("o"), iri(NS.ex + "g1")),
                },
                // no query reaches these: the parser gives no term that the engine can't normalize
                {
                    name: "under a graph variable for a term it can't normalize",
                    from: G1 + " " + G2,
                    bgp: quad(variable("s"), unknownTerm(), variable("o"), variable("g")),
                },
                {
                    name: "under a graph IRI for a term it can't normalize",
                    from: G1 + " " + G2,
                    bgp: quad(variable("s"), unknownTerm(), variable("o"), iri(NS.ex + "g1")),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * " + testCase.from + " {}");

                    const solutions = await executeBGPDatasetsPromise(engine, testCase.bgp, input);

                    expect(solutions).toEqual([]);
                });
            });
        });

        // from: the FROM clauses of the dataset; graph: the graph of the pattern
        describe("... should leave the graph of the pattern unchanged", () => {
            [
                { name: "for the default graph", from: "FROM <http://example/g1>", graph: null },
                { name: "for a graph variable", from: G1 + " " + G2, graph: variable("g") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * " + testCase.from + " {}");
                    const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"), testCase.graph);

                    await executeBGPDatasetsPromise(engine, bgp, input);

                    expect(bgp.graph).toEqual(testCase.graph);
                });
            });
        });

        describe("via a query", () => {
            // the named graphs of a query without a dataset are all graphs of the store; rows: sorted
            describe("... should match a triple pattern in GRAPH only in a named graph of the dataset", () => {
                [
                    {
                        name: "for a graph variable without a dataset, in every graph of the store",
                        query: "SELECT ?g ?o { GRAPH ?g { :a :p ?o } }",
                        variables: ["g", "o"],
                        rows: ["g=g1 o=c", "g=g1 o=d", "g=g2 o=d", "g=g2 o=e"],
                    },
                    {
                        name: "for a graph IRI and FROM only, which gives no named graphs",
                        query: "SELECT ?o FROM :g2 { GRAPH :g1 { :a :p ?o } }",
                        variables: ["o"],
                        rows: [],
                    },
                    {
                        name: "for the IRI of the store's default graph, which is no named graph",
                        query: "SELECT ?o { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { :a :p ?o } }",
                        variables: ["o"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(DATA);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#executeEmptyJoinBGP()", () => {
        it("... should match the pattern in the dataset", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * FROM <http://example/g1> {}");
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"));

            const solutions = await executeEmptyJoinBGPPromise(engine, bgp, input);
            const rows = await solutionRows(engine, solutions, ["o"]);
            const sorted = [...rows].sort();

            expect(sorted).toEqual(["o=c", "o=d"]);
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
            const bgp = quad(blank("x", 1), iri(NS.ex + "p"), variable("o"));

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["o"]);
        });

        it("... should store the variables in the pattern", () => {
            const bgp = quad(variable("s"), iri(NS.ex + "p"), variable("o"));

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(bgp.variables).toBe(variables);
        });

        it("... should give the variables stored in the pattern", () => {
            const bgp = { ...quad(variable("s"), iri(NS.ex + "p"), variable("o")), variables: ["stored"] };

            const variables = QueryPlan.variablesInBGP(bgp);

            expect(variables).toEqual(["stored"]);
        });
    });
});
