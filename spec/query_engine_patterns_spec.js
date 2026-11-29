const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");
const fs = require("fs");

describe("QueryEngine graph patterns", function () {
    describe("basic patterns and joins", function () {
        it("should join two triple patterns on their subject (SimpleJoin1)", async function () {
            const engine = await createEngine();

            await execute(
                engine,
                "INSERT DATA { <http://example/book3> <http://example.com/vocab#title> <http://test.com/example>; <http://example.com/vocab#pages> 95 . " +
                    "<http://example/book4> <http://example.com/vocab#title> <http://test.com/example>; <http://example.com/vocab#pages> 96 . }",
            );

            const result = await execute(
                engine,
                "SELECT * { ?s <http://example.com/vocab#title> ?o . ?s <http://example.com/vocab#pages> 95 }",
            );
            expect(result.length).toBe(1);

            expect(result[0]["s"].value).toBe("http://example/book3");
        });

        it("should treat an unbound variable as compatible in a join (JoinUnboundVariables)", async function () {
            await checkQueries(":a :p :b . :b :p :c . :a :q 1 . :t1 :r 1 . :t2 :r 2", [
                // an unbound variable is compatible with any value, on either side
                [
                    "SELECT ?s ?x ?t { { ?s :p ?o OPTIONAL { ?s :q ?x } } { ?t :r ?x } } ORDER BY ?s ?t",
                    ["s", "x", "t"],
                    ["s=a x=1^^integer t=t1", "s=b x=1^^integer t=t1", "s=b x=2^^integer t=t2"],
                ],
                ["SELECT ?s ?x { { ?s :q ?x } { ?s :p ?o OPTIONAL { ?s :zz ?x } } }", ["s", "x"], ["s=a x=1^^integer"]],
                // BIND results join as RDF terms
                ["SELECT ?k { { :a :p ?o BIND(STR(?o) AS ?k) } { ?s :p ?o2 BIND(STR(?o2) AS ?k) } }", ["k"], ["k=b"]],
            ]);
        });

        it("should give the empty group one solution without variables (EmptyGroupPattern)", async function () {
            // the empty group has one solution, without variables
            await checkQueries(":x :p 1", [
                ["ASK {}", null, true],
                ["SELECT * {}", [], [""]],
                ["SELECT ?x { FILTER(true) }", ["x"], ["x=-"]],
                ["SELECT ?x { FILTER(false) }", ["x"], []],
                // ?v is not in scope inside the inner group (W3C algebra/filter-nested-2)
                ["SELECT ?v { :x :p ?v . { FILTER(?v = 1) } }", ["v"], []],
                ["SELECT * { OPTIONAL { :nothing :p ?o } }", ["o"], ["o=-"]],
                ["SELECT ?x { BIND(1 AS ?x) }", ["x"], ["x=1^^integer"]],
                ["INSERT { :n :p :m } WHERE {}"],
                ["SELECT ?o { :n :p ?o }", ["o"], ["o=m"]],
            ]);
        });

        it("should match a blank node in a pattern like a variable that is not returned (BlankNodesInPatterns)", async function () {
            // a blank node in a query pattern matches like a variable that is not returned
            await checkQueries(":a :p :b . :b :p :c . :b :q :d . :e :q :d", [
                ["SELECT ?o { [ :p ?s ] :p ?o } ORDER BY ?o", ["o"], ["o=b", "o=c"]],
                ["SELECT ?o { _:x :p ?o } ORDER BY ?o", ["o"], ["o=b", "o=c"]],
                [
                    "SELECT * { _:x :q ?o }",
                    null,
                    [
                        { o: { token: "uri", value: "http://example/d" } },
                        { o: { token: "uri", value: "http://example/d" } },
                    ],
                ],
                // only ?o is in scope, also for COUNT(DISTINCT *)
                ["SELECT (COUNT(DISTINCT *) AS ?c) { _:x :q ?o }", ["c"], ["c=1^^integer"]],
                ["SELECT ?y ?z { _:x :p ?y . _:x :q ?z }", ["y", "z"], ["y=c z=d"]],
            ]);
        });

        it("should report unsupported property paths (UnsupportedPropertyPaths)", async function () {
            const engine = await createEngine();

            // the other paths are supported, see property_paths_spec.js
            const patterns = [
                "?s :p{2} ?o",
                "?s !:p ?o",
                "?s (:p/:p){1,2} ?o",
                // inside EXISTS
                "?s :p ?o FILTER EXISTS { ?o :p{2} ?x }",
            ];

            await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p :b . :b :p :c }");

            for (const pattern of patterns) {
                const err = await rejection(
                    execute(engine, "PREFIX : <http://example/> SELECT ?s ?o { " + pattern + " }"),
                );
                expect(pattern + ": " + (err == null ? "no error" : err.name)).toBe(
                    pattern + ": NonSupportedSparqlFeatureError",
                );
            }

            // sequences, also with groups, are supported
            const results = await execute(engine, "PREFIX : <http://example/> SELECT ?s ?o { ?s :p/(:p) ?o }");
            expect(termRows(results || [], ["s", "o"])).toEqual(["s=a o=c"]);
        });
    });

    describe("UNION", function () {
        // book _:a uses Dublin Core 1.0 terms, _:b 1.1 terms, _:c has a title in each
        const insertBooks = async function (engine) {
            await execute(
                engine,
                "PREFIX dc10:  <http://purl.org/dc/elements/1.0/> PREFIX dc11:  <http://purl.org/dc/elements/1.1/>\
                     INSERT DATA {\
                         _:a  dc10:title     'SPARQL Query Language Tutorial' .\
                         _:a  dc10:creator   'Alice' .\
                         _:b  dc11:title     'SPARQL Protocol Tutorial' .\
                         _:b  dc11:creator   'Bob' .\
                         _:c  dc10:title     'SPARQL' .\
                         _:c  dc11:title     'SPARQL (updated)' .\
                     }",
            );
        };

        it("should return the solutions of both alternatives (UnionBasic1)", async function () {
            const engine = await createEngine();

            await insertBooks(engine);

            const results = await execute(
                engine,
                "PREFIX dc10:  <http://purl.org/dc/elements/1.0/>\
                                    PREFIX dc11:  <http://purl.org/dc/elements/1.1/>\
                                    SELECT ?title WHERE  { { ?book dc10:title  ?title } UNION { ?book dc11:title  ?title } }",
            );
            expect(results.length).toBe(4);

            const titles = [];
            for (let i = 0; i < results.length; i++) {
                titles.push(results[i].title.value);
            }
            titles.sort();
            expect(titles[0]).toBe("SPARQL");
            expect(titles[1]).toBe("SPARQL (updated)");
            expect(titles[2]).toBe("SPARQL Protocol Tutorial");
            expect(titles[3]).toBe("SPARQL Query Language Tutorial");
        });

        it("should bind a different variable in each alternative (UnionBasic2)", async function () {
            const engine = await createEngine();

            await insertBooks(engine);

            const results = await execute(
                engine,
                "PREFIX dc10:  <http://purl.org/dc/elements/1.0/>\
                                                    PREFIX dc11:  <http://purl.org/dc/elements/1.1/>\
                                                    SELECT ?x ?y\
                                                    WHERE  { { ?book dc10:title ?x } UNION { ?book dc11:title  ?y } }",
            );
            expect(results.length).toBe(4);

            const xs = [];
            const ys = [];
            for (let i = 0; i < results.length; i++) {
                if (results[i].x == null) {
                    ys.push(results[i].y.value);
                } else {
                    xs.push(results[i].x.value);
                }
            }

            xs.sort();
            ys.sort();

            expect(xs[0]).toBe("SPARQL");
            expect(xs[1]).toBe("SPARQL Query Language Tutorial");
            expect(ys[0]).toBe("SPARQL (updated)");
            expect(ys[1]).toBe("SPARQL Protocol Tutorial");
        });

        it("should match several triple patterns in each alternative (UnionBasic3)", async function () {
            const engine = await createEngine();

            await insertBooks(engine);

            const results = await execute(
                engine,
                "PREFIX dc10:  <http://purl.org/dc/elements/1.0/>\
                                                    PREFIX dc11:  <http://purl.org/dc/elements/1.1/>\
                                                    SELECT ?title ?author\
                                                    WHERE  { { ?book dc10:title ?title .  ?book dc10:creator ?author }\
                                                    UNION\
                                                    { ?book dc11:title ?title .  ?book dc11:creator ?author } }",
            );
            expect(results.length).toBe(2);

            if (results[0].author.value == "Alice") {
                expect(results[0].title.value).toBe("SPARQL Query Language Tutorial");
                expect(results[1].author.value).toBe("Bob");
                expect(results[1].title.value).toBe("SPARQL Protocol Tutorial");
            } else {
                expect(results[1].author.value).toBe("Alice");
                expect(results[1].title.value).toBe("SPARQL Query Language Tutorial");
                expect(results[0].author.value).toBe("Bob");
                expect(results[0].title.value).toBe("SPARQL Protocol Tutorial");
            }
        });

        it("should return blank nodes as blank node terms (UnionBasic4)", async function () {
            const engine = await createEngine();

            await insertBooks(engine);

            const results = await execute(engine, "SELECT ?book WHERE { ?book ?p ?o }");
            expect(results.length).toBe(6);

            for (let i = 0; i < 6; i++) {
                expect(results[i].book.token).toBe("blank");
                expect(results[i].book.value).toEqual(jasmine.any(String));
            }
        });

        it("should leave the variables of the other alternative unbound (DisjointUnion)", async function () {
            const engine = await createEngine({ treeOrder: 15 });

            let query =
                "PREFIX ex:  <http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#> \
                            PREFIX dc:  <http://purl.org/dc/elements/1.1/>\
                            PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> \
                            INSERT DATA { ex:a ex:p ex:o . ex:d ex:q ex:o2 . }";

            await execute(engine, query);

            query =
                "PREFIX ex:  <http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#> \
                                PREFIX dc:  <http://purl.org/dc/elements/1.1/>\
                                SELECT ?a ?b { { ?a ex:p ?o1 } UNION { ?b ex:q ?o2 } }";

            const results = await execute(engine, query);
            expect(results.length).toBe(2);

            if (results[0].a == null) {
                expect(results[0].b.value).toBe("http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#d");
                expect(results[1].a.value).toBe("http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#a");
                expect(results[1].b).toBeNull();
            } else if (results[0].b == null) {
                expect(results[0].a.value).toBe("http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#a");
                expect(results[1].b.value).toBe("http://www.w3.org/2009/sparql/docs/tests/data-sparql11/negation#d");
                expect(results[1].a).toBeNull();
            } else {
                fail("unexpected solution");
            }
        });
    });

    describe("OPTIONAL", function () {
        // Sorted "s|var1|var2..." strings with the local names, so the expectations don't depend on the solution order.
        const optionalRows = function (results, vars) {
            return results
                .map(function (result) {
                    return vars
                        .map(function (v) {
                            return result[v] == null ? "" : result[v].value.replace("http://example/", "");
                        })
                        .join("|");
                })
                .sort();
        };

        it("should keep a solution without a match for the optional part (OptionalBasic1)", async function () {
            const engine = await createEngine();

            await execute(
                engine,
                "PREFIX  foaf:  <http://xmlns.com/foaf/0.1/>\
                               INSERT DATA {\
                                 _:a    foaf:name   'Alice' .\
                                 _:a    foaf:knows  _:b .\
                                 _:a    foaf:knows  _:c .\
                                 _:b    foaf:name   'Bob' .\
                                 _:c    foaf:name   'Clare' .\
                                 _:c    foaf:nick   'CT' .\
                               }",
            );

            const results = await execute(
                engine,
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                                                   SELECT ?nameX ?nameY ?nickY\
                                                   WHERE\
                                                   { ?x foaf:knows ?y ;\
                                                     foaf:name ?nameX .\
                                                     ?y foaf:name ?nameY .\
                                                     OPTIONAL { ?y foaf:nick ?nickY }  }",
            );
            expect(results.length).toBe(2);

            if (results[0].nickY === null) {
                expect(results[0].nameX.value).toBe("Alice");
                expect(results[0].nameY.value).toBe("Bob");
                expect(results[1].nameX.value).toBe("Alice");
                expect(results[1].nameY.value).toBe("Clare");
                expect(results[1].nickY.value).toBe("CT");
            } else {
                expect(results[1].nameX.value).toBe("Alice");
                expect(results[1].nameY.value).toBe("Bob");
                expect(results[0].nameX.value).toBe("Alice");
                expect(results[0].nameY.value).toBe("Clare");
                expect(results[0].nickY.value).toBe("CT");
            }
        });

        it("should evaluate two OPTIONALs without a pattern before them (OptionalBasic2)", async function () {
            const engine = await createEngine();

            await execute(
                engine,
                "PREFIX  foaf:  <http://xmlns.com/foaf/0.1/>\
                               INSERT DATA {\
                                 _:a    foaf:name   'Alice' .\
                                 _:a    foaf:knows  _:b .\
                                 _:a    foaf:knows  _:c .\
                                 _:b    foaf:name   'Bob' .\
                                 _:c    foaf:name   'Clare' .\
                                 _:c    foaf:nick   'CT' .\
                               }",
            );

            const results = await execute(
                engine,
                "PREFIX foaf:    <http://xmlns.com/foaf/0.1/>\
                                                   SELECT *\
                                                   { OPTIONAL { ?x foaf:knows ?y }\
                                                     OPTIONAL { ?y foaf:nick ?nickY }\
                                                   }",
            );
            expect(results.length).toBe(2);

            // Alice knows Bob (no nick) and Clare (nick "CT"); the order of the two solutions is not fixed
            const values = function (variable) {
                return results.map(function (result) {
                    return result[variable] && result[variable].value;
                });
            };
            const tokens = function (variable) {
                return results.map(function (result) {
                    return result[variable] && result[variable].token;
                });
            };
            expect(values("nickY").sort()).toEqual(["CT", null]);
            expect(tokens("x")).toEqual(["blank", "blank"]);
            expect(values("x")[1]).toBe(values("x")[0]);
            expect(tokens("y")).toEqual(["blank", "blank"]);
            expect(values("y")[1]).not.toBe(values("y")[0]);
        });

        it("should unbind the optional variables of a solution that fails the filter (OptionalFilterUnmatchedSolution)", async function () {
            // the store's default tree order, which yields :a's solution first
            const engine = await createEngine({ treeOrder: 15 });

            // :a has no :q, so the left join adds ?x to its solution; ?x must still be
            // unbound again for :b, whose only ?x fails the OPTIONAL's filter
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :p 1 .\
                            :b :p 2 .\
                            :b :q 5 .\
                            :c :p 3 .\
                            :c :q 20 }";

            await execute(engine, query);

            const results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } }",
            );
            expect(optionalRows(results, ["s", "x"])).toEqual(["a|", "b|", "c|20"]);
        });

        it("should unbind every variable of a UNION that fails the filter (OptionalFilterUnionVariables)", async function () {
            const engine = await createEngine();

            // the UNION's solutions bind different variables: all of them must be unbound
            // again when a solution fails the OPTIONAL's filter, not only the first one's
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :p 1 .\
                            :b :p 2 .\
                            :b :q :x1 .\
                            :b :r :y1 }";

            await execute(engine, query);

            let results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x ?y { ?s :p ?o OPTIONAL { { ?s :q ?x } UNION { ?s :r ?y } FILTER(!BOUND(?y)) } }",
            );
            expect(optionalRows(results, ["s", "x", "y"])).toEqual(["a||", "b|x1|"]);

            results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x ?y { ?s :p ?o OPTIONAL { { ?s :r ?y } UNION { ?s :q ?x } FILTER(!BOUND(?x)) } }",
            );
            expect(optionalRows(results, ["s", "x", "y"])).toEqual(["a||", "b||y1"]);
        });

        it("should unbind a variable bound only by the optional part when it fails the filter (OptionalFilterVariableBoundOnlyInSomeLeftSolutions)", async function () {
            const engine = await createEngine();

            // the left UNION binds ?x for :a only: :b's ?x comes from the OPTIONAL alone
            // and must be unbound again when it fails the OPTIONAL's filter
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :q 1 .\
                            :b :p 2 .\
                            :b :r 5 .\
                            :c :p 3 .\
                            :c :r 20 }";

            await execute(engine, query);

            const results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x { { { ?s :q ?x } UNION { ?s :p ?o } } OPTIONAL { ?s :r ?x FILTER(?x > 10) } }",
            );
            expect(optionalRows(results, ["s", "x"])).toEqual(["a|1", "b|", "c|20"]);
        });

        it("should keep the value of a BIND after an OPTIONAL whose filter fails (OptionalFilterKeepsOuterBind)", async function () {
            const engine = await createEngine();

            // the BIND after the OPTIONAL is evaluated on the joined solutions: a solution
            // whose OPTIONAL part fails the filter keeps the BIND's value
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :p 1 .\
                            :b :p 2 .\
                            :b :q 5 .\
                            :c :p 3 .\
                            :c :q 20 }";

            await execute(engine, query);

            const results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } BIND(STR(?o) AS ?z) }",
            );
            expect(optionalRows(results, ["s", "x", "z"])).toEqual(["a||1", "b||2", "c|20|3"]);
        });

        it("should keep a left solution once if no optional match passes the filter (OptionalFilterKeepsLeftSolutionOnceIfNoneMatches)", async function () {
            const engine = await createEngine();

            // :b has a passing and a failing ?x: only the passing one is kept, also with a BIND after the OPTIONAL
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :b :p 2 .\
                            :b :q 5 .\
                            :b :q 30 .\
                            :b :t :u }";

            await execute(engine, query);

            let results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 10) } BIND(1 AS ?z) }",
            );
            expect(optionalRows(results, ["s", "x", "z"])).toEqual(["b|30|1"]);

            // {?s=:b} from the second branch fails the filter (?o unbound): it is kept,
            // although its bindings are a subset of the passing solution's
            results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?o ?x { { { ?s :p ?o } UNION { ?s :t :u } } OPTIONAL { ?s :q ?x FILTER(?x > ?o) } }",
            );
            expect(optionalRows(results, ["s", "o", "x"])).toEqual(["b|2|30", "b|2|5", "b||"]);
        });

        it("should keep duplicate left solutions (OptionalFilterKeepsDuplicateLeftSolutions)", async function () {
            const engine = await createEngine();

            // the UNION yields every left solution twice (a bag): the OPTIONAL keeps both copies
            const query =
                "PREFIX : <http://example/>\
                            INSERT DATA {\
                            :a :p 1 .\
                            :b :p 2 .\
                            :b :q 5 }";

            await execute(engine, query);

            const results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?s ?x { { { ?s :p ?o } UNION { ?s :p ?o } } OPTIONAL { ?s :q ?x FILTER(?x > 100) } }",
            );
            expect(optionalRows(results, ["s", "x"])).toEqual(["a|", "a|", "b|", "b|"]);
        });
    });

    describe("GRAPH and datasets", function () {
        it("should evaluate BIND inside GRAPH (BindInGraph)", async function () {
            await checkQueries("GRAPH :g1 { :a :p 1 }", [
                [
                    "SELECT ?g ?x FROM NAMED <http://example/g1> { GRAPH ?g { BIND(1 AS ?x) } }",
                    ["g", "x"],
                    ["g=g1 x=1^^integer"],
                ],
                [
                    "SELECT ?g ?k FROM NAMED <http://example/g1> { GRAPH ?g { ?s :p ?o BIND(STR(?o) AS ?k) } }",
                    ["g", "k"],
                    ["g=g1 k=1"],
                ],
            ]);
        });

        it("should match an empty group in GRAPH like a triple pattern (GraphEmptyGroup)", async function () {
            // like GRAPH over triple patterns: a variable takes each named graph of the dataset, an IRI must be a graph of the store
            await checkQueries("GRAPH :g1 { :x :y :z }", [
                ["ASK { GRAPH :g1 {} }", null, true],
                ["ASK { GRAPH :nothing {} }", null, false],
                ["SELECT ?g FROM NAMED <http://example/g1> { GRAPH ?g {} }", ["g"], ["g=g1"]],
                ["SELECT ?g { GRAPH ?g {} }", ["g"], []],
            ]);
        });

        it("should match every nested pattern against the active graph (GraphNestedPatterns)", async function () {
            // every pattern inside GRAPH matches the active graph, and EXISTS inside GRAPH does too
            const named =
                "FROM NAMED <http://example/g1> FROM NAMED <http://example/g2> FROM NAMED <http://example/g3> ";
            await checkQueries(
                'GRAPH :g1 { :a :p "a1" . :a :q "q1" . :x :p "x1" } GRAPH :g2 { :a :p "a2" . :b :p "b2" . :a :q "q2" } ' +
                    'GRAPH :g3 { :b :q "q3" } :d :p "d" . :d :q "dq"',
                [
                    [
                        "SELECT ?g ?s ?q " + named + "{ GRAPH ?g { ?s :p ?o OPTIONAL { ?s :q ?q } } } ORDER BY ?g ?s",
                        ["g", "s", "q"],
                        ["g=g1 s=a q=q1", "g=g1 s=x q=-", "g=g2 s=a q=q2", "g=g2 s=b q=-"],
                    ],
                    [
                        "SELECT ?g ?o " + named + "{ GRAPH ?g { { :a :p ?o } UNION { :b :p ?o } } } ORDER BY ?g ?o",
                        ["g", "o"],
                        ["g=g1 o=a1", "g=g2 o=a2", "g=g2 o=b2"],
                    ],
                    [
                        "SELECT ?g ?o " + named + "{ GRAPH ?g { { :a :p ?o } } } ORDER BY ?g",
                        ["g", "o"],
                        ["g=g1 o=a1", "g=g2 o=a2"],
                    ],
                    // a graph without a match keeps its solution
                    [
                        "SELECT ?g ?q " + named + "{ GRAPH ?g { OPTIONAL { :a :q ?q } } } ORDER BY ?g",
                        ["g", "q"],
                        ["g=g1 q=q1", "g=g2 q=q2", "g=g3 q=-"],
                    ],
                    [
                        "SELECT ?s ?q { GRAPH :g2 { ?s :p ?o OPTIONAL { ?s :q ?q } } } ORDER BY ?s",
                        ["s", "q"],
                        ["s=a q=q2", "s=b q=-"],
                    ],
                    // an inner GRAPH keeps its own graph
                    [
                        "SELECT ?g ?o " + named + "{ GRAPH ?g { :a :p ?x GRAPH :g3 { :b :q ?o } } } ORDER BY ?g",
                        ["g", "o"],
                        ["g=g1 o=q3", "g=g2 o=q3"],
                    ],
                    [
                        "SELECT ?g ?s " + named + "{ GRAPH ?g { ?s :p ?o FILTER EXISTS { ?s :q ?q } } } ORDER BY ?g ?s",
                        ["g", "s"],
                        ["g=g1 s=a", "g=g2 s=a"],
                    ],
                    [
                        "SELECT ?g ?s " +
                            named +
                            "{ GRAPH ?g { ?s :p ?o FILTER NOT EXISTS { ?s :q ?q } } } ORDER BY ?g ?s",
                        ["g", "s"],
                        ["g=g1 s=x", "g=g2 s=b"],
                    ],
                    [
                        "SELECT ?g ?s " +
                            named +
                            "{ GRAPH ?g { ?s :q ?q FILTER EXISTS { ?s :p ?o FILTER EXISTS { :b :p ?y } } } }",
                        ["g", "s"],
                        ["g=g2 s=a"],
                    ],
                    // GRAPH inside EXISTS, also without an outer GRAPH
                    ["SELECT ?o { :d :p ?o FILTER EXISTS { GRAPH :g2 { :b :p ?x } } }", ["o"], ["o=d"]],
                    ["SELECT ?o { :d :p ?o FILTER EXISTS { GRAPH :g2 { :d :q ?x } } }", ["o"], []],
                    // ?g is bound only after the patterns inside: a BIND to it there must give the same graph
                    [
                        "SELECT ?g ?s " + named + "{ GRAPH ?g { ?s :p ?o BIND(:g1 AS ?g) } } ORDER BY ?s",
                        ["g", "s"],
                        ["g=g1 s=a", "g=g1 s=x"],
                    ],
                    ["SELECT ?g ?s " + named + "{ GRAPH ?g { ?s :p ?o BIND(1 AS ?g) } }", ["g", "s"], []],
                ],
            );
        });

        it("should pass the W3C GRAPH and EXISTS cases (GraphW3C)", async function () {
            // W3C rdf-tests sparql10/graph (graph-nested-1…4, graph-variable-scope, graph-variable-join, graph-optional)
            // and sparql11/exists (exists03, exists-graph-variable), with graph names in http://example/
            const nested = "FROM NAMED <http://example/n1> FROM NAMED <http://example/n2> ";
            await checkQueries(
                "GRAPH :n1 { :s :p :o . :s1 :p :o1 } GRAPH :n2 { :s :p :o . :s2 :p :o2 } GRAPH :opt { :s :p :o . :s2 :p :opt } " +
                    "GRAPH :vj { :vj :p :o } GRAPH :w1 { :x :p 1 . :a :p 9 } GRAPH :e2 { :a :p :o1 . :b :p :o1, :o2 } " +
                    ":a :p :o2 . :s1 :p :eg . :s2 :p :o2 . GRAPH :eg { :s1 :p :eg . :s2 :p :o2 }",
                [
                    [
                        "SELECT ?g ?s ?o " + nested + "{ GRAPH ?g { GRAPH ?g { ?s :p ?o } } } ORDER BY ?g ?s",
                        ["g", "s", "o"],
                        ["g=n1 s=s o=o", "g=n1 s=s1 o=o1", "g=n2 s=s o=o", "g=n2 s=s2 o=o2"],
                    ],
                    [
                        "SELECT ?g1 ?g0 ?s " + nested + "{ GRAPH ?g1 { GRAPH ?g0 { ?s :p ?o } } } ORDER BY ?g1 ?g0 ?s",
                        ["g1", "g0", "s"],
                        [
                            "g1=n1 g0=n1 s=s",
                            "g1=n1 g0=n1 s=s1",
                            "g1=n1 g0=n2 s=s",
                            "g1=n1 g0=n2 s=s2",
                            "g1=n2 g0=n1 s=s",
                            "g1=n2 g0=n1 s=s1",
                            "g1=n2 g0=n2 s=s",
                            "g1=n2 g0=n2 s=s2",
                        ],
                    ],
                    [
                        "SELECT ?g ?s " + nested + "{ GRAPH ?g { GRAPH :n1 { ?s :p ?o } } } ORDER BY ?g ?s",
                        ["g", "s"],
                        ["g=n1 s=s", "g=n1 s=s1", "g=n2 s=s", "g=n2 s=s1"],
                    ],
                    [
                        "SELECT ?g ?s " + nested + "{ GRAPH :n1 { GRAPH ?g { ?s :p ?o } } } ORDER BY ?g ?s",
                        ["g", "s"],
                        ["g=n1 s=s", "g=n1 s=s1", "g=n2 s=s", "g=n2 s=s2"],
                    ],
                    // ?g is not in scope inside the GRAPH
                    [
                        "SELECT ?g FROM NAMED <http://example/w1> FROM NAMED <http://example/n1> { GRAPH ?g { FILTER(BOUND(?g)) } }",
                        ["g"],
                        [],
                    ],
                    [
                        "SELECT ?g FROM NAMED <http://example/vj> FROM NAMED <http://example/w1> { GRAPH ?g { ?g :p ?o } }",
                        ["g"],
                        ["g=vj"],
                    ],
                    [
                        "SELECT ?g ?s FROM NAMED <http://example/opt> FROM NAMED <http://example/w1> { GRAPH ?g { ?s ?p ?o OPTIONAL { ?s ?p ?g } } }",
                        ["g", "s"],
                        ["g=opt s=s2"],
                    ],
                    ["SELECT ?s { GRAPH :e2 { ?s ?p :o1 FILTER EXISTS { ?s ?p :o2 } } }", ["s"], ["s=b"]],
                    ["SELECT ?s { ?s :p ?g FILTER EXISTS { GRAPH ?g { ?s2 :p ?o2 } } }", ["s"], ["s=s1"]],
                ],
            );
        });

        it("should restrict GRAPH <iri> to the named graphs of FROM NAMED (GraphIriInDataset)", async function () {
            // if the query names named graphs, GRAPH <iri> matches only one of them; without, any graph of the store
            const g1 = "FROM NAMED <http://example/g1> ",
                g2 = "FROM NAMED <http://example/g2> ";
            await checkQueries("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }", [
                ["SELECT ?o " + g2 + "{ GRAPH :g1 { :a :p ?o } }", ["o"], []],
                ["SELECT ?o " + g1 + "{ GRAPH :g1 { :a :p ?o } }", ["o"], ["o=1^^integer"]],
                ["SELECT ?o { GRAPH :g1 { :a :p ?o } }", ["o"], ["o=1^^integer"]],
                ["SELECT ?o " + g2 + "{ GRAPH :g1 { OPTIONAL { :a :p ?o } } }", ["o"], []],
                ["ASK " + g2 + "{ GRAPH :g1 {} }", null, false],
                ["ASK " + g1 + "{ GRAPH :g1 {} }", null, true],
                ["SELECT ?o " + g2 + "{ GRAPH :g2 { :a :p ?o FILTER EXISTS { GRAPH :g1 { :a :p 1 } } } }", ["o"], []],
                ["DELETE { GRAPH :g1 { :a :p ?o } } USING NAMED <http://example/g2> WHERE { GRAPH :g1 { :a :p ?o } }"],
                ["SELECT ?o { GRAPH :g1 { :a :p ?o } }", ["o"], ["o=1^^integer"]],
                ["DELETE WHERE { GRAPH :g1 { :a :p ?o } }"],
                ["SELECT ?o { GRAPH :g1 { :a :p ?o } }", ["o"], []],
            ]);
        });

        it("should restrict GRAPH <iri> to the named graphs passed to execute (GraphIriInDatasetArguments)", async function () {
            // the named graphs passed to execute restrict GRAPH <iri> like FROM NAMED
            const engine = await createEngine();

            await execute(
                engine,
                "INSERT DATA { GRAPH <http://example/g1> { <http://example/a> <http://example/p> 1 } }",
            );

            const query = "SELECT ?o { GRAPH <http://example/g1> { ?s ?p ?o } }";
            let results = await execute(engine, query, [], [{ token: "uri", value: "http://example/g2" }]);
            expect(results.length).toBe(0);

            results = await execute(engine, query, [], [{ token: "uri", value: "http://example/g1" }]);
            expect(results.length).toBe(1);
        });
    });

    describe("BIND", function () {
        it("should bind a term of the store as that term (BindStoredTerms)", async function () {
            // a BIND result that is a term of the store is the same term as one matched by a triple pattern
            await checkQueries(':a :p :b . :a :p :c . :b :p "x" . :c :p "x"@en . :d :p 1', [
                ["SELECT ?o { ?s :p ?o . { BIND(:a AS ?s) } } ORDER BY ?o", ["o"], ["o=b", "o=c"]],
                ['SELECT ?s { ?s :p ?o . { BIND("x" AS ?o) } }', ["s"], ["s=b"]],
                ['SELECT ?s { ?s :p ?o . { BIND("x"@en AS ?o) } }', ["s"], ["s=c"]],
                ["SELECT ?s { ?s :p ?o . { BIND(1 AS ?o) } }", ["s"], ["s=d"]],
                [
                    "SELECT ?s (COUNT(*) AS ?n) { { ?s :p ?o } UNION { BIND(:a AS ?s) } } GROUP BY ?s ORDER BY ?s",
                    ["s", "n"],
                    ["s=a n=3^^integer", "s=b n=1^^integer", "s=c n=1^^integer", "s=d n=1^^integer"],
                ],
                [
                    "SELECT DISTINCT ?s { { ?s :p ?o } UNION { BIND(:a AS ?s) } } ORDER BY ?s",
                    ["s"],
                    ["s=a", "s=b", "s=c", "s=d"],
                ],
                // a term that is not in the store stays a term
                ["SELECT ?s { BIND(:new AS ?s) }", ["s"], ["s=new"]],
                ["SELECT ?o { ?s :p ?o . { BIND(:new AS ?s) } }", ["o"], []],
            ]);
        });

        it("should extend only the patterns before the BIND (BindPosition)", async function () {
            // BIND extends the patterns before it in its group; FILTERs apply to the whole group
            await checkQueries(":a :p 1 . :a :q 3 . :b :p 2 . :b :q 7 . :c :p 4", [
                // after an OPTIONAL, BIND sees the solutions its filter left
                [
                    "SELECT ?s ?b { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 5) } BIND(BOUND(?x) AS ?b) } ORDER BY ?s",
                    ["s", "b"],
                    ["s=a b=false^^boolean", "s=b b=true^^boolean", "s=c b=false^^boolean"],
                ],
                [
                    "SELECT ?s ?z { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > 5) } BIND(STR(?x) AS ?z) } ORDER BY ?s",
                    ["s", "z"],
                    ["s=a z=-", "s=b z=7", "s=c z=-"],
                ],
                // the OPTIONAL's filter does not see a later BIND
                [
                    "SELECT ?s ?x { ?s :p ?o OPTIONAL { ?s :q ?x FILTER(?x > ?m) } BIND(5 AS ?m) } ORDER BY ?s",
                    ["s", "x"],
                    ["s=a x=-", "s=b x=-", "s=c x=-"],
                ],
                // the patterns after a BIND join with its value
                ["SELECT ?o { BIND(:a AS ?s) ?s :p ?o }", ["o"], ["o=1^^integer"]],
                ["SELECT ?s { ?s :p ?o BIND(?o + 2 AS ?y) ?s :q ?y }", ["s"], ["s=a"]],
                ["SELECT ?s { ?s :p ?o BIND(?o * 2 AS ?d) FILTER(?d > 4) }", ["s"], ["s=c"]],
                ["SELECT ?z { :a :p ?o BIND(?o + 1 AS ?y) BIND(?y * 10 AS ?z) }", ["z"], ["z=20^^integer"]],
                ["SELECT ?s ?y { ?s :p ?o BIND(?x AS ?y) } ORDER BY ?s", ["s", "y"], ["s=a y=-", "s=b y=-", "s=c y=-"]],
                // inside EXISTS, a BIND sees the outer solution
                [
                    "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s :q ?z BIND(?o + 2 AS ?w) FILTER(?w = ?z) } }",
                    ["s"],
                    ["s=a"],
                ],
                ["SELECT ?x { :nothing :p ?o BIND(1 AS ?x) }", ["x"], []],
                ["SELECT ?x { ?s :nothing ?o BIND(1 AS ?x) }", ["x"], []],
                // nested groups keep their BINDs
                ["SELECT ?k { { :a :p ?o BIND(STR(?o) AS ?k) } }", ["k"], ["k=1"]],
                ["SELECT ?x { { :a :p ?o FILTER(true) } BIND(1 AS ?x) }", ["x"], ["x=1^^integer"]],
                ["SELECT ?x ?y { { BIND(1 AS ?x) } BIND(2 AS ?y) }", ["x", "y"], ["x=1^^integer y=2^^integer"]],
            ]);
        });

        it("should reject a BIND variable that is already in scope (BindScope)", async function () {
            // the variable of a BIND must not be in scope of the patterns before it (W3C syntax-BINDscope1-8)
            const w3c = function (n) {
                return fs.readFileSync(__dirname + "/w3c/syntax-query/syntax-BINDscope" + n + ".rq").toString();
            };
            const prefixes = "PREFIX : <http://example/> ";
            const data = [];
            for (let i = 0; i < 150; i++) {
                data.push(":s" + i + " :p " + i);
            }
            // [query, expected error name or null, expected result]
            const cases = [
                [w3c(1), null],
                [w3c(2), null],
                [w3c(3), null],
                [w3c(4), null],
                [w3c(5), null],
                [w3c(6), "SparqlParserError"],
                [w3c(7), "SparqlParserError"],
                [w3c(8), "SparqlParserError"],
                [prefixes + "SELECT * { ?s :p ?o OPTIONAL { ?s :q ?x } BIND(1 AS ?x) }", "SparqlParserError"],
                [prefixes + "SELECT * { BIND(1 AS ?x) BIND(2 AS ?x) }", "SparqlParserError"],
                // EXISTS builds its pattern per solution, after a nextTick
                [prefixes + "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s :p ?z BIND(1 AS ?z) } }", "SparqlParserError"],
                [prefixes + "INSERT { :n :p ?o } WHERE { ?s :p ?o BIND(1 AS ?o) }", "SparqlParserError"],
                [prefixes + "SELECT * { GRAPH ?g { ?s :p ?o } BIND(1 AS ?g) }", "SparqlParserError"],
                [prefixes + "SELECT * { GRAPH ?g { SELECT ?s { ?s :p ?o } } }", "NonSupportedSparqlFeatureError"],
                // likewise the variable of a SELECT expression
                [prefixes + "SELECT (1 AS ?s) { ?s :p ?o }", "SparqlParserError"],
                [prefixes + "SELECT (1 AS ?x) (2 AS ?x) {}", "SparqlParserError"],
                [prefixes + "SELECT (?o AS ?g) { GRAPH ?g { ?s :p ?o } }", "SparqlParserError"],
                [prefixes + "SELECT (COUNT(?o) AS ?o) { ?s :p ?o }", "SparqlParserError"],
                [prefixes + "SELECT ?s (STR(?o) AS ?k) (?k AS ?m) { ?s :p ?o } LIMIT 1", null],
                [prefixes + "SELECT (COUNT(?o) AS ?k) { ?s :p ?o } GROUP BY (STR(?s) AS ?k)", "SparqlParserError"],
                [prefixes + "SELECT (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (STR(?o) AS ?o)", "SparqlParserError"],
                [prefixes + "SELECT ?k (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY (STR(?s) AS ?k) LIMIT 1", null],
                // DELETE WHERE takes a QuadPattern (a nested group is accepted)
                [prefixes + "DELETE WHERE { ?s :p ?o FILTER(?o > 1) }", "SyntaxError"],
                [prefixes + "DELETE WHERE { ?s :p ?o OPTIONAL { ?s :q ?x } }", "SyntaxError"],
                [prefixes + "DELETE WHERE { { :s0 :p ?o } }", null],
                [prefixes + "ASK { :s0 :p ?o }", null, false],
                [prefixes + "ASK { :n :p ?o }", null, false],
                [prefixes + "SELECT * { ?s :p{2} ?o FILTER(true) }", "NonSupportedSparqlFeatureError"],
            ];
            const engine = await createEngine();

            await execute(engine, prefixes + "INSERT DATA { " + data.join(" . ") + " }");

            for (const testCase of cases) {
                let err = null;
                const result = await execute(engine, testCase[0]).catch(function (e) {
                    err = e;
                });
                if (testCase[1] == null) {
                    expect(err).withContext(testCase[0]).toBeNull();
                } else {
                    expect(err != null && err.name)
                        .withContext(testCase[0])
                        .toBe(testCase[1]);
                }
                if (testCase.length > 2) {
                    expect(result).withContext(testCase[0]).toBe(testCase[2]);
                }
            }
        });

        it("should join a blank node from a BIND with the same blank node from a pattern (BoundBlankNodes)", async function () {
            // a blank node of the store from a BIND joins with the same blank node from a triple pattern, and
            // one bound into an EXISTS pattern matches only itself
            await checkQueries(':a :p _:x . _:x :q "v" . :b :p _:y', [
                ["SELECT ?v { :a :p ?o BIND(?o AS ?x) ?x :q ?v }", ["v"], ["v=v"]],
                ["SELECT ?v { { :a :p ?o BIND(?o AS ?x) } { ?x :q ?v } }", ["v"], ["v=v"]],
                ["SELECT ?s { ?s :p ?o FILTER EXISTS { ?o :q ?v } }", ["s"], ["s=a"]],
                ["SELECT ?s { ?s :p ?o FILTER NOT EXISTS { ?o :q ?v } }", ["s"], ["s=b"]],
                ["SELECT ?s { ?s :p ?o BIND(?o AS ?x) FILTER NOT EXISTS { ?x :q ?v } }", ["s"], ["s=b"]],
                ["SELECT ?s { ?s :p ?o FILTER EXISTS { ?o :q ?v FILTER(isBlank(?o)) } }", ["s"], ["s=a"]],
                // a new blank node from BNODE() matches no quad inside EXISTS either
                ["SELECT ?s { ?s :p ?o BIND(BNODE() AS ?x) FILTER EXISTS { ?x ?q ?v } }", ["s"], []],
            ]);
        });

        it("should let a BIND use the variables of the BINDs before it (ChainedBinds)", async function () {
            const engine = await createEngine();

            const query = "PREFIX : <http://example/> INSERT DATA { :b :p 2 }";

            await execute(engine, query);

            // a BIND sees the variables of the BINDs before it
            const results = await execute(
                engine,
                "PREFIX : <http://example/> SELECT ?x ?y ?z { ?s :p ?v BIND(?v + 1 AS ?x) BIND(?x * 10 AS ?y) BIND(STR(?y) AS ?z) }",
            );
            expect(termRows(results, ["x", "y", "z"])).toEqual(["x=3^^integer y=30^^integer z=30"]);
        });

        it("should filter on a value computed by BIND (BIND)", async function () {
            const engine = await createEngine({ treeOrder: 15 });

            let query =
                'BASE <http://example.org/book/>\
                               PREFIX dc:  <http://purl.org/dc/elements/1.1/> \
                               PREFIX ns:  <http://example.org/ns#>\
                               INSERT DATA {\
                                 <book1>  dc:title     "SPARQL Tutorial" .\
                                 <book1>  ns:price     42 .\
                                 <book1>  ns:discount  0.2 .\
                                 <book2>  dc:title     "The Semantic Web" .\
                                 <book2>  ns:price     23 .\
                                 <book2>  ns:discount  0.25 .\
                               }';

            await execute(engine, query);

            query =
                "PREFIX  dc:  <http://purl.org/dc/elements/1.1/>\
                                 PREFIX  ns:  <http://example.org/ns#>\
                                 SELECT  ?title ?price\
                                 {  ?x ns:price ?p .\
                                    ?x ns:discount ?discount .\
                                    FILTER(?price < 20)\
                                    BIND (?p*(1-?discount) AS ?price)\
                                    ?x dc:title ?title .\
                                 }";

            const results = await execute(engine, query);
            expect(results.length).toBe(1);
            expect(results[0].price.value).toBe("17.25");
            expect(results[0].title.value).toBe("The Semantic Web");
        });
    });
});
