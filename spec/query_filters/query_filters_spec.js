const { QueryFilters } = require("../../src/query_filters/query_filters");
const { solutionKey } = require("../../src/terms");

const {
    createEngine,
    engineWith,
    expression,
    patternInput,
    queryEnv,
    queryRows,
    withPrefixes,
} = require("../helpers/engine_helper");
const { mixinSetup } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { blank, errorTerm, iri, literal, NS, variable } = require("../helpers/term_helper");

// the mixin modules query_filters_*.js that query_filters.js copies onto QueryFilters, with their checks and the
// functions query_filters.js defines itself (core); query_filters_base.js holds the object itself and the helpers
// they share
const mixins = mixinSetup(QueryFilters, "QueryFilters", "query_filters.js", ["query_filters_base.js"]);

// three solutions of ?s :p ?o, as terms: :a with 1, :b with 2, :c with an IRI (an expression on it gives an error)
const SOLUTION_A = { s: iri(NS.ex + "a"), o: literal("1", NS.xsd + "integer") };
const SOLUTION_B = { s: iri(NS.ex + "b"), o: literal("2", NS.xsd + "integer") };
const SOLUTION_C = { s: iri(NS.ex + "c"), o: iri(NS.ex + "u") };

// the callback methods as promises; collect's callback takes no error argument
const checkFiltersPromise = (engine, input, pattern, bindings, nullifyErrors) =>
    new Promise((resolve, reject) => {
        QueryFilters.checkFilters(
            pattern,
            bindings,
            nullifyErrors,
            input.dataset,
            input.env,
            engine,
            settle(resolve, reject),
        );
    });
const collectPromise = (engine, filterExpr, bindings) =>
    new Promise((resolve) => {
        QueryFilters.collect(filterExpr, bindings, null, queryEnv(), engine, resolve);
    });
const preprocessExistentialFiltersPromise = (engine, input, filters, bindings) =>
    new Promise((resolve, reject) => {
        QueryFilters.preprocessExistentialFilters(
            filters,
            bindings,
            engine,
            input.dataset,
            input.env,
            settle(resolve, reject),
        );
    });
const executeSelectUnitPromise = (engine, input, pattern) =>
    new Promise((resolve, reject) => {
        engine.executeSelectUnit([{ kind: "*" }], input.dataset, pattern, input.env, settle(resolve, reject));
    });
const runPromise = (engine, filterExpr, bindings, nullifyFilters) =>
    new Promise((resolve, reject) => {
        QueryFilters.run(filterExpr, bindings, nullifyFilters, null, queryEnv(), engine, settle(resolve, reject));
    });
const runFilterEachPromise = (engine, filterExpr, scopes, input) =>
    new Promise((resolve, reject) => {
        QueryFilters.runFilterEach(filterExpr, scopes, engine, input.dataset, input.env, settle(resolve, reject));
    });

