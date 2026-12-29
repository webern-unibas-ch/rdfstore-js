const { QueryFilters } = require("../../src/query_filters/query_filters");
const QueryFiltersAggregates = require("../../src/query_filters/query_filters_aggregates");

const { createEngine, engineWith, queryEnv, queryResults, queryRows, selectUnit } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, errorTerm, iri, literal, NS } = require("../helpers/term_helper");

// the projection item of `SELECT <text> {} GROUP BY ?g`, as runAggregator gets it: an aggregate, or the grouped ?g
const aggregator = (text) => selectUnit("SELECT " + text + " {} GROUP BY ?g").projection[0];

describe("QueryFiltersAggregates", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryFiltersAggregates);

        expect(names).toEqual({ exported: ["runAggregator"] });
    });

    describe("#runAggregator()", () => {
        // aggregate: the projection item; group: an empty group (or null), or one without values, as SPARQL 1.1 defines
        // the aggregates over it
        describe("... should give the integer 0", () => {
            [
                { name: "for COUNT of an empty group", aggregate: "(COUNT(?v) AS ?x)", group: [] },
                { name: "for SUM of an empty group", aggregate: "(SUM(?v) AS ?x)", group: [] },
                { name: "for AVG of an empty group", aggregate: "(AVG(?v) AS ?x)", group: [] },
                { name: "for COUNT of a group that is null", aggregate: "(COUNT(?v) AS ?x)", group: null },
                { name: "for SUM of a group without values", aggregate: "(SUM(?v) AS ?x)", group: [{}, {}] },
                { name: "for AVG of a group without values", aggregate: "(AVG(?v) AS ?x)", group: [{}, {}] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(literal("0", NS.xsd + "integer"));
                });
            });
        });

        it("... should give the empty string for GROUP_CONCAT of an empty group", () => {
            const result = QueryFilters.runAggregator(
                aggregator("(GROUP_CONCAT(?v) AS ?x)"),
                [],
                null,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal(""));
        });

        // left unbound, like an unmatched OPTIONAL variable
        describe("... should give null for an empty group", () => {
            [
                { name: "for MIN", aggregate: "(MIN(?v) AS ?x)" },
                { name: "for MAX", aggregate: "(MAX(?v) AS ?x)" },
                { name: "for SAMPLE", aggregate: "(SAMPLE(?v) AS ?x)" },
                { name: "for the grouped variable", aggregate: "?g" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        [],
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toBe(null);
                });
            });
        });

        it("... should give the grouped variable's value in the group's first solution", () => {
            const group = [{ g: iri(NS.ex + "a") }, { g: iri(NS.ex + "b") }];

            const result = QueryFilters.runAggregator(aggregator("?g"), group, null, null, queryEnv());

            expect(result).toEqual(iri(NS.ex + "a"));
        });

        // MIN and MAX follow the ORDER BY order: IRIs before literals with a language tag before numbers
        describe("... should give the smallest value for MIN", () => {
            [
                {
                    name: "for numbers",
                    group: [
                        { v: literal("2", NS.xsd + "integer") },
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("3", NS.xsd + "integer") },
                    ],
                    expected: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for mixed types",
                    group: [
                        { v: literal("x", null, "en") },
                        { v: iri(NS.ex + "i") },
                        { v: literal("2", NS.xsd + "integer") },
                    ],
                    expected: iri(NS.ex + "i"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = QueryFilters.runAggregator(
                        aggregator("(MIN(?v) AS ?x)"),
                        testCase.group,
                        engine,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give the largest value for MAX", () => {
            [
                {
                    name: "for numbers",
                    group: [
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("3", NS.xsd + "integer") },
                        { v: literal("2", NS.xsd + "integer") },
                    ],
                    expected: literal("3", NS.xsd + "integer"),
                },
                {
                    name: "for mixed types",
                    group: [
                        { v: literal("2", NS.xsd + "integer") },
                        { v: iri(NS.ex + "i") },
                        { v: literal("x", null, "en") },
                    ],
                    expected: literal("2", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = QueryFilters.runAggregator(
                        aggregator("(MAX(?v) AS ?x)"),
                        testCase.group,
                        engine,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // ?v + 1 is an error for the IRI, ?v unbound for the solution without it; the computed value comes as a term
        // with a lexical form, as for SUM and AVG (#529)
        describe("... should skip unbound values and errors", () => {
            const group = [{}, { v: iri(NS.ex + "i") }, { v: literal("1", NS.xsd + "integer") }, {}];
            [
                { name: "for MIN", aggregate: "(MIN(?v + 1) AS ?x)" },
                { name: "for MAX", aggregate: "(MAX(?v + 1) AS ?x)" },
                { name: "for SAMPLE", aggregate: "(SAMPLE(?v + 1) AS ?x)" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        group,
                        engine,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(literal("2", NS.xsd + "integer"));
                });
            });
        });

        // group: the solutions, in order
        describe("... should give the first bound value for SAMPLE", () => {
            [
                {
                    name: "for a group with an unbound value first",
                    aggregate: "(SAMPLE(?v) AS ?x)",
                    group: [{}, { v: iri(NS.ex + "a") }, { v: literal("b") }],
                    expected: iri(NS.ex + "a"),
                },
                {
                    name: "for SAMPLE(DISTINCT)",
                    aggregate: "(SAMPLE(DISTINCT ?v) AS ?x)",
                    group: [{ v: literal("b") }, { v: literal("b") }, { v: iri(NS.ex + "a") }],
                    expected: literal("b"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // aggregate: the projection item; group: the solutions
        describe("... should count with COUNT", () => {
            [
                {
                    name: "all solutions for COUNT(*)",
                    aggregate: "(COUNT(*) AS ?x)",
                    group: [{ v: literal("1") }, { v: literal("1") }, {}],
                    expected: literal("3", NS.xsd + "integer"),
                },
                {
                    name: "distinct solutions for COUNT(DISTINCT *)",
                    aggregate: "(COUNT(DISTINCT *) AS ?x)",
                    group: [{ v: literal("1") }, { v: literal("1") }, {}],
                    expected: literal("2", NS.xsd + "integer"),
                },
                {
                    name: "the bound values, of any kind, for COUNT(?v)",
                    aggregate: "(COUNT(?v) AS ?x)",
                    group: [{ v: literal("1") }, { v: literal("1") }, {}, { v: iri(NS.ex + "i") }],
                    expected: literal("3", NS.xsd + "integer"),
                },
                {
                    name: "the values that are no error for COUNT of an expression",
                    aggregate: "(COUNT(?v + 1) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: iri(NS.ex + "i") }],
                    expected: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "values apart that differ only in their datatype for COUNT(DISTINCT ?v)",
                    aggregate: "(COUNT(DISTINCT ?v) AS ?x)",
                    group: [
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("1") },
                    ],
                    expected: literal("2", NS.xsd + "integer"),
                },
                {
                    name: "the stored and the computed form of a value once for COUNT(DISTINCT ?v)",
                    aggregate: "(COUNT(DISTINCT ?v) AS ?x)",
                    group: [
                        { v: literal("INF", NS.xsd + "double") },
                        { v: literal(Number.POSITIVE_INFINITY, NS.xsd + "double") },
                    ],
                    expected: literal("1", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // aggregate: the projection item; group: the solutions, a solution without ?v is skipped
        describe("... should add up the numbers with SUM", () => {
            [
                {
                    name: "for integers",
                    aggregate: "(SUM(?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, {}, { v: literal("2", NS.xsd + "integer") }],
                    expected: literal("3", NS.xsd + "integer"),
                },
                {
                    name: "for an integer and a decimal",
                    aggregate: "(SUM(?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: literal("1.5", NS.xsd + "decimal") }],
                    expected: literal("2.5", NS.xsd + "decimal"),
                },
                {
                    name: "for distinct values with SUM(DISTINCT)",
                    aggregate: "(SUM(DISTINCT ?v) AS ?x)",
                    group: [
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("2", NS.xsd + "integer") },
                    ],
                    expected: literal("3", NS.xsd + "integer"),
                },
                {
                    name: "for values apart that differ only in their datatype with SUM(DISTINCT)",
                    aggregate: "(SUM(DISTINCT ?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: literal("1", NS.xsd + "decimal") }],
                    expected: literal("2", NS.xsd + "decimal"),
                },
                {
                    name: "for the stored and the computed form of a value once with SUM(DISTINCT)",
                    aggregate: "(SUM(DISTINCT ?v) AS ?x)",
                    group: [
                        { v: literal("1000000000000000000000", NS.xsd + "integer") },
                        { v: literal(1e21, NS.xsd + "integer") },
                    ],
                    expected: literal("1000000000000000000000", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give the decimal mean with AVG", () => {
            [
                {
                    name: "for integers",
                    aggregate: "(AVG(?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, {}, { v: literal("2", NS.xsd + "integer") }],
                    expected: literal("1.5", NS.xsd + "decimal"),
                },
                {
                    name: "for distinct values with AVG(DISTINCT)",
                    aggregate: "(AVG(DISTINCT ?v) AS ?x)",
                    group: [
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("1", NS.xsd + "integer") },
                        { v: literal("4", NS.xsd + "integer") },
                    ],
                    expected: literal("2.5", NS.xsd + "decimal"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // aggregate: the projection item; group: the solutions
        describe("... should give an error", () => {
            [
                { name: "for MIN of a group without values", aggregate: "(MIN(?v) AS ?x)", group: [{}, {}] },
                { name: "for MAX of a group without values", aggregate: "(MAX(?v) AS ?x)", group: [{}, {}] },
                { name: "for SAMPLE of a group without values", aggregate: "(SAMPLE(?v) AS ?x)", group: [{}, {}] },
                {
                    name: "for SAMPLE of a group with errors only",
                    aggregate: "(SAMPLE(?v + 1) AS ?x)",
                    group: [{ v: iri(NS.ex + "i") }],
                },
                {
                    name: "for a literal in SUM",
                    aggregate: "(SUM(?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: literal("a") }],
                },
                {
                    name: "for an IRI in AVG",
                    aggregate: "(AVG(?v) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: iri(NS.ex + "i") }],
                },
                {
                    name: "for an error in SUM (#580)",
                    aggregate: "(SUM(?v + 1) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: iri(NS.ex + "i") }],
                },
                {
                    name: "for an error in AVG (#580)",
                    aggregate: "(AVG(?v + 1) AS ?x)",
                    group: [{ v: literal("1", NS.xsd + "integer") }, { v: iri(NS.ex + "i") }],
                },
                {
                    name: "for an error in GROUP_CONCAT",
                    aggregate: "(GROUP_CONCAT(STR(?v)) AS ?x)",
                    group: [{ v: literal("a") }, { v: blank("_:b1") }],
                },
                {
                    name: "for a number in GROUP_CONCAT (#528)",
                    aggregate: "(GROUP_CONCAT(?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: literal("1", NS.xsd + "integer") }],
                },
                {
                    name: "for an IRI in GROUP_CONCAT (#528)",
                    aggregate: "(GROUP_CONCAT(?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: iri(NS.ex + "i") }],
                },
                {
                    name: "for a blank node in GROUP_CONCAT (#528)",
                    aggregate: "(GROUP_CONCAT(?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: blank("_:b1") }],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        // aggregate: the projection item; group: the solutions; expected: the concatenated string
        describe("... should concatenate the literals with GROUP_CONCAT", () => {
            [
                {
                    name: "with a space as the default separator",
                    aggregate: "(GROUP_CONCAT(?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: literal("b") }],
                    expected: "a b",
                },
                {
                    name: "with the SEPARATOR given",
                    aggregate: '(GROUP_CONCAT(?v ; SEPARATOR="|") AS ?x)',
                    group: [{ v: literal("a") }, { v: literal("b") }],
                    expected: "a|b",
                },
                {
                    name: "once for each distinct value with GROUP_CONCAT(DISTINCT)",
                    aggregate: "(GROUP_CONCAT(DISTINCT ?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: literal("a") }, { v: literal("b") }],
                    expected: "a b",
                },
                {
                    name: "apart for values that differ only in their language tag with GROUP_CONCAT(DISTINCT)",
                    aggregate: "(GROUP_CONCAT(DISTINCT ?v) AS ?x)",
                    group: [{ v: literal("a") }, { v: literal("a", null, "en") }],
                    expected: "a a",
                },
                {
                    name: "by their lexical form, also for a language tag or xsd:string",
                    aggregate: "(GROUP_CONCAT(?v) AS ?x)",
                    group: [{ v: literal("a", null, "en") }, { v: literal("b", NS.xsd + "string") }],
                    expected: "a b",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAggregator(
                        aggregator(testCase.aggregate),
                        testCase.group,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(literal(testCase.expected));
                });
            });
        });

        it("... should skip unbound values in GROUP_CONCAT", () => {
            const group = [{ v: literal("a") }, {}, { v: literal("b") }];

            const result = QueryFilters.runAggregator(
                aggregator("(GROUP_CONCAT(?v) AS ?x)"),
                group,
                null,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("a b"));
        });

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
                    variables: ["maxv"],
                    rows: ["maxv=9^^integer", "maxv=2^^integer"],
                },
                {
                    name: "... should compute MIN per group (GroupMin1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (MIN(?v) AS ?minv) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["minv"],
                    rows: ["minv=1^^integer", "minv=0^^integer"],
                },
                {
                    name: "... should compute COUNT per group (GroupCount1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT(?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["count"],
                    rows: ["count=3^^integer", "count=2^^integer"],
                },
                {
                    name: "... should compute COUNT(DISTINCT) per group (GroupCountDistinct1)",
                    data: ":s1 :p 1 . :s1 :q 9 . :s1 :v 9 . :s2 :p 2 . :s2 :p 0",
                    query: "SELECT (COUNT( distinct ?v) AS ?count) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["count"],
                    rows: ["count=2^^integer", "count=2^^integer"],
                },
                {
                    name: "... should compute AVG(DISTINCT) per group (GroupAvg1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG( distinct ?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["avg"],
                    rows: ["avg=2^^decimal", "avg=6^^decimal"],
                },
                {
                    name: "... should compute AVG per group (GroupAvg2)",
                    data: ":s1 :p 2 . :s1 :q 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (AVG(?v) AS ?avg) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["avg"],
                    rows: ["avg=2.5^^decimal", "avg=6^^decimal"],
                },
                {
                    name: "... should compute SUM(DISTINCT) per group (GroupSum1)",
                    data: ":s1 :p 1 . :s1 :q 3 . :s1 :v 3 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM( distinct ?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["sum"],
                    rows: ["sum=4^^integer", "sum=12^^integer"],
                },
                {
                    name: "... should compute SUM per group (GroupSum2)",
                    data: ":s1 :p 2 . :s1 :q 3.5 . :s2 :p 1 . :s2 :p 11",
                    query: "SELECT (SUM(?v) AS ?sum) {  ?s ?p ?v . } GROUP BY ?s ORDER BY ?s",
                    variables: ["sum"],
                    rows: ["sum=5.5^^decimal", "sum=12^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const rows = await queryRows(engine, testCase.query, testCase.variables);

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
                    {
                        name: "for an escaped line feed",
                        query: 'SELECT (GROUP_CONCAT(?o ; SEPARATOR="\\n") AS ?concat) {  ?s :p ?o . } GROUP BY ?s',
                        separator: "\n",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':s1 :p "1" . :s1 :p "22" . :s1 :p "333"');

                        const results = await queryResults(engine, testCase.query);
                        const values = results.map((result) => result.concat.value.split(testCase.separator).sort());

                        expect(values).toEqual([["1", "22", "333"]]);
                    });
                });
            });

            it("... should concatenate distinct values with GROUP_CONCAT(DISTINCT) (GroupConcatDistinct)", async () => {
                const engine = await engineWith(':s1 :p "a" . :s1 :q "a" . :s1 :p "b"');

                const results = await queryResults(
                    engine,
                    "SELECT (GROUP_CONCAT(?o) AS ?all) (GROUP_CONCAT(DISTINCT ?o) AS ?distinct) {  ?s ?p ?o . } GROUP BY ?s",
                );
                const values = results.map((result) => ({
                    all: result.all.value.split(" ").sort(),
                    distinct: result.distinct.value.split(" ").sort(),
                }));

                expect(values).toEqual([{ all: ["a", "a", "b"], distinct: ["a", "b"] }]);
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

            it("... should leave SUM and AVG unbound for an error among the values (#580)", async () => {
                const engine = await engineWith(":a :p 1 . :b :p :i");
                const query = "SELECT (SUM(?o + 1) AS ?sum) (AVG(?o + 1) AS ?avg) (SUM(?o) AS ?plain) { ?s ?p ?o }";

                const rows = await queryRows(engine, query, ["sum", "avg", "plain"]);

                expect(rows).toEqual(["sum=- avg=- plain=-"]);
            });

            // ?o + 1 over an unbound ?o is an error, where the unbound ?o alone is skipped
            it("... should leave SUM unbound for an expression over an unbound value", async () => {
                const engine = await engineWith(sumAvgData);
                const query = "SELECT (SUM(?o + 1) AS ?sum) (SUM(?o) AS ?plain) { ?s :k ?k OPTIONAL { ?s :n ?o } }";

                const rows = await queryRows(engine, query, ["sum", "plain"]);

                expect(rows).toEqual(["sum=- plain=8^^integer"]);
            });

            it("... should leave GROUP_CONCAT unbound for values that are no strings (#528)", async () => {
                const engine = await engineWith(':a :p "a" , :x , 1');
                const query = "SELECT (GROUP_CONCAT(?o) AS ?g) { :a :p ?o }";

                const rows = await queryRows(engine, query, ["g"]);

                expect(rows).toEqual(["g=-"]);
            });

            it("... should give a value of each group with SAMPLE", async () => {
                const engine = await engineWith(":a :p 1 . :b :p :i");
                const query = "SELECT ?s (SAMPLE(?o) AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s";

                const rows = await queryRows(engine, query, ["s", "x"]);

                expect(rows).toEqual(["s=a x=1^^integer", "s=b x=i"]);
            });

            it("... should skip unbound values in GROUP_CONCAT (GroupConcatUnbound)", async () => {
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
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);
                        const query = "SELECT (MIN(?o) AS ?min) (MAX(?o) AS ?max) { ?s :v ?o }";

                        const rows = await queryRows(engine, query, ["min", "max"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // the store holds an xsd:string as a simple literal: a cast of a tagged literal gives the xsd:string form,
            // which results give as a simple literal (sorted as a typed literal, it would be the maximum)
            it("... should order a simple literal and a computed xsd:string by value for MIN and MAX (MinMaxMixedTypes)", async () => {
                const engine = await engineWith(':s :v "b" ; :w "a"@de');
                const query =
                    "SELECT (MIN(?o) AS ?min) (MAX(?o) AS ?max) { { :s :v ?o } UNION { :s :w ?a BIND(xsd:string(STR(?a)) AS ?o) } }";

                const rows = await queryRows(engine, query, ["min", "max"]);

                expect(rows).toEqual(["min=a max=b"]);
            });

            // :a has :q 1, :b has none; the EXISTS of an aggregate's argument is evaluated for each solution
            describe("... should aggregate the values of EXISTS", () => {
                [
                    {
                        name: "for COUNT of EXISTS",
                        query: "SELECT (COUNT(EXISTS { ?s :q ?o }) AS ?n) { ?s :p ?o }",
                        variables: ["n"],
                        rows: ["n=2^^integer"],
                    },
                    {
                        name: "for COUNT of NOT EXISTS",
                        query: "SELECT (COUNT(NOT EXISTS { ?s :q ?o }) AS ?n) { ?s :p ?o }",
                        variables: ["n"],
                        rows: ["n=2^^integer"],
                    },
                    {
                        name: "for EXISTS per group",
                        query: "SELECT ?s (GROUP_CONCAT(STR(EXISTS { ?s :q ?o })) AS ?e) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "e"],
                        rows: ["s=a e=true", "s=b e=false"],
                    },
                    {
                        name: "for an aggregate of EXISTS inside an expression",
                        query: "SELECT ?s ((COUNT(EXISTS { ?s :q ?o }) + 1) AS ?e) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "e"],
                        rows: ["s=a e=2^^integer", "s=b e=2^^integer"],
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
});
