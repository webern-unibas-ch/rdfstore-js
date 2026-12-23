const QueryFilters = require("../../src/query_filters/query_filters").QueryFilters;
const QueryFiltersOperators = require("../../src/query_filters/query_filters_operators");

const { createEngine, engineWith, expression, queryEnv, queryResults, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, errorTerm, iri, literal, NS } = require("../helpers/term_helper");

// numbers, strings, an IRI and literals of an unknown type as objects of :v; a date and a dateTime of :a
const mixedTypes = `
    :a :v 1 .
    :b :v 2 .
    :c :v "x"@en .
    :e :v "y" .
    :f :v :iri .
    :g :v "z"^^:custom .
    :a :d "2020-01-01"^^xsd:date ; :t "2020-01-01T00:00:00Z"^^xsd:dateTime
`;

// the operands of the relational functions: a first value smaller than, equal to and greater than the second, and NaN
const SMALLER = { op1: literal("1", NS.xsd + "integer"), op2: literal("2", NS.xsd + "integer") };
const EQUAL = { op1: literal("2", NS.xsd + "integer"), op2: literal("2.0", NS.xsd + "decimal") };
const GREATER = { op1: literal("2", NS.xsd + "integer"), op2: literal("1", NS.xsd + "integer") };
const NAN = { op1: literal("NaN", NS.xsd + "double"), op2: literal("1", NS.xsd + "integer") };
// values that can't be compared: a plain literal and a number
const INCOMPARABLE = { op1: literal("a"), op2: literal("1", NS.xsd + "integer") };

// an error as the first or the second operand
const ERROR_FIRST = { op1: errorTerm(), op2: literal("1", NS.xsd + "integer") };
const ERROR_SECOND = { op1: literal("1", NS.xsd + "integer"), op2: errorTerm() };

// the operands 3 and 2 of the arithmetic functions in each pair of numeric types
const INTEGER_INTEGER = { op1: literal("3", NS.xsd + "integer"), op2: literal("2", NS.xsd + "integer") };
const DECIMAL_INTEGER = { op1: literal("3", NS.xsd + "decimal"), op2: literal("2", NS.xsd + "integer") };
const INTEGER_DECIMAL = { op1: literal("3", NS.xsd + "integer"), op2: literal("2", NS.xsd + "decimal") };
const FLOAT_DECIMAL = { op1: literal("3", NS.xsd + "float"), op2: literal("2", NS.xsd + "decimal") };
const DECIMAL_FLOAT = { op1: literal("3", NS.xsd + "decimal"), op2: literal("2", NS.xsd + "float") };
const DOUBLE_FLOAT = { op1: literal("3", NS.xsd + "double"), op2: literal("2", NS.xsd + "float") };
const FLOAT_DOUBLE = { op1: literal("3", NS.xsd + "float"), op2: literal("2", NS.xsd + "double") };

