const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");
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
