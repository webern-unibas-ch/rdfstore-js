const GroupCheck = require("../../src/sparql/group_check");
const SparqlParser = require("../../src/sparql/parser");

const { engineWith, expression, queryResults, queryRows, selectUnit, termRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection } = require("../helpers/promises_helper");

describe("GroupCheck", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(GroupCheck);

        expect(names).toEqual({
            exported: [
                "aggregateProblem",
                "checkGroupSemantics",
                "containsAggregate",
                "expressionVariables",
                "groupProblem",
                "groupVariables",
                "implicitGroup",
                "isExistsCall",
                "projectedName",
                "templateVariables",
                "unboundVariable",
                "visibleVariables",
            ],
        });
    });

    describe("#aggregateProblem()", () => {
        // query: a query with an aggregate where SPARQL 1.1 doesn't allow one; message: the problem
        describe("... should find an aggregate outside SELECT, HAVING and ORDER BY", () => {
            [
                {
                    name: "for FILTER",
                    query: "SELECT * { ?s ?p ?o FILTER(COUNT(?o) > 1) }",
                    message: "Aggregates are not allowed in FILTER",
                },
                {
                    name: "for FILTER with an aggregate without brackets",
                    query: "SELECT * { ?s ?p ?o FILTER COUNT(?o) }",
                    message: "Aggregates are not allowed in FILTER",
                },
                {
                    name: "for BIND",
                    query: "SELECT * { ?s ?p ?o BIND(COUNT(?o) AS ?c) }",
                    message: "Aggregates are not allowed in BIND",
                },
                {
                    name: "for a GROUP BY condition",
                    query: "SELECT ?s { ?s ?p ?o } GROUP BY (COUNT(?o) AS ?c)",
                    message: "Aggregates are not allowed in GROUP BY",
                },
                {
                    name: "for a GROUP BY condition without brackets",
                    query: "SELECT ?s { ?s ?p ?o } GROUP BY COUNT(?o)",
                    message: "Aggregates are not allowed in GROUP BY",
                },
                {
                    name: "for an aggregate inside another one",
                    query: "SELECT (COUNT(SUM(?o)) AS ?c) { ?s ?p ?o }",
                    message: "Aggregates are not allowed inside an aggregate",
                },
                {
                    name: "for a FILTER inside EXISTS",
                    query: "SELECT * { ?s ?p ?o FILTER EXISTS { ?s ?p ?x FILTER(MAX(?x) > 1) } }",
                    message: "Aggregates are not allowed in FILTER",
                },
                {
                    name: "for a FILTER inside a subquery",
                    query: "SELECT * { { SELECT ?s { ?s ?p ?o FILTER(SUM(?o) > 1) } } }",
                    message: "Aggregates are not allowed in FILTER",
                },
                {
                    name: "for a FILTER in the WHERE clause of an update",
                    query: "DELETE { ?s ?p ?o } WHERE { ?s ?p ?o FILTER(COUNT(?o) > 1) }",
                    message: "Aggregates are not allowed in FILTER",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const tree = SparqlParser.parse(testCase.query);

                    const result = GroupCheck.aggregateProblem(tree);

                    expect(result).toBe(testCase.message);
                });
            });
        });

        describe("... should find no problem", () => {
            [
                {
                    name: "for aggregates in SELECT, HAVING and ORDER BY",
                    query: "SELECT ?s (COUNT(?o) AS ?c) { ?s ?p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1) ORDER BY DESC(SUM(?o))",
                },
                {
                    name: "for the aggregates of a subquery",
                    query: "SELECT * { { SELECT ?s (COUNT(?o) AS ?c) { ?s ?p ?o } GROUP BY ?s } }",
                },
                {
                    name: "for the aggregates of a subquery inside a FILTER EXISTS",
                    query: "SELECT * { ?s ?p ?o FILTER EXISTS { SELECT (COUNT(*) AS ?c) {} } }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const tree = SparqlParser.parse(testCase.query);

                    const result = GroupCheck.aggregateProblem(tree);

                    expect(result).toBe(null);
                });
            });
        });

        describe("via a query", () => {
            it("... should reject the query before it runs", async () => {
                const engine = await engineWith(":a :p 1, 2");

                const err = await rejection(queryResults(engine, "SELECT * { ?s :p ?o FILTER(COUNT(?o) > 1) }"));

                expect(err && err.name).toBe("SparqlParserError");
                expect(err && err.message).toBe("Aggregates are not allowed in FILTER");
            });

            it("... should leave the store unchanged for an update", async () => {
                const engine = await engineWith(":a :p 1, 2");

                await rejection(queryResults(engine, "DELETE { ?s :p ?o } WHERE { ?s :p ?o BIND(COUNT(?o) AS ?c) }"));
                const rows = await queryRows(engine, "SELECT ?o { :a :p ?o } ORDER BY ?o", ["o"]);

                expect(rows).toEqual(["o=1^^integer", "o=2^^integer"]);
            });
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
                // expressions, aliased variables included, are checked by groupProblem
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

        // parseSelect gives ASK and CONSTRUCT an empty SELECT list
        it("... should accept an empty SELECT list", () => {
            const unit = selectUnit("SELECT ?c {} GROUP BY ?c");

            const result = GroupCheck.checkGroupSemantics(unit.group, []);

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

        // the variable of the pattern doesn't help a SELECT expression: SPARQL 1.1 11.4
        it("... should name a variable of a SELECT expression that is neither grouped nor aggregated", () => {
            const unit = selectUnit("SELECT (?s AS ?x) {} GROUP BY ?c");

            const result = GroupCheck.groupProblem(unit, ["c", "s"]);

            expect(result).toBe("Variable ?s is neither grouped nor aggregated");
        });

        // HAVING comes before the SELECT expressions and the VALUES after the query (SPARQL 1.1 18.2.4.1), so their
        // variables would be unbound in it. patternVars: the variables in scope of the pattern
        describe("... should name a variable of HAVING that is not bound before it", () => {
            [
                {
                    name: "for a SELECT alias",
                    query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c HAVING (?n > 1)",
                    patternVars: ["c", "s"],
                    message: "Variable ?n is not bound before HAVING",
                },
                {
                    name: "for a SELECT alias of the single group",
                    query: "SELECT (COUNT(?s) AS ?n) {} HAVING (?n > 1)",
                    patternVars: ["s"],
                    message: "Variable ?n is not bound before HAVING",
                },
                {
                    name: "for a variable of the VALUES after the query",
                    query: "SELECT ?c {} GROUP BY ?c HAVING (?v > 1) VALUES ?v { 1 }",
                    patternVars: ["c"],
                    message: "Variable ?v is not bound before HAVING",
                },
                {
                    name: "for a variable that is not in the pattern",
                    query: "SELECT ?c {} GROUP BY ?c HAVING (BOUND(?s))",
                    patternVars: ["c"],
                    message: "Variable ?s is not bound before HAVING",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit, testCase.patternVars);

                    expect(result).toBe(testCase.message);
                });
            });
        });

        it("... should name a variable of ORDER BY that is not bound before it", () => {
            const unit = selectUnit("SELECT ?c {} GROUP BY ?c ORDER BY ?s");

            const result = GroupCheck.groupProblem(unit, ["c"]);

            expect(result).toBe("Variable ?s is not bound before ORDER BY");
        });

        // after grouping only the group variables and the VALUES after the query are bound, and a template can't hold
        // an aggregate; SPARQL 1.1 would leave out every triple with the variable (16.2)
        describe("... should name a variable of a CONSTRUCT template that is neither grouped nor bound by VALUES", () => {
            [
                {
                    name: "for a variable of the pattern",
                    query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o } GROUP BY ?s",
                    variable: "o",
                },
                {
                    name: "for the short form (CONSTRUCT WHERE)",
                    query: "CONSTRUCT WHERE { ?s :p ?o } GROUP BY ?s",
                    variable: "o",
                },
                {
                    name: "for the single group of HAVING",
                    query: "CONSTRUCT { ?s :p :o } WHERE { ?s :p ?o } HAVING (COUNT(?o) > 1)",
                    variable: "s",
                },
                {
                    name: "for the single group of an aggregate in ORDER BY",
                    query: "CONSTRUCT { :s :p ?o } WHERE { ?s :p ?o } ORDER BY (COUNT(?o))",
                    variable: "o",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit, ["s", "o"]);

                    expect(result).toBe(
                        "Variable ?" + testCase.variable + " of the template is neither grouped nor bound by VALUES",
                    );
                });
            });
        });

        // patternVars: the variables in scope of the pattern
        describe("... should find no problem", () => {
            [
                { name: "for a SELECT that is not grouped", query: "SELECT ?s (STR(?o) AS ?x) {}", patternVars: [] },
                {
                    name: "for group variables and aggregates",
                    query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c",
                    patternVars: ["c", "s"],
                },
                {
                    name: "for an alias of a grouped variable",
                    query: "SELECT (?c AS ?x) {} GROUP BY ?c",
                    patternVars: ["c"],
                },
                {
                    name: "for an alias of a SELECT alias",
                    query: "SELECT (COUNT(?s) AS ?n) (?n AS ?m) {} GROUP BY ?c",
                    patternVars: ["c", "s"],
                },
                {
                    name: "for a variable of the VALUES after the query (W3C syn-group-by-values-scope-01)",
                    query: "SELECT ?c ?v {} GROUP BY ?c VALUES ?v { 1 }",
                    patternVars: ["c"],
                },
                {
                    name: "for an expression over a variable of the VALUES after the query",
                    query: "SELECT ?c (STR(?v) AS ?x) {} GROUP BY ?c VALUES ?v { 1 }",
                    patternVars: ["c"],
                },
                // SAMPLE of it, SPARQL 1.1 18.2.4.1
                {
                    name: "for a variable of the pattern in HAVING",
                    query: "SELECT ?c {} GROUP BY ?c HAVING (BOUND(?s))",
                    patternVars: ["c", "s"],
                },
                {
                    name: "for a variable of the pattern in ORDER BY",
                    query: "SELECT ?c {} GROUP BY ?c ORDER BY ?s",
                    patternVars: ["c", "s"],
                },
                {
                    name: "for a SELECT alias and a variable of the VALUES after the query in ORDER BY",
                    query: "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c ORDER BY ?n ?v VALUES ?v { 1 }",
                    patternVars: ["c", "s"],
                },
                // the pattern of an EXISTS is evaluated with the group's scope
                {
                    name: "for a variable inside an EXISTS of HAVING",
                    query: "SELECT ?c {} GROUP BY ?c HAVING EXISTS { ?c ?p ?n }",
                    patternVars: ["c"],
                },
                {
                    name: "for a CONSTRUCT that is not grouped",
                    query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o }",
                    patternVars: ["s", "o"],
                },
                {
                    name: "for a grouped variable in a CONSTRUCT template",
                    query: "CONSTRUCT { ?s :p :o } WHERE { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1)",
                    patternVars: ["s", "o"],
                },
                {
                    name: "for the alias of a grouped expression in a CONSTRUCT template",
                    query: "CONSTRUCT { ?k :p :o } WHERE { ?s :p ?o } GROUP BY (STR(?s) AS ?k)",
                    patternVars: ["s", "o"],
                },
                {
                    name: "for a variable of the VALUES after the query in a CONSTRUCT template (W3C values-construct-group-by)",
                    query: "CONSTRUCT { ?s :rank ?rank } WHERE { ?s ?p ?o } GROUP BY ?s VALUES (?s ?rank) { (:a 1) }",
                    patternVars: ["s", "p", "o"],
                },
                {
                    name: "for a CONSTRUCT template without variables",
                    query: "CONSTRUCT { :s :p :o } WHERE { ?s :p ?o } HAVING (COUNT(?o) > 1)",
                    patternVars: ["s", "o"],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = selectUnit(testCase.query);

                    const result = GroupCheck.groupProblem(unit, testCase.patternVars);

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

            describe("... should reject a variable of HAVING that is not bound before it", () => {
                [
                    {
                        name: "for a SELECT alias",
                        query: "SELECT ?class (COUNT(?s) AS ?n) { ?s a ?class } GROUP BY ?class HAVING (?n > 1)",
                        message: "Variable ?n is not bound before HAVING",
                    },
                    {
                        name: "for a SELECT alias in an EXISTS of HAVING",
                        query: "SELECT ?class (COUNT(?s) AS ?n) { ?s a ?class } GROUP BY ?class HAVING (EXISTS { ?class :p ?x } && ?n > 1)",
                        message: "Variable ?n is not bound before HAVING",
                    },
                    {
                        name: "for a SELECT alias in a subquery of a CONSTRUCT",
                        query: "CONSTRUCT { ?class :n ?n } WHERE { SELECT ?class (COUNT(?s) AS ?n) { ?s a ?class } GROUP BY ?class HAVING (?n > 1) }",
                        message: "Variable ?n is not bound before HAVING",
                    },
                    {
                        name: "for a variable of the VALUES after the query",
                        query: "SELECT ?class { ?s a ?class } GROUP BY ?class HAVING (BOUND(?v)) VALUES ?v { 1 }",
                        message: "Variable ?v is not bound before HAVING",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                        const err = await rejection(queryResults(engine, testCase.query));

                        expect(err && err.name).toBe("SparqlParserError");
                        expect(err && err.message).toBe(testCase.message);
                    });
                });
            });

            it("... should reject a variable of ORDER BY that is not bound before it", async () => {
                const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                const err = await rejection(
                    queryResults(engine, "SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY ?x"),
                );

                expect(err && err.name).toBe("SparqlParserError");
                expect(err && err.message).toBe("Variable ?x is not bound before ORDER BY");
            });

            it("... should reject a variable of a CONSTRUCT template that is not grouped", async () => {
                const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                const err = await rejection(
                    queryResults(engine, "CONSTRUCT { ?class :member ?s } WHERE { ?s a ?class } GROUP BY ?class"),
                );

                expect(err && err.name).toBe("SparqlParserError");
                expect(err && err.message).toBe("Variable ?s of the template is neither grouped nor bound by VALUES");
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

    describe("#templateVariables()", () => {
        it("... should return the variables of each template triple in order", () => {
            const unit = selectUnit("CONSTRUCT { ?s ?p ?o . ?o :q ?x } WHERE {}");

            const result = GroupCheck.templateVariables(unit.template);

            expect(result).toEqual(["s", "p", "o", "o", "x"]);
        });

        // the triples of a blank node property list or a collection are triples of the template
        it("... should return the variables inside blank node property lists and collections", () => {
            const unit = selectUnit("CONSTRUCT { ?s :p [ :q ?x ] ; :r ( ?y ) } WHERE {}");

            const result = GroupCheck.templateVariables(unit.template);

            expect(result).toEqual(jasmine.arrayWithExactContents(["s", "s", "x", "y"]));
        });

        it("... should return no variables for a template of constants and blank nodes", () => {
            const unit = selectUnit("CONSTRUCT { :s :p _:b . [] :q 1 } WHERE {}");

            const result = GroupCheck.templateVariables(unit.template);

            expect(result).toEqual([]);
        });
    });

    describe("#unboundVariable()", () => {
        // text: one expression; visible: the variables bound where it is evaluated
        describe("... should name the first variable outside the visible ones", () => {
            [
                { name: "for a variable", text: "STR(?s)", visible: ["c"], variable: "s" },
                { name: "for the first of two", text: "?a + ?b", visible: [], variable: "a" },
                { name: "for a variable of BOUND", text: "BOUND(?s)", visible: ["c"], variable: "s" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const expressions = [expression(testCase.text)];

                    const result = GroupCheck.unboundVariable(expressions, new Set(testCase.visible));

                    expect(result).toBe(testCase.variable);
                });
            });
        });

        // text: one expression; visible: the variables bound where it is evaluated
        describe("... should give null", () => {
            [
                { name: "for visible variables", text: "?c + ?d", visible: ["c", "d"] },
                { name: "for a variable inside an aggregate", text: "COUNT(?s) + 1", visible: [] },
                { name: "for a variable inside an EXISTS", text: "EXISTS { ?s ?p ?o }", visible: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const expressions = [expression(testCase.text)];

                    const result = GroupCheck.unboundVariable(expressions, new Set(testCase.visible));

                    expect(result).toBe(null);
                });
            });
        });

        // a projected variable has no expression
        it("... should give null for no expression", () => {
            const result = GroupCheck.unboundVariable([undefined], new Set());

            expect(result).toBe(null);
        });

        describe("via a query", () => {
            it("... should reject a SELECT expression over a variable that is neither grouped nor aggregated (GroupByInvalidQueries)", async () => {
                const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                const err = await rejection(
                    queryResults(engine, "SELECT (STR(?s) AS ?x) { ?s a ?class } GROUP BY ?class"),
                );

                expect(err && err.name).toBe("SparqlParserError");
                expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");
            });
        });
    });

    describe("#visibleVariables()", () => {
        // the group variables c and k, the projected names c and n, the variable v of the VALUES after the query
        const query = "SELECT ?c (COUNT(?s) AS ?n) {} GROUP BY ?c (STR(?s) AS ?k)";

        it("... should give HAVING only the group variables", () => {
            const unit = selectUnit(query);

            const result = GroupCheck.visibleVariables(unit.group, unit.projection, ["v"]);
            const having = [...result.having];

            expect(having).toEqual(["c", "k"]);
        });

        // SELECT more leniently than SPARQL 1.1 11.4, which allows no SELECT alias in a SELECT expression
        it("... should give SELECT and ORDER BY the group variables, the projected names and the variables of the VALUES after the query", () => {
            const unit = selectUnit(query);

            const result = GroupCheck.visibleVariables(unit.group, unit.projection, ["v"]);
            const select = [...result.select];
            const order = [...result.order];

            expect(select).toEqual(["c", "k", "n", "v"]);
            expect(order).toEqual(["c", "k", "n", "v"]);
        });

        it("... should give HAVING no variables for the single group", () => {
            const unit = selectUnit("SELECT (COUNT(?s) AS ?n) {}");

            const result = GroupCheck.visibleVariables("singleGroup", unit.projection, []);
            const having = [...result.having];

            expect(having).toEqual([]);
        });
    });
});
