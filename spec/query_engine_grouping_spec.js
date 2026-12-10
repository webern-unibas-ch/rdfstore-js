const { checkQueries, createEngine, engineWith, execute, queryRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

describe("QueryEngine aggregates and grouping", () => {
    it("should project a grouped variable under an alias (AliasedVar)", async () => {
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

    // data: the triples inserted into the default graph; values: the aggregate of each group (:s1, :s2)
    [
        {
            name: "should compute MAX per group (GroupMax1)",
            data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
            query: "SELECT (MAX(?v) AS ?maxv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "maxv",
            values: ["9", "2"],
        },
        {
            name: "should compute MIN per group (GroupMin1)",
            data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
            query: "SELECT (MIN(?v) AS ?minv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "minv",
            values: ["1", "0"],
        },
        {
            name: "should compute COUNT per group (GroupCount1)",
            data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
            query: "SELECT (COUNT(?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "count",
            values: ["3", "2"],
        },
        {
            name: "should compute COUNT(DISTINCT) per group (GroupCountDistinct1)",
            data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
            query: "SELECT (COUNT( distinct ?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "count",
            values: ["2", "2"],
        },
        {
            name: "should compute AVG(DISTINCT) per group (GroupAvg1)",
            data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
            query: "SELECT (AVG( distinct ?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "avg",
            values: ["2", "6"],
        },
        {
            name: "should compute AVG per group (GroupAvg2)",
            data: ":s1 :p 2 . :s1 :q 3 . :s2 :p 1 . :s2 :p 11",
            query: "SELECT (AVG(?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "avg",
            values: ["2.5", "6"],
        },
        {
            name: "should compute SUM(DISTINCT) per group (GroupSum1)",
            data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
            query: "SELECT (SUM( distinct ?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
            variable: "sum",
            values: ["4", "12"],
        },
        {
            name: "should compute SUM per group (GroupSum2)",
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

    it("should group by a function call (GroupByFunctionCall)", async () => {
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

    it("should keep a group key whose first value is an error (GroupByFunctionCallFirstSolutionError)", async () => {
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

    it("should keep the group keys of several expressions apart (GroupByKeysDoNotCollide)", async () => {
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

    it("should group by an aliased expression (GroupByAliasedExpression)", async () => {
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

    it("should aggregate over all solutions without GROUP BY (AggregatesWithoutGroupBy)", async () => {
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

    it("should group by a bracketed expression without an alias (GroupByBracketedExpressionWithoutAlias)", async () => {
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

    it("should reject a projected variable that is neither grouped nor aggregated (AggregateWithUngroupedVariable)", async () => {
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
        return results.map((result) => result["class"].value.replace("http://example/", "") + "=" + result.count.value);
    };

    it("should apply LIMIT and OFFSET to groups (GroupByWithSolutionModifiers)", async () => {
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

    it("should order groups by an aggregate (GroupByOrderBy)", async () => {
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

    it("should filter groups with HAVING (GroupByHaving)", async () => {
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
        results = await execute(engine, select + "HAVING (?class = :C3 || ?class = :C1) ORDER BY ?count LIMIT 1");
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

    it("should reject invalid grouped queries (GroupByInvalidQueries)", async () => {
        const engine = await createEngine();

        await execute(engine, groupCountData());

        // SELECT * can't be grouped
        let err = await rejection(
            execute(engine, "PREFIX : <http://example/> SELECT * { ?s a ?class } GROUP BY ?class"),
        );
        expect(err && err.message).toBe("Incompatible Group and Projection variables");

        // an aggregate in ORDER BY groups the solutions, so ?class must be grouped
        err = await rejection(
            execute(engine, "PREFIX : <http://example/> SELECT ?class { ?s a ?class } ORDER BY DESC(COUNT(?s))"),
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
            execute(engine, "PREFIX : <http://example/> SELECT ?class { ?s a ?class } GROUP BY ?class ORDER BY ?s"),
        );
        expect(err && err.message).toBe("Variable ?s is neither grouped nor aggregated");

        err = await rejection(
            execute(engine, "PREFIX : <http://example/> SELECT (STR(?s) AS ?x) { ?s a ?class } GROUP BY ?class"),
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

    it("should evaluate aggregates inside the expressions of a grouped query (GroupByAggregatesInsideExpressions)", async () => {
        const engine = await createEngine();

        await execute(engine, groupCountData());

        const results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?class ((COUNT(?s) * 2) AS ?double) { ?s a ?class } GROUP BY ?class HAVING (COUNT(?s) * 2 > 5) ORDER BY ?double",
        );
        expect(results.map((r) => r["class"].value.replace("http://example/", "") + "=" + r["double"].value)).toEqual([
            "C2=6",
            "C5=18",
            "C4=20",
        ]);
    });

    it("should keep a user variable named like an internal aggregate (GroupByAggregateNamesDoNotCollide)", async () => {
        const engine = await createEngine();

        await execute(engine, groupCountData());

        // a user variable named like an internal one keeps its own value
        const results = await execute(
            engine,
            'PREFIX : <http://example/> SELECT ?class (COUNT(?s) AS ?__aggregate0) { ?s a ?class } GROUP BY ?class HAVING (MAX(STR(?s)) != "") ORDER BY ?__aggregate0 LIMIT 2',
        );
        expect(results.map((r) => r.__aggregate0.value)).toEqual(["1", "2"]);
    });

    it("should evaluate an aggregate inside an expression (AggregateInsideExpression)", async () => {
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

    it("should concatenate the values of each group with GROUP_CONCAT (GroupConcat1)", async () => {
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

    it("should use the SEPARATOR of GROUP_CONCAT (GroupConcat2)", async () => {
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

    it("should concatenate distinct values with GROUP_CONCAT(DISTINCT) (GroupConcatDistinct)", async () => {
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

    it("should count distinct solutions with COUNT(DISTINCT *) (CountDistinctStar)", async () => {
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

    it("should count literals apart whose value, datatype and language tag run into each other", async () => {
        await checkQueries(':a :p "chat"@en , "chaten" , "1"^^:t , "1http://example/t"', [
            [
                "SELECT (COUNT(DISTINCT ?o) AS ?c) (COUNT(DISTINCT *) AS ?d) { :a :p ?o }",
                ["c", "d"],
                ["c=4^^integer d=4^^integer"],
            ],
        ]);
    });

    it("should leave SUM and AVG unbound for values that are no numbers (SumAvgTypeErrors)", async () => {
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

    it("should leave AVG unbound for a group whose value is an IRI", async () => {
        const engine = await engineWith(":b :p 2 . :d :p :u");

        const rows = await queryRows(engine, "SELECT ?s (AVG(?v) AS ?a) { ?s :p ?v } GROUP BY ?s ORDER BY ?s", [
            "s",
            "a",
        ]);
        expect(rows).toEqual(["s=b a=2^^decimal", "s=d a=-"]);
    });

    it("should skip unbound values in GROUP_CONCAT (GroupConcatUnbound)", async () => {
        // an unbound value is skipped (it crashed the process)
        await checkQueries(':c :k 1 ; :n "x" . :e :k 1', [
            ["SELECT (GROUP_CONCAT(?o) AS ?g) { ?s :k ?k OPTIONAL { ?s :n ?o } }", ["g"], ["g=x"]],
        ]);
    });

    it("should order mixed types for MIN and MAX like ORDER BY (MinMaxMixedTypes)", async () => {
        // MIN and MAX follow the ORDER BY order (IRIs before literals without a datatype before typed literals), whatever the insertion order
        const query = "SELECT (MIN(?o) AS ?min) (MAX(?o) AS ?max) { ?s :v ?o }";
        await checkQueries(':s :v "x"@en , "y" , :iri , 2', [[query, ["min", "max"], ["min=iri max=2^^integer"]]]);
        await checkQueries(':s :v 2 , :iri , "y" , "x"@en', [[query, ["min", "max"], ["min=iri max=2^^integer"]]]);
        await checkQueries(':s :v "b" , "a"^^xsd:string', [[query, ["min", "max"], ["min=a^^string max=b"]]]);
    });
});
