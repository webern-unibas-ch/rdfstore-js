const QueryEngineGroupPlan = require("../../src/query_engine/query_engine_group_plan");

const { engineWith, expression, queryResults, queryRows, selectUnit } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection } = require("../helpers/promises_helper");
const { variableExpression } = require("../helpers/term_helper");

describe("QueryEngineGroupPlan", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineGroupPlan);

        expect(names).toEqual({
            exported: ["extractAggregates", "planGroups"],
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
            const expr = expression("COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expr, aggregates);

            expect(result).toEqual(variableExpression("#aggregate0"));
            expect(aggregates).toEqual([{ name: "#aggregate0", key: JSON.stringify(expr), expression: expr }]);
        });

        it("... should number the aggregates inside an expression in order", () => {
            const expr = expression("SUM(?v) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expr, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);

            expect(result.factor).toEqual(variableExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(variableExpression("#aggregate1"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should give equal aggregates one name", () => {
            const expr = expression("COUNT(?s) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineGroupPlan.extractAggregates(expr, aggregates);

            expect(result.factor).toEqual(variableExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(variableExpression("#aggregate0"));
            expect(aggregates.length).toBe(1);
        });

        it("... should reuse the name of a listed aggregate and number new ones after it", () => {
            const listed = expression("COUNT(?s)");
            const aggregates = [{ name: "#aggregate0", key: JSON.stringify(listed), expression: listed }];
            const expr = expression("SUM(?v) * COUNT(?s)");

            const result = QueryEngineGroupPlan.extractAggregates(expr, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);

            expect(result.factor).toEqual(variableExpression("#aggregate1"));
            expect(result.factors[0].expression).toEqual(variableExpression("#aggregate0"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should copy the expression, arrays as arrays, and leave it unchanged", () => {
            const expr = expression("STR(?v) * SUM(?v)");
            const original = structuredClone(expr);

            const result = QueryEngineGroupPlan.extractAggregates(expr, []);

            expect(result).not.toBe(expr);
            expect(result.factors).not.toBe(expr.factors);
            expect(result.factors).toEqual([jasmine.any(Object)]);
            expect(result.factor).toEqual(original.factor);
            expect(expr).toEqual(original);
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
            expect(plan.projection[1].expression.factor).toEqual(variableExpression("#aggregate0"));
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
            expect(plan.having[0].op1).toEqual(variableExpression("#aggregate0"));
            expect(plan.order).toEqual([{ direction: "DESC", expression: variableExpression("#aggregate0") }]);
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

                    expect(plan.ungroupedVariable).toBe(undefined);
                });
            });
        });

        describe("via a query", () => {
            // Classes with 3, 1, 2, 10 and 9 instances: the groups don't come out in count order, and 10 vs. 9
            // checks that counts compare as numbers.
            const groupCountData = Object.entries({ C2: 3, C1: 1, C3: 2, C4: 10, C5: 9 })
                .flatMap(([c, count]) => Array.from({ length: count }, (_, i) => ":" + c + "_" + i + " a :" + c + " ."))
                .join(" ");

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
                        const engine = await engineWith(groupCountData);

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
                        const engine = await engineWith(groupCountData);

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
                        const engine = await engineWith(groupCountData);

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");
                    });
                });
            });

            it("... should evaluate aggregates inside the expressions of a grouped query (GroupByAggregatesInsideExpressions)", async () => {
                const engine = await engineWith(groupCountData);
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
                const engine = await engineWith(groupCountData);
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
