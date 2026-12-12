const QueryEngineGroupPlan = require("../src/query_engine_group_plan");
const { engineWith, queryResults, queryRows, selectUnit, termRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");
const { variable } = require("./helpers/term_helper");

// the parsed expression of the SELECT expression `(<expression> AS ?x)`
const expressionOf = (expression) => selectUnit("SELECT (" + expression + " AS ?x) {}").projection[0].expression;

// the expression of a variable, as extractAggregates puts it in place of an aggregate
const varExpression = (name) => ({
    token: "expression",
    expressionType: "atomic",
    primaryexpression: "var",
    value: variable(name),
});

describe("QueryEngineGroupPlan", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryEngineGroupPlan).sort();

        expect(names).toEqual([
            "checkGroupSemantics",
            "containsAggregate",
            "expressionVariables",
            "extractAggregates",
            "groupVariables",
            "planGroups",
        ]);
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

                    const result = QueryEngineGroupPlan.checkGroupSemantics(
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

                    const result = QueryEngineGroupPlan.checkGroupSemantics(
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

    describe("#containsAggregate()", () => {
        describe("... should find an aggregate", () => {
            [
                { name: "for an aggregate", expression: expressionOf("COUNT(?s)") },
                { name: "for an aggregate inside an expression", expression: expressionOf("STR(MAX(?v))") },
                { name: "for an aggregate deep inside an expression", expression: expressionOf("(1 + SUM(?v)) * 2") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineGroupPlan.containsAggregate(testCase.expression);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should find no aggregate", () => {
            [
                { name: "for null", expression: null },
                { name: "for a value that is no object, as the * of COUNT(*)", expression: "*" },
                { name: "for an expression without an aggregate", expression: expressionOf("STR(?v) + 1") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineGroupPlan.containsAggregate(testCase.expression);

                    expect(result).toBe(false);
                });
            });
        });

        describe("via a query", () => {
            it("... should aggregate over all solutions without GROUP BY (AggregatesWithoutGroupBy)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 3");

                const results = await queryResults(
                    engine,
                    "SELECT (COUNT(?s) AS ?count) (SUM(?v) AS ?sum) (GROUP_CONCAT(?v) AS ?all) {  ?s :p ?v . }",
                );
                const rows = termRows(results, ["count", "sum"]);
                const all = results[0].all.value.split(" ").sort();

                expect(rows).toEqual(["count=3^^integer sum=6^^integer"]);
                expect(all).toEqual(["1", "2", "3"]);
            });
        });
    });

    describe("#expressionVariables()", () => {
        it("... should collect the variables of an expression in order, with repeats", () => {
            const expression = expressionOf("?a + STR(?b) + ?a");

            const result = QueryEngineGroupPlan.expressionVariables(expression, []);

            expect(result).toEqual(["a", "b", "a"]);
        });

        describe("... should skip the pattern", () => {
            [
                { name: "for EXISTS", expression: expressionOf("?a && EXISTS { ?s ?p ?o }") },
                { name: "for NOT EXISTS", expression: expressionOf("?a && NOT EXISTS { ?s ?p ?o }") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineGroupPlan.expressionVariables(testCase.expression, []);

                    expect(result).toEqual(["a"]);
                });
            });
        });

        it("... should add the variables to the list passed in and return it", () => {
            const vars = ["x"];

            const result = QueryEngineGroupPlan.expressionVariables(expressionOf("?a"), vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x", "a"]);
        });

        it("... should return the list unchanged for a value that is no object", () => {
            const vars = ["x"];

            const result = QueryEngineGroupPlan.expressionVariables("*", vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x"]);
        });
    });

    describe("#extractAggregates()", () => {
        describe("... should return a value that is no object unchanged", () => {
            [
                { name: "for null", value: null },
                { name: "for the * of COUNT(*)", value: "*" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const aggregates = [];

                    const result = QueryEngineGroupPlan.extractAggregates(testCase.value, aggregates);

                    expect(result).toBe(testCase.value);
                    expect(aggregates).toEqual([]);
                });
            });
        });

        it("... should replace an aggregate with an internal variable and list it", () => {
            const expression = expressionOf("COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expression, aggregates);

            expect(result).toEqual(varExpression("#aggregate0"));
            expect(aggregates).toEqual([
                { name: "#aggregate0", key: JSON.stringify(expression), expression: expression },
            ]);
        });

        it("... should number the aggregates inside an expression in order", () => {
            const expression = expressionOf("SUM(?v) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expression, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);

            expect(result.factor).toEqual(varExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate1"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should give equal aggregates one name", () => {
            const expression = expressionOf("COUNT(?s) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expression, aggregates);

            expect(result.factor).toEqual(varExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate0"));
            expect(aggregates.length).toBe(1);
        });

        it("... should reuse the name of a listed aggregate and number new ones after it", () => {
            const listed = expressionOf("COUNT(?s)");
            const aggregates = [{ name: "#aggregate0", key: JSON.stringify(listed), expression: listed }];
            const expression = expressionOf("SUM(?v) * COUNT(?s)");

            const result = QueryEngineGroupPlan.extractAggregates(expression, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);

            expect(result.factor).toEqual(varExpression("#aggregate1"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate0"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should copy the expression, arrays as arrays, and leave it unchanged", () => {
            const expression = expressionOf("STR(?v) * SUM(?v)");
            const original = structuredClone(expression);

            const result = QueryEngineGroupPlan.extractAggregates(expression, []);

            expect(result).not.toBe(expression);
            expect(result.factors).not.toBe(expression.factors);
            expect(result.factors).toEqual([jasmine.any(Object)]);
            expect(result.factor).toEqual(original.factor);
            expect(expression).toEqual(original);
        });
    });

    describe("#groupVariables()", () => {
        // group: the conditions after GROUP BY
        describe("... should return the variables a GROUP BY binds", () => {
            [
                { name: "for a variable", group: "?c", variables: ["c"] },
                { name: "for an aliased expression", group: "(STR(?v) AS ?k)", variables: ["k"] },
                { name: "for an expression without an alias", group: "LANG(?v)", variables: [] },
                {
                    name: "for several conditions, in order",
                    group: "?c (STR(?v) AS ?k) LANG(?v) ?d",
                    variables: ["c", "k", "d"],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const group = selectUnit("SELECT * {} GROUP BY " + testCase.group).group;

                    const result = QueryEngineGroupPlan.groupVariables(group);

                    expect(result).toEqual(testCase.variables);
                });
            });
        });

        it("... should return no variables for the single group of aggregates without GROUP BY", () => {
            const result = QueryEngineGroupPlan.groupVariables("singleGroup");

            expect(result).toEqual([]);
        });
    });

    describe("#planGroups()", () => {
        it("... should take the group variables from GROUP BY", () => {
            const unit = selectUnit("SELECT ?c ?k { ?s a ?c } GROUP BY ?c (STR(?s) AS ?k)");

            const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

            expect(plan.groupVars).toEqual(["c", "k"]);
        });

        it("... should name the projected items and evaluate neither a variable nor a single aggregate", () => {
            const unit = selectUnit("SELECT ?c (COUNT(?s) AS ?n) { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

            expect(plan.projection).toEqual([
                { name: "c", item: unit.projection[0], expression: null },
                { name: "n", item: unit.projection[1], expression: null },
            ]);
            expect(plan.aggregates).toEqual([]);
        });

        it("... should evaluate a SELECT expression with its aggregates replaced", () => {
            const unit = selectUnit("SELECT ?c ((COUNT(?s) * 2) AS ?d) { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

            const names = plan.aggregates.map((aggregate) => aggregate.name);

            expect(plan.projection[1].name).toBe("d");
            expect(plan.projection[1].expression.factor).toEqual(varExpression("#aggregate0"));
            expect(names).toEqual(["#aggregate0"]);
        });

        it("... should share an aggregate between SELECT, HAVING and ORDER BY", () => {
            const unit = selectUnit(
                "SELECT ?c ((COUNT(?s) * 2) AS ?d) { ?s a ?c } GROUP BY ?c HAVING (COUNT(?s) > 1) ORDER BY DESC(COUNT(?s))",
            );

            const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

            const names = plan.aggregates.map((aggregate) => aggregate.name);

            expect(names).toEqual(["#aggregate0"]);
            expect(plan.having.length).toBe(1);
            expect(plan.having[0].op1).toEqual(varExpression("#aggregate0"));
            expect(plan.order).toEqual([{ direction: "DESC", expression: varExpression("#aggregate0") }]);
        });

        it("... should plan no HAVING and ORDER BY without them", () => {
            const unit = selectUnit("SELECT ?c { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

            expect(plan.having).toEqual([]);
            expect(plan.order).toEqual([]);
        });

        // query: a grouped SELECT; variable: the first variable outside the group's scope
        describe("... should name the first variable that is neither grouped nor aggregated", () => {
            [
                {
                    name: "for a SELECT expression",
                    query: "SELECT ?c (STR(?s) AS ?x) { ?s a ?c } GROUP BY ?c",
                    variable: "s",
                },
                {
                    name: "for HAVING",
                    query: "SELECT ?c { ?s a ?c } GROUP BY ?c HAVING (BOUND(?s))",
                    variable: "s",
                },
                {
                    name: "for ORDER BY",
                    query: "SELECT ?c { ?s a ?c } GROUP BY ?c ORDER BY ?s",
                    variable: "s",
                },
                {
                    name: "for the first of two",
                    query: "SELECT ?c ((?a + ?b) AS ?x) { ?s a ?c } GROUP BY ?c",
                    variable: "a",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

                    expect(plan.ungroupedVariable).toBe(testCase.variable);
                });
            });
        });

        describe("... should find no ungrouped variable", () => {
            [
                { name: "for a group variable", query: "SELECT ?c { ?s a ?c } GROUP BY ?c ORDER BY ?c" },
                {
                    name: "for the alias of a grouped expression",
                    query: "SELECT ?k { ?s a ?c } GROUP BY (STR(?c) AS ?k) ORDER BY ?k",
                },
                {
                    name: "for a SELECT alias",
                    query: "SELECT ?c (COUNT(?s) AS ?n) { ?s a ?c } GROUP BY ?c HAVING (?n > 1)",
                },
                {
                    name: "for a variable inside an aggregate",
                    query: "SELECT ?c ((COUNT(?s) + 1) AS ?n) { ?s a ?c } GROUP BY ?c",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const plan = QueryEngineGroupPlan.planGroups(unit.group, unit.projection, unit.having, unit.order);

                    expect(plan.ungroupedVariable).toBeUndefined();
                });
            });
        });

        describe("via a query", () => {
            // Classes with 3, 1, 2, 10 and 9 instances: the groups don't come out in count order, and 10 vs. 9
            // checks that counts compare as numbers.
            const groupCountData = function () {
                const counts = { C2: 3, C1: 1, C3: 2, C4: 10, C5: 9 };
                const triples = [];
                for (const c in counts) {
                    for (let i = 0; i < counts[c]; i++) {
                        triples.push(":" + c + "_" + i + " a :" + c + " .");
                    }
                }
                return triples.join(" ");
            };

            // the classes with their instance counts, for ORDER BY or HAVING to follow
            const classCounts = "SELECT ?class (COUNT(?s) AS ?count) { ?s a ?class } GROUP BY ?class ";

            // variables: those the rows show; rows: the expected results, in order
            describe("... should order groups by an aggregate (GroupByOrderBy)", () => {
                [
                    {
                        name: "for ascending counts",
                        query: classCounts + "ORDER BY ?count",
                        variables: ["class", "count"],
                        rows: [
                            "class=C1 count=1^^integer",
                            "class=C3 count=2^^integer",
                            "class=C2 count=3^^integer",
                            "class=C5 count=9^^integer",
                            "class=C4 count=10^^integer",
                        ],
                    },
                    {
                        name: "for descending counts",
                        query: classCounts + "ORDER BY DESC(?count)",
                        variables: ["class", "count"],
                        rows: [
                            "class=C4 count=10^^integer",
                            "class=C5 count=9^^integer",
                            "class=C2 count=3^^integer",
                            "class=C3 count=2^^integer",
                            "class=C1 count=1^^integer",
                        ],
                    },
                    {
                        name: "for a descending group variable",
                        query: classCounts + "ORDER BY DESC(?class)",
                        variables: ["class", "count"],
                        rows: [
                            "class=C5 count=9^^integer",
                            "class=C4 count=10^^integer",
                            "class=C3 count=2^^integer",
                            "class=C2 count=3^^integer",
                            "class=C1 count=1^^integer",
                        ],
                    },
                    {
                        name: "for an aggregate that is not projected",
                        query: "SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY DESC(COUNT(?s))",
                        variables: ["class"],
                        rows: ["class=C4", "class=C5", "class=C2", "class=C3", "class=C1"],
                    },
                    {
                        name: "for ascending counts with LIMIT",
                        query: classCounts + "ORDER BY ?count LIMIT 2",
                        variables: ["class", "count"],
                        rows: ["class=C1 count=1^^integer", "class=C3 count=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(groupCountData());

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // variables: those the rows show; rows: the expected results, in order
            describe("... should filter groups with HAVING (GroupByHaving)", () => {
                [
                    {
                        name: "for an aggregate",
                        query: classCounts + "HAVING (COUNT(?s) > 2) ORDER BY ?count",
                        variables: ["class", "count"],
                        rows: ["class=C2 count=3^^integer", "class=C5 count=9^^integer", "class=C4 count=10^^integer"],
                    },
                    {
                        name: "for the SELECT alias in several conditions, in lower case",
                        query: classCounts + "having (?count > 1) (?count < 10) ORDER BY DESC(?count)",
                        variables: ["class", "count"],
                        rows: ["class=C5 count=9^^integer", "class=C2 count=3^^integer", "class=C3 count=2^^integer"],
                    },
                    {
                        name: "for a group variable",
                        query: classCounts + "HAVING (?class = :C3 || ?class = :C1) ORDER BY ?count LIMIT 1",
                        variables: ["class", "count"],
                        rows: ["class=C1 count=1^^integer"],
                    },
                    {
                        name: "for the single group without GROUP BY that fails it",
                        query: "SELECT (COUNT(*) AS ?c) { ?s a ?class } HAVING (COUNT(*) > 100)",
                        variables: ["c"],
                        rows: [],
                    },
                    {
                        name: "for the single group without GROUP BY that passes it",
                        query: "SELECT (COUNT(*) AS ?c) { ?s a ?class } HAVING (COUNT(*) > 20)",
                        variables: ["c"],
                        rows: ["c=25^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(groupCountData());

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            describe("... should reject a variable that is neither grouped nor aggregated (GroupByInvalidQueries)", () => {
                [
                    { name: "for HAVING", query: "SELECT ?class { ?s a ?class } GROUP BY ?class HAVING (BOUND(?s))" },
                    { name: "for ORDER BY", query: "SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY ?s" },
                    {
                        name: "for a SELECT expression",
                        query: "SELECT (STR(?s) AS ?x) { ?s a ?class } GROUP BY ?class",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(groupCountData());

                        const err = await rejection(queryRows(engine, testCase.query, []));

                        expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");
                    });
                });
            });

            it("... should evaluate aggregates inside the expressions of a grouped query (GroupByAggregatesInsideExpressions)", async () => {
                const engine = await engineWith(groupCountData());
                const query =
                    "SELECT ?class ((COUNT(?s) * 2) AS ?double) { ?s a ?class } GROUP BY ?class HAVING (COUNT(?s) * 2 > 5) ORDER BY ?double";

                const rows = await queryRows(engine, query, ["class", "double"]);

                expect(rows).toEqual([
                    "class=C2 double=6^^integer",
                    "class=C5 double=18^^integer",
                    "class=C4 double=20^^integer",
                ]);
            });

            it("... should keep a user variable named like an internal aggregate (GroupByAggregateNamesDoNotCollide)", async () => {
                const engine = await engineWith(groupCountData());
                // a user variable named like an internal one keeps its own value
                const query =
                    'SELECT ?class (COUNT(?s) AS ?__aggregate0) { ?s a ?class } GROUP BY ?class HAVING (MAX(STR(?s)) != "") ORDER BY ?__aggregate0 LIMIT 2';

                const rows = await queryRows(engine, query, ["__aggregate0"]);

                expect(rows).toEqual(["__aggregate0=1^^integer", "__aggregate0=2^^integer"]);
            });

            it("... should evaluate an aggregate inside an expression (AggregateInsideExpression)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2");

                const rows = await queryRows(engine, "SELECT (COUNT(?s)*2 AS ?double) {  ?s :p ?v . }", ["double"]);

                expect(rows).toEqual(["double=4^^integer"]);
            });
        });
    });
});
