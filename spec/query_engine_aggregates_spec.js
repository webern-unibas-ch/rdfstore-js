const { createEngine, execute } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

describe("QueryEngineAggregates", () => {
    describe("#containsAggregate()", () => {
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

    describe("#planGroups()", () => {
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
