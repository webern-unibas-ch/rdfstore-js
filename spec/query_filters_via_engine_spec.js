const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

describe("QueryFilters via the engine", () => {
    // every value of these variables is a blank node; the labels of different rows differ
    const expectNewBlanks = function (vars) {
        return function (results, query) {
            expect(results.length).withContext(query).toBeGreaterThan(0);
            const labels = [];
            results.forEach((result) => {
                vars.forEach((v) => {
                    expect(result[v] && result[v].token)
                        .withContext(query)
                        .toBe("blank");
                    labels.push(result[v] && result[v].value);
                });
            });
            expect(new Set(labels).size).withContext(query).toBe(labels.length);
        };
    };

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

    it("should compute arithmetic results and errors (ArithmeticResults)", async () => {
        const engine = await createEngine();

        const query = "PREFIX : <http://example/> INSERT DATA { :b :p 2 . :c :p :u }";

        await execute(engine, query);

        let results = await execute(
            engine,
            'PREFIX : <http://example/> SELECT ?s ?x ?y ?z { ?s :p ?v BIND(?v + 1 AS ?x) BIND(1/"a" AS ?y) BIND(!(1/"a") AS ?z) } ORDER BY ?s',
        );
        expect(termRows(results, ["s", "x", "y", "z"])).toEqual(["s=b x=3^^integer y=- z=-", "s=c x=- y=- z=-"]);
        expect(typeof results[0].x.value).toBe("string");

        results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?s (?v / 4 AS ?x) (?v / 0 AS ?y) { ?s :p ?v } ORDER BY ?s",
        );
        expect(termRows(results, ["s", "x", "y"])).toEqual(["s=b x=0.5^^decimal y=-", "s=c x=- y=-"]);

        // error || true is true
        results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?s { ?s :p ?v FILTER(?v + 1 > 2 || true) } ORDER BY ?s",
        );
        expect(termRows(results, ["s"])).toEqual(["s=b", "s=c"]);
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

    it("should evaluate IN and NOT IN with IRIs (InWithIris)", async () => {
        const engine = await createEngine();

        await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p :b . :a :p :c . :a :p :d . :a :p 2 }");

        let results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?o { ?s :p ?o FILTER(?o IN (:b, :c, 2)) } ORDER BY ?o",
        );
        expect(termRows(results, ["o"])).toEqual(["o=b", "o=c", "o=2^^integer"]);

        results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?o { ?s :p ?o FILTER(?o not in (:b, :c)) } ORDER BY ?o",
        );
        expect(termRows(results, ["o"])).toEqual(["o=d", "o=2^^integer"]);
    });

    const mixedTypes =
        ':a :v 1 . :b :v 2 . :c :v "x"@en . :e :v "y" . :f :v :iri . :g :v "z"^^:custom . ' +
        ':a :d "2020-01-01"^^xsd:date ; :t "2020-01-01T00:00:00Z"^^xsd:dateTime';

    it("should give an error for values that can't be compared (RelationalTypeErrors)", async () => {
        await checkQueries(mixedTypes, [
            // values that can't be compared with a number give an error, and so does its negation
            ["SELECT ?s { ?s :v ?o FILTER(!(?o > 1)) } ORDER BY ?s", ["s"], ["s=a"]],
            [
                "SELECT ?s (?o > 1 AS ?gt) { ?s :v ?o } ORDER BY ?s",
                ["s", "gt"],
                ["s=a gt=false^^boolean", "s=b gt=true^^boolean", "s=c gt=-", "s=e gt=-", "s=f gt=-", "s=g gt=-"],
            ],
            ["SELECT (?d < ?t AS ?lt) (?d = ?t AS ?eq) { :a :d ?d ; :t ?t }", ["lt", "eq"], ["lt=- eq=false^^boolean"]],
            ['SELECT ("a" < "b"^^xsd:string AS ?lt) { :a :v 1 }', ["lt"], ["lt=true^^boolean"]],
        ]);
    });

    it("should compare literals of different types as unequal or as an error (MixedTypeEquality)", async () => {
        await checkQueries(mixedTypes, [
            // literals of different known types are unequal; a literal of an unknown type can't be compared
            ['SELECT ?s { ?s :v ?o FILTER(?o != "y") } ORDER BY ?s', ["s"], ["s=a", "s=b", "s=c", "s=f"]],
            ['SELECT ?s { ?s :v ?o FILTER(?o NOT IN ("y", 2)) } ORDER BY ?s', ["s"], ["s=a", "s=c", "s=f"]],
            // an unbound value can't be compared either
            ['SELECT ?s { ?s :v ?o OPTIONAL { ?s :d ?d } FILTER(?d != "x") }', ["s"], ["s=a"]],
            [
                'SELECT (1 = "1" AS ?x) (true = 1 AS ?y) ("z"^^:c = 1 AS ?z) ("z"^^:c = "z"^^:d AS ?w) (1 = 1.0 AS ?n) { :a :v 1 }',
                ["x", "y", "z", "w", "n"],
                ["x=false^^boolean y=false^^boolean z=- w=- n=true^^boolean"],
            ],
        ]);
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

    it("should cast strings, dates and dateTimes with xsd:date and xsd:dateTime, keeping the time zone", async () => {
        await checkQueries(':a :d "2020-01-01+02:00"^^xsd:date ; :t "2020-01-01T10:00:00+02:00"^^xsd:dateTime', [
            [
                'SELECT (xsd:dateTime("2020-01-01T10:00:00Z") AS ?x) (xsd:date("2020-01-01") AS ?y) { :a :d ?d }',
                ["x", "y"],
                ["x=2020-01-01T10:00:00Z^^dateTime y=2020-01-01^^date"],
            ],
            [
                "SELECT (xsd:dateTime(?d) AS ?x) (xsd:date(?t) AS ?y) { :a :d ?d ; :t ?t }",
                ["x", "y"],
                ["x=2020-01-01T00:00:00+02:00^^dateTime y=2020-01-01+02:00^^date"],
            ],
            // a string must have the lexical form of the target type and a valid value
            [
                'SELECT (xsd:dateTime("2020-01-01") AS ?x) (xsd:date("2020-01-01T10:00:00") AS ?y) (xsd:dateTime("2020-13-01T00:00:00") AS ?z) { :a :d ?d }',
                ["x", "y", "z"],
                ["x=- y=- z=-"],
            ],
        ]);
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
                const engine = await createEngine();

                await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p :u }");

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?s { ?s :p ?v " + testCase.filter + " }",
                );
                expect(results).toEqual([]);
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

    it("should create blank nodes with BNODE() (BNodeFunction)", async () => {
        await checkQueries(":a :p 1 . :b :p 2", [
            ["SELECT ?x ?y { ?s :p ?o BIND(BNODE() AS ?x) BIND(BNODE() AS ?y) }", expectNewBlanks(["x", "y"])],
            ["SELECT (BNODE() AS ?x) { ?s :p ?o }", expectNewBlanks(["x"])],
            // BNODE(str): the same blank node for the same string within a solution
            [
                'SELECT ?x ?y { ?s :p ?o BIND(BNODE("k") AS ?x) BIND(BNODE("k") AS ?y) }',
                function (results, query) {
                    expect(results.length).withContext(query).toBe(2);
                    results.forEach((result) => {
                        expect(result.x.token).withContext(query).toBe("blank");
                        expect(result.y.value).withContext(query).toBe(result.x.value);
                    });
                    expect(results[0].x.value).withContext(query).not.toBe(results[1].x.value);
                },
            ],
            ["SELECT ?x { ?s :p ?o BIND(BNODE(STR(?s)) AS ?x) }", expectNewBlanks(["x"])],
            ["SELECT ?x { :a :p ?o BIND(BNODE(1) AS ?x) }", ["x"], ["x=-"]],
            ['SELECT ?x { :a :p ?o BIND(BNODE("k"@en) AS ?x) }', ["x"], ["x=-"]],
            [
                "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s ?q ?v FILTER(isBlank(BNODE())) } } ORDER BY ?s",
                ["s"],
                ["s=a", "s=b"],
            ],
            // a new blank node matches no quad of the store
            ["SELECT ?s { ?s :p ?o BIND(BNODE() AS ?x) ?x ?q ?v }", ["s"], []],
            ["INSERT { ?x :q ?o } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }"],
            ["SELECT (COUNT(DISTINCT ?x) AS ?n) { ?x :q ?o FILTER(isBlank(?x)) }", ["n"], ["n=2^^integer"]],
            ["INSERT { ?x :u ?o . ?x :w ?s } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }"],
            ["SELECT ?s ?o { ?x :u ?o ; :w ?s } ORDER BY ?s", ["s", "o"], ["s=a o=1^^integer", "s=b o=2^^integer"]],
            // one blank node per solution, used by both template triples
            [
                "CONSTRUCT { ?x :r ?o . ?x :t ?s } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }",
                function (graph, query) {
                    const subjects = graph.toArray().map((triple) => triple.subject);
                    expect(subjects.length).withContext(query).toBe(4);
                    subjects.forEach((subject) => {
                        expect(subject.interfaceName).withContext(query).toBe("BlankNode");
                    });
                    expect(new Set(subjects.map(String)).size)
                        .withContext(query)
                        .toBe(2);
                },
            ],
        ]);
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
                name: "for STR of a language-tagged literal",
                query: 'SELECT ?v { BIND(STR("x"@en) AS ?v) }',
                expected: { token: "literal", value: "x" },
            },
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
            {
                name: "for the URI of DATATYPE",
                query: 'SELECT ?v { BIND(DATATYPE("x") AS ?v) }',
                expected: { token: "uri", value: "http://www.w3.org/2001/XMLSchema#string" },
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

    describe("should cast with the XSD constructor functions", () => {
        const xsd = "http://www.w3.org/2001/XMLSchema#";
        [
            {
                name: "a double to xsd:integer, truncating it",
                call: 'xsd:integer("2.7"^^xsd:double)',
                expected: { token: "literal", value: "2", type: xsd + "integer" },
            },
            {
                name: "a negative decimal to xsd:integer, truncating it",
                call: 'xsd:integer("-2.7"^^xsd:decimal)',
                expected: { token: "literal", value: "-2", type: xsd + "integer" },
            },
            {
                name: "a string to xsd:double, keeping its fraction",
                call: 'xsd:double("2.7")',
                expected: { token: "literal", value: "2.7", type: xsd + "double" },
            },
            {
                name: "a string to xsd:decimal, keeping its fraction",
                call: 'xsd:decimal("2.7")',
                expected: { token: "literal", value: "2.7", type: xsd + "decimal" },
            },
            {
                name: "an integer to xsd:float",
                call: "xsd:float(3)",
                expected: { token: "literal", value: "3", type: xsd + "float" },
            },
            {
                name: "a long to xsd:float",
                call: 'xsd:float("3"^^xsd:long)',
                expected: { token: "literal", value: "3", type: xsd + "float" },
            },
            {
                name: "the string of a language-tagged literal to xsd:integer",
                call: 'xsd:integer(STR("3"@en))',
                expected: { token: "literal", value: "3", type: xsd + "integer" },
            },
            {
                name: "an xsd:string to xsd:boolean",
                call: 'xsd:boolean("true"^^xsd:string)',
                expected: { token: "literal", value: "true", type: xsd + "boolean" },
            },
            {
                name: "a non-zero number to xsd:boolean",
                call: "xsd:boolean(2)",
                expected: { token: "literal", value: "true", type: xsd + "boolean" },
            },
            {
                name: "a string beyond 2^53 to xsd:integer, keeping every digit",
                call: 'xsd:integer("12345678901234567890")',
                expected: { token: "literal", value: "12345678901234567890", type: xsd + "integer" },
            },
            {
                name: "a decimal beyond 2^53 to xsd:integer, keeping every digit",
                call: 'xsd:integer("123456789012345678901.9"^^xsd:decimal)',
                expected: { token: "literal", value: "123456789012345678901", type: xsd + "integer" },
            },
            {
                name: "the largest xsd:unsignedLong",
                call: 'xsd:unsignedLong("18446744073709551615")',
                expected: { token: "literal", value: "18446744073709551615", type: xsd + "unsignedLong" },
            },
            {
                name: "the smallest xsd:byte",
                call: 'xsd:byte("-128")',
                expected: { token: "literal", value: "-128", type: xsd + "byte" },
            },
            {
                name: "a string with whitespace and a sign to xsd:integer, in canonical form",
                call: 'xsd:integer(" +03 ")',
                expected: { token: "literal", value: "3", type: xsd + "integer" },
            },
            {
                name: "a string without leading digits to xsd:decimal",
                call: 'xsd:decimal(".5")',
                expected: { token: "literal", value: "0.5", type: xsd + "decimal" },
            },
            {
                name: "INF to xsd:double",
                call: 'xsd:double("-INF")',
                expected: { token: "literal", value: "-INF", type: xsd + "double" },
            },
            {
                name: "NaN to xsd:double",
                call: 'xsd:double("NaN")',
                expected: { token: "literal", value: "NaN", type: xsd + "double" },
            },
            {
                name: "INF to xsd:string, in its XSD form",
                call: 'xsd:string(xsd:double("INF"))',
                expected: { token: "literal", value: "INF", type: xsd + "string" },
            },
            {
                name: "the boolean 1 to xsd:string, in canonical form",
                call: 'xsd:string("1"^^xsd:boolean)',
                expected: { token: "literal", value: "true", type: xsd + "string" },
            },
            {
                name: "a string with whitespace to xsd:boolean",
                call: 'xsd:boolean(" true ")',
                expected: { token: "literal", value: "true", type: xsd + "boolean" },
            },
            {
                name: "a string with whitespace to xsd:date",
                call: 'xsd:date(" 2020-01-01 ")',
                expected: { token: "literal", value: "2020-01-01", type: xsd + "date" },
            },
            {
                name: "February 29 of a leap year to xsd:date",
                call: 'xsd:date("2020-02-29")',
                expected: { token: "literal", value: "2020-02-29", type: xsd + "date" },
            },
            {
                name: "an integer to xsd:string, in canonical form",
                call: 'xsd:string("+007"^^xsd:integer)',
                expected: { token: "literal", value: "7", type: xsd + "string" },
            },
            {
                name: "a decimal to xsd:string, in canonical form",
                call: 'xsd:string("1.50"^^xsd:decimal)',
                expected: { token: "literal", value: "1.5", type: xsd + "string" },
            },
            {
                name: "a decimal without a fraction to xsd:string, as an integer",
                call: 'xsd:string("1.0"^^xsd:decimal)',
                expected: { token: "literal", value: "1", type: xsd + "string" },
            },
            {
                name: "a dateTime at 24:00:00 to xsd:date, as the next day",
                call: 'xsd:date("2020-12-31T24:00:00+02:00"^^xsd:dateTime)',
                expected: { token: "literal", value: "2021-01-01+02:00", type: xsd + "date" },
            },
            {
                name: "zero to xsd:boolean",
                call: "xsd:boolean(0.0)",
                expected: { token: "literal", value: "false", type: xsd + "boolean" },
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();

                const results = await execute(
                    engine,
                    "PREFIX xsd: <" + xsd + "> SELECT ?v { BIND(" + testCase.call + " AS ?v) }",
                );
                expect(results.length).toBe(1);
                expect(results[0].v).toEqual(testCase.expected);
            });
        });
    });

    describe("should give an error for a cast with an invalid lexical form or a value out of range", () => {
        [
            { name: "a string with trailing characters to xsd:integer", call: 'xsd:integer("3abc")' },
            { name: "a hexadecimal string to xsd:integer", call: 'xsd:integer("0x10")' },
            { name: "a string with a fraction to xsd:long", call: 'xsd:long("1.5")' },
            { name: "a string with an exponent to xsd:short", call: 'xsd:short("1e2")' },
            { name: "an xsd:integer with an invalid lexical form", call: 'xsd:integer("abc"^^xsd:integer)' },
            { name: "a string with trailing characters to xsd:decimal", call: 'xsd:decimal("2.5x")' },
            { name: "a string with an exponent to xsd:decimal", call: 'xsd:decimal("1e3")' },
            { name: "a string with trailing characters to xsd:double", call: 'xsd:double("2.5abc")' },
            { name: "INF to xsd:decimal", call: 'xsd:decimal("INF"^^xsd:double)' },
            { name: "a number above the range of xsd:byte", call: "xsd:byte(300)" },
            { name: "a string below the range of xsd:byte", call: 'xsd:byte("-129")' },
            { name: "a string above the range of xsd:int", call: 'xsd:int("2147483648")' },
            { name: "a string above the range of xsd:long", call: 'xsd:long("9223372036854775808")' },
            { name: "a negative number to xsd:unsignedInt", call: "xsd:unsignedInt(-1)" },
            { name: "zero to xsd:positiveInteger", call: "xsd:positiveInteger(0)" },
            { name: "zero to xsd:negativeInteger", call: "xsd:negativeInteger(0)" },
            { name: "a positive number to xsd:nonPositiveInteger", call: "xsd:nonPositiveInteger(1)" },
            { name: "a negative string to xsd:nonNegativeInteger", call: 'xsd:nonNegativeInteger("-1")' },
            { name: "an invalid boolean to xsd:integer", call: 'xsd:integer("yes"^^xsd:boolean)' },
            { name: "an invalid integer to xsd:boolean", call: 'xsd:boolean("abc"^^xsd:integer)' },
            { name: "an invalid integer to xsd:string", call: 'xsd:string("abc"^^xsd:integer)' },
            { name: "an impossible day to xsd:date", call: 'xsd:date("2021-02-29")' },
            { name: "a time zone beyond 14 hours to xsd:dateTime", call: 'xsd:dateTime("2020-01-01T10:00:00+14:30")' },
            { name: "an xsd:date with a time to xsd:date", call: 'xsd:date("2020-01-01T10:00:00"^^xsd:date)' },
            { name: "an impossible xsd:date to xsd:string", call: 'xsd:string("2021-02-29"^^xsd:date)' },
            { name: "an invalid xsd:dateTime to xsd:string", call: 'xsd:string("abc"^^xsd:dateTime)' },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();

                const results = await execute(
                    engine,
                    "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?v { BIND(" + testCase.call + " AS ?v) }",
                );
                expect(results.length).toBe(1);
                expect(results[0].v).toBeNull();
            });
        });
    });

    describe("should give an error for a cast of a language-tagged literal", () => {
        [
            { name: "to xsd:string", call: 'xsd:string("y"@en)' },
            { name: "to xsd:integer", call: 'xsd:integer("3"@en)' },
            { name: "to xsd:double", call: 'xsd:double("2.5"@en)' },
            { name: "to xsd:boolean", call: 'xsd:boolean("true"@en)' },
            { name: "to xsd:dateTime", call: 'xsd:dateTime("2020-01-01T00:00:00Z"@en)' },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();

                const results = await execute(
                    engine,
                    "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?v { BIND(" + testCase.call + " AS ?v) }",
                );
                expect(results.length).toBe(1);
                expect(results[0].v).toBeNull();
            });
        });
    });

    it("should give an error for a cast with more than one argument", async () => {
        await checkQueries(":a :p 1", [['SELECT ?v { BIND(xsd:integer("1", "2") AS ?v) }', ["v"], ["v=-"]]]);
    });

    it("should leave the cast variable unchanged in every solution sharing its value", async () => {
        const engine = await createEngine();

        await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p 3 . :b :p 3 }");

        const results = await execute(
            engine,
            "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?s ?o ?v { ?s :p ?o BIND(xsd:string(?o) AS ?v) } ORDER BY ?s",
        );
        expect(results.length).toBe(2);
        results.forEach((result) => {
            expect(result.o).toEqual({
                token: "literal",
                value: "3",
                type: "http://www.w3.org/2001/XMLSchema#integer",
            });
            expect(result.v).toEqual({ token: "literal", value: "3", type: "http://www.w3.org/2001/XMLSchema#string" });
        });
    });

    it("should return STR of a stored simple literal equal to the literal itself", async () => {
        const engine = await createEngine();

        await execute(engine, 'PREFIX : <http://example/> INSERT DATA { :a :p "x" }');

        const results = await execute(engine, "PREFIX : <http://example/> SELECT ?o (STR(?o) AS ?v) { :a :p ?o }");
        expect(results.length).toBe(1);
        expect(results[0].v).toEqual(results[0].o);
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
