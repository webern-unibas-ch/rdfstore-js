const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");

describe("QueryEngineModifiers", () => {
    describe("applyModifier", () => {
        it("should remove duplicate solutions with DISTINCT (OptionalDistinct1)", async () => {
            const engine = await createEngine();

            await execute(
                engine,
                "PREFIX  foaf:  <http://xmlns.com/foaf/0.1/>\
                               INSERT DATA {\
                                 _:x    foaf:name   'Alice' .\
                                 _:x    foaf:mbox   <mailto:alice@example.com> .\
                                 _:y    foaf:name   'Alice' .\
                                 _:y    foaf:mbox   <mailto:asmith@example.com> .\
                                 _:z    foaf:name   'Alice' .\
                                 _:z    foaf:mbox   <mailto:alice.smith@example.com> .\
                               }",
            );

            const results = await execute(
                engine,
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                                                   SELECT DISTINCT ?name WHERE { ?x foaf:name ?name }",
            );
            expect(results.length).toBe(1);
            expect(results[0].name.value).toBe("Alice");
        });
    });

    describe("applyLimitOffset", () => {
        it("should return at most LIMIT solutions (Limit1)", async () => {
            const engine = await createEngine();

            await execute(
                engine,
                "PREFIX  foaf:  <http://xmlns.com/foaf/0.1/>\
                               INSERT DATA {\
                                 _:x    foaf:name   'Alice' .\
                                 _:x    foaf:mbox   <mailto:alice@example.com> .\
                                 _:y    foaf:name   'Alice' .\
                                 _:y    foaf:mbox   <mailto:asmith@example.com> .\
                                 _:z    foaf:name   'Alice' .\
                                 _:z    foaf:mbox   <mailto:alice.smith@example.com> .\
                               }",
            );

            const results = await execute(
                engine,
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                                    SELECT ?name WHERE { ?x foaf:name ?name } LIMIT 2",
            );
            expect(results.length).toBe(2);
            expect(results[0].name.value).toBe("Alice");
            expect(results[1].name.value).toBe("Alice");
        });
    });

    describe("applyOrderBy", () => {
        // data: the triples inserted into the default graph; values: the ordered values of the variable
        [
            {
                name: "should order solutions ascending (OrderBy1)",
                data: "_:x foaf:name 'Bob' . _:x foaf:mbox <mailto:alice@example.com> .\
                       _:y foaf:name 'Alice' . _:y foaf:mbox <mailto:asmith@example.com> .\
                       _:z foaf:name 'Marie' . _:z foaf:mbox <mailto:alice.smith@example.com> .",
                query: "SELECT ?name WHERE { ?x foaf:name ?name } ORDER BY ?name",
                variable: "name",
                values: ["Alice", "Bob", "Marie"],
            },
            {
                name: "should order solutions descending (OrderBy2)",
                data: "_:x foaf:name 'Bob' . _:x foaf:mbox <mailto:alice@example.com> .\
                       _:y foaf:name 'Alice' . _:y foaf:mbox <mailto:asmith@example.com> .\
                       _:z foaf:name 'Marie' . _:z foaf:mbox <mailto:alice.smith@example.com> .",
                query: "SELECT ?name WHERE { ?x foaf:name ?name } ORDER BY DESC(?name)",
                variable: "name",
                values: ["Marie", "Bob", "Alice"],
            },
            {
                name: "should order IRIs with ASC (OrderBy3)",
                data: "_:x foaf:name 'Bob' . _:x foaf:mbox <mailto:bob@example.com> .\
                       _:y foaf:name 'Alice' . _:y foaf:mbox <mailto:alice@example.com> .\
                       _:z foaf:name 'Marie' . _:z foaf:mbox <mailto:marie@example.com> .",
                query: "SELECT ?mbox WHERE { ?x foaf:mbox ?mbox } ORDER BY ASC(?mbox)",
                variable: "mbox",
                values: ["mailto:alice@example.com", "mailto:bob@example.com", "mailto:marie@example.com"],
            },
            {
                name: "should order by several keys (OrderBy4)",
                data: "_:x foaf:name 'Bob' . _:x foaf:test1 'b' .\
                       _:y foaf:name 'Alice' . _:y foaf:test1 'a' .\
                       _:z foaf:name 'Marie' . _:z foaf:test1 'a' .",
                query: "SELECT ?name WHERE { ?x foaf:test1 ?test . ?x foaf:name ?name } ORDER BY ASC(?test) ASC(?name)",
                variable: "name",
                values: ["Alice", "Marie", "Bob"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();
                const prefix = "PREFIX foaf: <http://xmlns.com/foaf/0.1/> ";

                await execute(engine, prefix + "INSERT DATA { " + testCase.data + " }");

                const results = await execute(engine, prefix + testCase.query);
                const values = results.map((result) => result[testCase.variable].value);
                expect(values).toEqual(testCase.values);
            });
        });
    });

    describe("compareFilteredBindings", () => {
        it("should order typed literals by value (OrderByTypedValues)", async () => {
            await checkQueries(
                ':a :s "ab"^^xsd:string , "b" , "a"^^xsd:string . :a :x "foo"^^xsd:date , "2020-01-01"^^xsd:date , "bar"^^xsd:date . :a :b "1"^^xsd:boolean , "false"^^xsd:boolean . ' +
                    ':a :t "2020-01-01T10:00:00+05:00"^^xsd:dateTime , "2020-01-01T06:00:00Z"^^xsd:dateTime',
                [
                    // by value, not by lexical form; xsd:string together with simple literals
                    ["SELECT ?v { :a :s ?v } ORDER BY ?v", ["v"], ["v=a^^string", "v=ab^^string", "v=b"]],
                    // invalid dates by lexical form, whatever the input order
                    ["SELECT ?v { :a :x ?v } ORDER BY ?v", ["v"], ["v=2020-01-01^^date", "v=bar^^date", "v=foo^^date"]],
                    ["SELECT ?v { :a :b ?v } ORDER BY ?v", ["v"], ["v=false^^boolean", "v=1^^boolean"]],
                    [
                        "SELECT ?v { :a :t ?v } ORDER BY ?v",
                        ["v"],
                        ["v=2020-01-01T10:00:00+05:00^^dateTime", "v=2020-01-01T06:00:00Z^^dateTime"],
                    ],
                ],
            );
        });

        it("should order unbound values, blank nodes, IRIs, simple literals, then typed literals (OrderByKinds)", async () => {
            const engine = await createEngine();
            const prefix = "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> ";
            // a blank node's label is generated, so it shows as "blank"
            const rows = (results) =>
                results.map((result) =>
                    result.o?.token === "blank"
                        ? termRows([result], ["s"])[0] + " o=blank"
                        : termRows([result], ["s", "o"])[0],
                );

            await execute(
                engine,
                prefix +
                    'INSERT DATA { :s1 :v 2 . :s2 :v "b" . :s3 :v "a"^^xsd:string . :s4 :v :iri . :s5 :v _:b . :s6 :p :x . ' +
                    ':s7 :p :x . :s8 :v _:c . :s9 :v "c"@en }',
            );

            // unbound values and blank nodes are equal among themselves: the second key ?s decides
            let results = await execute(
                engine,
                prefix + "SELECT ?s ?o { ?s ?p ?any OPTIONAL { ?s :v ?o } } ORDER BY ?o ?s",
            );
            expect(rows(results)).toEqual([
                "s=s6 o=-",
                "s=s7 o=-",
                "s=s5 o=blank",
                "s=s8 o=blank",
                "s=s4 o=iri",
                "s=s3 o=a^^string",
                "s=s2 o=b",
                "s=s9 o=c",
                "s=s1 o=2^^integer",
            ]);

            results = await execute(
                engine,
                prefix + "SELECT ?s ?o { ?s ?p ?any OPTIONAL { ?s :v ?o } } ORDER BY DESC(?o) ?s",
            );
            expect(rows(results)).toEqual([
                "s=s1 o=2^^integer",
                "s=s9 o=c",
                "s=s2 o=b",
                "s=s3 o=a^^string",
                "s=s4 o=iri",
                "s=s5 o=blank",
                "s=s8 o=blank",
                "s=s6 o=-",
                "s=s7 o=-",
            ]);
        });
    });

    describe("extendBindings", () => {
        it("should order by a projected expression (OrderByProjectedExpression)", async () => {
            const engine = await createEngine();

            const query = "PREFIX : <http://example/> INSERT DATA { :b :p 2 . :c :p 3 . :d :p :u }";

            await execute(engine, query);

            let results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s (?v * 2 AS ?d) { ?s :p ?v } ORDER BY DESC(?d) LIMIT 2",
            );
            expect(termRows(results, ["s", "d"])).toEqual(["s=c d=6^^integer", "s=b d=4^^integer"]);

            // the effective boolean value of an IRI is an error, and so is its negation
            results = await execute(engine, "PREFIX : <http://example/> SELECT ?s { ?s :p ?v FILTER(!?v) }");
            expect(termRows(results, ["s"])).toEqual([]);

            // AVG of values that are no numbers is unbound, AVG of no values is 0
            results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s (AVG(?v) AS ?a) { ?s :p ?v } GROUP BY ?s ORDER BY ?s",
            );
            expect(termRows(results, ["s", "a"])).toEqual(["s=b a=2^^decimal", "s=c a=3^^decimal", "s=d a=-"]);

            results = await execute(engine, "PREFIX : <http://example/> SELECT (AVG(?v) AS ?a) { ?s :nothing ?v }");
            expect(termRows(results, ["a"])).toEqual(["a=0^^integer"]);
        });
    });
});
