const { checkQueries, createEngine, engineWith, execute, queryRows, termRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

describe("QueryFilters via the engine", () => {
    it("should leave a projected expression with an error unbound and keep the solution (ProjectedExpressions)", async () => {
        const engine = await createEngine();

        const query = 'PREFIX : <http://example/> INSERT DATA { :a :p "x"@en . :b :p 2 . :c :p :u }';

        await execute(engine, query);

        let results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?s (STR(?v) AS ?x) (?v AS ?y) { ?s :p ?v } ORDER BY ?s",
        );
        expect(termRows(results, ["s", "x", "y"])).toEqual(["s=a x=x y=x", "s=b x=2 y=2^^integer", "s=c x=u y=u"]);

        // an error leaves the variable unbound and keeps the solution
        results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?s (LANG(?v) AS ?x) (-?v AS ?z) { ?s :p ?v } ORDER BY ?s",
        );
        expect(termRows(results, ["s", "x", "z"])).toEqual(["s=a x=en z=-", "s=b x= z=-2^^integer", "s=c x=- z=-"]);
    });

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
            xsd + 'PREFIX : <http://example/> SELECT (SUM(?v) / "0"^^xsd:double AS ?a) { ?s :p ?v } HAVING (?a > 1)',
        );
        expect(termRows(results, ["a"])).toEqual(["a=INF^^double"]);
    });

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
                    ['SELECT ?s { ?s :d ?d FILTER(?d > "2019-12-31"^^xsd:date) } ORDER BY ?s', ["s"], ["s=c", "s=e"]],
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

    it("should resolve prefixed IRIs in expressions, also when grouped (IriConstantsAndGroupedExpressions)", async () => {
        await checkQueries(":a :p 1 , 2 . :b :p 3", [
            // prefixed IRIs in expressions are resolved, also when grouped, aggregated or sorted
            ["SELECT (:c AS ?x) (STR(:c) AS ?y) {}", ["x", "y"], ["x=c y=c"]],
            ["SELECT ?s (:c AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s", ["s", "x"], ["s=a x=c", "s=b x=c"]],
            ["SELECT ?k (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (:c AS ?k)", ["k", "n"], ["k=c n=3^^integer"]],
            ["SELECT (MAX(:c) AS ?x) { ?s :p ?o }", ["x"], ["x=c"]],
            ["SELECT ?o { ?s :p ?o } ORDER BY (:c) ?o", ["o"], ["o=1^^integer", "o=2^^integer", "o=3^^integer"]],
            ["SELECT DISTINCT ?s { ?s :p ?o FILTER(STR(?s) = STR(:b)) }", ["s"], ["s=b"]],
            ["SELECT DISTINCT ?s { ?s :p ?o FILTER EXISTS { ?s :p ?x FILTER(?s = :b) } }", ["s"], ["s=b"]],
            // a grouped expression without an aggregate is evaluated (it was missing from the result)
            [
                'SELECT (STR(?s) AS ?x) ("k" AS ?y) { ?s :p ?o } GROUP BY ?s ORDER BY ?x',
                ["x", "y"],
                ["x=a y=k", "x=b y=k"],
            ],
        ]);
        const engine = await createEngine();
        await execute(engine, "INSERT DATA { <r> <http://example/p> 1 }");
        // BASE resolves relative IRIs of the query, not the stored IRI <r>
        const results = await execute(
            engine,
            "BASE <http://example/> SELECT (<d> AS ?x) (?s AS ?y) ?z { ?s <p> ?o BIND(?s AS ?z) }",
        );
        expect([results[0].x.value, results[0].y.value, results[0].z.value]).toEqual(["http://example/d", "r", "r"]);
    });

    it("should keep the internal path variables inside EXISTS apart from the outer ones (PathsInExists)", async () => {
        // the internal variables of a path sequence inside EXISTS don't take the values of the outer ones
        await checkQueries(":a :p :m . :m :q :b . :c :r :n . :n :s :d", [
            ["SELECT ?a { ?a :p/:q ?b FILTER EXISTS { :c :r/:s :d } }", ["a"], ["a=a"]],
            ["SELECT ?a ?c { ?a :p/:q ?b FILTER EXISTS { ?c :r/:s ?d } }", ["a", "c"], ["a=a c=-"]],
        ]);
    });

    it("should filter with EXISTS (FILTER EXISTS)", async () => {
        const engine = await createEngine({ treeOrder: 15 });

        let query =
            'BASE <http://example.org/book/>\
                             PREFIX dc:  <http://purl.org/dc/elements/1.1/> \
                             PREFIX ns:  <http://example.org/ns#>\
                             INSERT DATA {\
                               <book1>  dc:title     "SPARQL Tutorial" .\
                               <book1>  ns:price     42 .\
                               <book1>  ns:discount  0.2 .\
                               <book1>  ns:relatedTo <book2> .\
                               <book2>  dc:title     "The Semantic Web" .\
                               <book2>  ns:price     23 .\
                               <book2>  ns:discount  0.25 .\
                             }';
        await execute(engine, query);

        query =
            "PREFIX  dc:  <http://purl.org/dc/elements/1.1/>\
                                 PREFIX  ns:  <http://example.org/ns#>\
                                 SELECT  * \
                                 { ?x ns:discount ?discount .\
                                   ?x dc:title ?title .\
                                    FILTER EXISTS { ?x ns:price ?p FILTER (?p = 23) } .\
                                 }";
        const result = await execute(engine, query);
        expect(result.length).toEqual(1);
        expect(result[0].title.value).toEqual("The Semantic Web");
    });

    it("should keep the EXISTS results of solutions with swapped values apart", async () => {
        await checkQueries(":x :p :y . :x :q :y . :y :q :x", [
            ["SELECT ?a ?b { ?a :q ?b FILTER EXISTS { ?a :p ?b } }", ["a", "b"], ["a=x b=y"]],
            ["SELECT ?a ?b { ?a :q ?b FILTER NOT EXISTS { ?a :p ?b } }", ["a", "b"], ["a=y b=x"]],
        ]);
    });

    it("should combine EXISTS with other conditions (FILTER EXISTS composition)", async () => {
        const engine = await createEngine({ treeOrder: 15 });

        let query =
            'BASE <http://example.org/book/>\
                          PREFIX dc:  <http://purl.org/dc/elements/1.1/> \
                          PREFIX ns:  <http://example.org/ns#>\
                          INSERT DATA {\
                            <book1>  dc:title     "SPARQL Tutorial" .\
                            <book1>  ns:price     42 .\
                            <book1>  ns:discount  0.2 .\
                            <book1>  ns:relatedTo <book2> .\
                            <book2>  dc:title     "The Semantic Web" .\
                            <book2>  ns:price     23 .\
                            <book2>  ns:discount  0.25 .\
                          }';
        await execute(engine, query);

        query =
            "PREFIX  dc:  <http://purl.org/dc/elements/1.1/>\
                              PREFIX  ns:  <http://example.org/ns#>\
                              SELECT  * \
                              {  ?x ns:price ?p .\
                                 FILTER (?p = 23 || EXISTS { ?x ns:price 42 })  .\
                              }";
        const result = await execute(engine, query);
        expect(result.length).toEqual(2);
    });

    describe("should return a computed term without null fields, like a stored one", () => {
        const xsdInteger = "http://www.w3.org/2001/XMLSchema#integer";
        [
            {
                name: "for a simple literal in BIND",
                query: 'SELECT ?v { BIND("lit" AS ?v) }',
                expected: { token: "literal", value: "lit" },
            },
            {
                name: "for a language-tagged literal in BIND",
                query: 'SELECT ?v { BIND("lit"@de AS ?v) }',
                expected: { token: "literal", value: "lit", lang: "de" },
            },
            {
                name: "for a number in BIND",
                query: "SELECT ?v { BIND(1 AS ?v) }",
                expected: { token: "literal", value: "1", type: xsdInteger },
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();

                const results = await execute(engine, testCase.query);
                expect(results.length).toBe(1);
                expect(results[0].v).toEqual(testCase.expected);
            });
        });
    });

    describe("should reject an unimplemented function as unsupported, also without solutions", () => {
        // the first function of the query, in a pattern without solutions on an empty store
        const expectUnsupported = async function (query, name) {
            const engine = await createEngine();

            const err = await rejection(execute(engine, query));

            expect(err && err.name)
                .withContext(query)
                .toBe("NonSupportedSparqlFeatureError");
            expect(err && err.message)
                .withContext(query)
                .toBe(name + " is not supported");
        };

        it("for each unimplemented builtin", async () => {
            const calls = {
                COALESCE: "COALESCE(?o)",
                IF: "IF(?o, 1, 2)",
                IRI: "IRI(?o)",
                URI: "URI(?o)",
                RAND: "RAND()",
                NOW: "NOW()",
                UUID: "UUID()",
                STRUUID: "STRUUID()",
                STRLEN: "STRLEN(?o)",
                UCASE: "UCASE(?o)",
                LCASE: "LCASE(?o)",
                ENCODE_FOR_URI: "ENCODE_FOR_URI(?o)",
                ABS: "ABS(?o)",
                CEIL: "CEIL(?o)",
                FLOOR: "FLOOR(?o)",
                ROUND: "ROUND(?o)",
                YEAR: "YEAR(?o)",
                MONTH: "MONTH(?o)",
                DAY: "DAY(?o)",
                HOURS: "HOURS(?o)",
                MINUTES: "MINUTES(?o)",
                SECONDS: "SECONDS(?o)",
                TIMEZONE: "TIMEZONE(?o)",
                TZ: "TZ(?o)",
                MD5: "MD5(?o)",
                SHA1: "SHA1(?o)",
                SHA256: "SHA256(?o)",
                SHA384: "SHA384(?o)",
                SHA512: "SHA512(?o)",
                ISNUMERIC: "isNUMERIC(?o)",
                STRSTARTS: 'STRSTARTS(?o, "x")',
                STRENDS: 'STRENDS(?o, "x")',
                CONTAINS: 'CONTAINS(?o, "x")',
                STRBEFORE: 'STRBEFORE(?o, "x")',
                STRAFTER: 'STRAFTER(?o, "x")',
                STRLANG: 'STRLANG(?o, "en")',
                STRDT: "STRDT(?o, <http://example/t>)",
                CONCAT: 'CONCAT(?o, "x")',
                SUBSTR: "SUBSTR(?o, 1)",
                REPLACE: 'REPLACE(?o, "a", "b")',
            };
            for (const name of Object.keys(calls)) {
                await expectUnsupported("SELECT * { ?s ?p ?o FILTER(" + calls[name] + ") }", name);
            }
        });

        [
            { name: "for SAMPLE", query: "SELECT (SAMPLE(?o) AS ?v) { ?s ?p ?o }", builtin: "SAMPLE" },
            { name: "in a BIND", query: "SELECT * { ?s ?p ?o BIND(STRLEN(?o) AS ?v) }", builtin: "STRLEN" },
            { name: "in a projected expression", query: "SELECT (UCASE(?o) AS ?v) { ?s ?p ?o }", builtin: "UCASE" },
            { name: "in ORDER BY", query: "SELECT * { ?s ?p ?o } ORDER BY LCASE(?o)", builtin: "LCASE" },
            { name: "in GROUP BY", query: "SELECT ?v { ?s ?p ?o } GROUP BY (STRLEN(?o) AS ?v)", builtin: "STRLEN" },
            {
                name: "in HAVING",
                query: "SELECT ?s { ?s ?p ?o } GROUP BY ?s HAVING (SAMPLE(?o) = 1)",
                builtin: "SAMPLE",
            },
            {
                name: "inside EXISTS",
                query: 'SELECT * { ?s ?p ?o FILTER EXISTS { ?s ?p ?x FILTER(CONTAINS(?x, "a")) } }',
                builtin: "CONTAINS",
            },
            {
                name: "inside OPTIONAL",
                query: "SELECT * { ?s ?p ?o OPTIONAL { ?s ?q ?x FILTER(ABS(?x) > 1) } }",
                builtin: "ABS",
            },
            {
                name: "in the WHERE of an update",
                query: 'DELETE { ?s ?p ?o } WHERE { ?s ?p ?o FILTER(STRSTARTS(?o, "x")) }',
                builtin: "STRSTARTS",
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                await expectUnsupported(testCase.query, testCase.builtin);
            });
        });
    });
});
