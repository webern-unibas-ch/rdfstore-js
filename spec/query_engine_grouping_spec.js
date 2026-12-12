const QueryEngineAggregates = require("../src/query_engine_aggregates");
const QueryEngineGrouping = require("../src/query_engine_grouping");
const { createEngine, engineWith, queryEnv, queryRows, selectUnit } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");
const { iri, literal, NS } = require("./helpers/term_helper");

// the conditions of `GROUP BY <group>`
const groupOf = (group) => selectUnit("SELECT * {} GROUP BY " + group).group;

// the plan of a grouped SELECT, as the engine makes it before grouping
const planOf = (query) => {
    const unit = selectUnit(query);
    return QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);
};

// the callback method as a promise; its callback takes no error argument
const groupSolutionPromise = (engine, bindings, group) =>
    new Promise((resolve) => {
        engine.groupSolution(bindings, group, null, queryEnv(), resolve);
    });

describe("QueryEngineGrouping", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryEngineGrouping).sort();

        expect(names).toEqual(["checkGroupSemantics", "groupScope", "groupSolution"]);
    });

    describe("#checkGroupSemantics()", () => {
        // query: a SELECT with GROUP BY, or with aggregates only, which the engine groups as the single group
        describe("... should accept a projection", () => {
            [
                { name: "for a grouped variable", query: "SELECT ?c {} GROUP BY ?c" },
                { name: "for the alias of a grouped expression", query: "SELECT ?k {} GROUP BY (STR(?s) AS ?k)" },
                { name: "for an alias of a grouped variable", query: "SELECT (?c AS ?x) {} GROUP BY ?c" },
                { name: "for an aggregate", query: "SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c" },
                { name: "for an aggregate without GROUP BY", query: "SELECT (COUNT(?s) AS ?n) {}" },
                // an expression is checked by the plan of the groups (see planGroups)
                { name: "for an expression", query: "SELECT (STR(?s) AS ?x) {} GROUP BY ?c" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = QueryEngineGrouping.checkGroupSemantics(
                        unit.group ?? "singleGroup",
                        unit.projection,
                    );

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject a projection", () => {
            [
                { name: "for all variables (SELECT *)", query: "SELECT * {} GROUP BY ?c" },
                { name: "for a variable that is not grouped", query: "SELECT ?s {} GROUP BY ?c" },
                { name: "for an alias of a variable that is not grouped", query: "SELECT (?s AS ?x) {} GROUP BY ?c" },
                { name: "for a variable without GROUP BY", query: "SELECT ?s (COUNT(?s) AS ?n) {}" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = QueryEngineGrouping.checkGroupSemantics(
                        unit.group ?? "singleGroup",
                        unit.projection,
                    );

                    expect(result).toBe(false);
                });
            });
        });

        describe("via a query", () => {
            it("... should reject a projected variable that is neither grouped nor aggregated (AggregateWithUngroupedVariable)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2");

                // ?s is neither grouped nor aggregated, so the query is invalid
                const err = await rejection(queryRows(engine, "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . }", []));

                expect(err && err.message).toBe("Incompatible Group and Projection variables");
            });

            describe("... should reject a projection that can't be grouped (GroupByInvalidQueries)", () => {
                [
                    // SELECT * can't be grouped
                    { name: "for SELECT *", query: "SELECT * { ?s a ?class } GROUP BY ?class" },
                    // an aggregate in ORDER BY groups the solutions, so ?class must be grouped
                    {
                        name: "for an aggregate in ORDER BY without GROUP BY",
                        query: "SELECT ?class { ?s a ?class } ORDER BY DESC(COUNT(?s))",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                        const err = await rejection(queryRows(engine, testCase.query, []));

                        expect(err && err.message).toBe("Incompatible Group and Projection variables");
                    });
                });
            });
        });
    });

    describe("#groupScope()", () => {
        // a group of two solutions of the class :c
        const twoSolutions = () => [
            { c: iri(NS.ex + "c"), s: iri(NS.ex + "s1"), v: literal("a") },
            { c: iri(NS.ex + "c"), s: iri(NS.ex + "s2"), v: literal("b") },
        ];

        it("... should bind the group variables to their values in the group's first solution", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c");
            const group = twoSolutions();

            const scope = engine.groupScope(plan, group, null, queryEnv());

            expect(scope.c).toBe(group[0].c);
        });

        it("... should bind the group variables to null for an empty group", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, [], null, queryEnv());

            expect(scope.c).toBeNull();
        });

        it("... should compute a single aggregate over the group", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

            expect(scope.n).toEqual(literal("2", NS.xsd + "integer"));
        });

        it("... should compute the aggregates of the plan and evaluate an expression on them", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ((COUNT(?s) * 2) AS ?d) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

            expect(scope["#aggregate0"]).toEqual(literal("2", NS.xsd + "integer"));
            expect(scope.d).toEqual(literal("4", NS.xsd + "integer"));
        });

        it("... should evaluate an expression on the group variables", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (STR(?c) AS ?x) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

            expect(scope.x).toEqual(literal(NS.ex + "c"));
        });

        // SUM of a literal that is no number and the product of an IRI are errors; variable: the variable left unbound
        describe("... should leave a variable unbound whose value is an error", () => {
            [
                { name: "for a single aggregate", query: "SELECT (SUM(?v) AS ?x) {} GROUP BY ?c", variable: "x" },
                {
                    name: "for an aggregate of the plan",
                    query: "SELECT ((SUM(?v) + 1) AS ?x) {} GROUP BY ?c",
                    variable: "#aggregate0",
                },
                {
                    name: "for an expression over an aggregate that is an error",
                    query: "SELECT ((SUM(?v) + 1) AS ?x) {} GROUP BY ?c",
                    variable: "x",
                },
                { name: "for an expression", query: "SELECT ((?c * 2) AS ?x) {} GROUP BY ?c", variable: "x" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const plan = planOf(testCase.query);

                    const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

                    const variables = Object.keys(scope);

                    expect(variables).not.toContain(testCase.variable);
                });
            });
        });
    });

    describe("#groupSolution()", () => {
        it("... should return all solutions as one group for the single group of aggregates without GROUP BY", async () => {
            const engine = await createEngine();
            const bindings = [{ v: literal("a") }, { v: literal("b") }];

            const groups = await groupSolutionPromise(engine, bindings, "singleGroup");

            expect(groups.length).toBe(1);
            expect(groups[0]).toBe(bindings);
        });

        it("... should group the solutions by a variable, in the order of each group's first solution", async () => {
            const engine = await createEngine();
            const bindings = [{ v: literal("b") }, { v: literal("a") }, { v: literal("b") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?v"));

            expect(groups).toEqual([[bindings[0], bindings[2]], [bindings[1]]]);
        });

        it("... should order the groups by term ID for a variable bound to stored IDs", async () => {
            const engine = await createEngine();
            const bindings = [{ s: 5 }, { s: 3 }, { s: 5 }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?s"));

            expect(groups).toEqual([[bindings[1]], [bindings[0], bindings[2]]]);
        });

        it("... should group unbound values together, apart from the bound ones", async () => {
            const engine = await createEngine();
            const bindings = [{ v: null }, { v: literal("a") }, { v: null }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?v"));

            expect(groups).toEqual([[bindings[0], bindings[2]], [bindings[1]]]);
        });

        // first, second: two solutions whose group keys are written alike; group: the GROUP BY conditions
        describe("... should keep apart solutions whose keys could run into each other", () => {
            [
                {
                    name: "for literals with different datatypes",
                    first: { v: literal("1", NS.xsd + "integer") },
                    second: { v: literal("1") },
                    group: "?v",
                },
                {
                    name: "for literals with different languages",
                    first: { v: literal("a", null, "en") },
                    second: { v: literal("a", null, "de") },
                    group: "?v",
                },
                {
                    name: "for an IRI and a literal of the same text",
                    first: { v: iri(NS.ex + "a") },
                    second: { v: literal(NS.ex + "a") },
                    group: "?v",
                },
                {
                    name: "for a stored term ID and a literal of its text",
                    first: { v: 1 },
                    second: { v: literal("1") },
                    group: "?v",
                },
                {
                    name: "for the values of two variables",
                    first: { a: literal("a"), b: literal("bc") },
                    second: { a: literal("ab"), b: literal("c") },
                    group: "?a ?b",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const groups = await groupSolutionPromise(
                        engine,
                        [testCase.first, testCase.second],
                        groupOf(testCase.group),
                    );

                    expect(groups).toEqual([[testCase.first], [testCase.second]]);
                });
            });
        });

        it("... should bind the alias of a grouped variable to its value", async () => {
            const engine = await createEngine();
            const bindings = [{ v: literal("a") }, { v: literal("a") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("(?v AS ?k)"));

            expect(groups).toEqual([[bindings[0], bindings[1]]]);
            expect(bindings[0].k).toBe(bindings[0].v);
        });

        it("... should bind the alias of a grouped expression to its value", async () => {
            const engine = await createEngine();
            const bindings = [{ v: iri(NS.ex + "a") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("(STR(?v) AS ?k)"));

            expect(groups).toEqual([[bindings[0]]]);
            expect(bindings[0].k).toEqual(literal(NS.ex + "a"));
        });

        it("... should keep the value of a grouped expression without an alias under groupCondition<n>", async () => {
            const engine = await createEngine();
            const bindings = [{ s: literal("x"), v: literal("y", null, "en") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?s LANG(?v)"));

            expect(groups).toEqual([[bindings[0]]]);
            expect(bindings[0].groupCondition1).toEqual(literal("en"));
        });

        // LANG() of an IRI is an error
        describe("... should drop a solution whose grouped expression is an error", () => {
            [
                { name: "for an aliased expression", group: "(LANG(?v) AS ?k)" },
                { name: "for an expression without an alias", group: "LANG(?v)" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const bindings = [{ v: iri(NS.ex + "a") }, { v: literal("x", null, "en") }];

                    const groups = await groupSolutionPromise(engine, bindings, groupOf(testCase.group));

                    expect(groups).toEqual([[bindings[1]]]);
                });
            });
        });

        describe("via a query", () => {
            it("... should project a grouped variable under an alias (AliasedVar)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s1 :q 9 . :s2 :p 2");

                const rows = await queryRows(engine, "SELECT (?s AS ?t) {  ?s :p ?v . } GROUP BY ?s", ["t"]);

                expect(rows).toEqual(["t=s1", "t=s2"]);
            });

            it("... should group by a function call (GroupByFunctionCall)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 2");
                const query = "SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY STR(?v)";

                const rows = await queryRows(engine, query, ["count"]);
                const counts = [...rows].sort();

                expect(counts).toEqual(["count=1^^integer", "count=2^^integer"]);
            });

            it("... should keep a group key whose first value is an error (GroupByFunctionCallFirstSolutionError)", async () => {
                // LANG() of an IRI is an error. With this data an IRI solution comes first,
                // and it must not drop the clause from the group key
                const engine = await engineWith(
                    ':a :p :iri1 . :e :p :iri2 . :b :p "x"@en . :c :p "y"@fr . :d :p "z"@fr',
                );
                const query = "SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY LANG(?v)";

                const rows = await queryRows(engine, query, ["count"]);
                const counts = [...rows].sort();

                expect(counts).toEqual(["count=1^^integer", "count=2^^integer"]);
            });

            it("... should keep the group keys of several expressions apart (GroupByKeysDoNotCollide)", async () => {
                const engine = await engineWith(':e :q "a" . :e :r "bc" . :f :q "ab" . :f :r "c"');
                const query = "SELECT (COUNT(?s) AS ?count) {  ?s :q ?a . ?s :r ?b . } GROUP BY STR(?a) STR(?b)";

                const rows = await queryRows(engine, query, ["count"]);

                expect(rows).toEqual(["count=1^^integer", "count=1^^integer"]);
            });

            it("... should group by an aliased expression (GroupByAliasedExpression)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 2");
                const query = "SELECT ?key (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY (STR(?v) AS ?key)";

                const rows = await queryRows(engine, query, ["key", "count"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["key=1 count=1^^integer", "key=2 count=2^^integer"]);
            });

            it("... should group by a bracketed expression without an alias (GroupByBracketedExpressionWithoutAlias)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 2");
                const query = "SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY (STR(?v))";

                const rows = await queryRows(engine, query, ["count"]);
                const counts = [...rows].sort();

                expect(counts).toEqual(["count=1^^integer", "count=2^^integer"]);
            });

            // each of the three subjects has one value, so every group counts 1
            describe("... should apply LIMIT and OFFSET to groups (GroupByWithSolutionModifiers)", () => {
                [
                    {
                        name: "for LIMIT",
                        query: "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s LIMIT 1",
                        rows: ["count=1^^integer"],
                    },
                    {
                        name: "for OFFSET",
                        query: "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s OFFSET 1",
                        rows: ["count=1^^integer", "count=1^^integer"],
                    },
                    {
                        name: "for DISTINCT",
                        query: "SELECT DISTINCT (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s",
                        rows: ["count=1^^integer"],
                    },
                    {
                        name: "for LIMIT 0 without GROUP BY",
                        query: "SELECT (COUNT(?v) AS ?count) {  ?s :p ?v . } LIMIT 0",
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 3");

                        const rows = await queryRows(engine, testCase.query, ["count"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });
});
