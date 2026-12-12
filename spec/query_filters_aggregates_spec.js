// query_filters fills QueryFilters with its mixins
require("../src/query_filters");
const QueryFiltersAggregates = require("../src/query_filters_aggregates");
const { engineWith, queryResults, queryRows } = require("./helpers/engine_helper");
const { literal, NS } = require("./helpers/term_helper");

describe("QueryFiltersAggregates", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersAggregates).sort();

        expect(names).toEqual(["runAggregator"]);
    });

    describe("#runAggregator()", () => {
        describe("via a query", () => {
            it("... should aggregate over no solutions as SPARQL 1.1 defines (AggregatesWithoutGroupBy)", async () => {
                const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 3");

                const results = await queryResults(
                    engine,
                    "SELECT (COUNT(?s) AS ?count) (SUM(?v) AS ?sum) (AVG(?v) AS ?avg) (GROUP_CONCAT(?v) AS ?all) (MAX(?v) AS ?max) {  ?s :none ?v . }",
                );
                const zero = literal("0", NS.xsd + "integer");

                expect(results).toEqual([{ count: zero, sum: zero, avg: zero, all: literal(""), max: null }]);
            });

            // data: the triples inserted into the default graph; rows: the aggregate of each group (:s1, :s2)
            [
                {
                    name: "... should compute MAX per group (GroupMax1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (MAX(?v) AS ?maxv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "maxv",
                    rows: ["maxv=9^^integer", "maxv=2^^integer"],
                },
                {
                    name: "... should compute MIN per group (GroupMin1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (MIN(?v) AS ?minv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "minv",
                    rows: ["minv=1^^integer", "minv=0^^integer"],
                },
                {
                    name: "... should compute COUNT per group (GroupCount1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT(?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "count",
                    rows: ["count=3^^integer", "count=2^^integer"],
                },
                {
                    name: "... should compute COUNT(DISTINCT) per group (GroupCountDistinct1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT( distinct ?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "count",
                    rows: ["count=2^^integer", "count=2^^integer"],
                },
                {
                    name: "... should compute AVG(DISTINCT) per group (GroupAvg1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG( distinct ?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "avg",
                    rows: ["avg=2^^decimal", "avg=6^^decimal"],
                },
                {
                    name: "... should compute AVG per group (GroupAvg2)",
                    data: ":s1 :p 2 . :s1 :q 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG(?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "avg",
                    rows: ["avg=2.5^^decimal", "avg=6^^decimal"],
                },
                {
                    name: "... should compute SUM(DISTINCT) per group (GroupSum1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM( distinct ?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "sum",
                    rows: ["sum=4^^integer", "sum=12^^integer"],
                },
                {
                    name: "... should compute SUM per group (GroupSum2)",
                    data: ":s1 :p 2 . :s1 :q 3.5 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM(?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variable: "sum",
                    rows: ["sum=5.5^^decimal", "sum=12^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const rows = await queryRows(engine, testCase.query, [testCase.variable]);

                    expect(rows).toEqual(testCase.rows);
                });
            });

            it("... should concatenate the values of each group with GROUP_CONCAT (GroupConcat1)", async () => {
                const engine = await engineWith(':s1 :p "1" . :s1 :p "22" . :s2 :p "3"');

                const results = await queryResults(
                    engine,
                    "SELECT ?s (GROUP_CONCAT(?o) AS ?concat) {  ?s :p ?o . } GROUP BY ?s",
                );
                const concats = Object.fromEntries(results.map((result) => [result.s.value, result.concat]));
                const s1Values = concats[NS.ex + "s1"].value.split(" ").sort();
                const s1Keys = Object.keys(concats[NS.ex + "s1"]).sort();

                expect(results.length).toBe(2);
                expect(s1Values).toEqual(["1", "22"]);
                expect(s1Keys).toEqual(["token", "value"]);
                expect(concats[NS.ex + "s2"].value).toBe("3");
            });

            // separator: the separator the query names
            describe("... should use the SEPARATOR of GROUP_CONCAT (GroupConcat2)", () => {
                [
                    {
                        name: "for upper-case keywords",
                        query: 'SELECT (GROUP_CONCAT(?o ; SEPARATOR="|") AS ?concat) {  ?s :p ?o . } GROUP BY ?s',
                        separator: "|",
                    },
                    {
                        name: "for keywords in any case",
                        query: 'SELECT (group_concat(?o ; Separator=",") AS ?concat) {  ?s :p ?o . } GROUP BY ?s',
                        separator: ",",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':s1 :p "1" . :s1 :p "22" . :s1 :p "333"');

                        const results = await queryResults(engine, testCase.query);
                        const values = results[0].concat.value.split(testCase.separator).sort();

                        expect(results.length).toBe(1);
                        expect(values).toEqual(["1", "22", "333"]);
                    });
                });
            });

            it("... should concatenate distinct values with GROUP_CONCAT(DISTINCT) (GroupConcatDistinct)", async () => {
                const engine = await engineWith(':s1 :p "a" . :s1 :q "a" . :s1 :p "b"');

                const results = await queryResults(
                    engine,
                    "SELECT (GROUP_CONCAT(?o) AS ?all) (GROUP_CONCAT(DISTINCT ?o) AS ?distinct) {  ?s ?p ?o . } GROUP BY ?s",
                );
                const all = results[0].all.value.split(" ").sort();
                const distinct = results[0].distinct.value.split(" ").sort();

                expect(results.length).toBe(1);
                expect(all).toEqual(["a", "a", "b"]);
                expect(distinct).toEqual(["a", "b"]);
            });

            // variables: those the rows show; rows: the expected results, in order
            describe("... should count distinct solutions with COUNT(DISTINCT *) (CountDistinctStar)", () => {
                [
                    {
                        name: "for the single group without GROUP BY",
                        query: "SELECT (COUNT(DISTINCT *) AS ?c) (COUNT(*) AS ?n) { { ?s :p ?o } UNION { ?s :p ?o } }",
                        variables: ["c", "n"],
                        rows: ["c=3^^integer n=6^^integer"],
                    },
                    {
                        name: "for each group",
                        query: "SELECT ?s (COUNT(DISTINCT *) AS ?c) { { ?s :p ?o } UNION { ?s :p ?o } } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "c"],
                        rows: ["s=a c=2^^integer", "s=b c=1^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :p 2 . :b :p 1");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should count literals apart whose value, datatype and language tag run into each other", async () => {
                const engine = await engineWith(':a :p "chat"@en , "chaten" , "1"^^:t , "1http://example/t"');
                const query = "SELECT (COUNT(DISTINCT ?o) AS ?c) (COUNT(DISTINCT *) AS ?d) { :a :p ?o }";

                const rows = await queryRows(engine, query, ["c", "d"]);

                expect(rows).toEqual(["c=4^^integer d=4^^integer"]);
            });

            // :a has a value that is no number, :c and :d have values for :n, :e has none
            const sumAvgData = ':a :v 1 , 2 , "a" . :b :v 3 , 4 . :c :k 1 ; :n 3 . :d :k 1 ; :n 5 . :e :k 1';

            it("... should leave SUM and AVG unbound for values that are no numbers (SumAvgTypeErrors)", async () => {
                const engine = await engineWith(sumAvgData);
                const query =
                    "SELECT ?s (SUM(?o) AS ?sum) (SUM(DISTINCT ?o) AS ?sd) (AVG(?o) AS ?avg) { ?s :v ?o } GROUP BY ?s ORDER BY ?s";

                const rows = await queryRows(engine, query, ["s", "sum", "sd", "avg"]);

                expect(rows).toEqual(["s=a sum=- sd=- avg=-", "s=b sum=7^^integer sd=7^^integer avg=3.5^^decimal"]);
            });

            it("... should skip unbound values in SUM, AVG and COUNT (SumAvgTypeErrors)", async () => {
                const engine = await engineWith(sumAvgData);
                const query =
                    "SELECT (SUM(?o) AS ?sum) (AVG(?o) AS ?avg) (COUNT(?o) AS ?n) { ?s :k ?k OPTIONAL { ?s :n ?o } }";

                const rows = await queryRows(engine, query, ["sum", "avg", "n"]);

                expect(rows).toEqual(["sum=8^^integer avg=4^^decimal n=2^^integer"]);
            });

            it("... should compute AVG of no values as 0, as for an empty group (SumAvgTypeErrors)", async () => {
                const engine = await engineWith(sumAvgData);
                const query = "SELECT (AVG(?o) AS ?avg) { ?s :k ?k OPTIONAL { ?s :zz ?o } }";

                const rows = await queryRows(engine, query, ["avg"]);

                expect(rows).toEqual(["avg=0^^integer"]);
            });

            it("... should leave AVG unbound for a group whose value is an IRI", async () => {
                const engine = await engineWith(":b :p 2 . :d :p :u");
                const query = "SELECT ?s (AVG(?v) AS ?a) { ?s :p ?v } GROUP BY ?s ORDER BY ?s";

                const rows = await queryRows(engine, query, ["s", "a"]);

                expect(rows).toEqual(["s=b a=2^^decimal", "s=d a=-"]);
            });

            it("... should skip unbound values in GROUP_CONCAT (GroupConcatUnbound)", async () => {
                // an unbound value is skipped (it crashed the process)
                const engine = await engineWith(':c :k 1 ; :n "x" . :e :k 1');
                const query = "SELECT (GROUP_CONCAT(?o) AS ?g) { ?s :k ?k OPTIONAL { ?s :n ?o } }";

                const rows = await queryRows(engine, query, ["g"]);

                expect(rows).toEqual(["g=x"]);
            });

            // MIN and MAX follow the ORDER BY order (IRIs before literals without a datatype before typed literals),
            // whatever the insertion order; rows: the expected result
            describe("... should order mixed types for MIN and MAX like ORDER BY (MinMaxMixedTypes)", () => {
                [
                    {
                        name: "for one insertion order",
                        data: ':s :v "x"@en , "y" , :iri , 2',
                        rows: ["min=iri max=2^^integer"],
                    },
                    {
                        name: "for another insertion order",
                        data: ':s :v 2 , :iri , "y" , "x"@en',
                        rows: ["min=iri max=2^^integer"],
                    },
                    {
                        name: "for a simple literal and an xsd:string",
                        data: ':s :v "b" , "a"^^xsd:string',
                        rows: ["min=a^^string max=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);
                        const query = "SELECT (MIN(?o) AS ?min) (MAX(?o) AS ?max) { ?s :v ?o }";

                        const rows = await queryRows(engine, query, ["min", "max"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });
});
