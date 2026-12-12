const QueryFiltersValues = require("../src/query_filters_values");
const { checkQueries, createEngine, engineWith, execute, queryRows, termRows } = require("./helpers/engine_helper");

describe("QueryFiltersValues", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersValues).sort();

        expect(names).toEqual([
            "RDFTermEquality",
            "ebv",
            "ebvBoolean",
            "ebvError",
            "ebvFalse",
            "ebvTrue",
            "effectiveBooleanValue",
            "effectiveTypeValue",
            "isDecimal",
            "isDouble",
            "isEbvError",
            "isFloat",
            "isInteger",
            "isNumeric",
            "isRDFTerm",
            "isSimpleLiteral",
            "isXsdType",
            "lexicalForm",
            "numericValue",
            "resultTerm",
        ]);
    });

    describe("#ebv()", () => {
        describe("via a query", () => {
            it("should give an error for the effective boolean value of a dateTime", async () => {
                await checkQueries(':a :t "2020-01-01T00:00:00Z"^^xsd:dateTime', [
                    ["SELECT ?t { :a :t ?t FILTER(?t) }", ["t"], []],
                    ["SELECT ?t { :a :t ?t FILTER(!?t) }", ["t"], []],
                ]);
            });

            describe("should give an error for the effective boolean value of an IRI, which filters the solution out", () => {
                [
                    { name: "for the IRI", filter: "FILTER(?v)" },
                    { name: "for its negation", filter: "FILTER(!?v)" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :u");

                        const rows = await queryRows(engine, "SELECT ?s { ?s :p ?v " + testCase.filter + " }", ["s"]);
                        expect(rows).toEqual([]);
                    });
                });
            });

            it("should give the value of a valid xsd:boolean as its effective boolean value, false for an invalid one", async () => {
                await checkQueries(
                    ':a :b "true"^^xsd:boolean . :c :b "1"^^xsd:boolean . :d :b " true "^^xsd:boolean . ' +
                        ':e :b "0"^^xsd:boolean . :f :b "True"^^xsd:boolean . :g :b "maybe"^^xsd:boolean',
                    [
                        ["SELECT ?s { ?s :b ?b FILTER(?b) } ORDER BY ?s", ["s"], ["s=a", "s=c", "s=d"]],
                        ["SELECT ?s { ?s :b ?b FILTER(!?b) } ORDER BY ?s", ["s"], ["s=e", "s=f", "s=g"]],
                    ],
                );
            });
        });
    });

    describe("#effectiveTypeValue()", () => {
        describe("via a query", () => {
            it("should read dates and dateTimes without a time zone as UTC, whatever the zone of the host", async () => {
                const hostZone = process.env.TZ;
                process.env.TZ = "Europe/Zurich";
                try {
                    await checkQueries(
                        ':a :t "2020-01-01T00:00:00"^^xsd:dateTime . :b :t "2020-01-01T00:00:00Z"^^xsd:dateTime . ' +
                            ':c :d "2020-01-01Z"^^xsd:date . :e :d "2020-01-01+02:00"^^xsd:date . :g :d "2019-12-31"^^xsd:date',
                        [
                            [
                                'SELECT ?s { ?s :t ?t FILTER(?t = "2020-01-01T00:00:00Z"^^xsd:dateTime) } ORDER BY ?s',
                                ["s"],
                                ["s=a", "s=b"],
                            ],
                            // a date with a time zone is a value too: 2020-01-01+02:00 starts at 2019-12-31T22:00:00Z
                            [
                                'SELECT ?s { ?s :d ?d FILTER(?d > "2019-12-31"^^xsd:date) } ORDER BY ?s',
                                ["s"],
                                ["s=c", "s=e"],
                            ],
                            ["SELECT ?s { ?s :d ?d } ORDER BY ?d", ["s"], ["s=g", "s=e", "s=c"]],
                        ],
                    );
                } finally {
                    if (hostZone === undefined) {
                        delete process.env.TZ;
                    } else {
                        process.env.TZ = hostZone;
                    }
                }
            });

            it("should read years before 1 and after 9999 in dates and dateTimes", async () => {
                await checkQueries(
                    ':a :d "-0100-01-01"^^xsd:date . :b :d "-0044-03-15"^^xsd:date . :c :d "0014-08-19"^^xsd:date . ' +
                        ':e :d "12345-01-01"^^xsd:date . :f :d "2020-01-01"^^xsd:date . :b :t "-0044-03-15T12:00:00Z"^^xsd:dateTime',
                    [
                        [
                            'SELECT ?s { ?s :d ?d FILTER(?d < "1000-01-01"^^xsd:date) } ORDER BY ?s',
                            ["s"],
                            ["s=a", "s=b", "s=c"],
                        ],
                        ['SELECT ?s { ?s :d ?d FILTER(?d > "9999-12-31"^^xsd:date) }', ["s"], ["s=e"]],
                        ['SELECT ?s { ?s :t ?t FILTER(?t > "-0044-03-15T11:59:59Z"^^xsd:dateTime) }', ["s"], ["s=b"]],
                        [
                            'SELECT (xsd:date("-0044-03-15") AS ?x) (xsd:dateTime("12345-01-01T00:00:00Z") AS ?y) (xsd:date("012345-01-01") AS ?z) { :f :d ?d }',
                            ["x", "y", "z"],
                            ["x=-0044-03-15^^date y=12345-01-01T00:00:00Z^^dateTime z=-"],
                        ],
                    ],
                );
            });

            it("should compare a date with whitespace, and give an error for a date or dateTime of the wrong form", async () => {
                await checkQueries(':a :d " 2020-01-01 "^^xsd:date . :b :t "2020-01-01"^^xsd:dateTime', [
                    ['SELECT ?s { ?s :d ?d FILTER(?d < "2021-01-01"^^xsd:date) }', ["s"], ["s=a"]],
                    ['SELECT (?t = "2020-01-01T00:00:00"^^xsd:dateTime AS ?eq) { :b :t ?t }', ["eq"], ["eq=-"]],
                ]);
            });
        });
    });

    describe("#lexicalForm()", () => {
        describe("via a query", () => {
            it("should read computed infinities and large integers back (ComputedLiteralForms)", async () => {
                const engine = await createEngine();

                const query = "PREFIX : <http://example/> INSERT DATA { :b :p 2 . :c :p 3 }";
                const xsd = "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> ";

                await execute(engine, query);

                // a computed INF is read back as infinity
                let results = await execute(
                    engine,
                    xsd +
                        'PREFIX : <http://example/> SELECT ?s ?x ?y { ?s :p ?v BIND(?v / "0"^^xsd:double AS ?x) BIND(?x + 1 AS ?y) FILTER(?x > 1) } ORDER BY ?s',
                );
                expect(termRows(results, ["s", "x", "y"])).toEqual([
                    "s=b x=INF^^double y=INF^^double",
                    "s=c x=INF^^double y=INF^^double",
                ]);

                // a large integer keeps its digits
                results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?x ?y { :b :p ?v BIND(10000000000 * 10000000000 * 10 AS ?x) BIND(?x + ?v AS ?y) }",
                );
                expect(termRows(results, ["x", "y"])).toEqual([
                    "x=1000000000000000000000^^integer y=1000000000000000000000^^integer",
                ]);

                // a decimal below 1e-6 keeps all its digits
                results = await execute(
                    engine,
                    "SELECT ?x ?y ?z { BIND(0.0000001 * 1 AS ?x) BIND(-0.00000015 * 1 AS ?y) BIND(0.000000000123456789 * 1 AS ?z) }",
                );
                expect(termRows(results, ["x", "y", "z"])).toEqual([
                    "x=0.0000001^^decimal y=-0.00000015^^decimal z=0.000000000123456789^^decimal",
                ]);

                // the same form from an aggregate
                results = await execute(
                    engine,
                    xsd +
                        'PREFIX : <http://example/> SELECT (SUM(?v) / "0"^^xsd:double AS ?a) { ?s :p ?v } HAVING (?a > 1)',
                );
                expect(termRows(results, ["a"])).toEqual(["a=INF^^double"]);
            });
        });
    });
});