describe("QueryFilters", () => {
    // custom functions get QueryFilters as their first argument, so all its names are public: each mixin spec lists
    // its own, and the mixin modules check below makes sure they are all on QueryFilters
    it("... should provide its functions", () => {
        const names = [...mixins.core].sort();

        expect(names).toEqual([
            "checkFilters",
            "collect",
            "preprocessExistentialFilters",
            "run",
            "runExpression",
            "runFilter",
            "runFilterEach",
        ]);
    });

    describe("mixin modules", () => {
        it("... should define each function name in one module only", () => {
            expect(mixins.core.length).toBeGreaterThan(0);
            expect(mixins.modules.length).toBeGreaterThan(0);
            expect(mixins.duplicates).toEqual([]);
        });

        it("... should assign no function to QueryFilters directly", () => {
            expect(mixins.assigned).toEqual([]);
        });

        it("... should put every module function on QueryFilters unchanged", () => {
            expect(mixins.missing).toEqual([]);
        });
    });

    describe("#checkFilters()", () => {
        // pattern: the pattern checked, from the rewritten query (an array of patterns has Array.prototype.filter)
        describe("... should return the solutions unchanged", () => {
            [
                {
                    name: "for a pattern without filters",
                    query: "SELECT * { ?s <http://example/p> ?o }",
                    pattern: (input) => input.pattern,
                },
                {
                    name: "for an array of patterns",
                    query: "SELECT * { ?s <http://example/p> ?o FILTER(?o > 1) }",
                    pattern: (input) => [input.pattern],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const input = await patternInput(engine, testCase.query);
                    const solutions = [SOLUTION_A, SOLUTION_B];

                    const result = await checkFiltersPromise(engine, input, testCase.pattern(input), solutions, false);

                    expect(result).toBe(solutions);
                });
            });
        });

        it("... should keep the solutions that every filter accepts", async () => {
            const engine = await createEngine();
            const input = await patternInput(engine, "SELECT * { ?s ?p ?o FILTER(?o > 1) FILTER(?o < 3) }");
            const solutions = [SOLUTION_A, SOLUTION_B, { s: iri(NS.ex + "c"), o: literal("3", NS.xsd + "integer") }];

            const result = await checkFiltersPromise(engine, input, input.pattern, solutions, false);

            expect(result).toEqual([SOLUTION_B]);
        });

        it("... should append the rejected solutions, marked, when it nullifies them", async () => {
            const engine = await createEngine();
            const input = await patternInput(engine, "SELECT * { ?s ?p ?o FILTER(?o > 1) }");

            const result = await checkFiltersPromise(engine, input, input.pattern, [SOLUTION_A, SOLUTION_B], true);

            expect(result).toEqual([SOLUTION_B, { __nullify__: true, bindings: SOLUTION_A }]);
        });

        it("... should filter with EXISTS", async () => {
            const engine = await engineWith(":a :q 1");
            const input = await patternInput(
                engine,
                "SELECT * { ?s ?p ?o FILTER EXISTS { ?s <http://example/q> ?o } }",
            );

            const result = await checkFiltersPromise(engine, input, input.pattern, [SOLUTION_A, SOLUTION_B], false);

            expect(result).toEqual([SOLUTION_A]);
        });

        // FILTER(?o > 1) drops SOLUTION_A: its EXISTS pattern is evaluated for SOLUTION_B only
        it("... should evaluate the EXISTS of a filter only for the solutions the filters before it keep", async () => {
            const engine = await engineWith(":a :q 1");
            const input = await patternInput(
                engine,
                "SELECT * { ?s ?p ?o FILTER(?o > 1) FILTER EXISTS { ?s <http://example/q> ?o } }",
            );
            const evaluate = spyOn(engine, "executeSelectUnit").and.callThrough();

            await checkFiltersPromise(engine, input, input.pattern, [SOLUTION_A, SOLUTION_B], false);

            expect(evaluate).toHaveBeenCalledOnceWith(
                jasmine.anything(),
                input.dataset,
                jasmine.anything(),
                jasmine.objectContaining({ existsBindings: SOLUTION_B }),
                jasmine.any(Function),
            );
        });
    });

    describe("#collect()", () => {
        it("... should give each solution with the value of the expression", async () => {
            const engine = await createEngine();
            const solutions = [SOLUTION_A, SOLUTION_B, SOLUTION_C];

            const result = await collectPromise(engine, expression("?o + 1"), solutions);

            expect(result).toEqual([
                { binding: SOLUTION_A, value: literal(2, NS.xsd + "integer") },
                { binding: SOLUTION_B, value: literal(3, NS.xsd + "integer") },
                { binding: SOLUTION_C, value: errorTerm() },
            ]);
        });
    });

    describe("#preprocessExistentialFilters()", () => {
        // :a has :q 1 (EXISTS holds for SOLUTION_A), :b has none
        const data = ":a :q 1";

        // the filters of a query that filters ?s :p ?o
        const filtersOf = async (engine, filter) => {
            const input = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o FILTER(" + filter + ") }");
            return { input: input, filters: input.pattern.filter };
        };

        // the results of EXISTS by solution, as runExpression reads them
        const resultsBySolution = (resultA, resultB) => ({
            [solutionKey(SOLUTION_A)]: literal(resultA, NS.xsd + "boolean"),
            [solutionKey(SOLUTION_B)]: literal(resultB, NS.xsd + "boolean"),
        });

        // the results of an EXISTS call in the env preprocessExistentialFilters calls back with
        const resultsOf = (env, call) => env.existsResults.get(call.id);

        // results: the result for SOLUTION_A and for SOLUTION_B
        describe("... should give the result of EXISTS for each solution", () => {
            [
                { name: "for EXISTS", filter: "EXISTS { ?s <http://example/q> ?o }", results: [true, false] },
                { name: "for NOT EXISTS", filter: "NOT EXISTS { ?s <http://example/q> ?o }", results: [false, true] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const { input, filters } = await filtersOf(engine, testCase.filter);

                    const result = await preprocessExistentialFiltersPromise(engine, input, filters, [
                        SOLUTION_A,
                        SOLUTION_B,
                    ]);

                    expect(resultsOf(result, filters[0].value)).toEqual(resultsBySolution(...testCase.results));
                });
            });
        });

        // filter: the expression of the FILTER; call: the EXISTS call inside the preprocessed expression
        describe("... should give the result of an EXISTS inside another expression", () => {
            [
                {
                    name: "for ||",
                    filter: "?o > 1 || EXISTS { ?s <http://example/q> ?o }",
                    call: (value) => value.operands[1],
                },
                {
                    name: "for &&",
                    filter: "?o > 0 && EXISTS { ?s <http://example/q> ?o }",
                    call: (value) => value.operands[1],
                },
                {
                    name: "for the first operand of a comparison",
                    filter: "EXISTS { ?s <http://example/q> ?o } = true",
                    call: (value) => value.op1,
                },
                {
                    name: "for the second operand of a comparison",
                    filter: "true = EXISTS { ?s <http://example/q> ?o }",
                    call: (value) => value.op2,
                },
                {
                    name: "for an argument of a function call",
                    filter: "<http://www.w3.org/2001/XMLSchema#boolean>(EXISTS { ?s <http://example/q> ?o })",
                    call: (value) => value.args[0],
                },
                {
                    name: "for an EXISTS inside ||, inside &&",
                    filter: "?o > 0 && (?o > 1 || EXISTS { ?s <http://example/q> ?o })",
                    call: (value) => value.operands[1].operands[1],
                },
                {
                    name: "for a negation",
                    filter: "!EXISTS { ?s <http://example/q> ?o }",
                    call: (value) => value.expression,
                },
                {
                    name: "for an argument of a built-in call",
                    filter: "sameTerm(EXISTS { ?s <http://example/q> ?o }, true)",
                    call: (value) => value.args[0],
                },
                {
                    name: "for the text of a regex",
                    filter: 'regex(STR(EXISTS { ?s <http://example/q> ?o }), "true")',
                    call: (value) => value.text.args[0],
                },
                {
                    name: "for the first operand of a sum",
                    filter: "EXISTS { ?s <http://example/q> ?o } + 1 = 1",
                    call: (value) => value.op1.summand,
                },
                {
                    name: "for a later operand of a sum",
                    filter: "1 + EXISTS { ?s <http://example/q> ?o } = 1",
                    call: (value) => value.op1.summands[0].expression,
                },
                {
                    name: "for the first operand of a product",
                    filter: "EXISTS { ?s <http://example/q> ?o } * 1 = 1",
                    call: (value) => value.op1.factor,
                },
                {
                    name: "for a later operand of a product",
                    filter: "1 * EXISTS { ?s <http://example/q> ?o } = 1",
                    call: (value) => value.op1.factors[0].expression,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const { input, filters } = await filtersOf(engine, testCase.filter);

                    const result = await preprocessExistentialFiltersPromise(engine, input, filters, [
                        SOLUTION_A,
                        SOLUTION_B,
                    ]);
                    const exists = testCase.call(filters[0].value);

                    expect(resultsOf(result, exists)).toEqual(resultsBySolution(true, false));
                });
            });
        });

        it("... should keep the results of each call apart, in a Map of its own", async () => {
            const engine = await engineWith(data);
            const { input, filters } = await filtersOf(
                engine,
                "EXISTS { ?s <http://example/q> ?o } && NOT EXISTS { ?s <http://example/q> ?o }",
            );

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, [SOLUTION_A, SOLUTION_B]);

            expect(resultsOf(result, filters[0].value.operands[0])).toEqual(resultsBySolution(true, false));
            expect(resultsOf(result, filters[0].value.operands[1])).toEqual(resultsBySolution(false, true));
            expect(result.existsResults).not.toBe(input.env.existsResults);
        });

        // a fresh Map for each call, as inside an EXISTS pattern one solution gets other results per outer solution
        it("... should not fill the Map of the env it gets", async () => {
            const engine = await engineWith(data);
            const { input, filters } = await filtersOf(engine, "EXISTS { ?s <http://example/q> ?o }");
            const outer = new Map();
            input.env.existsResults = outer;

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, [SOLUTION_A]);

            expect(result.existsResults).not.toBe(outer);
            expect(outer.size).toBe(0);
        });

        describe("... should give the env as it is for an expression without EXISTS", () => {
            [
                { name: "for a variable", filter: "?o" },
                { name: "for a function call without arguments", filter: "<http://example/f>" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const { input, filters } = await filtersOf(engine, testCase.filter);

                    const result = await preprocessExistentialFiltersPromise(engine, input, filters, [SOLUTION_A]);

                    expect(result).toBe(input.env);
                });
            });
        });

        // the inner EXISTS of a nested one only sees the graph through the solution
        it("... should evaluate a nested EXISTS inside GRAPH in the graph of each solution", async () => {
            const engine = await engineWith("GRAPH :g1 { :a :q 1 } GRAPH :g2 { :a :q 1 . :b :q 2 }");
            const input = await patternInput(
                engine,
                "SELECT * FROM NAMED <http://example/g1> FROM NAMED <http://example/g2> " +
                    "{ GRAPH ?g { ?s <http://example/p> ?o FILTER EXISTS { ?s <http://example/q> ?o " +
                    "FILTER EXISTS { <http://example/b> <http://example/q> ?y } } } }",
            );
            // the rewritten GRAPH binds its graph to an internal variable
            const graphVariable = input.pattern.internal.value;
            const inGraph1 = { ...SOLUTION_A, [graphVariable]: iri(NS.ex + "g1") };
            const inGraph2 = { ...SOLUTION_A, [graphVariable]: iri(NS.ex + "g2") };

            const filters = input.pattern.value.filter;

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, [inGraph1, inGraph2]);

            expect(resultsOf(result, filters[0].value)).toEqual({
                [solutionKey(inGraph1)]: literal(false, NS.xsd + "boolean"),
                [solutionKey(inGraph2)]: literal(true, NS.xsd + "boolean"),
            });
        });

        it("... should match a blank node of the store by its OID", async () => {
            const engine = await engineWith("_:x :p 1 . _:x :q 1");
            const input = await patternInput(
                engine,
                "SELECT * { ?s <http://example/p> ?o FILTER EXISTS { ?s <http://example/q> ?o } }",
            );
            // the solutions of ?s :p ?o, with OIDs as the engine passes them on
            const solutions = await executeSelectUnitPromise(engine, input, input.pattern.value);

            const filters = input.pattern.filter;

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, solutions);

            expect(Object.values(resultsOf(result, filters[0].value))).toEqual([literal(true, NS.xsd + "boolean")]);
        });

        // a blank node bound as a term, e.g. one from BNODE(), has no OID
        it("... should match no quad with a blank node that has no OID", async () => {
            const engine = await engineWith("_:x :p 1 . _:x :q 1");
            const { input, filters } = await filtersOf(engine, "EXISTS { ?s <http://example/q> ?o }");
            const solution = { s: blank("_:x"), o: literal("1", NS.xsd + "integer") };

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, [solution]);

            expect(resultsOf(result, filters[0].value)).toEqual({
                [solutionKey(solution)]: literal(false, NS.xsd + "boolean"),
            });
        });

        it("... should give no results without solutions", async () => {
            const engine = await engineWith(data);
            const { input, filters } = await filtersOf(engine, "EXISTS { ?s <http://example/q> ?o }");

            const result = await preprocessExistentialFiltersPromise(engine, input, filters, []);

            expect(resultsOf(result, filters[0].value)).toEqual({});
        });

        it("... should pass on an error of the EXISTS pattern's evaluation", async () => {
            const engine = await createEngine();
            const { input, filters } = await filtersOf(engine, "EXISTS { ?s <http://example/q> ?o }");
            spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
                callback(new Error("evaluation failed"));
            });

            const err = await rejection(preprocessExistentialFiltersPromise(engine, input, filters, [SOLUTION_A]));

            expect(err && err.message).toBe("evaluation failed");
        });

        describe("via a query", () => {
            // a path sequence inside EXISTS has internal variables of its own
            describe("... should keep the internal path variables inside EXISTS apart from the outer ones (PathsInExists)", () => {
                [
                    {
                        name: "for a path between constants",
                        query: "SELECT ?a { ?a :p/:q ?b FILTER EXISTS { :c :r/:s :d } }",
                        variables: ["a"],
                        rows: ["a=a"],
                    },
                    {
                        name: "for a path between variables",
                        query: "SELECT ?a ?c { ?a :p/:q ?b FILTER EXISTS { ?c :r/:s ?d } }",
                        variables: ["a", "c"],
                        rows: ["a=a c=-"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :m . :m :q :b . :c :r :n . :n :s :d");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            describe("... should evaluate EXISTS in a filter of book prices", () => {
                const prefixed = withPrefixes("dc11", "ns");
                const books = `
                    :book1 dc11:title "SPARQL Tutorial" ; ns:price 42 ; ns:discount 0.2 ; ns:relatedTo :book2 .
                    :book2 dc11:title "The Semantic Web" ; ns:price 23 ; ns:discount 0.25 .
                `;

                [
                    {
                        name: "for FILTER EXISTS (FILTER EXISTS)",
                        query: `SELECT ?title {
                            ?x ns:discount ?discount ; dc11:title ?title
                            FILTER EXISTS { ?x ns:price ?p FILTER(?p = 23) }
                        }`,
                        variables: ["title"],
                        rows: ["title=The Semantic Web"],
                    },
                    {
                        name: "for EXISTS in a disjunction (FILTER EXISTS composition)",
                        query: "SELECT ?x { ?x ns:price ?p FILTER(?p = 23 || EXISTS { ?x ns:price 42 }) } ORDER BY ?x",
                        variables: ["x"],
                        rows: ["x=book1", "x=book2"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await prefixed.engineWith(books);

                        const rows = await prefixed.queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // :x :q :y and :y :q :x bind the same values to ?a and ?b, swapped
            describe("... should keep the EXISTS results of solutions with swapped values apart", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?a ?b { ?a :q ?b FILTER EXISTS { ?a :p ?b } }",
                        rows: ["a=x b=y"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?a ?b { ?a :q ?b FILTER NOT EXISTS { ?a :p ?b } }",
                        rows: ["a=y b=x"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":x :p :y . :x :q :y . :y :q :x");

                        const rows = await queryRows(engine, testCase.query, ["a", "b"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // :a reaches :x, which has :q
            describe("... should evaluate an OPTIONAL inside EXISTS", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { ?o :q ?z OPTIONAL { ?z :r ?v } } }",
                        rows: ["s=a"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s { ?s :p ?o FILTER NOT EXISTS { ?o :q ?z OPTIONAL { ?z :r ?v } } }",
                        rows: ["s=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :x . :b :p :y . :x :q :z . :z :r :w");

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should apply a NOT EXISTS before a UNION to the solutions of the group", async () => {
                const engine = await engineWith(`
                    :a :b :b1 ; :c :c1 .
                    :a2 :b :b2 .
                    :a3 :d :d1 .
                    :a4 :d :d3 ; :b :b ; :c :c1
                `);

                const rows = await queryRows(
                    engine,
                    "SELECT ?s { FILTER NOT EXISTS { ?s :c ?c } { ?s :b ?a } UNION { ?s :d ?a } } ORDER BY ?s",
                    ["s"],
                );

                expect(rows).toEqual(["s=a2", "s=a3"]);
            });

            // the subquery runs once per graph, each time with the same EXISTS call
            it("... should evaluate the EXISTS of a subquery inside GRAPH ?g in each graph", async () => {
                const engine = await engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :b :p 2 }");

                const rows = await queryRows(
                    engine,
                    "SELECT ?g ?s FROM NAMED :g1 FROM NAMED :g2 " +
                        "{ GRAPH ?g { SELECT * { ?s ?p ?o FILTER EXISTS { ?s ?p ?o } } } } ORDER BY ?g",
                    ["g", "s"],
                );

                expect(rows).toEqual(["g=g1 s=a", "g=g2 s=b"]);
            });

            // :a has :q 1, :b has none
            describe("... should evaluate an EXISTS inside a negation or a built-in call (#533)", () => {
                [
                    { name: "for !EXISTS (syntax-exists-03)", filter: "!EXISTS { ?s :q ?o }", rows: ["s=b"] },
                    { name: "for sameTerm", filter: "sameTerm(EXISTS { ?s :q ?o }, true)", rows: ["s=a"] },
                    { name: "for STR", filter: 'STR(EXISTS { ?s :q ?o }) = "true"', rows: ["s=a"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2");

                        const rows = await queryRows(
                            engine,
                            "SELECT ?s { ?s :p ?o FILTER(" + testCase.filter + ") } ORDER BY ?s",
                            ["s"],
                        );

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // the outer EXISTS binds ?s, which the inner one matches; :a has :q 1, :b has none
            describe("... should give a nested EXISTS the variables of the outer solution (#584)", () => {
                [
                    { name: "for EXISTS inside EXISTS", outer: "EXISTS", inner: "EXISTS", rows: ["s=a"] },
                    { name: "for NOT EXISTS inside EXISTS", outer: "EXISTS", inner: "NOT EXISTS", rows: ["s=b"] },
                    { name: "for EXISTS inside NOT EXISTS", outer: "NOT EXISTS", inner: "EXISTS", rows: ["s=b"] },
                    {
                        name: "for NOT EXISTS inside NOT EXISTS",
                        outer: "NOT EXISTS",
                        inner: "NOT EXISTS",
                        rows: ["s=a"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 ; :q 1 . :b :p 2");

                        const rows = await queryRows(
                            engine,
                            `SELECT ?s { ?s :p ?o FILTER ${testCase.outer} { ?s :p ?y FILTER ${testCase.inner} ` +
                                "{ ?s :q ?x } } } ORDER BY ?s",
                            ["s"],
                        );

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // ?o is bound by the outer solution only; :a has "x1", :b has "y"
            describe("... should give the filters inside EXISTS the variables of the outer solution", () => {
                [
                    {
                        name: "for a filter of a nested EXISTS (#584)",
                        filter: "EXISTS { ?s :q ?y FILTER EXISTS { ?z :q ?x FILTER(?o = 'x1') } }",
                    },
                    { name: "for regex", filter: "EXISTS { ?s :q ?x FILTER regex(?o, '^x') }" },
                    { name: "for a custom function", filter: "EXISTS { ?s :q ?x FILTER custom:startsWithX(?o) }" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p "x1" ; :q 1 . :b :p "y" ; :q 2');
                        engine.setCustomFunctions({
                            startsWithX: (queryFilters, args) => queryFilters.ebvBoolean(args[0].value.startsWith("x")),
                        });

                        const rows = await queryRows(
                            engine,
                            `SELECT ?s { ?s :p ?o FILTER ${testCase.filter} } ORDER BY ?s`,
                            ["s"],
                        );

                        expect(rows).toEqual(["s=a"]);
                    });
                });
            });

            // the issues of the SPARQL EXISTS report (https://w3c.github.io/sparql-exists/docs/sparql-exists.html),
            // SPARQL 1.1 leaves them undefined or gives the results the report criticises (issue 4: a bug): rdfstore-js
            // gives those of its proposal (for issue 4 also those of the SPARQL 1.2 draft). data: the triples inserted
            // before the query; rows: the expected results
            describe("... should evaluate the examples of the SPARQL EXISTS report", () => {
                [
                    {
                        name: "for a subquery alone (issue 1)",
                        data: ":b :q :c",
                        query: "SELECT ?y { BIND(:b AS ?y) FILTER EXISTS { SELECT ?y { ?y :q :c } } }",
                        variables: ["y"],
                        rows: ["y=b"],
                    },
                    {
                        name: "for a VALUES alone (issue 1)",
                        data: ":b :q :c",
                        query: "SELECT ?y { VALUES ?y { 123 456 } FILTER EXISTS { VALUES ?y { 123 } } }",
                        variables: ["y"],
                        rows: ["y=123^^integer"],
                    },
                    {
                        name: "for a BIND and a subquery of an outer variable (issue 2)",
                        data: ":b :p :c",
                        query: "SELECT ?x { VALUES ?x { :a } FILTER EXISTS { BIND(:e AS ?z) { SELECT ?x { :b :p :c } } } }",
                        variables: ["x"],
                        rows: ["x=a"],
                    },
                    {
                        name: "for a blank node of the outer solution (issue 3)",
                        data: "_:c :p :d . :e :q :b",
                        query: "SELECT ?x { ?x :p :d FILTER EXISTS { ?x :q :b } }",
                        variables: ["x"],
                        rows: [],
                    },
                    {
                        name: "for a MINUS (issue 4)",
                        data: ":d :p :c",
                        query: "SELECT ?x { ?x :p :c FILTER EXISTS { ?x :p :c MINUS { ?x :p :c } } }",
                        variables: ["x"],
                        rows: [],
                    },
                    {
                        name: "for a variable a subquery doesn't project (issue 5)",
                        data: ":e :p :c",
                        query: "SELECT ?x { BIND(:d AS ?x) FILTER EXISTS { BIND(:e AS ?z) { SELECT ?y { ?x :p :c } } } }",
                        variables: ["x"],
                        rows: ["x=d"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#run()", () => {
        // ?o > 1 is false for SOLUTION_A, true for SOLUTION_B and an error for an IRI
        const solutions = [SOLUTION_A, SOLUTION_B, SOLUTION_C];

        it("... should keep only the solutions the expression accepts", async () => {
            const engine = await createEngine();

            const result = await runPromise(engine, expression("?o > 1"), solutions, false);

            expect(result).toEqual([SOLUTION_B]);
        });

        it("... should keep the other solutions marked when it nullifies them", async () => {
            const engine = await createEngine();

            const result = await runPromise(engine, expression("?o > 1"), solutions, true);

            expect(result).toEqual([
                { __nullify__: true, bindings: SOLUTION_A },
                SOLUTION_B,
                { __nullify__: true, bindings: SOLUTION_C },
            ]);
        });
    });

    describe("#runExpression()", () => {
        // the expressions read ?x, bound to 2
        const bindings = { x: literal("2", NS.xsd + "integer") };

        // expected: the value of the expression
        describe("... should give the value of each kind of expression", () => {
            [
                { name: "for a comparison", text: "?x > 1", expected: literal(true, NS.xsd + "boolean") },
                { name: "for ||", text: "?x > 3 || ?x > 1", expected: literal(true, NS.xsd + "boolean") },
                { name: "for &&", text: "?x > 1 && ?x > 3", expected: literal(false, NS.xsd + "boolean") },
                { name: "for a sum", text: "?x + 1", expected: literal(3, NS.xsd + "integer") },
                { name: "for a built-in call", text: "STR(?x)", expected: literal("2") },
                { name: "for a product", text: "?x * 2", expected: literal(4, NS.xsd + "integer") },
                { name: "for a unary expression", text: "-?x", expected: literal(-2, NS.xsd + "integer") },
                { name: "for an IRI", text: "<http://example/c>", expected: iri(NS.ex + "c") },
                { name: "for REGEX", text: 'REGEX(STR(?x), "2")', expected: literal(true, NS.xsd + "boolean") },
                { name: "for a variable", text: "?x", expected: literal("2", NS.xsd + "integer") },
                {
                    name: "for a simple literal, as parsed",
                    text: '"x"',
                    expected: { token: "literal", value: "x", lang: null, type: null },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const filterExpr = expression(testCase.text);

                    const result = QueryFilters.runExpression(filterExpr, bindings, null, null, queryEnv());

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        it("... should give the value of a custom function", async () => {
            const engine = await createEngine();
            engine.setCustomFunctions({ twice: (filters, args) => literal(args[0].value * 2, NS.xsd + "integer") });
            const filterExpr = expression("custom:twice(?x)");

            const result = QueryFilters.runExpression(filterExpr, bindings, engine, null, queryEnv());

            expect(result).toEqual(literal(4, NS.xsd + "integer"));
        });

        // preprocessExistentialFilters keeps the results by the call's id and the solution
        describe("... should give the result computed for the solution", () => {
            [
                { name: "for EXISTS", text: "EXISTS { ?x ?p ?o }" },
                { name: "for NOT EXISTS", text: "NOT EXISTS { ?x ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const input = await patternInput(engine, "SELECT * { ?x ?p ?o FILTER(" + testCase.text + ") }");
                    const call = input.pattern.filter[0].value;
                    const env = { existsResults: new Map([[call.id, { [solutionKey(bindings)]: literal("r") }]]) };

                    const result = QueryFilters.runExpression(call, bindings, engine, null, env);

                    expect(result).toEqual(literal("r"));
                });
            });
        });

        // a stage that evaluates an expression without preprocessExistentialFilters gets an error, not unbound
        describe("... should throw for an EXISTS without a result", () => {
            [
                { name: "for an env without results", env: () => queryEnv() },
                {
                    name: "for a solution without a result",
                    env: (call) => ({ existsResults: new Map([[call.id, {}]]) }),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const input = await patternInput(engine, "SELECT * { ?x ?p ?o FILTER EXISTS { ?x ?p ?o } }");
                    const call = input.pattern.filter[0].value;

                    const evaluate = () => QueryFilters.runExpression(call, bindings, engine, null, testCase.env(call));

                    expect(evaluate).toThrowError("EXISTS not evaluated for this solution");
                });
            });
        });

        // the parser gives neither; the arguments of BOUND are variables without an expression type
        describe("... should throw", () => {
            [
                {
                    name: "for an unknown kind of expression",
                    filterExpr: { expressionType: "unknown" },
                    message: "Unknown filter expression type",
                },
                {
                    name: "for an object without an expression type",
                    filterExpr: variable("x"),
                    message: "Cannot find bound expressions in a no expression token",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const call = () =>
                        QueryFilters.runExpression(testCase.filterExpr, bindings, null, null, queryEnv());

                    expect(call).toThrowError(testCase.message);
                });
            });
        });
    });

    describe("#runFilter()", () => {
        it("... should give the value of the expression", () => {
            const result = QueryFilters.runFilter(
                expression("?x + 1"),
                { x: literal("2", NS.xsd + "integer") },
                null,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal(3, NS.xsd + "integer"));
        });

        it("... should give an error for an expression that throws", async () => {
            const engine = await createEngine();
            engine.setCustomFunctions({
                fail: () => {
                    throw new Error("custom function failed");
                },
            });

            const result = QueryFilters.runFilter(expression("custom:fail(1)"), {}, engine, null, queryEnv());

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#runFilterEach()", () => {
        // the EXISTS of a query that filters ?s :p ?o, with its dataset and env
        const existsInput = async (engine, exists) => {
            const input = await patternInput(engine, "SELECT * { ?s <http://example/p> ?o FILTER(" + exists + ") }");
            return { input: input, expression: input.pattern.filter[0].value };
        };

        it("... should give the value of the expression on each scope, an error included", async () => {
            const engine = await createEngine();
            const input = { dataset: null, env: queryEnv() };

            const result = await runFilterEachPromise(engine, expression("?o + 1"), [SOLUTION_A, SOLUTION_C], input);

            expect(result).toEqual([literal(2, NS.xsd + "integer"), errorTerm()]);
        });

        // :a has :q 1 (EXISTS holds for SOLUTION_A), :b has none
        it("... should evaluate an EXISTS for each scope", async () => {
            const engine = await engineWith(":a :q 1");
            const { input, expression: exists } = await existsInput(engine, "EXISTS { ?s <http://example/q> ?o }");

            const result = await runFilterEachPromise(engine, exists, [SOLUTION_A, SOLUTION_B], input);

            expect(result).toEqual([literal(true, NS.xsd + "boolean"), literal(false, NS.xsd + "boolean")]);
        });

        it("... should pass on an error of an EXISTS evaluation", async () => {
            const engine = await createEngine();
            const { input, expression: exists } = await existsInput(engine, "EXISTS { ?s <http://example/q> ?o }");
            spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
                callback(new Error("evaluation failed"));
            });

            const err = await rejection(runFilterEachPromise(engine, exists, [SOLUTION_A], input));

            expect(err && err.message).toBe("evaluation failed");
        });
    });
});
