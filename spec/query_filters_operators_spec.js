const QueryFilters = require("../src/query_filters").QueryFilters;
const QueryFiltersOperators = require("../src/query_filters_operators");
const Store = require("../src/store");
const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");

const mixedTypes =
    ':a :v 1 . :b :v 2 . :c :v "x"@en . :e :v "y" . :f :v :iri . :g :v "z"^^:custom . ' +
    ':a :d "2020-01-01"^^xsd:date ; :t "2020-01-01T00:00:00Z"^^xsd:dateTime';

describe("QueryFiltersOperators", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersOperators).sort();

        expect(names).toEqual([
            "comparisonKind",
            "isKnownLiteral",
            "runAddition",
            "runAndFunction",
            "runCompare",
            "runDivFunction",
            "runEqualityFunction",
            "runGtEqFunction",
            "runGtFunction",
            "runLtEqFunction",
            "runLtFunction",
            "runMulFunction",
            "runMultiplication",
            "runOrFunction",
            "runRelationalFilter",
            "runSubFunction",
            "runSumFunction",
            "runTotalGtFunction",
        ]);
    });

    describe("#runAddition()", () => {
        it("should run addition", () => {
            const expr = {
                expressionType: "additiveexpression",
                summand: createIntegerExpression(1),
                summands: [{ operator: "+", expression: createIntegerExpression(4) }],
            };
            const result = QueryFilters.runFilter(expr, {}, null, null, null);
            expect(result.value).toEqual(5);
        });

        it("should report a type error in arithmetic as an error", () => {
            const string = createLiteralExpression("a", null);
            const arithmetic = function (type, first, operator, second) {
                const expr = { expressionType: type };
                if (type === "additiveexpression") {
                    expr.summand = first;
                    expr.summands = [{ operator: operator, expression: second }];
                } else {
                    expr.factor = first;
                    expr.factors = [{ operator: operator, expression: second }];
                }
                return QueryFilters.runFilter(expr, {}, null, null, null);
            };

            expect(
                QueryFilters.isEbvError(arithmetic("additiveexpression", string, "+", createIntegerExpression(1))),
            ).toBe(true);
            expect(
                QueryFilters.isEbvError(arithmetic("additiveexpression", createIntegerExpression(1), "-", string)),
            ).toBe(true);
            expect(
                QueryFilters.isEbvError(
                    arithmetic("multiplicativeexpression", string, "*", createIntegerExpression(2)),
                ),
            ).toBe(true);
            expect(
                QueryFilters.isEbvError(
                    arithmetic("multiplicativeexpression", createIntegerExpression(2), "/", string),
                ),
            ).toBe(true);
            // an error in a later operand
            expect(
                QueryFilters.isEbvError(
                    arithmetic("multiplicativeexpression", createIntegerExpression(3), "*", {
                        expressionType: "multiplicativeexpression",
                        factor: createIntegerExpression(2),
                        factors: [{ operator: "/", expression: string }],
                    }),
                ),
            ).toBe(true);
        });

        describe("via a query", () => {
            it("should compute arithmetic results and errors (ArithmeticResults)", async () => {
                const engine = await createEngine();

                const query = "PREFIX : <http://example/> INSERT DATA { :b :p 2 . :c :p :u }";

                await execute(engine, query);

                let results = await execute(
                    engine,
                    'PREFIX : <http://example/> SELECT ?s ?x ?y ?z { ?s :p ?v BIND(?v + 1 AS ?x) BIND(1/"a" AS ?y) BIND(!(1/"a") AS ?z) } ORDER BY ?s',
                );
                expect(termRows(results, ["s", "x", "y", "z"])).toEqual([
                    "s=b x=3^^integer y=- z=-",
                    "s=c x=- y=- z=-",
                ]);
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
        });
    });

    describe("#runAndFunction()", () => {
        it("should run the and function", () => {
            const expr = {
                expressionType: "conditionaland",
                operands: [createLiteralExpression(true), createLiteralExpression(false)],
            };
            const result = QueryFilters.runFilter(expr, {}, null, null, null);
            expect(result.value).toEqual(false);
        });
    });

    describe("#runCompare()", () => {
        it("should compare only comparable values", () => {
            const xsd = "http://www.w3.org/2001/XMLSchema#";
            const one = createLiteral("1", xsd + "integer");
            const english = { token: "literal", value: "x", lang: "en" };
            const iri = { token: "uri", value: "http://example/iri" };
            const custom = createLiteral("z", "http://example/c");
            const date = createLiteral("2020-01-01", xsd + "date");
            const dateTime = createLiteral("2020-01-01T00:00:00Z", xsd + "dateTime");

            // <, >, <= and >= on values that can't be compared are an error
            expect(QueryFilters.isEbvError(relational(">", english, one))).toBe(true);
            expect(QueryFilters.isEbvError(relational("<", iri, one))).toBe(true);
            expect(QueryFilters.isEbvError(relational(">=", custom, one))).toBe(true);
            expect(QueryFilters.isEbvError(relational("<=", date, dateTime))).toBe(true);
            // simple literals and xsd:string compare as strings
            expect(relational("<", createLiteral("a"), createLiteral("b", xsd + "string")).value).toBe(true);
            // different known types are unequal, an unknown type can't be compared
            expect(relational("=", one, createLiteral("y")).value).toBe(false);
            expect(relational("!=", one, createLiteral("y")).value).toBe(true);
            expect(relational("=", createLiteral("true", xsd + "boolean"), one).value).toBe(false);
            expect(QueryFilters.isEbvError(relational("=", custom, one))).toBe(true);
            expect(QueryFilters.isEbvError(relational("=", custom, createLiteral("z", "http://example/d")))).toBe(true);
            expect(relational("=", custom, createLiteral("z", "http://example/c")).value).toBe(true);
            // NaN equals nothing; an invalid lexical form is no known value and can't be compared; neither can an unbound value
            const nan = createLiteral("NaN", xsd + "double");
            expect(relational("=", nan, nan).value).toBe(false);
            expect(relational("<", nan, one).value).toBe(false);
            expect(
                QueryFilters.isEbvError(
                    relational("<", createLiteral("yes", xsd + "boolean"), createLiteral("no", xsd + "boolean")),
                ),
            ).toBe(true);
            expect(QueryFilters.isEbvError(relational("<", createLiteral("abc", xsd + "integer"), one))).toBe(true);
            expect(QueryFilters.isEbvError(relational("!=", undefined, one))).toBe(true);
            expect(
                QueryFilters.isEbvError(
                    relational("=", createLiteral("yes", xsd + "boolean"), createLiteral("no", xsd + "boolean")),
                ),
            ).toBe(true);
        });

        it("should ignore whitespace around an xsd:boolean lexical form when comparing", () => {
            const boolean = "http://www.w3.org/2001/XMLSchema#boolean";

            expect(relational("=", createLiteral(" true ", boolean), createLiteral("true", boolean)).value).toBe(true);
            expect(relational("<", createLiteral("\t0\n", boolean), createLiteral("1", boolean)).value).toBe(true);
            // an invalid lexical form stays an error, with or without whitespace
            expect(
                QueryFilters.isEbvError(
                    relational("<", createLiteral(" maybe ", boolean), createLiteral("true", boolean)),
                ),
            ).toBe(true);
        });
    });

    describe("#runDivFunction()", () => {
        it("should divide as op:numeric-divide", () => {
            const divide = function (a, b) {
                return QueryFilters.runFilter(
                    {
                        expressionType: "multiplicativeexpression",
                        factor: a,
                        factors: [{ operator: "/", expression: b }],
                    },
                    {},
                    null,
                    null,
                    null,
                );
            };
            const xsd = "http://www.w3.org/2001/XMLSchema#";

            // integer / integer is a decimal
            const half = divide(createIntegerExpression("1"), createIntegerExpression("2"));
            expect(half.type).toBe(xsd + "decimal");
            expect(half.value).toBe(0.5);
            expect(divide(createIntegerExpression("4"), createIntegerExpression("2")).type).toBe(xsd + "decimal");
            // division by zero: an error for integers and decimals, infinity for doubles
            expect(QueryFilters.isEbvError(divide(createIntegerExpression("1"), createIntegerExpression("0")))).toBe(
                true,
            );
            expect(
                QueryFilters.isEbvError(
                    divide(createLiteralExpression("1.0", xsd + "decimal"), createIntegerExpression("0")),
                ),
            ).toBe(true);
            expect(divide(createLiteralExpression("1", xsd + "double"), createIntegerExpression("0")).value).toBe(
                Number.POSITIVE_INFINITY,
            );
        });
    });

    describe("#runEqualityFunction()", () => {
        it("should run the equality function", () => {
            const op1 = createLiteral("123");
            const op2 = createLiteral("1234");
            const result = QueryFilters.runEqualityFunction(op1, op2, {}, null, null, null);
            expect(result.value).toEqual(false);
        });

        describe("via a query", () => {
            it("should evaluate IN and NOT IN with IRIs (InWithIris)", async () => {
                const engine = await createEngine();

                await execute(
                    engine,
                    "PREFIX : <http://example/> INSERT DATA { :a :p :b . :a :p :c . :a :p :d . :a :p 2 }",
                );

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
        });
    });

    describe("#runLtFunction()", () => {
        it("should run the lt function", () => {
            const op1 = createLiteral("1");
            const op2 = createLiteral("2");
            const result = QueryFilters.runLtFunction(op1, op2, {});
            expect(result.value).toEqual(true);
        });
    });

    describe("#runMultiplication()", () => {
        it("should run multiplication", () => {
            const expr = {
                expressionType: "multiplicativeexpression",
                factor: createIntegerExpression(2),
                factors: [{ operator: "*", expression: createIntegerExpression(3) }],
            };
            const result = QueryFilters.runFilter(expr, {}, null, null, null);
            expect(result.value).toEqual(6);
        });
    });

    describe("#runOrFunction()", () => {
        it("should run the or function", () => {
            const expr = {
                expressionType: "conditionalor",
                operands: [createLiteralExpression(false), createLiteralExpression(true)],
            };
            const result = QueryFilters.runFilter(expr, {}, null, null, null);
            expect(result.value).toEqual(true);
        });
    });

    describe("#runRelationalFilter()", () => {
        it("should run a relational filter (runRelationalFilter)", () => {
            const op1 = createLiteral("1");
            const op2 = createLiteral("2");
            const result = QueryFilters.runRelationalFilter({ operator: ">" }, op1, op2, {}, null, null, null);
            expect(result.value).toEqual(false);
        });

        it("should run a relational filter (runFilter)", () => {
            const op1 = createLiteralExpression("1");
            const op2 = createLiteralExpression("2");
            const expr = { expressionType: "relationalexpression", op1: op1, operator: ">", op2: op2 };
            const result = QueryFilters.runFilter(expr, {}, null, null, null);
            expect(result.value).toEqual(false);
        });

        it("should run another relational expression", () => {
            const expr = {
                token: "expression",
                expressionType: "relationalexpression",
                operator: "<",
                op1: {
                    token: "expression",
                    expressionType: "atomic",
                    primaryexpression: "var",
                    value: { token: "var", value: "price" },
                },
                op2: {
                    token: "expression",
                    expressionType: "atomic",
                    primaryexpression: "numericliteral",
                    value: {
                        token: "literal",
                        lang: null,
                        type: "http://www.w3.org/2001/XMLSchema#integer",
                        value: "20",
                    },
                },
            };
            const result = QueryFilters.runFilter(
                expr,
                { price: { token: "literal", type: "http://www.w3.org/2001/XMLSchema#integer", value: "21" } },
                null,
                null,
                null,
            );
            expect(result.value).toEqual(false);
        });

        describe("via a query", () => {
            it("should give an error for values that can't be compared (RelationalTypeErrors)", async () => {
                await checkQueries(mixedTypes, [
                    // values that can't be compared with a number give an error, and so does its negation
                    ["SELECT ?s { ?s :v ?o FILTER(!(?o > 1)) } ORDER BY ?s", ["s"], ["s=a"]],
                    [
                        "SELECT ?s (?o > 1 AS ?gt) { ?s :v ?o } ORDER BY ?s",
                        ["s", "gt"],
                        [
                            "s=a gt=false^^boolean",
                            "s=b gt=true^^boolean",
                            "s=c gt=-",
                            "s=e gt=-",
                            "s=f gt=-",
                            "s=g gt=-",
                        ],
                    ],
                    [
                        "SELECT (?d < ?t AS ?lt) (?d = ?t AS ?eq) { :a :d ?d ; :t ?t }",
                        ["lt", "eq"],
                        ["lt=- eq=false^^boolean"],
                    ],
                    ['SELECT ("a" < "b"^^xsd:string AS ?lt) { :a :v 1 }', ["lt"], ["lt=true^^boolean"]],
                ]);
            });

            it("should evaluate numeric filters", async () => {
                const query =
                    'PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\
                   SELECT ?s { \
                     ?s ?p ?o .\
                     FILTER (xsd:double(?o) > "10.0"^^<http://www.w3.org/2001/XMLSchema#double>)\
                   }';

                const store = await Store.promises.create({ name: "test", overwrite: true });

                await store.promises.execute(
                    'INSERT DATA {  <a1> <b> 16.0 . \
                                          <a2> <b> 3.0 . \
                                          <a3> <d> "11.4"^^<http://www.w3.org/2001/XMLSchema#double> . \
                                          <a4> <d> "0.3"^^<http://www.w3.org/2001/XMLSchema#double> . \
                                          <a5> <c> 13 .\
                                          <a6> <c> "3"^^<http://www.w3.org/2001/XMLSchema#integer> }',
                );

                const results = await store.promises.execute(query);
                expect(results.length).toBe(3);

                const vars = {};
                for (let i = 0; i < results.length; i++) {
                    vars[results[i]["s"].value] = true;
                }
                expect(vars["a1"]).toBe(true);
                expect(vars["a3"]).toBe(true);
                expect(vars["a5"]).toBe(true);
            });

            it("should evaluate filters on variables and URIs", async () => {
                const store = await Store.promises.create({ name: "test", overwrite: true });

                const rdf =
                    "@prefix test: <http://test.com/> .\
                       test:A test:prop 5.\
                       test:B test:prop 4.\
                       test:A test:prop 1.\
                       test:D test:prop 3.";

                await store.promises.load("text/turtle", rdf);

                const query = `SELECT ?s ?p ?o WHERE {
                    ?s ?p ?o.
             FILTER (?s=<http://test.com/A>)
             } `;

                const results = await store.promises.execute(query);
                expect(results.length).toBe(2);
            });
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

function relational(operator, a, b) {
    return QueryFilters.runRelationalFilter({ operator: operator }, a, b, {}, null, null, null);
}
