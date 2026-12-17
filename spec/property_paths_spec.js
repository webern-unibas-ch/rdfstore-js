const { engineWith, queryResults, queryRows, withPrefixes } = require("./helpers/engine_helper");
const { iri, literal, NS } = require("./helpers/term_helper");

// a path of :p from :x1 to :x4
const CHAIN = ":x1 :p :x2 . :x2 :p :x3 . :x3 :p :x4";

// queryResults with ex: for the IRIs of a CONSTRUCT template, where the engine doesn't resolve the empty prefix (#508)
const prefixed = withPrefixes("ex");

describe("PropertyPaths", () => {
    describe("#execute()", () => {
        // only paths with *, +, ? or | get here: the AbstractQueryTree turns the others into triple patterns
        describe("via a query", () => {
            // rows: the expected results, sorted
            describe("... should follow a path of one or more steps (+)", () => {
                [
                    {
                        name: "for two variables",
                        data: CHAIN,
                        query: "SELECT ?a ?b { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x2", "a=x1 b=x3", "a=x1 b=x4", "a=x2 b=x3", "a=x2 b=x4", "a=x3 b=x4"],
                    },
                    {
                        name: "for an IRI at the start",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p+ ?b }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for an IRI at the end",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p+ :x4 }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3"],
                    },
                    {
                        name: "for a sequence",
                        data: CHAIN + " . :x4 :p :x5",
                        query: "SELECT ?b { :x1 (:p/:p)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x3", "b=x5"],
                    },
                    {
                        name: "for an alternative with an inverse path",
                        data: CHAIN,
                        query: "SELECT ?b { :x3 (:p|^:p)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for a + inside brackets",
                        data: CHAIN,
                        query: "SELECT ?b { :x2 (:p+) ?b }",
                        variables: ["b"],
                        rows: ["b=x3", "b=x4"],
                    },
                    {
                        name: "for a * inside the +",
                        data: CHAIN,
                        query: "SELECT ?b { :x2 (:p*)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for a + before another step",
                        data: CHAIN + " . :x4 :q :end",
                        query: "SELECT ?b { :x2 (:p+)/:q ?b }",
                        variables: ["b"],
                        rows: ["b=end"],
                    },
                    {
                        name: "for an inverse path",
                        data: CHAIN,
                        query: "SELECT ?a { :x4 ^:p+ ?a }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3"],
                    },
                    {
                        name: "for a class and its superclasses",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other",
                        query: "SELECT ?c { ?c :subClassOf+ :Root }",
                        variables: ["c"],
                        rows: ["c=A", "c=B"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // the cycle :a, :b, :c with a shortcut from :a to :c; rows: the expected results, sorted
            describe("... should end on a cycle and give each pair once", () => {
                [
                    {
                        name: "for two variables",
                        query: "SELECT ?x ?y { ?x :next+ ?y }",
                        variables: ["x", "y"],
                        rows: [
                            "x=a y=a",
                            "x=a y=b",
                            "x=a y=c",
                            "x=b y=a",
                            "x=b y=b",
                            "x=b y=c",
                            "x=c y=a",
                            "x=c y=b",
                            "x=c y=c",
                        ],
                    },
                    {
                        name: "for an IRI at the start",
                        query: "SELECT ?y { :a :next+ ?y }",
                        variables: ["y"],
                        rows: ["y=a", "y=b", "y=c"],
                    },
                    {
                        name: "for the same variable at both ends",
                        query: "SELECT ?x { ?x :next+ ?x }",
                        variables: ["x"],
                        rows: ["x=a", "x=b", "x=c"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :next :b . :b :next :c . :c :next :a . :a :next :c");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should include the node itself (* and ?)", () => {
                [
                    {
                        name: "for * from an IRI",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p* ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for * to an IRI that nothing leads to",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p* :x1 }",
                        variables: ["a"],
                        rows: ["a=x1"],
                    },
                    {
                        name: "for ? from an IRI",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p? ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2"],
                    },
                    {
                        name: "for ? to an IRI",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p? :x3 }",
                        variables: ["a"],
                        rows: ["a=x2", "a=x3"],
                    },
                    {
                        name: "for * of an inverse path",
                        data: CHAIN,
                        query: "SELECT ?a { :x4 (^:p)* ?a }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3", "a=x4"],
                    },
                    {
                        name: "for * after another step, from an IRI",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other . :i a :B",
                        query: "SELECT ?c { :i a/:subClassOf* ?c }",
                        variables: ["c"],
                        rows: ["c=A", "c=B", "c=Root"],
                    },
                    {
                        name: "for * after another step, to an IRI",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other . :i a :B",
                        query: "SELECT ?i { ?i a/:subClassOf* :Root }",
                        variables: ["i"],
                        rows: ["i=i"],
                    },
                    {
                        name: "for * between two variables, every node of the graph",
                        data: ':x1 :p :x2 . :y :q "lit"',
                        query: "SELECT ?a ?b { ?a :p* ?b }",
                        variables: ["a", "b"],
                        rows: ["a=lit b=lit", "a=x1 b=x1", "a=x1 b=x2", "a=x2 b=x2", "a=y b=y"],
                    },
                    {
                        name: "for ? between two variables, every node of the graph",
                        data: ':x1 :p :x2 . :y :q "lit"',
                        query: "SELECT ?a ?b { ?a :p? ?b }",
                        variables: ["a", "b"],
                        rows: ["a=lit b=lit", "a=x1 b=x1", "a=x1 b=x2", "a=x2 b=x2", "a=y b=y"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // pattern: the path from or to the term, whose other end is ?x
            describe("... should reach a term that is not in the store by a path of no steps", () => {
                [
                    { name: "for * from an IRI", pattern: ":nowhere :p* ?x", term: iri(NS.ex + "nowhere") },
                    { name: "for * from a literal", pattern: '"lit" :p* ?x', term: literal("lit") },
                    {
                        name: "for a ? inside an alternative, from an IRI",
                        pattern: ":nowhere (:p?|:q) ?x",
                        term: iri(NS.ex + "nowhere"),
                    },
                    {
                        name: "for a ? inside an alternative, to an IRI",
                        pattern: "?x (:p?|:q) :nowhere",
                        term: iri(NS.ex + "nowhere"),
                    },
                    {
                        name: "for a sequence of ? and *",
                        pattern: ":nowhere :p?/:q* ?x",
                        term: iri(NS.ex + "nowhere"),
                    },
                    { name: "for a ? inside a +", pattern: ":nowhere (:p?)+ ?x", term: iri(NS.ex + "nowhere") },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(CHAIN);

                        const results = await queryResults(engine, "SELECT ?x { " + testCase.pattern + " }");

                        expect(results).toEqual([{ x: testCase.term }]);
                    });
                });
            });

            it("... should give no results for + from an IRI that is not in the store", async () => {
                const engine = await engineWith(CHAIN);

                const rows = await queryRows(engine, "SELECT ?b { :nowhere :p+ ?b }", ["b"]);

                expect(rows).toEqual([]);
            });

            // data: two ways from :a to :b; rows: the expected results, sorted
            describe("... should keep the duplicates of an alternative, but not of a closure", () => {
                [
                    { name: "for an alternative", query: "SELECT ?x { :a (:r|:s) ?x }", rows: ["x=b", "x=b"] },
                    {
                        name: "for a sequence after an alternative",
                        query: "SELECT ?x { :a (:r|:s)/:t ?x }",
                        rows: ["x=c", "x=c"],
                    },
                    { name: "for a + of an alternative", query: "SELECT ?x { :a (:r|:s)+ ?x }", rows: ["x=b"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :r :b . :a :s :b . :b :t :c");

                        const rows = await queryRows(engine, testCase.query, ["x"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should match a relation stored in one direction from both sides", () => {
                [
                    { name: "for a node at both ends", query: "SELECT ?x { :a (:p|^:p) ?x }", rows: ["x=b", "x=c"] },
                    { name: "for a node at one end", query: "SELECT ?x { :b (:p|^:p) ?x }", rows: ["x=a"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b . :c :p :a");

                        const rows = await queryRows(engine, testCase.query, ["x"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // expected: the result of the ASK
            describe("... should tell whether a path between two IRIs exists", () => {
                [
                    { name: "for +", query: "ASK { :x1 :p+ :x4 }", expected: true },
                    { name: "for + against the direction", query: "ASK { :x4 :p+ :x1 }", expected: false },
                    { name: "for + from a node to itself", query: "ASK { :x1 :p+ :x1 }", expected: false },
                    { name: "for * from a node to itself", query: "ASK { :x2 :p* :x2 }", expected: true },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(CHAIN);

                        const result = await queryResults(engine, testCase.query);

                        expect(result).toBe(testCase.expected);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should combine a path with the rest of the query", () => {
                const works = CHAIN + ' . :x1 a :Work . :x3 a :Work . :x4 :label "end"';

                [
                    {
                        name: "for triple patterns",
                        query: "SELECT ?w ?v { ?w a :Work . ?w :p+ ?v . ?v :label ?l }",
                        variables: ["w", "v"],
                        rows: ["w=x1 v=x4", "w=x3 v=x4"],
                    },
                    {
                        name: "for a FILTER",
                        query: "SELECT ?b { :x1 :p+ ?b FILTER(?b != :x3) }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x4"],
                    },
                    {
                        name: "for an OPTIONAL",
                        query: "SELECT ?w ?b { ?w a :Work OPTIONAL { ?w :p/:p+ ?b } }",
                        variables: ["w", "b"],
                        rows: ["w=x1 b=x3", "w=x1 b=x4", "w=x3 b=-"],
                    },
                    {
                        name: "for EXISTS",
                        query: "SELECT ?w { ?w a :Work FILTER EXISTS { ?w :p+ :x3 } }",
                        variables: ["w"],
                        rows: ["w=x1"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?w { ?w a :Work FILTER NOT EXISTS { ?w :p+ :x3 } }",
                        variables: ["w"],
                        rows: ["w=x3"],
                    },
                    {
                        name: "for a UNION",
                        query: "SELECT ?w { ?w a :Work { ?w :p* :x1 } UNION { ?w :p :x4 } }",
                        variables: ["w"],
                        rows: ["w=x1", "w=x3"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(works);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // results: the expected solutions, in any order, with all their variables
            describe("... should join on blank nodes and internal variables and leave them out of SELECT *", () => {
                const typed = CHAIN + " . :x1 :q :y1 . :x2 :q :y2 . :x3 a :C";

                [
                    {
                        name: "for a blank node at the start of the path",
                        query: "SELECT * { [ :p+ :x4 ; :q ?y ] }",
                        results: [{ y: iri(NS.ex + "y1") }, { y: iri(NS.ex + "y2") }],
                    },
                    {
                        name: "for a blank node at the end of the path",
                        query: "SELECT * { ?x :p+ [ a :C ] }",
                        results: [{ x: iri(NS.ex + "x1") }, { x: iri(NS.ex + "x2") }],
                    },
                    {
                        name: "for a sequence with a +",
                        query: "SELECT * { ?x :p/:p+ ?y . ?y a :C }",
                        results: [{ x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3") }],
                    },
                    {
                        name: "for a sequence with a *",
                        query: "SELECT * { ?x :p/:p* ?y . ?y a :C }",
                        results: [
                            { x: iri(NS.ex + "x1"), y: iri(NS.ex + "x3") },
                            { x: iri(NS.ex + "x2"), y: iri(NS.ex + "x3") },
                        ],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(typed);

                        const results = await queryResults(engine, testCase.query);

                        expect(results).toEqual(jasmine.arrayWithExactContents(testCase.results));
                    });
                });
            });

            it("... should give the solutions for a CONSTRUCT", async () => {
                const engine = await engineWith(CHAIN);

                const graph = await prefixed.queryResults(engine, "CONSTRUCT { ?a ex:r ?b } WHERE { ?a :p+ ?b }");
                const pairs = graph
                    .toArray()
                    .map((triple) => triple.subject.valueOf() + " " + triple.object.valueOf())
                    .sort();

                expect(pairs).toEqual([
                    "http://example/x1 http://example/x2",
                    "http://example/x1 http://example/x3",
                    "http://example/x1 http://example/x4",
                    "http://example/x2 http://example/x3",
                    "http://example/x2 http://example/x4",
                    "http://example/x3 http://example/x4",
                ]);
            });

            it("... should give the solutions for an INSERT", async () => {
                const engine = await engineWith(CHAIN);

                await queryResults(engine, "INSERT { ?a :r ?b } WHERE { ?a :p+ ?b }");
                const rows = await queryRows(engine, "SELECT ?a ?b { ?a :r ?b }", ["a", "b"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["a=x1 b=x2", "a=x1 b=x3", "a=x1 b=x4", "a=x2 b=x3", "a=x2 b=x4", "a=x3 b=x4"]);
            });

            // the path :x1 :p :x2 :p :x3 over two named graphs, with a triple before it in the first;
            // rows: the expected results, sorted
            describe("... should follow a path within the graphs of the query", () => {
                const graphs = "GRAPH :g1 { :s :q :x1 . :x1 :p :x2 } GRAPH :g2 { :x2 :p :x3 }";

                [
                    {
                        name: "for the default graph, not in the named graphs",
                        query: "SELECT ?a ?b { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: [],
                    },
                    {
                        name: "for several default graphs, as one",
                        query: "SELECT ?a ?b FROM :g1 FROM :g2 { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x2", "a=x1 b=x3", "a=x2 b=x3"],
                    },
                    {
                        name: "for GRAPH ?g, each graph on its own",
                        query: "SELECT ?g ?a ?b FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?a :p+ ?b } }",
                        variables: ["g", "a", "b"],
                        rows: ["g=g1 a=x1 b=x2", "g=g2 a=x2 b=x3"],
                    },
                    {
                        name: "for GRAPH ?g and * from an IRI, also in a graph without it",
                        query: "SELECT ?g ?b FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { :x1 :p* ?b } }",
                        variables: ["g", "b"],
                        rows: ["g=g1 b=x1", "g=g1 b=x2", "g=g2 b=x1"],
                    },
                    {
                        name: "for GRAPH ?g and * from an IRI to itself",
                        query: "SELECT ?g FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { :x1 :p* :x1 } }",
                        variables: ["g"],
                        rows: ["g=g1", "g=g2"],
                    },
                    {
                        name: "for GRAPH ?g, joined with the triple patterns of the same graph only",
                        query: "SELECT ?g ?o FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?s :q ?m . ?m :p* ?o } }",
                        variables: ["g", "o"],
                        rows: ["g=g1 o=x1", "g=g1 o=x2"],
                    },
                    {
                        name: "for GRAPH with an IRI",
                        query: "SELECT ?a { GRAPH :g2 { ?a :p* :x3 } }",
                        variables: ["a"],
                        rows: ["a=x2", "a=x3"],
                    },
                    {
                        name: "for GRAPH with the IRI of a graph that doesn't exist",
                        query: "SELECT ?b { GRAPH :g3 { :x1 :p* ?b } }",
                        variables: ["b"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(graphs);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // Several queries in one spec, as the chain takes most of its time. The joined paths start only at the values
            // the triple pattern binds; from every node they would take quadratic time in the length of the chain.
            it("... should follow a chain of 20000 steps without a stack overflow, also joined", async () => {
                const steps = 20000;
                const engine = await engineWith(":start :q :n0 . :i a :n0");
                // in portions, as the parser overflows the stack on a single INSERT DATA of this size
                for (let first = 0; first < steps; first += 1000) {
                    const triples = Array.from({ length: 1000 }, (_, i) => {
                        const n = first + i;
                        return ":n" + n + " :p :n" + (n + 1);
                    });
                    await queryResults(engine, "INSERT DATA { " + triples.join(" . ") + " }");
                }

                const forwards = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { :n0 :p+ ?b }", ["n"]);
                expect(forwards).toEqual(["n=20000^^integer"]);

                const backwards = await queryResults(engine, "ASK { :n20000 ^:p+ :n0 }");
                expect(backwards).toBe(true);

                const joined = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { :start :q ?s . ?s :p+ ?o }", ["n"]);
                expect(joined).toEqual(["n=20000^^integer"]);

                const inverse = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { ?o ^:p+ ?s . ?s ^:q :start }", [
                    "n",
                ]);
                expect(inverse).toEqual(["n=20000^^integer"]);

                const sequence = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { :i a/:p* ?o }", ["n"]);
                expect(sequence).toEqual(["n=20001^^integer"]);
            }, 60000);
        });
    });
});
