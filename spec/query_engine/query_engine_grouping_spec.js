const QueryEngineGroupPlan = require("../../src/query_engine/query_engine_group_plan");
const QueryEngineGrouping = require("../../src/query_engine/query_engine_grouping");

const {
    createEngine,
    engineWith,
    executableUnit,
    queryEnv,
    queryResults,
    queryRows,
    selectUnit,
    termRows,
    tripleRows,
} = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, literal, NS } = require("../helpers/term_helper");

// the conditions of `GROUP BY <group>`
const groupOf = (group) => selectUnit("SELECT * {} GROUP BY " + group).group;

// the plan of a grouped SELECT, as the engine makes it before grouping
const planOf = (query) => {
    const unit = selectUnit(query);
    return QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);
};

// the same for a query that parseSelect accepts, with the patterns of its EXISTS built
const parsedPlanOf = (query) => {
    const unit = executableUnit(query);
    return QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);
};

// an engine whose evaluation of a pattern, e.g. of an EXISTS, fails
const failingEngine = async () => {
    const engine = await createEngine();
    spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
        callback(new Error("evaluation failed"));
    });
    return engine;
};

// the solutions of three instances of the classes :c1 (two) and :c2 (one)
const classSolutions = () => [
    { c: iri(NS.ex + "c1"), s: iri(NS.ex + "s1") },
    { c: iri(NS.ex + "c2"), s: iri(NS.ex + "s2") },
    { c: iri(NS.ex + "c1"), s: iri(NS.ex + "s3") },
];

// the scopes of the groups of classSolutions, with their counts as the plan's first aggregate
const classScopes = () => [
    { c: iri(NS.ex + "c1"), "#aggregate0": literal("2", NS.xsd + "integer") },
    { c: iri(NS.ex + "c2"), "#aggregate0": literal("1", NS.xsd + "integer") },
];

// the callback methods as promises
const extendScopesPromise = (engine, plan, scopes) =>
    new Promise((resolve, reject) => {
        engine.extendScopes(plan, scopes, null, queryEnv(), settle(resolve, reject));
    });
const groupScopePromise = (engine, plan, denormGroup) =>
    new Promise((resolve, reject) => {
        engine.groupScope(plan, denormGroup, null, queryEnv(), settle(resolve, reject));
    });
const groupScopesPromise = (engine, plan, groups) =>
    new Promise((resolve, reject) => {
        engine.groupScopes(plan, groups, null, queryEnv(), settle(resolve, reject));
    });
const groupSolutionPromise = (engine, bindings, group) =>
    new Promise((resolve, reject) => {
        engine.groupSolution(bindings, group, null, queryEnv(), settle(resolve, reject));
    });
const selectGroupsPromise = (engine, unit, group, solutions) =>
    new Promise((resolve, reject) => {
        engine.selectGroups(unit, group, solutions, null, queryEnv(), settle(resolve, reject));
    });

