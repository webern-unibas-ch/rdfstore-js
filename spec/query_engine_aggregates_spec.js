const { AbstractQueryTree } = require("../src/abstract_query_tree");
const QueryEngineAggregates = require("../src/query_engine_aggregates");
const { createEngine, execute } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

// the parsed SELECT, for its projection, GROUP BY, HAVING and ORDER BY
const selectUnit = (query) => new AbstractQueryTree().parseQueryString(query).units[0];

// the parsed expression of the SELECT expression `(<expression> AS ?x)`
const expressionOf = (expression) => selectUnit("SELECT (" + expression + " AS ?x) {}").projection[0].expression;

// the expression of a variable, as extractAggregates puts it in place of an aggregate
const varExpression = (name) => ({
    token: "expression",
    expressionType: "atomic",
    primaryexpression: "var",
    value: { token: "var", value: name },
});

describe("QueryEngineAggregates", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryEngineAggregates).sort();

        expect(names).toEqual([
            "containsAggregate",
            "expressionVariables",
            "extractAggregates",
            "groupVariables",
            "planGroups",
        ]);
    });

    describe("#containsAggregate()", () => {
        describe("... should find an aggregate", () => {
            [
                { name: "for an aggregate", expression: expressionOf("COUNT(?s)") },
                { name: "for an aggregate inside an expression", expression: expressionOf("STR(MAX(?v))") },
                { name: "for an aggregate deep inside an expression", expression: expressionOf("(1 + SUM(?v)) * 2") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineAggregates.containsAggregate(testCase.expression);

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
                    const result = QueryEngineAggregates.containsAggregate(testCase.expression);

                    expect(result).toBe(false);
                });
            });
        });

        describe("via a query", () => {
            it("... should aggregate over all solutions without GROUP BY (AggregatesWithoutGroupBy)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 .\
                            :s3 :p 3 }";

                await execute(engine, query);

                let results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) (SUM(?v) AS ?sum) (GROUP_CONCAT(?v) AS ?all) {  ?s :p ?v . }",
                );
                expect(results.length).toBe(1);
                expect(results[0].count.value).toBe("3");
                expect(results[0].sum.value).toBe("6");
                expect(results[0].all.value.split(" ").sort()).toEqual(["1", "2", "3"]);

                // over no solutions, as defined by SPARQL 1.1
                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) (SUM(?v) AS ?sum) (AVG(?v) AS ?avg) (GROUP_CONCAT(?v) AS ?all) (MAX(?v) AS ?max) {  ?s :none ?v . }",
                );
                expect(results.length).toBe(1);
                expect(results[0].count.value).toBe("0");
                expect(results[0].sum.value).toBe("0");
                expect(results[0].avg.value).toBe("0");
                expect(results[0].all).toEqual({ token: "literal", value: "" });
                expect(results[0].max).toBeNull();
            });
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

                    const result = QueryEngineAggregates.extractAggregates(testCase.value, aggregates);

                    expect(result).toBe(testCase.value);
                    expect(aggregates).toEqual([]);
                });
            });
        });

        it("... should replace an aggregate with an internal variable and list it", () => {
            const expression = expressionOf("COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineAggregates.extractAggregates(expression, aggregates);

            expect(result).toEqual(varExpression("#aggregate0"));
            expect(aggregates).toEqual([
                { name: "#aggregate0", key: JSON.stringify(expression), expression: expression },
            ]);
        });

        it("... should number the aggregates inside an expression in order", () => {
            const expression = expressionOf("SUM(?v) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineAggregates.extractAggregates(expression, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);
            expect(result.factor).toEqual(varExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate1"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should give equal aggregates one name", () => {
            const expression = expressionOf("COUNT(?s) * COUNT(?s)");
            const aggregates = [];

            const result = QueryEngineAggregates.extractAggregates(expression, aggregates);

            expect(result.factor).toEqual(varExpression("#aggregate0"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate0"));
            expect(aggregates.length).toBe(1);
        });

        it("... should reuse the name of a listed aggregate and number new ones after it", () => {
            const listed = expressionOf("COUNT(?s)");
            const aggregates = [{ name: "#aggregate0", key: JSON.stringify(listed), expression: listed }];
            const expression = expressionOf("SUM(?v) * COUNT(?s)");

            const result = QueryEngineAggregates.extractAggregates(expression, aggregates);

            const names = aggregates.map((aggregate) => aggregate.name);
            expect(result.factor).toEqual(varExpression("#aggregate1"));
            expect(result.factors[0].expression).toEqual(varExpression("#aggregate0"));
            expect(names).toEqual(["#aggregate0", "#aggregate1"]);
        });

        it("... should copy the expression, arrays as arrays, and leave it unchanged", () => {
            const expression = expressionOf("STR(?v) * SUM(?v)");
            const original = structuredClone(expression);

            const result = QueryEngineAggregates.extractAggregates(expression, []);

            expect(result).not.toBe(expression);
            expect(result.factors).not.toBe(expression.factors);
            expect(result.factors).toEqual([jasmine.any(Object)]);
            expect(result.factor).toEqual(original.factor);
            expect(expression).toEqual(original);
        });
    });

    describe("#expressionVariables()", () => {
        it("... should collect the variables of an expression in order, with repeats", () => {
            const expression = expressionOf("?a + STR(?b) + ?a");

            const result = QueryEngineAggregates.expressionVariables(expression, []);

            expect(result).toEqual(["a", "b", "a"]);
        });

        describe("... should skip the pattern", () => {
            [
                { name: "for EXISTS", expression: expressionOf("?a && EXISTS { ?s ?p ?o }") },
                { name: "for NOT EXISTS", expression: expressionOf("?a && NOT EXISTS { ?s ?p ?o }") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineAggregates.expressionVariables(testCase.expression, []);

                    expect(result).toEqual(["a"]);
                });
            });
        });

        it("... should add the variables to the list passed in and return it", () => {
            const vars = ["x"];

            const result = QueryEngineAggregates.expressionVariables(expressionOf("?a"), vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x", "a"]);
        });

        it("... should return the list unchanged for a value that is no object", () => {
            const vars = ["x"];

            const result = QueryEngineAggregates.expressionVariables("*", vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x"]);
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

                    const result = QueryEngineAggregates.groupVariables(group);

                    expect(result).toEqual(testCase.variables);
                });
            });
        });

        it("... should return no variables for the single group of aggregates without GROUP BY", () => {
            const result = QueryEngineAggregates.groupVariables("singleGroup");

            expect(result).toEqual([]);
        });
    });

    describe("#planGroups()", () => {
        it("... should take the group variables from GROUP BY", () => {
            const unit = selectUnit("SELECT ?c ?k { ?s a ?c } GROUP BY ?c (STR(?s) AS ?k)");

            const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

            expect(plan.groupVars).toEqual(["c", "k"]);
        });

        it("... should name the projected items and evaluate neither a variable nor a single aggregate", () => {
            const unit = selectUnit("SELECT ?c (COUNT(?s) AS ?n) { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

            expect(plan.projection).toEqual([
                { name: "c", item: unit.projection[0], expression: null },
                { name: "n", item: unit.projection[1], expression: null },
            ]);
            expect(plan.aggregates).toEqual([]);
        });

        it("... should evaluate a SELECT expression with its aggregates replaced", () => {
            const unit = selectUnit("SELECT ?c ((COUNT(?s) * 2) AS ?d) { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

            const names = plan.aggregates.map((aggregate) => aggregate.name);
            expect(plan.projection[1].name).toBe("d");
            expect(plan.projection[1].expression.factor).toEqual(varExpression("#aggregate0"));
            expect(names).toEqual(["#aggregate0"]);
        });

        it("... should share an aggregate between SELECT, HAVING and ORDER BY", () => {
            const unit = selectUnit(
                "SELECT ?c ((COUNT(?s) * 2) AS ?d) { ?s a ?c } GROUP BY ?c HAVING (COUNT(?s) > 1) ORDER BY DESC(COUNT(?s))",
            );

            const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

            const names = plan.aggregates.map((aggregate) => aggregate.name);
            expect(names).toEqual(["#aggregate0"]);
            expect(plan.having.length).toBe(1);
            expect(plan.having[0].op1).toEqual(varExpression("#aggregate0"));
            expect(plan.order).toEqual([{ direction: "DESC", expression: varExpression("#aggregate0") }]);
        });

        it("... should plan no HAVING and ORDER BY without them", () => {
            const unit = selectUnit("SELECT ?c { ?s a ?c } GROUP BY ?c");

            const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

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

                    const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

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

                    const plan = QueryEngineAggregates.planGroups(unit.group, unit.projection, unit.having, unit.order);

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
                return "PREFIX : <http://example/> INSERT DATA { " + triples.join(" ") + " }";
            };

            // "class=count" strings in result order
            const classCounts = function (results) {
                return results.map(
                    (result) => result["class"].value.replace("http://example/", "") + "=" + result.count.value,
                );
            };

            it("... should order groups by an aggregate (GroupByOrderBy)", async () => {
                const engine = await createEngine();

                const select =
                    "PREFIX : <http://example/> SELECT ?class (COUNT(?s) AS ?count) { ?s a ?class } GROUP BY ?class ";

                await execute(engine, groupCountData());

                let results = await execute(engine, select + "ORDER BY ?count");
                expect(classCounts(results)).toEqual(["C1=1", "C3=2", "C2=3", "C5=9", "C4=10"]);

                results = await execute(engine, select + "ORDER BY DESC(?count)");
                expect(classCounts(results)).toEqual(["C4=10", "C5=9", "C2=3", "C3=2", "C1=1"]);

                results = await execute(engine, select + "ORDER BY DESC(?class)");
                expect(classCounts(results)).toEqual(["C5=9", "C4=10", "C3=2", "C2=3", "C1=1"]);

                // an aggregate that is not projected
                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY DESC(COUNT(?s))",
                );
                expect(results.map((r) => r["class"].value.replace("http://example/", ""))).toEqual([
                    "C4",
                    "C5",
                    "C2",
                    "C3",
                    "C1",
                ]);

                results = await execute(engine, select + "ORDER BY ?count LIMIT 2");
                expect(classCounts(results)).toEqual(["C1=1", "C3=2"]);
            });

            it("... should filter groups with HAVING (GroupByHaving)", async () => {
                const engine = await createEngine();

                const select =
                    "PREFIX : <http://example/> SELECT ?class (COUNT(?s) AS ?count) { ?s a ?class } GROUP BY ?class ";

                await execute(engine, groupCountData());

                let results = await execute(engine, select + "HAVING (COUNT(?s) > 2) ORDER BY ?count");
                expect(classCounts(results)).toEqual(["C2=3", "C5=9", "C4=10"]);

                // the SELECT alias, several conditions, lower case
                results = await execute(engine, select + "having (?count > 1) (?count < 10) ORDER BY DESC(?count)");
                expect(classCounts(results)).toEqual(["C5=9", "C2=3", "C3=2"]);

                // a group variable
                results = await execute(
                    engine,
                    select + "HAVING (?class = :C3 || ?class = :C1) ORDER BY ?count LIMIT 1",
                );
                expect(classCounts(results)).toEqual(["C1=1"]);

                // without GROUP BY: one group over all solutions
                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(*) AS ?c) { ?s a ?class } HAVING (COUNT(*) > 100)",
                );
                expect(results.length).toBe(0);

                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(*) AS ?c) { ?s a ?class } HAVING (COUNT(*) > 20)",
                );
                expect(results.length).toBe(1);
                expect(results[0].c.value).toBe("25");
            });

            it("... should reject invalid grouped queries (GroupByInvalidQueries)", async () => {
                const engine = await createEngine();

                await execute(engine, groupCountData());

                // SELECT * can't be grouped
                let err = await rejection(
                    execute(engine, "PREFIX : <http://example/> SELECT * { ?s a ?class } GROUP BY ?class"),
                );
                expect(err && err.message).toBe("Incompatible Group and Projection variables");

                // an aggregate in ORDER BY groups the solutions, so ?class must be grouped
                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> SELECT ?class { ?s a ?class } ORDER BY DESC(COUNT(?s))",
                    ),
                );
                expect(err && err.message).toBe("Incompatible Group and Projection variables");

                // ?s is neither grouped nor aggregated
                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> SELECT ?class { ?s a ?class } GROUP BY ?class HAVING (BOUND(?s))",
                    ),
                );
                expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");

                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY ?s",
                    ),
                );
                expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");

                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> SELECT (STR(?s) AS ?x) { ?s a ?class } GROUP BY ?class",
                    ),
                );
                expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");

                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> CONSTRUCT { ?class a ?class } WHERE { ?s a ?class } GROUP BY ?class HAVING (COUNT(?s) > 100)",
                    ),
                );
                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");

                err = await rejection(
                    execute(
                        engine,
                        "PREFIX : <http://example/> CONSTRUCT { ?class a ?class } WHERE { ?s a ?class } GROUP BY ?class",
                    ),
                );
                expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
            });

            it("... should evaluate aggregates inside the expressions of a grouped query (GroupByAggregatesInsideExpressions)", async () => {
                const engine = await createEngine();

                await execute(engine, groupCountData());

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?class ((COUNT(?s) * 2) AS ?double) { ?s a ?class } GROUP BY ?class HAVING (COUNT(?s) * 2 > 5) ORDER BY ?double",
                );
                expect(
                    results.map((r) => r["class"].value.replace("http://example/", "") + "=" + r["double"].value),
                ).toEqual(["C2=6", "C5=18", "C4=20"]);
            });

            it("... should keep a user variable named like an internal aggregate (GroupByAggregateNamesDoNotCollide)", async () => {
                const engine = await createEngine();

                await execute(engine, groupCountData());

                // a user variable named like an internal one keeps its own value
                const results = await execute(
                    engine,
                    'PREFIX : <http://example/> SELECT ?class (COUNT(?s) AS ?__aggregate0) { ?s a ?class } GROUP BY ?class HAVING (MAX(STR(?s)) != "") ORDER BY ?__aggregate0 LIMIT 2',
                );
                expect(results.map((r) => r.__aggregate0.value)).toEqual(["1", "2"]);
            });

            it("... should evaluate an aggregate inside an expression (AggregateInsideExpression)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 }";

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s)*2 AS ?double) {  ?s :p ?v . }",
                );
                expect(results.length).toBe(1);
                expect(results[0]["double"].value).toBe("4");
            });
        });
    });
});