describe("QueryFiltersOperators", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryFiltersOperators);

        expect(names).toEqual({
            exported: [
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
            ],
        });
    });

    describe("#comparisonKind()", () => {
        describe("... should return the kind of value by which two terms compare", () => {
            [
                {
                    name: "for two numbers of different types",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1.5", NS.xsd + "double"),
                    expected: "numeric",
                },
                {
                    name: "for a simple literal and an xsd:string",
                    op1: literal("a"),
                    op2: literal("b", NS.xsd + "string"),
                    expected: "string",
                },
                {
                    name: "for two booleans",
                    op1: literal("true", NS.xsd + "boolean"),
                    op2: literal("0", NS.xsd + "boolean"),
                    expected: "boolean",
                },
                {
                    name: "for two dateTimes",
                    op1: literal("2020-01-01T00:00:00Z", NS.xsd + "dateTime"),
                    op2: literal("2021-01-01T00:00:00Z", NS.xsd + "dateTime"),
                    expected: "dateTime",
                },
                {
                    name: "for two dates",
                    op1: literal("2020-01-01", NS.xsd + "date"),
                    op2: literal("2021-01-01", NS.xsd + "date"),
                    expected: "date",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const kind = QueryFilters.comparisonKind(testCase.op1, testCase.op2);

                    expect(kind).toBe(testCase.expected);
                });
            });
        });

        describe("... should return null for terms that can't be compared", () => {
            [
                { name: "for a number and a string", op1: literal("1", NS.xsd + "integer"), op2: literal("1") },
                { name: "for a string and a number", op1: literal("1"), op2: literal("1", NS.xsd + "integer") },
                {
                    name: "for a date and a dateTime",
                    op1: literal("2020-01-01", NS.xsd + "date"),
                    op2: literal("2020-01-01T00:00:00Z", NS.xsd + "dateTime"),
                },
                { name: "for language-tagged literals", op1: literal("x", null, "en"), op2: literal("x", null, "en") },
                {
                    name: "for literals of an unknown type",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("z", NS.ex + "c"),
                },
                { name: "for IRIs", op1: iri(NS.ex + "a"), op2: iri(NS.ex + "a") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const kind = QueryFilters.comparisonKind(testCase.op1, testCase.op2);

                    expect(kind).toBe(null);
                });
            });
        });
    });

    describe("#isKnownLiteral()", () => {
        describe("... should accept a literal of a known value", () => {
            [
                { name: "for a language-tagged literal", term: literal("x", null, "en") },
                { name: "for a simple literal", term: literal("x") },
                { name: "for a valid number", term: literal("1", NS.xsd + "integer") },
                { name: "for NaN", term: literal("NaN", NS.xsd + "double") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const known = QueryFilters.isKnownLiteral(testCase.term);

                    expect(known).toBe(true);
                });
            });
        });

        describe("... should reject other terms", () => {
            [
                { name: "for a number of an invalid lexical form", term: literal("abc", NS.xsd + "integer") },
                { name: "for a boolean of an invalid lexical form", term: literal("yes", NS.xsd + "boolean") },
                { name: "for a literal of an unknown type", term: literal("z", NS.ex + "c") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const known = QueryFilters.isKnownLiteral(testCase.term);

                    expect(known).toBe(false);
                });
            });
        });
    });

    describe("#runAddition()", () => {
        // runAddition on the parts of an additive expression
        const addition = (text, bindings) => {
            const call = expression(text);
            return QueryFilters.runAddition(call.summand, call.summands, bindings, null, null, queryEnv());
        };

        describe("... should add and subtract the summands from left to right", () => {
            [
                { name: "for +", call: "?x + 3", expected: literal(5, NS.xsd + "integer") },
                { name: "for -", call: "?x - 3", expected: literal(-1, NS.xsd + "integer") },
                { name: "for several summands", call: "?x + 3 - 4", expected: literal(1, NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = addition(testCase.call, { x: literal("2", NS.xsd + "integer") });

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // SPARQL makes it an error (#519)
        it("... should give NaN for a summand of an invalid lexical form", () => {
            const result = addition("?x + 3", { x: literal("abc", NS.xsd + "integer") });

            expect(result).toEqual(literal(Number.NaN, NS.xsd + "integer"));
        });

        // ?s is a string, (1 / 0) an error
        describe("... should give an error", () => {
            [
                { name: "for a first summand that is an error", call: "(1 / 0) + ?x" },
                { name: "for a first summand that is no number", call: "?s + ?x" },
                { name: "for a later summand that is no number", call: "?x + 1 - ?s" },
                { name: "for a later summand that is an error", call: "?x + (1 / 0)" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = addition(testCase.call, { x: literal("2", NS.xsd + "integer"), s: literal("a") });

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            describe("... should compute the sum (ArithmeticResults)", () => {
                [
                    { name: "for a number", data: ":a :p 2", rows: ["x=3^^integer"] },
                    { name: "for an IRI, unbound", data: ":a :p :u", rows: ["x=-"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, "SELECT ?x { :a :p ?v BIND(?v + 1 AS ?x) }", ["x"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // rows show a computed 3 and its lexical form "3" alike
            it("... should return the sum with its lexical form (ArithmeticResults)", async () => {
                const engine = await engineWith(":a :p 2");

                const results = await queryResults(engine, "SELECT ?x { :a :p ?v BIND(?v + 1 AS ?x) }");

                expect(results).toEqual([{ x: literal("3", NS.xsd + "integer") }]);
            });
        });
    });

    describe("#runAndFunction()", () => {
        describe("... should give the boolean literal true", () => {
            [
                { name: "for true && true", call: "true && true" },
                { name: "for no operands, as NOT IN () gives them", call: "1 NOT IN ()" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAndFunction(expression(testCase.call), {}, null, null, queryEnv());

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        // (1 / 0) is an error
        describe("... should give the boolean literal false", () => {
            [
                { name: "for true && false", call: "true && false" },
                { name: "for false && true", call: "false && true" },
                { name: "for false && false", call: "false && false" },
                { name: "for false && an error", call: "false && (1 / 0)" },
                { name: "for an error && false", call: "(1 / 0) && false" },
                { name: "for an error && true && false", call: "(1 / 0) && true && false" },
                { name: 'for "a" && 0, by effective boolean values', call: '"a" && 0' },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runAndFunction(expression(testCase.call), {}, null, null, queryEnv());

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for true && an error", call: "true && (1 / 0)" },
                { name: "for an error && true", call: "(1 / 0) && true" },
                { name: "for an error && an error", call: "(1 / 0) && (1 / 0)" },
                { name: "for true && an error && true", call: "true && (1 / 0) && true" },
                { name: "for an IRI && true", call: "?x && true" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const bindings = { x: iri(NS.ex + "a") };

                    const result = QueryFilters.runAndFunction(
                        expression(testCase.call),
                        bindings,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            describe("... should filter by a logical-and", () => {
                [
                    {
                        name: "for two conditions",
                        query: "SELECT ?s { ?s :p ?v FILTER(?v > 1 && ?v < 3) }",
                        rows: ["s=b"],
                    },
                    {
                        name: "for an error and false",
                        query: "SELECT ?s { ?s :p ?v FILTER(!(?v + 1 > 2 && false)) } ORDER BY ?s",
                        rows: ["s=a", "s=b", "s=c"],
                    },
                    {
                        name: "for NOT IN with an empty list, which is true (notin01)",
                        query: "SELECT ?s { ?s :p ?v FILTER(?v NOT IN ()) } ORDER BY ?s",
                        rows: ["s=a", "s=b", "s=c"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :b :p 2 . :c :p :u");

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#runCompare()", () => {
        describe("... should return -1, 0 or 1 for comparable values", () => {
            [
                {
                    name: "for a smaller number",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1.5", NS.xsd + "double"),
                    expected: -1,
                },
                {
                    name: "for an equal number",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1.0", NS.xsd + "decimal"),
                    expected: 0,
                },
                {
                    name: "for a greater number",
                    op1: literal("2", NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                    expected: 1,
                },
                {
                    name: "for a computed number",
                    op1: literal(3, NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                    expected: 1,
                },
                {
                    name: "for a simple literal and an xsd:string",
                    op1: literal("a"),
                    op2: literal("b", NS.xsd + "string"),
                    expected: -1,
                },
                {
                    name: "for booleans",
                    op1: literal("false", NS.xsd + "boolean"),
                    op2: literal("1", NS.xsd + "boolean"),
                    expected: -1,
                },
                {
                    name: "for booleans with whitespace",
                    op1: literal(" true ", NS.xsd + "boolean"),
                    op2: literal("true", NS.xsd + "boolean"),
                    expected: 0,
                },
                {
                    name: "for booleans with tabs and newlines",
                    op1: literal("\t0\n", NS.xsd + "boolean"),
                    op2: literal("1", NS.xsd + "boolean"),
                    expected: -1,
                },
                {
                    name: "for dates",
                    op1: literal("2021-01-01", NS.xsd + "date"),
                    op2: literal("2020-01-01", NS.xsd + "date"),
                    expected: 1,
                },
                {
                    name: "for dateTimes",
                    op1: literal("2020-01-01T00:00:00Z", NS.xsd + "dateTime"),
                    op2: literal("2020-01-01T01:00:00+01:00", NS.xsd + "dateTime"),
                    expected: 0,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const comp = QueryFilters.runCompare(testCase.op1, testCase.op2);

                    expect(comp).toBe(testCase.expected);
                });
            });
        });

        // NaN is unordered
        describe("... should return null for NaN", () => {
            [
                {
                    name: "for NaN and a number",
                    op1: literal("NaN", NS.xsd + "double"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a number and NaN",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("NaN", NS.xsd + "double"),
                },
                {
                    name: "for a computed NaN",
                    op1: literal(Number.NaN, NS.xsd + "double"),
                    op2: literal("1", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const comp = QueryFilters.runCompare(testCase.op1, testCase.op2);

                    expect(comp).toBe(null);
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
                {
                    name: "for a language-tagged literal and a number",
                    op1: literal("x", null, "en"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                { name: "for an IRI and a number", op1: iri(NS.ex + "a"), op2: literal("1", NS.xsd + "integer") },
                {
                    name: "for a literal of an unknown type and a number",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a date and a dateTime",
                    op1: literal("2020-01-01", NS.xsd + "date"),
                    op2: literal("2020-01-01T00:00:00Z", NS.xsd + "dateTime"),
                },
                {
                    name: "for a first number of an invalid lexical form",
                    op1: literal("abc", NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a second number of an invalid lexical form",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("abc", NS.xsd + "integer"),
                },
                {
                    name: "for a boolean of an invalid lexical form",
                    op1: literal("yes", NS.xsd + "boolean"),
                    op2: literal("no", NS.xsd + "boolean"),
                },
                {
                    name: "for a boolean of an invalid lexical form with whitespace",
                    op1: literal(" maybe ", NS.xsd + "boolean"),
                    op2: literal("true", NS.xsd + "boolean"),
                },
                {
                    name: "for a date of an invalid lexical form",
                    op1: literal("2020-13-01", NS.xsd + "date"),
                    op2: literal("2020-01-01", NS.xsd + "date"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const comp = QueryFilters.runCompare(testCase.op1, testCase.op2);

                    expect(comp).toEqual(errorTerm());
                });
            });
        });
    });

    describe("#runDivFunction()", () => {
        // op:numeric-divide: integer / integer is a decimal
        describe("... should divide the numbers", () => {
            [
                {
                    name: "for integers, a decimal",
                    op1: literal("3", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "integer"),
                    expected: literal(1.5, NS.xsd + "decimal"),
                },
                {
                    name: "for integers without a remainder, a decimal",
                    op1: literal("4", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "integer"),
                    expected: literal(2, NS.xsd + "decimal"),
                },
                {
                    name: "for a decimal and an integer",
                    op1: literal("3.0", NS.xsd + "decimal"),
                    op2: literal("2", NS.xsd + "integer"),
                    expected: literal(1.5, NS.xsd + "decimal"),
                },
                {
                    name: "for a float and an integer",
                    op1: literal("3", NS.xsd + "float"),
                    op2: literal("2", NS.xsd + "integer"),
                    expected: literal(1.5, NS.xsd + "float"),
                },
                {
                    name: "for an integer and a float",
                    op1: literal("3", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "float"),
                    expected: literal(1.5, NS.xsd + "float"),
                },
                {
                    name: "for a double and a float",
                    op1: literal("3", NS.xsd + "double"),
                    op2: literal("2", NS.xsd + "float"),
                    expected: literal(1.5, NS.xsd + "double"),
                },
                {
                    name: "for an integer and a double",
                    op1: literal("3", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "double"),
                    expected: literal(1.5, NS.xsd + "double"),
                },
                // a float or double gives INF or NaN
                {
                    name: "for a float by zero, infinity",
                    op1: literal("1", NS.xsd + "float"),
                    op2: literal("0", NS.xsd + "integer"),
                    expected: literal(Number.POSITIVE_INFINITY, NS.xsd + "float"),
                },
                {
                    name: "for zero by a double zero, NaN",
                    op1: literal("0", NS.xsd + "integer"),
                    op2: literal("0", NS.xsd + "double"),
                    expected: literal(Number.NaN, NS.xsd + "double"),
                },
                // SPARQL makes it an error (#519)
                {
                    name: "for a divisor of an invalid lexical form, NaN",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("abc", NS.xsd + "integer"),
                    expected: literal(Number.NaN, NS.xsd + "decimal"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runDivFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                {
                    name: "for an integer by zero",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("0", NS.xsd + "integer"),
                },
                {
                    name: "for a decimal by zero",
                    op1: literal("1.0", NS.xsd + "decimal"),
                    op2: literal("0", NS.xsd + "integer"),
                },
                {
                    name: "for an integer by a decimal zero",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("0.0", NS.xsd + "decimal"),
                },
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runDivFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            describe("... should divide (ArithmeticResults)", () => {
                [
                    {
                        name: "for a number, a decimal",
                        query: "SELECT (?v / 4 AS ?x) { :a :p ?v }",
                        rows: ["x=0.5^^decimal"],
                    },
                    { name: "for zero, unbound", query: "SELECT (?v / 0 AS ?x) { :a :p ?v }", rows: ["x=-"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 2");

                        const rows = await queryRows(engine, testCase.query, ["x"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#runEqualityFunction()", () => {
        describe("... should give the boolean literal true", () => {
            [
                {
                    name: "for equal numbers of different types",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1.0", NS.xsd + "decimal"),
                },
                { name: "for the same IRI", op1: iri(NS.ex + "a"), op2: iri(NS.ex + "a") },
                { name: "for the same blank node", op1: blank("_:b"), op2: blank("_:b") },
                {
                    name: "for the same language-tagged literal",
                    op1: literal("x", null, "en"),
                    op2: literal("x", null, "en"),
                },
                {
                    name: "for the same literal of an unknown type",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("z", NS.ex + "c"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runEqualityFunction(
                        testCase.op1,
                        testCase.op2,
                        {},
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                {
                    name: "for different numbers",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "integer"),
                },
                { name: "for different simple literals", op1: literal("123"), op2: literal("1234") },
                { name: "for NaN", op1: literal("NaN", NS.xsd + "double"), op2: literal("NaN", NS.xsd + "double") },
                // different known types are different values
                { name: "for a number and a string", op1: literal("1", NS.xsd + "integer"), op2: literal("1") },
                {
                    name: "for a boolean and a number",
                    op1: literal("true", NS.xsd + "boolean"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                { name: "for different IRIs", op1: iri(NS.ex + "a"), op2: iri(NS.ex + "b") },
                { name: "for an IRI and a number", op1: iri(NS.ex + "a"), op2: literal("1", NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runEqualityFunction(
                        testCase.op1,
                        testCase.op2,
                        {},
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: errorTerm(), op2: literal("1", NS.xsd + "integer") },
                { name: "for an unbound second value", op1: literal("1", NS.xsd + "integer"), op2: undefined },
                // with an unknown type they might still be the same value
                {
                    name: "for a literal of an unknown type and a number",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for literals of different unknown types",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("z", NS.ex + "d"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runEqualityFunction(
                        testCase.op1,
                        testCase.op2,
                        {},
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            describe("... should evaluate IN and NOT IN with IRIs (InWithIris)", () => {
                [
                    {
                        name: "for IN",
                        query: "SELECT ?o { :a :p ?o FILTER(?o IN (:b, :c, 2)) } ORDER BY ?o",
                        rows: ["o=b", "o=c", "o=2^^integer"],
                    },
                    {
                        name: "for NOT IN",
                        query: "SELECT ?o { :a :p ?o FILTER(?o not in (:b, :c)) } ORDER BY ?o",
                        rows: ["o=d", "o=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b , :c , :d , 2");

                        const rows = await queryRows(engine, testCase.query, ["o"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // literals of different known types are unequal; a literal of an unknown type can't be compared
            describe("... should compare literals of different types as unequal or as an error (MixedTypeEquality)", () => {
                [
                    {
                        name: "for !=",
                        query: 'SELECT ?s { ?s :v ?o FILTER(?o != "y") } ORDER BY ?s',
                        variables: ["s"],
                        rows: ["s=a", "s=b", "s=c", "s=f"],
                    },
                    {
                        name: "for NOT IN",
                        query: 'SELECT ?s { ?s :v ?o FILTER(?o NOT IN ("y", 2)) } ORDER BY ?s',
                        variables: ["s"],
                        rows: ["s=a", "s=c", "s=f"],
                    },
                    {
                        name: "for an unbound value, an error",
                        query: 'SELECT ?s { ?s :v ?o OPTIONAL { ?s :d ?d } FILTER(?d != "x") }',
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for constants",
                        query: 'SELECT (1 = "1" AS ?x) (true = 1 AS ?y) ("z"^^:c = 1 AS ?z) ("z"^^:c = "z"^^:d AS ?w) (1 = 1.0 AS ?n) {}',
                        variables: ["x", "y", "z", "w", "n"],
                        rows: ["x=false^^boolean y=false^^boolean z=- w=- n=true^^boolean"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(mixedTypes);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#runGtEqFunction()", () => {
        describe("... should give the boolean literal true", () => {
            [
                { name: "for an equal value", op1: EQUAL.op1, op2: EQUAL.op2 },
                { name: "for a greater value", op1: GREATER.op1, op2: GREATER.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runGtEqFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for a smaller value", op1: SMALLER.op1, op2: SMALLER.op2 },
                { name: "for NaN", op1: NAN.op1, op2: NAN.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runGtEqFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give an error for values that can't be compared", () => {
            const result = QueryFilters.runGtEqFunction(INCOMPARABLE.op1, INCOMPARABLE.op2);

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#runGtFunction()", () => {
        it("... should give the boolean literal true for a greater value", () => {
            const result = QueryFilters.runGtFunction(GREATER.op1, GREATER.op2);

            expect(result).toEqual(literal(true, NS.xsd + "boolean"));
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for a smaller value", op1: SMALLER.op1, op2: SMALLER.op2 },
                { name: "for an equal value", op1: EQUAL.op1, op2: EQUAL.op2 },
                { name: "for NaN", op1: NAN.op1, op2: NAN.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runGtFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give an error for values that can't be compared", () => {
            const result = QueryFilters.runGtFunction(INCOMPARABLE.op1, INCOMPARABLE.op2);

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#runLtEqFunction()", () => {
        describe("... should give the boolean literal true", () => {
            [
                { name: "for a smaller value", op1: SMALLER.op1, op2: SMALLER.op2 },
                { name: "for an equal value", op1: EQUAL.op1, op2: EQUAL.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runLtEqFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for a greater value", op1: GREATER.op1, op2: GREATER.op2 },
                { name: "for NaN", op1: NAN.op1, op2: NAN.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runLtEqFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give an error for values that can't be compared", () => {
            const result = QueryFilters.runLtEqFunction(INCOMPARABLE.op1, INCOMPARABLE.op2);

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#runLtFunction()", () => {
        it("... should give the boolean literal true for a smaller value", () => {
            const result = QueryFilters.runLtFunction(SMALLER.op1, SMALLER.op2);

            expect(result).toEqual(literal(true, NS.xsd + "boolean"));
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for an equal value", op1: EQUAL.op1, op2: EQUAL.op2 },
                { name: "for a greater value", op1: GREATER.op1, op2: GREATER.op2 },
                { name: "for NaN", op1: NAN.op1, op2: NAN.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runLtFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give an error for values that can't be compared", () => {
            const result = QueryFilters.runLtFunction(INCOMPARABLE.op1, INCOMPARABLE.op2);

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#runMulFunction()", () => {
        describe("... should multiply the numbers in the wider type", () => {
            [
                {
                    name: "for integer and integer, integer",
                    op1: INTEGER_INTEGER.op1,
                    op2: INTEGER_INTEGER.op2,
                    expected: literal(6, NS.xsd + "integer"),
                },
                {
                    name: "for decimal and integer, decimal",
                    op1: DECIMAL_INTEGER.op1,
                    op2: DECIMAL_INTEGER.op2,
                    expected: literal(6, NS.xsd + "decimal"),
                },
                {
                    name: "for integer and decimal, decimal",
                    op1: INTEGER_DECIMAL.op1,
                    op2: INTEGER_DECIMAL.op2,
                    expected: literal(6, NS.xsd + "decimal"),
                },
                {
                    name: "for float and decimal, float",
                    op1: FLOAT_DECIMAL.op1,
                    op2: FLOAT_DECIMAL.op2,
                    expected: literal(6, NS.xsd + "float"),
                },
                {
                    name: "for decimal and float, float",
                    op1: DECIMAL_FLOAT.op1,
                    op2: DECIMAL_FLOAT.op2,
                    expected: literal(6, NS.xsd + "float"),
                },
                {
                    name: "for double and float, double",
                    op1: DOUBLE_FLOAT.op1,
                    op2: DOUBLE_FLOAT.op2,
                    expected: literal(6, NS.xsd + "double"),
                },
                {
                    name: "for float and double, double",
                    op1: FLOAT_DOUBLE.op1,
                    op2: FLOAT_DOUBLE.op2,
                    expected: literal(6, NS.xsd + "double"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runMulFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runMulFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(errorTerm());
                });
            });
        });
    });

    describe("#runMultiplication()", () => {
        // runMultiplication on the parts of a multiplicative expression
        const multiplication = (text, bindings) => {
            const call = expression(text);
            return QueryFilters.runMultiplication(call.factor, call.factors, bindings, null, null, queryEnv());
        };

        describe("... should multiply and divide the factors from left to right", () => {
            [
                { name: "for *", call: "?x * 3", expected: literal(6, NS.xsd + "integer") },
                { name: "for /", call: "?x / 4", expected: literal(0.5, NS.xsd + "decimal") },
                { name: "for several factors", call: "?x * 3 / 2", expected: literal(3, NS.xsd + "decimal") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = multiplication(testCase.call, { x: literal("2", NS.xsd + "integer") });

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // SPARQL makes it an error (#519)
        it("... should give NaN for a factor of an invalid lexical form", () => {
            const result = multiplication("?x * 3", { x: literal("abc", NS.xsd + "integer") });

            expect(result).toEqual(literal(Number.NaN, NS.xsd + "integer"));
        });

        // ?s is a string, (1 / 0) an error
        describe("... should give an error", () => {
            [
                { name: "for a first factor that is an error", call: "(1 / 0) * ?x" },
                { name: "for a first factor that is no number", call: "?s * ?x" },
                { name: "for a later factor that is no number", call: "?x * 2 / ?s" },
                { name: "for a later factor that is an error", call: "?x * (1 / 0)" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = multiplication(testCase.call, {
                        x: literal("2", NS.xsd + "integer"),
                        s: literal("a"),
                    });

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should leave the value unbound for a factor that is no number, also negated (ArithmeticResults)", async () => {
                const engine = await engineWith(":a :p 2");

                const rows = await queryRows(
                    engine,
                    'SELECT ?y ?z { :a :p ?v BIND(1/"a" AS ?y) BIND(!(1/"a") AS ?z) }',
                    ["y", "z"],
                );

                expect(rows).toEqual(["y=- z=-"]);
            });
        });
    });

    describe("#runOrFunction()", () => {
        // (1 / 0) is an error
        describe("... should give the boolean literal true", () => {
            [
                { name: "for true || true", call: "true || true" },
                { name: "for true || false", call: "true || false" },
                { name: "for true || an error", call: "true || (1 / 0)" },
                { name: "for false || true", call: "false || true" },
                { name: "for an error || true", call: "(1 / 0) || true" },
                { name: "for an error || false || true", call: "(1 / 0) || false || true" },
                { name: 'for "" || 1, by effective boolean values', call: '"" || 1' },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runOrFunction(expression(testCase.call), {}, null, null, queryEnv());

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for false || false", call: "false || false" },
                { name: "for no operands, as IN () gives them", call: "1 IN ()" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runOrFunction(expression(testCase.call), {}, null, null, queryEnv());

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for false || an error", call: "false || (1 / 0)" },
                { name: "for an error || false", call: "(1 / 0) || false" },
                { name: "for an error || an error", call: "(1 / 0) || (1 / 0)" },
                { name: "for false || an error || false", call: "false || (1 / 0) || false" },
                { name: "for an IRI || false", call: "?x || false" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const bindings = { x: iri(NS.ex + "a") };

                    const result = QueryFilters.runOrFunction(
                        expression(testCase.call),
                        bindings,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should keep the solutions where an error || true is true (ArithmeticResults)", async () => {
                const engine = await engineWith(":b :p 2 . :c :p :u");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?v FILTER(?v + 1 > 2 || true) } ORDER BY ?s", [
                    "s",
                ]);

                expect(rows).toEqual(["s=b", "s=c"]);
            });

            it("... should keep no solution for IN with an empty list, which is false", async () => {
                const engine = await engineWith(":b :p 2 . :c :p :u");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?v FILTER(?v IN ()) }", ["s"]);

                expect(rows).toEqual([]);
            });
        });
    });

    describe("#runRelationalFilter()", () => {
        // runRelationalFilter on the parts of a relational expression, with the values of its operands
        const relational = (text, op1, op2) =>
            QueryFilters.runRelationalFilter(expression(text), op1, op2, {}, null, null, queryEnv());

        describe("... should give the boolean literal true", () => {
            [
                {
                    name: "for = of equal values",
                    call: "?x = ?y",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for != of different values",
                    call: "?x != ?y",
                    op1: SMALLER.op1,
                    op2: SMALLER.op2,
                },
                {
                    name: "for != of NaN",
                    call: "?x != ?y",
                    op1: literal("NaN", NS.xsd + "double"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for <",
                    call: "?x < ?y",
                    op1: SMALLER.op1,
                    op2: SMALLER.op2,
                },
                {
                    name: "for <=",
                    call: "?x <= ?y",
                    op1: literal("2", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = relational(testCase.call, testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                {
                    name: "for = of different values",
                    call: "?x = ?y",
                    op1: SMALLER.op1,
                    op2: SMALLER.op2,
                },
                {
                    name: "for != of equal values",
                    call: "?x != ?y",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for >",
                    call: "?x > ?y",
                    op1: SMALLER.op1,
                    op2: SMALLER.op2,
                },
                {
                    name: "for >=",
                    call: "?x >= ?y",
                    op1: SMALLER.op1,
                    op2: SMALLER.op2,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = relational(testCase.call, testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should give an error for an operand that is an error", () => {
            const result = relational("?x != ?y", errorTerm(), literal("1", NS.xsd + "integer"));

            expect(result).toEqual(errorTerm());
        });

        // the parser gives only the six operators
        it("... should throw for an unknown operator", () => {
            const call = () =>
                QueryFilters.runRelationalFilter(
                    { operator: "<>" },
                    literal("1", NS.xsd + "integer"),
                    literal("2", NS.xsd + "integer"),
                    {},
                    null,
                    null,
                    queryEnv(),
                );

            expect(call).toThrowError("Error applying relational filter, unknown operator");
        });

        describe("via a query", () => {
            // values that can't be compared with a number give an error, and so does its negation
            describe("... should give an error for values that can't be compared (RelationalTypeErrors)", () => {
                [
                    {
                        name: "for a negated comparison",
                        query: "SELECT ?s { ?s :v ?o FILTER(!(?o > 1)) } ORDER BY ?s",
                        variables: ["s"],
                        rows: ["s=a"],
                    },
                    {
                        name: "for a projected comparison",
                        query: "SELECT ?s (?o > 1 AS ?gt) { ?s :v ?o } ORDER BY ?s",
                        variables: ["s", "gt"],
                        rows: [
                            "s=a gt=false^^boolean",
                            "s=b gt=true^^boolean",
                            "s=c gt=-",
                            "s=e gt=-",
                            "s=f gt=-",
                            "s=g gt=-",
                        ],
                    },
                    {
                        name: "for a date and a dateTime",
                        query: "SELECT (?d < ?t AS ?lt) (?d = ?t AS ?eq) { :a :d ?d ; :t ?t }",
                        variables: ["lt", "eq"],
                        rows: ["lt=- eq=false^^boolean"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(mixedTypes);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should compare a simple literal and an xsd:string as strings", async () => {
                const engine = await createEngine();

                const rows = await queryRows(engine, 'SELECT ("a" < "b"^^xsd:string AS ?lt) {}', ["lt"]);

                expect(rows).toEqual(["lt=true^^boolean"]);
            });

            it("... should evaluate numeric filters", async () => {
                const engine = await engineWith(`
                    :a1 :b 16.0 .
                    :a2 :b 3.0 .
                    :a3 :d "11.4"^^xsd:double .
                    :a4 :d "0.3"^^xsd:double .
                    :a5 :c 13 .
                    :a6 :c "3"^^xsd:integer
                `);

                const rows = await queryRows(
                    engine,
                    'SELECT ?s { ?s ?p ?o FILTER(xsd:double(?o) > "10.0"^^xsd:double) } ORDER BY ?s',
                    ["s"],
                );

                expect(rows).toEqual(["s=a1", "s=a3", "s=a5"]);
            });

            it("... should evaluate filters on variables and URIs", async () => {
                const engine = await engineWith(":A :prop 5 . :B :prop 4 . :A :prop 1 . :D :prop 3");

                const rows = await queryRows(engine, "SELECT ?o { ?s ?p ?o FILTER(?s = :A) } ORDER BY ?o", ["o"]);

                expect(rows).toEqual(["o=1^^integer", "o=5^^integer"]);
            });
        });
    });

    describe("#runSubFunction()", () => {
        describe("... should subtract the numbers in the wider type", () => {
            [
                {
                    name: "for integer and integer, integer",
                    op1: INTEGER_INTEGER.op1,
                    op2: INTEGER_INTEGER.op2,
                    expected: literal(1, NS.xsd + "integer"),
                },
                {
                    name: "for decimal and integer, decimal",
                    op1: DECIMAL_INTEGER.op1,
                    op2: DECIMAL_INTEGER.op2,
                    expected: literal(1, NS.xsd + "decimal"),
                },
                {
                    name: "for integer and decimal, decimal",
                    op1: INTEGER_DECIMAL.op1,
                    op2: INTEGER_DECIMAL.op2,
                    expected: literal(1, NS.xsd + "decimal"),
                },
                {
                    name: "for float and decimal, float",
                    op1: FLOAT_DECIMAL.op1,
                    op2: FLOAT_DECIMAL.op2,
                    expected: literal(1, NS.xsd + "float"),
                },
                {
                    name: "for decimal and float, float",
                    op1: DECIMAL_FLOAT.op1,
                    op2: DECIMAL_FLOAT.op2,
                    expected: literal(1, NS.xsd + "float"),
                },
                {
                    name: "for double and float, double",
                    op1: DOUBLE_FLOAT.op1,
                    op2: DOUBLE_FLOAT.op2,
                    expected: literal(1, NS.xsd + "double"),
                },
                {
                    name: "for float and double, double",
                    op1: FLOAT_DOUBLE.op1,
                    op2: FLOAT_DOUBLE.op2,
                    expected: literal(1, NS.xsd + "double"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSubFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSubFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(errorTerm());
                });
            });
        });
    });

    describe("#runSumFunction()", () => {
        describe("... should add the numbers in the wider type", () => {
            [
                {
                    name: "for integer and integer, integer",
                    op1: INTEGER_INTEGER.op1,
                    op2: INTEGER_INTEGER.op2,
                    expected: literal(5, NS.xsd + "integer"),
                },
                {
                    name: "for decimal and integer, decimal",
                    op1: DECIMAL_INTEGER.op1,
                    op2: DECIMAL_INTEGER.op2,
                    expected: literal(5, NS.xsd + "decimal"),
                },
                {
                    name: "for integer and decimal, decimal",
                    op1: INTEGER_DECIMAL.op1,
                    op2: INTEGER_DECIMAL.op2,
                    expected: literal(5, NS.xsd + "decimal"),
                },
                {
                    name: "for float and decimal, float",
                    op1: FLOAT_DECIMAL.op1,
                    op2: FLOAT_DECIMAL.op2,
                    expected: literal(5, NS.xsd + "float"),
                },
                {
                    name: "for decimal and float, float",
                    op1: DECIMAL_FLOAT.op1,
                    op2: DECIMAL_FLOAT.op2,
                    expected: literal(5, NS.xsd + "float"),
                },
                {
                    name: "for double and float, double",
                    op1: DOUBLE_FLOAT.op1,
                    op2: DOUBLE_FLOAT.op2,
                    expected: literal(5, NS.xsd + "double"),
                },
                {
                    name: "for float and double, double",
                    op1: FLOAT_DOUBLE.op1,
                    op2: FLOAT_DOUBLE.op2,
                    expected: literal(5, NS.xsd + "double"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSumFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runSumFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(errorTerm());
                });
            });
        });
    });

    // ORDER BY ranks the kinds of terms before it calls runTotalGtFunction (#compareFilteredBindings in the modifiers)
    describe("#runTotalGtFunction()", () => {
        // true: the first term sorts after the second
        describe("... should give the boolean literal true", () => {
            [
                {
                    name: "for a greater number",
                    op1: literal("2", NS.xsd + "integer"),
                    op2: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a greater number with more digits, by value",
                    op1: literal("10", NS.xsd + "integer"),
                    op2: literal("9", NS.xsd + "integer"),
                },
                { name: "for a greater IRI", op1: iri(NS.ex + "b"), op2: iri(NS.ex + "a") },
                {
                    name: "for a literal and a language-tagged literal, by value",
                    op1: literal("b"),
                    op2: literal("a", null, "en"),
                },
                // value, type and tag are compared as one string, "undefined" for a missing one
                {
                    name: "for a literal and an equal one with a language tag, after it",
                    op1: literal("a"),
                    op2: literal("a", null, "en"),
                },
                {
                    name: "for literals of an unknown type",
                    op1: literal("z", NS.ex + "c"),
                    op2: literal("y", NS.ex + "c"),
                },
                { name: "for a greater blank node", op1: blank("_:c"), op2: blank("_:b") },
                { name: "for an IRI and a literal, by value", op1: iri("b"), op2: literal("a") },
                { name: "for terms without values", op1: iri(), op2: literal() },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runTotalGtFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(true, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give the boolean literal false", () => {
            [
                {
                    name: "for a smaller number",
                    op1: literal("1", NS.xsd + "integer"),
                    op2: literal("2", NS.xsd + "integer"),
                },
                { name: "for the same IRI", op1: iri(NS.ex + "a"), op2: iri(NS.ex + "a") },
                { name: "for the same blank node", op1: blank("_:b"), op2: blank("_:b") },
                { name: "for a literal and an IRI, by value", op1: literal("a"), op2: iri("b") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runTotalGtFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a first value that is an error", op1: ERROR_FIRST.op1, op2: ERROR_FIRST.op2 },
                { name: "for a second value that is an error", op1: ERROR_SECOND.op1, op2: ERROR_SECOND.op2 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runTotalGtFunction(testCase.op1, testCase.op2);

                    expect(result).toEqual(errorTerm());
                });
            });
        });
    });
});