describe("QueryEngineGrouping", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineGrouping);

        expect(names).toEqual({
            exported: ["extendScopes", "groupScope", "groupScopes", "groupSolution", "joinGroupValues", "selectGroups"],
        });
    });

    describe("#extendScopes()", () => {
        it("... should bind the SELECT expressions in each scope", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c ((COUNT(?s) * 2) AS ?d) (STR(?c) AS ?x) {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, classScopes());
            const rows = termRows(scopes, ["c", "d", "x"]);

            expect(rows).toEqual(["c=c1 d=4^^integer x=c1", "c=c2 d=2^^integer x=c2"]);
        });

        it("... should bind a computed value with its lexical form", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ((COUNT(?s) * 2) AS ?d) {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, classScopes());

            expect(scopes[0].d).toEqual(literal("4", NS.xsd + "integer"));
        });

        it("... should bind a single aggregate under its alias", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, classScopes());
            const rows = termRows(scopes, ["n"]);

            expect(rows).toEqual(["n=2^^integer", "n=1^^integer"]);
        });

        it("... should evaluate each expression on the names bound before it", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) ((?n + 1) AS ?m) {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, classScopes());
            const rows = termRows(scopes, ["m"]);

            expect(rows).toEqual(["m=3^^integer", "m=2^^integer"]);
        });

        // the variable of the VALUES after the query, bound by the join
        it("... should evaluate the expressions on the scopes joined with the VALUES after the query", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c ((COUNT(?s) + ?v) AS ?x) {} GROUP BY ?c");
            const joined = classScopes().map((scope) => ({ ...scope, v: literal("10", NS.xsd + "integer") }));

            const scopes = await extendScopesPromise(engine, plan, joined);
            const rows = termRows(scopes, ["c", "x"]);

            expect(rows).toEqual(["c=c1 x=12^^integer", "c=c2 x=11^^integer"]);
        });

        it("... should bind no projected variable", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c ?v {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, [{ c: iri(NS.ex + "c1") }]);
            const variables = Object.keys(scopes[0]);

            expect(variables).toEqual(["c"]);
        });

        // the product of an IRI is an error; the scope has no value of the aggregate
        describe("... should leave a name unbound whose value is an error", () => {
            [
                { name: "for an expression", query: "SELECT ((?c * 2) AS ?x) {} GROUP BY ?c" },
                {
                    name: "for an expression over an aggregate that is an error",
                    query: "SELECT ((SUM(?v) + 1) AS ?x) {} GROUP BY ?c",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const plan = planOf(testCase.query);

                    const scopes = await extendScopesPromise(engine, plan, [{ c: iri(NS.ex + "c1") }]);
                    const variables = Object.keys(scopes[0]);

                    expect(variables).toEqual(["c"]);
                });
            });
        });

        it("... should give no scopes for no scopes", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (STR(?c) AS ?x) {} GROUP BY ?c");

            const scopes = await extendScopesPromise(engine, plan, []);

            expect(scopes).toEqual([]);
        });

        it("... should pass on an error of an EXISTS evaluation", async () => {
            const engine = await failingEngine();
            const plan = parsedPlanOf("SELECT (EXISTS { ?c ?p ?o } AS ?x) {} GROUP BY ?c");

            const err = await rejection(extendScopesPromise(engine, plan, classScopes()));

            expect(err && err.message).toBe("evaluation failed");
        });

        describe("via a query", () => {
            it("... should evaluate a projected expression without an aggregate in each group (IriConstantsAndGroupedExpressions)", async () => {
                const engine = await engineWith(":a :p 1 , 2 . :b :p 3");

                const rows = await queryRows(
                    engine,
                    'SELECT (STR(?s) AS ?x) ("k" AS ?y) { ?s :p ?o } GROUP BY ?s ORDER BY ?x',
                    ["x", "y"],
                );

                expect(rows).toEqual(["x=a y=k", "x=b y=k"]);
            });

            // :a has :q 1, :b has none; the pattern of EXISTS sees the group variables
            describe("... should bind the value of EXISTS in a projected expression of each group", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s (EXISTS { ?s :q 1 } AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        rows: ["s=a x=true^^boolean", "s=b x=false^^boolean"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s (NOT EXISTS { ?s :q 1 } AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        rows: ["s=a x=false^^boolean", "s=b x=true^^boolean"],
                    },
                    // the EXISTS pattern sees the projected value before it
                    {
                        name: "for an EXISTS on an earlier projected value",
                        query: "SELECT ?s (MIN(?o) AS ?m) (EXISTS { ?s :q ?m } AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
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

            const scope = await groupScopePromise(engine, plan, group);

            expect(scope.c).toBe(group[0].c);
        });

        it("... should bind the group variables to null for an empty group", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const scope = await groupScopePromise(engine, plan, []);

            expect(scope.c).toBe(null);
        });

        // query: a grouped SELECT with an aggregate projected alone and one inside an expression
        it("... should compute the aggregates of the plan, but no SELECT expression", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (COUNT(?s) AS ?n) ((MIN(?v) + 1) AS ?d) {} GROUP BY ?c");

            const scope = await groupScopePromise(engine, plan, twoSolutions());

            expect(scope).toEqual({
                c: iri(NS.ex + "c"),
                "#aggregate0": literal("2", NS.xsd + "integer"),
                "#aggregate1": literal("a"),
            });
        });

        // the projected variable of a VALUES after the query, bound only by the join (joinGroupValues)
        it("... should not bind a projected variable that is no group variable", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c ?s {} GROUP BY ?c");

            const scope = await groupScopePromise(engine, plan, twoSolutions());
            const variables = Object.keys(scope);

            expect(variables).toEqual(["c"]);
        });

        // SUM of a literal that is no number is an error
        it("... should leave an aggregate unbound whose value is an error", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (SUM(?v) AS ?x) {} GROUP BY ?c");

            const scope = await groupScopePromise(engine, plan, twoSolutions());
            const variables = Object.keys(scope);

            expect(variables).toEqual(["c"]);
        });

        // query: a grouped SELECT with an EXISTS in the argument of an aggregate
        describe("... should pass on an error of an EXISTS evaluation", () => {
            [
                {
                    name: "for an aggregate inside an expression",
                    query: "SELECT ((COUNT(EXISTS { ?s ?p ?o }) + 1) AS ?x) {} GROUP BY ?c",
                },
                { name: "for a single aggregate", query: "SELECT (COUNT(EXISTS { ?s ?p ?o }) AS ?x) {} GROUP BY ?c" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await failingEngine();
                    const plan = parsedPlanOf(testCase.query);

                    const err = await rejection(groupScopePromise(engine, plan, twoSolutions()));

                    expect(err && err.message).toBe("evaluation failed");
                });
            });
        });
    });

    describe("#groupScopes()", () => {
        // the groups of classSolutions by ?c: two solutions of :c1, one of :c2
        const classGroups = () => {
            const solutions = classSolutions();
            return [[solutions[0], solutions[2]], [solutions[1]]];
        };

        it("... should give the scope of each group, in order", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const scopes = await groupScopesPromise(engine, plan, classGroups());
            const rows = termRows(scopes, ["c", "#aggregate0"]);

            expect(rows).toEqual(["c=c1 #aggregate0=2^^integer", "c=c2 #aggregate0=1^^integer"]);
        });

        it("... should give no scopes for no groups", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ?c {} GROUP BY ?c HAVING (COUNT(?s) > 1)");

            const scopes = await groupScopesPromise(engine, plan, []);

            expect(scopes).toEqual([]);
        });

        // query: a grouped SELECT whose HAVING only the group of :c1 passes
        describe("... should drop the groups that fail HAVING", () => {
            [
                { name: "for one condition", query: "SELECT ?c {} GROUP BY ?c HAVING (COUNT(?s) > 1)" },
                {
                    name: "for one of several conditions",
                    query: "SELECT ?c {} GROUP BY ?c HAVING (COUNT(?s) > 0) (COUNT(?s) > 1)",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const plan = planOf(testCase.query);

                    const scopes = await groupScopesPromise(engine, plan, classGroups());
                    const rows = termRows(scopes, ["c"]);

                    expect(rows).toEqual(["c=c1"]);
                });
            });
        });

        it("... should drop the groups whose HAVING condition is an error", async () => {
            const engine = await createEngine();
            // the product of an IRI is an error
            const plan = planOf("SELECT ?c {} GROUP BY ?c HAVING (?c * 2 > 1)");

            const scopes = await groupScopesPromise(engine, plan, classGroups());

            expect(scopes).toEqual([]);
        });

        // query: a grouped SELECT with an EXISTS in HAVING or, evaluated by groupScope, in the argument of an aggregate
        describe("... should pass on an error of an EXISTS evaluation", () => {
            [
                { name: "for HAVING", query: "SELECT ?c {} GROUP BY ?c HAVING EXISTS { ?c ?p ?o }" },
                {
                    name: "for the scope of a group",
                    query: "SELECT (COUNT(EXISTS { ?c ?p ?o }) AS ?x) {} GROUP BY ?c",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await failingEngine();
                    const plan = parsedPlanOf(testCase.query);

                    const err = await rejection(groupScopesPromise(engine, plan, classGroups()));

                    expect(err && err.message).toBe("evaluation failed");
                });
            });
        });

        describe("via a query", () => {
            // :a has :q 1, :b has none; the group variables are bound in the pattern of an EXISTS of HAVING, so it
            // keeps the groups FILTER EXISTS keeps in the WHERE clause
            describe("... should keep the groups that pass an EXISTS of HAVING", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :q 1 }",
                        rows: ["s=a"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING NOT EXISTS { ?s :q 1 }",
                        rows: ["s=b"],
                    },
                    {
                        name: "for FILTER EXISTS in the WHERE clause, the same",
                        query: "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s :q 1 } } GROUP BY ?s",
                        rows: ["s=a"],
                    },
                    {
                        name: "for an EXISTS next to an aggregate",
                        query: "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) = 1 && EXISTS { ?s :q 1 })",
                        rows: ["s=a"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2");

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // HAVING comes before the SELECT expressions (SPARQL 1.1 18.2.4.2), so ?n is free in the pattern and matches
            // the :count of both groups
            it("... should bind no SELECT alias in the pattern of an EXISTS of HAVING", async () => {
                const engine = await engineWith(":a :p 1 , 2 ; :count 1 . :b :p 3 ; :count 1");
                const query = "SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :count ?n }";

                const rows = await queryRows(engine, query, ["s", "n"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["s=a n=2^^integer", "s=b n=1^^integer"]);
            });

            // ?s is a blank node of the store, a term in the group's scope
            it("... should match a blank node of the store in an EXISTS of HAVING", async () => {
                const engine = await engineWith("_:x :p 1 . _:x :q 1 . :b :p 2");
                const query = "SELECT ?o { ?s :p ?o } GROUP BY ?s ?o HAVING EXISTS { ?s :q ?o }";

                const rows = await queryRows(engine, query, ["o"]);

                expect(rows).toEqual(["o=1^^integer"]);
            });

            // in :g1 only :t has :q 1, in :g2 :s; rows: sorted
            describe("... should evaluate an EXISTS of HAVING in the active graph", () => {
                [
                    {
                        name: "for a grouped subquery in GRAPH ?g",
                        query: "SELECT ?g ?s FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING EXISTS { ?s :q 1 } } }",
                        variables: ["g", "s"],
                        rows: ["g=g1 s=t", "g=g2 s=s"],
                    },
                    {
                        name: "for a GRAPH over a group variable in the EXISTS",
                        query: "SELECT ?g FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?s :p ?o } } GROUP BY ?g HAVING EXISTS { GRAPH ?g { :t :q 1 } }",
                        variables: ["g"],
                        rows: ["g=g1"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            GRAPH :g1 { :s :p 1 , 2 . :t :p 3 . :t :q 1 }
                            GRAPH :g2 { :s :p 1 . :s :q 1 }
                        `);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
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

        it("... should bind the alias of a grouped variable after another group clause to its value", async () => {
            const engine = await createEngine();
            const bindings = [{ s: literal("x"), v: literal("a") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?s (?v AS ?k)"));

            expect(groups).toEqual([[bindings[0]]]);
            expect(bindings[0]).toEqual({ s: literal("x"), v: literal("a"), k: literal("a") });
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

        it("... should group the numbers of an expression without an alias apart by their lexical form", async () => {
            const engine = await createEngine();
            const bindings = ["INF", "-INF", "NaN"].map((value) => ({ v: literal(value, NS.xsd + "double") }));

            const groups = await groupSolutionPromise(engine, bindings, groupOf("(?v * 1)"));

            expect(groups).toEqual([[bindings[0]], [bindings[1]], [bindings[2]]]);
            expect(bindings[0].groupCondition0).toEqual(literal("INF", NS.xsd + "double"));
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

        // group: a GROUP BY clause with an EXISTS
        describe("... should pass on an error of an EXISTS evaluation", () => {
            [
                { name: "for an aliased expression", group: "(EXISTS { ?s ?p ?v } AS ?k)" },
                { name: "for an expression without an alias", group: "(EXISTS { ?s ?p ?v })" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await failingEngine();
                    const group = executableUnit("SELECT (COUNT(*) AS ?n) {} GROUP BY " + testCase.group).group;

                    const err = await rejection(groupSolutionPromise(engine, [{ v: literal("x") }], group));

                    expect(err && err.message).toBe("evaluation failed");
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

            it("... should group INF, -INF and NaN of an expression apart (GroupByInfNaN)", async () => {
                const engine = await engineWith(
                    ':a :p "INF"^^xsd:double . :b :p "-INF"^^xsd:double . :c :p "NaN"^^xsd:double',
                );
                const query = "SELECT (COUNT(*) AS ?count) {  ?s :p ?v . } GROUP BY (?v * 1)";

                const rows = await queryRows(engine, query, ["count"]);

                expect(rows).toEqual(["count=1^^integer", "count=1^^integer", "count=1^^integer"]);
            });

            it("... should group the stored and the computed form of a number together (GroupByStoredAndComputed)", async () => {
                const engine = await engineWith(':a :p 1 . :b :p "x"');
                // the stored integer itself, a computed 1 for any other value
                engine.setCustomFunctions({
                    one: (filters, args) =>
                        args[0].type === NS.xsd + "integer" ? args[0] : literal(1, NS.xsd + "integer"),
                });
                const query = "SELECT (COUNT(*) AS ?count) {  ?s :p ?v . } GROUP BY (custom:one(?v))";

                const rows = await queryRows(engine, query, ["count"]);

                expect(rows).toEqual(["count=2^^integer"]);
            });

            // :a has :q 1, :b has none: one group each, ordered by the key; variables: those of the rows
            describe("... should group by the value of EXISTS", () => {
                [
                    {
                        name: "for EXISTS with an alias",
                        query: "SELECT ?x (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (EXISTS { ?s :q ?o } AS ?x) ORDER BY ?x",
                        variables: ["x", "n"],
                        rows: ["x=false^^boolean n=1^^integer", "x=true^^boolean n=1^^integer"],
                    },
                    {
                        name: "for NOT EXISTS with an alias",
                        query: "SELECT ?x (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (NOT EXISTS { ?s :q ?o } AS ?x) ORDER BY ?x",
                        variables: ["x", "n"],
                        rows: ["x=false^^boolean n=1^^integer", "x=true^^boolean n=1^^integer"],
                    },
                    {
                        name: "for EXISTS without an alias",
                        query: "SELECT (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (EXISTS { ?s :q ?o })",
                        variables: ["n"],
                        rows: ["n=1^^integer", "n=1^^integer"],
                    },
                    // the EXISTS pattern sees the key of the clause before it
                    {
                        name: "for an EXISTS on an earlier key",
                        query: "SELECT ?x (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (?o AS ?k) (EXISTS { ?s :q ?k } AS ?x) ORDER BY ?x",
                        variables: ["x", "n"],
                        rows: ["x=false^^boolean n=1^^integer", "x=true^^boolean n=1^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#joinGroupValues()", () => {
        const valuesOf = (query) => selectUnit(query).values;

        it("... should join each scope with each compatible row, in order, without the variables of UNDEF", async () => {
            const engine = await createEngine();
            const values = valuesOf("SELECT * {} VALUES (?c ?v) { (UNDEF 1) (<http://example/c2> 2) }");

            const scopes = engine.joinGroupValues(classScopes(), values);
            const rows = termRows(scopes, ["c", "v"]);

            expect(rows).toEqual(["c=c1 v=1^^integer", "c=c2 v=1^^integer", "c=c2 v=2^^integer"]);
        });

        it("... should give no rows for no rows of VALUES", async () => {
            const engine = await createEngine();
            const values = valuesOf("SELECT * {} VALUES ?v { }");

            const rows = engine.joinGroupValues(classScopes(), values);

            expect(rows).toEqual([]);
        });
    });

    describe("#selectGroups()", () => {
        it("... should give a row per group, with terms", async () => {
            const engine = await createEngine();
            const unit = selectUnit("SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const result = await selectGroupsPromise(engine, unit, unit.group, classSolutions());
            const rows = termRows(result.bindings, ["c", "n"]);

            expect(result.denorm).toBe(true);
            expect(rows).toEqual(["c=c1 n=2^^integer", "c=c2 n=1^^integer"]);
        });

        it("... should project only the projected names, not the group variables and aggregates of the plan", async () => {
            const engine = await createEngine();
            const unit = selectUnit("SELECT ((COUNT(?s) * 2) AS ?d) {} GROUP BY ?c");

            const result = await selectGroupsPromise(engine, unit, unit.group, classSolutions());
            const names = result.bindings.map((row) => Object.keys(row));

            expect(names).toEqual([["d"], ["d"]]);
        });

        it("... should give one row for the single group", async () => {
            const engine = await createEngine();
            const unit = selectUnit("SELECT (COUNT(?s) AS ?n) {}");

            const result = await selectGroupsPromise(engine, unit, "singleGroup", classSolutions());
            const rows = termRows(result.bindings, ["n"]);

            expect(rows).toEqual(["n=3^^integer"]);
        });

        // stage: the engine method that fails, e.g. evaluating an EXISTS; the query has each stage
        describe("... should pass on an error of each stage", () => {
            [
                { name: "for grouping", stage: "groupSolution" },
                { name: "for the scopes and HAVING", stage: "groupScopes" },
                { name: "for the SELECT expressions", stage: "extendScopes" },
                { name: "for ORDER BY", stage: "applyOrderBy" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    spyOn(engine, testCase.stage).and.callFake((...args) => {
                        args.at(-1)(new Error("stage failed"));
                    });
                    const unit = selectUnit(
                        "SELECT ?c {} GROUP BY ?c HAVING (COUNT(?s) > 0) ORDER BY ?c VALUES ?c { <http://example/c1> }",
                    );

                    const err = await rejection(selectGroupsPromise(engine, unit, unit.group, classSolutions()));

                    expect(err && err.message).toBe("stage failed");
                });
            });
        });

        // query: a grouped SELECT over classSolutions; rows: the rows it gives, in order
        describe("... should apply HAVING, ORDER BY, DISTINCT, LIMIT and OFFSET", () => {
            [
                {
                    name: "for HAVING",
                    query: "SELECT ?c {} GROUP BY ?c HAVING (COUNT(?s) > 1)",
                    rows: ["c=c1"],
                },
                {
                    name: "for ORDER BY",
                    query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c ORDER BY ?n",
                    rows: ["c=c2", "c=c1"],
                },
                {
                    // three groups, one row each, all equal
                    name: "for DISTINCT",
                    query: "SELECT DISTINCT (1 AS ?c) {} GROUP BY ?s",
                    rows: ["c=1^^integer"],
                },
                {
                    name: "for LIMIT and OFFSET",
                    query: "SELECT ?c {} GROUP BY ?c ORDER BY DESC(?c) LIMIT 1 OFFSET 1",
                    rows: ["c=c1"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const unit = selectUnit(testCase.query);

                    const result = await selectGroupsPromise(engine, unit, unit.group, classSolutions());
                    const rows = termRows(result.bindings, ["c"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        // SPARQL 1.1 18.2.4.3. query: a grouped SELECT over classSolutions; rows: the rows it gives for the variables,
        // in order
        describe("... should join the VALUES after the query after HAVING, before the SELECT expressions", () => {
            [
                {
                    name: "for a projected variable of VALUES",
                    query: "SELECT ?c ?v {} GROUP BY ?c VALUES ?v { 1 }",
                    variables: ["c", "v"],
                    rows: ["c=c1 v=1^^integer", "c=c2 v=1^^integer"],
                },
                {
                    name: "for a SELECT expression over a variable of VALUES (W3C syn-group-by-values-scope-02)",
                    query: "SELECT ?c (STR(?v) AS ?w) {} GROUP BY ?c VALUES ?v { 1 }",
                    variables: ["c", "w"],
                    rows: ["c=c1 w=1", "c=c2 w=1"],
                },
                {
                    name: "for a group variable in VALUES",
                    query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c VALUES ?c { <http://example/c2> }",
                    variables: ["c", "n"],
                    rows: ["c=c2 n=1^^integer"],
                },
                {
                    name: "for a variable of VALUES that the solutions bind, but GROUP BY doesn't",
                    query: "SELECT ?s (COUNT(*) AS ?n) {} GROUP BY ?c VALUES ?s { <http://example/s3> }",
                    variables: ["s", "n"],
                    rows: ["s=s3 n=2^^integer", "s=s3 n=1^^integer"],
                },
                {
                    name: "for HAVING before the join",
                    query: "SELECT ?c ?v {} GROUP BY ?c HAVING (COUNT(?s) > 1) VALUES ?v { 1 2 }",
                    variables: ["c", "v"],
                    rows: ["c=c1 v=1^^integer", "c=c1 v=2^^integer"],
                },
                {
                    name: "for ORDER BY over a variable of VALUES that is not projected",
                    query: "SELECT ?c {} GROUP BY ?c ORDER BY DESC(?v) ?c VALUES ?v { 1 2 }",
                    variables: ["c"],
                    rows: ["c=c1", "c=c2", "c=c1", "c=c2"],
                },
                {
                    name: "for ORDER BY after the join",
                    query: "SELECT ?c ?v {} GROUP BY ?c ORDER BY DESC(?v) ?c VALUES ?v { 1 2 }",
                    variables: ["c", "v"],
                    rows: ["c=c1 v=2^^integer", "c=c2 v=2^^integer", "c=c1 v=1^^integer", "c=c2 v=1^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const unit = selectUnit(testCase.query);

                    const result = await selectGroupsPromise(engine, unit, unit.group, classSolutions());
                    const rows = termRows(result.bindings, testCase.variables);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        describe("via a query", () => {
            it("... should give the rows of a grouped subquery to the template of a CONSTRUCT", async () => {
                const engine = await engineWith(":a :p 1 , 2 . :b :p 3");
                const query =
                    "CONSTRUCT { ?s :many ?n } WHERE { SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1) }";

                const graph = await queryResults(engine, query);
                const triples = tripleRows(graph);

                expect(triples).toEqual(['<a> <many> "2"^^<' + NS.xsd + "integer>"]);
            });

            // an aggregate is a BuiltInCall, which a HAVING condition can be without brackets (SPARQL 1.1 [121])
            it("... should keep the groups whose aggregate without brackets in HAVING is true", async () => {
                const engine = await engineWith(":a :p 1 . :b :p 0");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?o } GROUP BY ?s HAVING SUM(?o)", ["s"]);

                expect(rows).toEqual(["s=a"]);
            });
        });
    });
});
