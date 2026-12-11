const QueryFilters = require("../src/query_filters").QueryFilters;
const QueryFiltersBuiltins = require("../src/query_filters_builtins");
const Store = require("../src/store");
const { checkQueries, createEngine, execute } = require("./helpers/engine_helper");

describe("QueryFiltersBuiltins", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersBuiltins).sort();

        expect(names).toEqual(["runBuiltInCall", "runRegex", "runUnaryExpression"]);
    });

    describe("#runBuiltInCall()", () => {
        describe("via a query", () => {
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

            it("... should create blank nodes with BNODE() (BNodeFunction)", async () => {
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
                    [
                        "SELECT ?s ?o { ?x :u ?o ; :w ?s } ORDER BY ?s",
                        ["s", "o"],
                        ["s=a o=1^^integer", "s=b o=2^^integer"],
                    ],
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

            describe("... should return a computed term without null fields, like a stored one", () => {
                [
                    {
                        name: "for STR of a language-tagged literal",
                        query: 'SELECT ?v { BIND(STR("x"@en) AS ?v) }',
                        expected: { token: "literal", value: "x" },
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

            it("... should return STR of a stored simple literal equal to the literal itself", async () => {
                const engine = await createEngine();

                await execute(engine, 'PREFIX : <http://example/> INSERT DATA { :a :p "x" }');

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?o (STR(?o) AS ?v) { :a :p ?o }",
                );
                expect(results.length).toBe(1);
                expect(results[0].v).toEqual(results[0].o);
            });
        });
    });

    describe("#runRegex()", () => {
        it("... should run regex filters", () => {
            const text = {
                expressionType: "atomic",
                primaryexpression: "var",
                value: {
                    token: "var",
                    value: "variable",
                },
            };
            const pattern = {
                expressionType: "atomic",
                value: {
                    token: "literal",
                    value: "^12",
                },
            };
            const result = QueryFilters.runRegex(
                text,
                pattern,
                null,
                { variable: { token: "literal", value: "123" } },
                null,
                null,
                null,
            );
            expect(result.value).toEqual(true);
        });

        describe("via a query", () => {
            it("... should evaluate regex filters", async () => {
                const query =
                    'SELECT ?s { \
                     ?s ?p ?o .\
                     FILTER regex(?o, "test")\
                   }';

                const store = await Store.promises.create({ name: "test", overwrite: true });

                await store.promises.execute(
                    'INSERT DATA {  <a1> <b> "atestofsomething" . \
                                          <a11> <c> "test" . \
                                          <a2> <b> "other" . \
                                          <a3> <d> "someother" . \
                                          <a4> <d> 1 . \
                                          <a4> <b> 2 . \
                                          <a4> <c> 3 }',
                );

                const results = await store.promises.execute(query);
                expect(results.length).toBe(2);

                const vars = {};
                for (let i = 0; i < results.length; i++) {
                    vars[results[i]["s"].value] = true;
                }
                expect(vars["a1"]).toBe(true);
                expect(vars["a11"]).toBe(true);
            });
        });
    });

    describe("#runUnaryExpression()", () => {
        it("... should report the negation of an error as an error", () => {
            const expr = {
                expressionType: "unaryexpression",
                unaryexpression: "!",
                expression: {
                    expressionType: "additiveexpression",
                    summand: createLiteralExpression("a", null),
                    summands: [{ operator: "+", expression: createIntegerExpression(1) }],
                },
            };
            expect(QueryFilters.isEbvError(QueryFilters.runFilter(expr, {}, null, null, null))).toBe(true);
        });
    });
});

function createIntegerExpression(value) {
    return createLiteralExpression(value, "http://www.w3.org/2001/XMLSchema#" + "integer");
}

function createLiteralExpression(value, type) {
    return {
        expressionType: "atomic",
        value: createLiteral(value, type),
    };
}

function createLiteral(value, type) {
    return {
        token: "literal",
        type: type,
        value: value,
    };
}
