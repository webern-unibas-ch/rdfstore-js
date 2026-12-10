const { AbstractQueryTree } = require("../src/abstract_query_tree");
const QueryEngineAggregates = require("../src/query_engine_aggregates");
const QueryEngineGrouping = require("../src/query_engine_grouping");
const { checkQueries, createEngine, engineWith, execute, queryRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

const XSD = "http://www.w3.org/2001/XMLSchema#";

const iri = (value) => ({ token: "uri", value: value });
const literal = (value, type, lang) => ({ token: "literal", value: value, type: type, lang: lang });

// the environment of a query run; terms are passed as objects, which the engine uses without the lexicon
const queryEnv = () => ({ outCache: {}, blanks: {}, namespaces: {}, base: null });

// the parsed SELECT, for its projection, GROUP BY, HAVING and ORDER BY
const selectUnit = (query) => new AbstractQueryTree().parseQueryString(query).units[0];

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
                    first: { v: literal("1", XSD + "integer") },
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
                    first: { v: iri("http://example/a") },
                    second: { v: literal("http://example/a") },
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
            const bindings = [{ v: iri("http://example/a") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("(STR(?v) AS ?k)"));

            expect(groups).toEqual([[bindings[0]]]);
            expect(bindings[0].k).toEqual(jasmine.objectContaining({ token: "literal", value: "http://example/a" }));
        });

        it("... should keep the value of a grouped expression without an alias under groupCondition<n>", async () => {
            const engine = await createEngine();
            const bindings = [{ s: literal("x"), v: literal("y", null, "en") }];

            const groups = await groupSolutionPromise(engine, bindings, groupOf("?s LANG(?v)"));

            expect(groups).toEqual([[bindings[0]]]);
            expect(bindings[0].groupCondition1).toEqual(jasmine.objectContaining({ token: "literal", value: "en" }));
        });

        // LANG() of an IRI is an error
        describe("... should drop a solution whose grouped expression is an error", () => {
            [
                { name: "for an aliased expression", group: "(LANG(?v) AS ?k)" },
                { name: "for an expression without an alias", group: "LANG(?v)" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const bindings = [{ v: iri("http://example/a") }, { v: literal("x", null, "en") }];

                    const groups = await groupSolutionPromise(engine, bindings, groupOf(testCase.group));

                    expect(groups).toEqual([[bindings[1]]]);
                });
            });
        });

        describe("via a query", () => {
            it("... should project a grouped variable under an alias (AliasedVar)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s1 :q 9 .\
                            :s2 :p 2 . }";

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (?s AS ?t) {  ?s :p ?v . } GROUP BY ?s",
                );
                expect(results.length).toBe(2);
                expect(results[0].t.value).toBe("http://example/s1");
                expect(results[1].t.value).toBe("http://example/s2");
            });

            it("... should group by a function call (GroupByFunctionCall)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 .\
                            :s3 :p 2 }";

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY STR(?v)",
                );
                expect(results.length).toBe(2);

                const counts = [results[0].count.value, results[1].count.value].sort();
                expect(counts).toEqual(["1", "2"]);
            });

            it("... should keep a group key whose first value is an error (GroupByFunctionCallFirstSolutionError)", async () => {
                const engine = await createEngine();

                // LANG() of an IRI is an error. With this data an IRI solution comes first,
                // and it must not drop the clause from the group key
                const query =
                    'PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :p <http://example/iri1> .\
                            :e :p <http://example/iri2> .\
                            :b :p "x"@en .\
                            :c :p "y"@fr .\
                            :d :p "z"@fr }';

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY LANG(?v)",
                );
                expect(results.length).toBe(2);

                const counts = [results[0].count.value, results[1].count.value].sort();
                expect(counts).toEqual(["1", "2"]);
            });

            it("... should keep the group keys of several expressions apart (GroupByKeysDoNotCollide)", async () => {
                const engine = await createEngine();

                const query =
                    'PREFIX : <http://example/>\
                            INSERT DATA {\
                            :e :q "a" .\
                            :e :r "bc" .\
                            :f :q "ab" .\
                            :f :r "c" }';

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) {  ?s :q ?a . ?s :r ?b . } GROUP BY STR(?a) STR(?b)",
                );
                expect(results.length).toBe(2);
                expect(results[0].count.value).toBe("1");
                expect(results[1].count.value).toBe("1");
            });

            it("... should group by an aliased expression (GroupByAliasedExpression)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 .\
                            :s3 :p 2 }";

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?key (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY (STR(?v) AS ?key)",
                );
                expect(results.length).toBe(2);

                const counts = {};
                for (let i = 0; i < results.length; i++) {
                    counts[results[i].key.value] = results[i].count.value;
                }
                expect(counts).toEqual({ 1: "1", 2: "2" });
            });

            it("... should group by a bracketed expression without an alias (GroupByBracketedExpressionWithoutAlias)", async () => {
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 .\
                            :s3 :p 2 }";

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?s) AS ?count) {  ?s :p ?v . } GROUP BY (STR(?v))",
                );
                expect(results.length).toBe(2);

                const counts = [results[0].count.value, results[1].count.value].sort();
                expect(counts).toEqual(["1", "2"]);
            });

            it("... should apply LIMIT and OFFSET to groups (GroupByWithSolutionModifiers)", async () => {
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
                    "PREFIX : <http://example/> SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s LIMIT 1",
                );
                expect(results.length).toBe(1);

                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s OFFSET 1",
                );
                expect(results.length).toBe(2);

                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT DISTINCT (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s",
                );
                expect(results.length).toBe(1);
                expect(results[0].count.value).toBe("1");

                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (COUNT(?v) AS ?count) {  ?s :p ?v . } LIMIT 0",
                );
                expect(results.length).toBe(0);
            });
        });
    });

    describe("#groupScope()", () => {
        // a group of two solutions of the class :c
        const twoSolutions = () => [
            { c: iri("http://example/c"), s: iri("http://example/s1"), v: literal("a") },
            { c: iri("http://example/c"), s: iri("http://example/s2"), v: literal("b") },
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

            expect(scope.n).toEqual({ token: "literal", type: XSD + "integer", value: "2" });
        });

        it("... should compute the aggregates of the plan and evaluate an expression on them", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT ((COUNT(?s) * 2) AS ?d) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

            expect(scope["#aggregate0"]).toEqual({ token: "literal", type: XSD + "integer", value: "2" });
            expect(scope.d).toEqual(jasmine.objectContaining({ token: "literal", value: "4" }));
        });

        it("... should evaluate an expression on the group variables", async () => {
            const engine = await createEngine();
            const plan = planOf("SELECT (STR(?c) AS ?x) {} GROUP BY ?c");

            const scope = engine.groupScope(plan, twoSolutions(), null, queryEnv());

            expect(scope.x).toEqual(jasmine.objectContaining({ token: "literal", value: "http://example/c" }));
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

        describe("via a query", () => {
            // data: the triples inserted into the default graph; values: the aggregate of each group (:s1, :s2)
            [
                {
                    name: "... should compute MAX per group (GroupMax1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (MAX(?v) AS ?maxv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "maxv",
                    values: ["9", "2"],
                },
                {
                    name: "... should compute MIN per group (GroupMin1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (MIN(?v) AS ?minv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "minv",
                    values: ["1", "0"],
                },
                {
                    name: "... should compute COUNT per group (GroupCount1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT(?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "count",
                    values: ["3", "2"],
                },
                {
                    name: "... should compute COUNT(DISTINCT) per group (GroupCountDistinct1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT( distinct ?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "count",
                    values: ["2", "2"],
                },
                {
                    name: "... should compute AVG(DISTINCT) per group (GroupAvg1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG( distinct ?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "avg",
                    values: ["2", "6"],
                },
                {
                    name: "... should compute AVG per group (GroupAvg2)",
                    data: ":s1 :p 2 . :s1 :q 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG(?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "avg",
                    values: ["2.5", "6"],
                },
                {
                    name: "... should compute SUM(DISTINCT) per group (GroupSum1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM( distinct ?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "sum",
                    values: ["4", "12"],
                },
                {
                    name: "... should compute SUM per group (GroupSum2)",
                    data: ":s1 :p 2 . :s1 :q 3.5 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM(?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "sum",
                    values: ["5.5", "12"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const prefix = "PREFIX : <http://example/> ";

                    await execute(engine, prefix + "INSERT DATA { " + testCase.data + " }");

                    const results = await execute(engine, prefix + testCase.query);
                    const values = results.map((result) => result[testCase.variable].value);
                    expect(values).toEqual(testCase.values);
                });
            });

            it("... should concatenate the values of each group with GROUP_CONCAT (GroupConcat1)", async () => {
                const engine = await createEngine();

                const query =
                    'PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p "1" .\
                            :s1 :p "22" .\
                            :s2 :p "3" }';

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?s (GROUP_CONCAT(?o) AS ?concat) {  ?s :p ?o . } GROUP BY ?s",
                );
                expect(results.length).toBe(2);

                const concats = {};
                for (let i = 0; i < results.length; i++) {
                    concats[results[i].s.value] = results[i].concat;
                }
                expect(concats["http://example/s1"].value.split(" ").sort()).toEqual(["1", "22"]);
                expect(Object.keys(concats["http://example/s1"]).sort()).toEqual(["token", "value"]);
                expect(concats["http://example/s2"].value).toBe("3");
            });

            it("... should use the SEPARATOR of GROUP_CONCAT (GroupConcat2)", async () => {
                const engine = await createEngine();

                const query =
                    'PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p "1" .\
                            :s1 :p "22" .\
                            :s1 :p "333" }';

                await execute(engine, query);

                let results = await execute(
                    engine,
                    'PREFIX : <http://example/> SELECT (GROUP_CONCAT(?o ; SEPARATOR="|") AS ?concat) {  ?s :p ?o . } GROUP BY ?s',
                );
                expect(results.length).toBe(1);
                expect(results[0].concat.value.split("|").sort()).toEqual(["1", "22", "333"]);

                // keywords are case-insensitive
                results = await execute(
                    engine,
                    'PREFIX : <http://example/> SELECT (group_concat(?o ; Separator=",") AS ?concat) {  ?s :p ?o . } GROUP BY ?s',
                );
                expect(results[0].concat.value.split(",").sort()).toEqual(["1", "22", "333"]);
            });

            it("... should concatenate distinct values with GROUP_CONCAT(DISTINCT) (GroupConcatDistinct)", async () => {
                const engine = await createEngine();

                const query =
                    'PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p "a" .\
                            :s1 :q "a" .\
                            :s1 :p "b" }';

                await execute(engine, query);

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT (GROUP_CONCAT(?o) AS ?all) (GROUP_CONCAT(DISTINCT ?o) AS ?distinct) {  ?s ?p ?o . } GROUP BY ?s",
                );
                expect(results.length).toBe(1);
                expect(results[0].all.value.split(" ").sort()).toEqual(["a", "a", "b"]);
                expect(results[0].distinct.value.split(" ").sort()).toEqual(["a", "b"]);
            });

            it("... should count distinct solutions with COUNT(DISTINCT *) (CountDistinctStar)", async () => {
                await checkQueries(":a :p 1 . :a :p 2 . :b :p 1", [
                    [
                        "SELECT (COUNT(DISTINCT *) AS ?c) (COUNT(*) AS ?n) { { ?s :p ?o } UNION { ?s :p ?o } }",
                        ["c", "n"],
                        ["c=3^^integer n=6^^integer"],
                    ],
                    [
                        "SELECT ?s (COUNT(DISTINCT *) AS ?c) { { ?s :p ?o } UNION { ?s :p ?o } } GROUP BY ?s ORDER BY ?s",
                        ["s", "c"],
                        ["s=a c=2^^integer", "s=b c=1^^integer"],
                    ],
                ]);
            });

            it("... should count literals apart whose value, datatype and language tag run into each other", async () => {
                await checkQueries(':a :p "chat"@en , "chaten" , "1"^^:t , "1http://example/t"', [
                    [
                        "SELECT (COUNT(DISTINCT ?o) AS ?c) (COUNT(DISTINCT *) AS ?d) { :a :p ?o }",
                        ["c", "d"],
                        ["c=4^^integer d=4^^integer"],
                    ],
                ]);
            });

            it("... should leave SUM and AVG unbound for values that are no numbers (SumAvgTypeErrors)", async () => {
                await checkQueries(':a :v 1 , 2 , "a" . :b :v 3 , 4 . :c :k 1 ; :n 3 . :d :k 1 ; :n 5 . :e :k 1', [
                    // a value that is no number makes SUM and AVG unbound
                    [
                        "SELECT ?s (SUM(?o) AS ?sum) (SUM(DISTINCT ?o) AS ?sd) (AVG(?o) AS ?avg) { ?s :v ?o } GROUP BY ?s ORDER BY ?s",
                        ["s", "sum", "sd", "avg"],
                        ["s=a sum=- sd=- avg=-", "s=b sum=7^^integer sd=7^^integer avg=3.5^^decimal"],
                    ],
                    // unbound values are skipped, also by COUNT
                    [
                        "SELECT (SUM(?o) AS ?sum) (AVG(?o) AS ?avg) (COUNT(?o) AS ?n) { ?s :k ?k OPTIONAL { ?s :n ?o } }",
                        ["sum", "avg", "n"],
                        ["sum=8^^integer avg=4^^decimal n=2^^integer"],
                    ],
                    // AVG of no values is 0, as for an empty group
                    ["SELECT (AVG(?o) AS ?avg) { ?s :k ?k OPTIONAL { ?s :zz ?o } }", ["avg"], ["avg=0^^integer"]],
                ]);
            });

            it("... should leave AVG unbound for a group whose value is an IRI", async () => {
                const engine = await engineWith(":b :p 2 . :d :p :u");

                const rows = await queryRows(engine, "SELECT ?s (AVG(?v) AS ?a) { ?s :p ?v } GROUP BY ?s ORDER BY ?s", [
                    "s",
                    "a",
                ]);
                expect(rows).toEqual(["s=b a=2^^decimal", "s=d a=-"]);
            });

            it("... should skip unbound values in GROUP_CONCAT (GroupConcatUnbound)", async () => {
                // an unbound value is skipped (it crashed the process)
                await checkQueries(':c :k 1 ; :n "x" . :e :k 1', [
                    ["SELECT (GROUP_CONCAT(?o) AS ?g) { ?s :k ?k OPTIONAL { ?s :n ?o } }", ["g"], ["g=x"]],
                ]);
            });

            it("... should order mixed types for MIN and MAX like ORDER BY (MinMaxMixedTypes)", async () => {
                // MIN and MAX follow the ORDER BY order (IRIs before literals without a datatype before typed literals), whatever the insertion order
                const query = "SELECT (MIN(?o) AS ?min) (MAX(?o) AS ?max) { ?s :v ?o }";
                await checkQueries(':s :v "x"@en , "y" , :iri , 2', [
                    [query, ["min", "max"], ["min=iri max=2^^integer"]],
                ]);
                await checkQueries(':s :v 2 , :iri , "y" , "x"@en', [
                    [query, ["min", "max"], ["min=iri max=2^^integer"]],
                ]);
                await checkQueries(':s :v "b" , "a"^^xsd:string', [[query, ["min", "max"], ["min=a^^string max=b"]]]);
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
                const engine = await createEngine();

                const query =
                    "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :s1 :p 1 .\
                            :s2 :p 2 }";

                await execute(engine, query);

                // ?s is neither grouped nor aggregated, so the query is invalid
                const err = await rejection(
                    execute(engine, "PREFIX : <http://example/> SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . }"),
                );
                expect(err).not.toBeNull();
                expect(err.message).toBe("Incompatible Group and Projection variables");
            });
        });
    });
});
