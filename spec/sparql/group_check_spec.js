const GroupCheck = require("../../src/sparql/group_check");

const { engineWith, expression, queryResults, queryRows, selectUnit, termRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection } = require("../helpers/promises_helper");

describe("GroupCheck", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(GroupCheck);

        expect(names).toEqual({
            exported: [
                "checkGroupSemantics",
                "containsAggregate",
                "expressionVariables",
                "groupProblem",
                "groupVariables",
                "implicitGroup",
                "isExistsCall",
                "projectedName",
                "ungroupedVariable",
            ],
        });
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
                // expressions, aliased variables included, are checked by ungroupedVariable
                { name: "for an expression", query: "SELECT (STR(?s) AS ?x) {} GROUP BY ?c" },
                { name: "for an alias of a variable that is not grouped", query: "SELECT (?s AS ?x) {} GROUP BY ?c" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.checkGroupSemantics(unit.group ?? "singleGroup", unit.projection);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject a projection", () => {
            [
                { name: "for all variables (SELECT *)", query: "SELECT * {} GROUP BY ?c" },
                { name: "for a variable that is not grouped", query: "SELECT ?s {} GROUP BY ?c" },
                {
                    name: "for a variable named like an Object.prototype member",
                    query: "SELECT ?toString {} GROUP BY ?c",
                },
                { name: "for a variable without GROUP BY", query: "SELECT ?s (COUNT(?s) AS ?n) {}" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.checkGroupSemantics(unit.group ?? "singleGroup", unit.projection);

                    expect(result).toBe(false);
                });
            });
        });

        it("... should accept a projected variable of the VALUES after the query", () => {
            const unit = selectUnit("SELECT ?c ?v {} GROUP BY ?c");

            const result = GroupCheck.checkGroupSemantics(unit.group, unit.projection, ["v"]);

            expect(result).toBe(true);
        });
    });

    describe("#containsAggregate()", () => {
        describe("... should find an aggregate", () => {
            [
                { name: "for an aggregate", expression: expression("COUNT(?s)") },
                { name: "for an aggregate inside an expression", expression: expression("STR(MAX(?v))") },
                { name: "for an aggregate deep inside an expression", expression: expression("(1 + SUM(?v)) * 2") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = GroupCheck.containsAggregate(testCase.expression);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should find no aggregate", () => {
            [
                { name: "for null", expression: null },
                { name: "for a value that is no object, as the * of COUNT(*)", expression: "*" },
                { name: "for an expression without an aggregate", expression: expression("STR(?v) + 1") },
                {
                    name: "for an aggregate of a subquery inside EXISTS",
                    expression: expression("EXISTS { SELECT (COUNT(*) AS ?c) {} }"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = GroupCheck.containsAggregate(testCase.expression);

                    expect(result).toBe(false);
                });
            });
        });

        describe("via a query", () => {
            it("... should aggregate over all solutions without GROUP BY (AggregatesWithoutGroupBy)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 3");

                const results = await queryResults(
                    engine,
                    "SELECT (COUNT(?s) AS ?count) (SUM(?v) AS ?sum) (GROUP_CONCAT(STR(?v)) AS ?all) {  ?s :p ?v . }",
                );
                const rows = termRows(results, ["count", "sum"]);
                const all = results[0].all.value.split(" ").sort();

                expect(rows).toEqual(["count=3^^integer sum=6^^integer"]);
                expect(all).toEqual(["1", "2", "3"]);
            });

            // the aggregate belongs to the subquery inside EXISTS, so the outer query is not grouped
            describe("... should keep a query with an aggregate only inside EXISTS ungrouped", () => {
                [
                    {
                        name: "for a SELECT expression",
                        query: "SELECT ?s (EXISTS { SELECT (COUNT(*) AS ?c) {} } AS ?e) { ?s :p ?o }",
                    },
                    {
                        name: "for ORDER BY",
                        query: "SELECT ?s { ?s :p ?o } ORDER BY (EXISTS { SELECT (COUNT(*) AS ?c) {} })",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1");

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(["s=a"]);
                    });
                });
            });
        });
    });

    describe("#expressionVariables()", () => {
        it("... should collect the variables of an expression in order, with repeats", () => {
            const expr = expression("?a + STR(?b) + ?a");

            const result = GroupCheck.expressionVariables(expr, []);

            expect(result).toEqual(["a", "b", "a"]);
        });

        describe("... should skip the variables inside", () => {
            [
                { name: "an aggregate", expression: expression("?a + COUNT(?s)") },
                { name: "an aggregate deep inside an expression", expression: expression("?a + (1 + SUM(?v)) * 2") },
                { name: "the pattern of EXISTS", expression: expression("?a && EXISTS { ?s ?p ?o }") },
                { name: "the pattern of NOT EXISTS", expression: expression("?a && NOT EXISTS { ?s ?p ?o }") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = GroupCheck.expressionVariables(testCase.expression, []);

                    expect(result).toEqual(["a"]);
                });
            });
        });

        it("... should add the variables to the list passed in and return it", () => {
            const vars = ["x"];

            const result = GroupCheck.expressionVariables(expression("?a"), vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x", "a"]);
        });

        it("... should return the list unchanged for a value that is no object", () => {
            const vars = ["x"];

            const result = GroupCheck.expressionVariables("*", vars);

            expect(result).toBe(vars);
            expect(vars).toEqual(["x"]);
        });
    });

    describe("#groupProblem()", () => {
        describe("... should give the incompatible projection", () => {
            [
                { name: "for all variables (SELECT *)", query: "SELECT * {} GROUP BY ?c" },
                { name: "for a variable that is not grouped", query: "SELECT ?s {} GROUP BY ?c" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit);

                    expect(result).toBe("Incompatible Group and Projection variables");
                });
            });
        });

        describe("... should name the variable that is neither grouped nor aggregated", () => {
            [
                { name: "for an alias of a variable", query: "SELECT (?s AS ?x) {} GROUP BY ?c" },
                { name: "for HAVING", query: "SELECT ?c {} GROUP BY ?c HAVING (BOUND(?s))" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit);

                    expect(result).toBe("Variable ?s is neither grouped nor aggregated");
                });
            });
        });

        describe("... should find no problem", () => {
            [
                { name: "for a SELECT that is not grouped", query: "SELECT ?s (STR(?o) AS ?x) {}" },
                { name: "for group variables and aggregates", query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c" },
                { name: "for an alias of a grouped variable", query: "SELECT (?c AS ?x) {} GROUP BY ?c" },
                { name: "for an alias of a SELECT alias", query: "SELECT (COUNT(?s) AS ?n) (?n AS ?m) {} GROUP BY ?c" },
                { name: "for the single group", query: "SELECT (COUNT(?s) AS ?n) {} HAVING (?n > 1)" },
                {
                    name: "for a variable of the VALUES after the query (W3C syn-group-by-values-scope-01)",
                    query: "SELECT ?c ?v {} GROUP BY ?c VALUES ?v { 1 }",
                },
                {
                    name: "for an expression over a variable of the VALUES after the query",
                    query: "SELECT ?c (STR(?v) AS ?x) {} GROUP BY ?c VALUES ?v { 1 }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit);

                    expect(result).toBe(null);
                });
            });
        });

        it("... should not take the variables of VALUES inside the pattern as grouped", () => {
            const unit = selectUnit("SELECT ?v { VALUES ?v { 1 } } GROUP BY ?c");

            const result = GroupCheck.groupProblem(unit);

            expect(result).toBe("Incompatible Group and Projection variables");
        });

        describe("via a query", () => {
            it("... should reject a projected variable that is neither grouped nor aggregated (AggregateWithUngroupedVariable)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2");

                // ?s is neither grouped nor aggregated, so the query is invalid
                const err = await rejection(queryResults(engine, "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . }"));

                expect(err && err.name).toBe("SparqlParserError");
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
                    {
                        name: "for a variable named like an Object.prototype member",
                        query: "SELECT ?toString { ?s a ?toString } GROUP BY ?s",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                        expect(err && err.message).toBe("Incompatible Group and Projection variables");
                    });
                });
            });

            it("... should give an alias of a SELECT alias", async () => {
                const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                const rows = await queryRows(
                    engine,
                    "SELECT ?class (COUNT(?s) AS ?n) (?n AS ?m) { ?s a ?class } GROUP BY ?class ORDER BY ?class",
                    ["class", "m"],
                );

                expect(rows).toEqual(["class=C1 m=1^^integer", "class=C2 m=2^^integer"]);
            });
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

                    const result = GroupCheck.groupVariables(group);

                    expect(result).toEqual(testCase.variables);
                });
            });
        });

        it("... should return no variables for the single group of aggregates without GROUP BY", () => {
            const result = GroupCheck.groupVariables("singleGroup");

            expect(result).toEqual([]);
        });
    });

    describe("#implicitGroup()", () => {
        it("... should return the conditions of GROUP BY", () => {
            const unit = selectUnit("SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c");

            const result = GroupCheck.implicitGroup(unit);

            expect(result).toBe(unit.group);
        });

        // query: a SELECT without GROUP BY
        describe("... should return the single group without GROUP BY", () => {
            [
                { name: "for an aggregate in SELECT", query: "SELECT (COUNT(?s) AS ?n) {}" },
                { name: "for an aggregate inside a SELECT expression", query: "SELECT ((COUNT(?s) + 1) AS ?n) {}" },
                { name: "for an aggregate in ORDER BY", query: "SELECT (2 AS ?x) {} ORDER BY (COUNT(?s))" },
                { name: "for HAVING", query: "SELECT (2 AS ?x) {} HAVING (2 > 1)" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.implicitGroup(unit);

                    expect(result).toBe("singleGroup");
                });
            });
        });

        describe("... should return null for a unit that is not grouped", () => {
            [
                { name: "for variables", query: "SELECT ?s {} ORDER BY ?s" },
                { name: "for all variables (SELECT *)", query: "SELECT * {}" },
                { name: "for an expression", query: "SELECT (STR(?s) AS ?x) {}" },
                // the parser gives ASK and CONSTRUCT no projection
                { name: "for an ASK", query: "ASK { ?s ?p ?o }" },
                { name: "for a CONSTRUCT", query: "CONSTRUCT WHERE { ?s ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.implicitGroup(unit);

                    expect(result).toBe(null);
                });
            });
        });
    });

    describe("#isExistsCall()", () => {
        describe("... should give true", () => {
            [
                { name: "for EXISTS", text: "EXISTS { ?s ?p ?o }" },
                { name: "for NOT EXISTS", text: "NOT EXISTS { ?s ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = GroupCheck.isExistsCall(expression(testCase.text));

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false", () => {
            [
                { name: "for another built-in call", text: "BOUND(?x)" },
                { name: "for a negated EXISTS", text: "!EXISTS { ?s ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = GroupCheck.isExistsCall(expression(testCase.text));

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#projectedName()", () => {
        // query: a SELECT with one projected item; binds: the name it binds
        describe("... should return the name a projected item binds", () => {
            [
                { name: "for a variable", query: "SELECT ?s {}", binds: "s" },
                { name: "for an aliased variable", query: "SELECT (?s AS ?x) {}", binds: "x" },
                { name: "for an aliased expression", query: "SELECT (STR(?s) AS ?x) {}", binds: "x" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.projectedName(unit.projection[0]);

                    expect(result).toBe(testCase.binds);
                });
            });
        });
    });

    describe("#ungroupedVariable()", () => {
        // query: a grouped SELECT; variable: the first variable outside the group's scope
        describe("... should name the first variable that is neither grouped nor aggregated", () => {
            [
                { name: "for a SELECT expression", query: "SELECT ?c (STR(?s) AS ?x) {} GROUP BY ?c", variable: "s" },
                { name: "for HAVING", query: "SELECT ?c {} GROUP BY ?c HAVING (BOUND(?s))", variable: "s" },
                { name: "for ORDER BY", query: "SELECT ?c {} GROUP BY ?c ORDER BY ?s", variable: "s" },
                { name: "for the first of two", query: "SELECT ?c ((?a + ?b) AS ?x) {} GROUP BY ?c", variable: "a" },
                { name: "for the single group", query: "SELECT (COUNT(?s) AS ?n) {} HAVING (?v > 1)", variable: "v" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.ungroupedVariable(
                        unit.group ?? "singleGroup",
                        unit.projection,
                        unit.having,
                        unit.order,
                    );

                    expect(result).toBe(testCase.variable);
                });
            });
        });

        describe("... should find no ungrouped variable", () => {
            [
                { name: "for a group variable", query: "SELECT ?c {} GROUP BY ?c ORDER BY ?c" },
                {
                    name: "for the alias of a grouped expression",
                    query: "SELECT ?k {} GROUP BY (STR(?c) AS ?k) ORDER BY ?k",
                },
                { name: "for a SELECT alias", query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c HAVING (?n > 1)" },
                { name: "for a single aggregate", query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c" },
                {
                    name: "for a variable inside an aggregate",
                    query: "SELECT ?c ((COUNT(?s) + 1) AS ?n) {} GROUP BY ?c",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.ungroupedVariable(unit.group, unit.projection, unit.having, unit.order);

                    expect(result).toBe(null);
                });
            });
        });

        // valuesVars: the variables of the VALUES after the query, joined after HAVING (SPARQL 1.1 18.2.4.3)
        describe("... should take the variables of the VALUES after the query", () => {
            [
                {
                    name: "as grouped in SELECT and ORDER BY",
                    query: "SELECT ?c (STR(?v) AS ?x) {} GROUP BY ?c ORDER BY ?v",
                    variable: null,
                },
                { name: "as ungrouped in HAVING", query: "SELECT ?c {} GROUP BY ?c HAVING (?v > 1)", variable: "v" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.ungroupedVariable(unit.group, unit.projection, unit.having, unit.order, [
                        "v",
                    ]);

                    expect(result).toBe(testCase.variable);
                });
            });
        });

        describe("via a query", () => {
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
                        const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                        expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");
                    });
                });
            });
        });
    });
});
