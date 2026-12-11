const fs = require("node:fs");
const path = require("node:path");
const QueryFilters = require("../src/query_filters").QueryFilters;

// the mixin modules that query_filters.js copies onto QueryFilters; query_filters_base.js holds the object itself
// and the helpers they share
const srcDir = path.join(__dirname, "../src");
const mixins = fs
    .readdirSync(srcDir)
    .filter((file) => /^query_filters_\w+\.js$/.test(file) && file !== "query_filters_base.js")
    .map((file) => ({ file: file, functions: require(path.join(srcDir, file)) }));

describe("QueryFilters", () => {
    // custom functions get QueryFilters as their first argument: all of these names are public
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFilters).sort();

        expect(names).toEqual([
            "RDFTermEquality",
            "checkFilters",
            "collect",
            "comparisonKind",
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
            "isKnownLiteral",
            "isNumeric",
            "isRDFTerm",
            "isSimpleLiteral",
            "isXsdType",
            "lexicalForm",
            "numericValue",
            "preprocessExistentialFilters",
            "resultTerm",
            "run",
            "runAddition",
            "runAggregator",
            "runAndFunction",
            "runArguments",
            "runBuiltInCall",
            "runCompare",
            "runCustomFunction",
            "runDivFunction",
            "runEqualityFunction",
            "runExpression",
            "runFilter",
            "runGtEqFunction",
            "runGtFunction",
            "runIriRefOrFunction",
            "runLtEqFunction",
            "runLtFunction",
            "runMulFunction",
            "runMultiplication",
            "runOrFunction",
            "runRegex",
            "runRelationalFilter",
            "runSubFunction",
            "runSumFunction",
            "runTotalGtFunction",
            "runUnaryExpression",
            "runXsdCast",
        ]);
    });

    // Object.assign silently overwrites a name defined twice, and query_filters.js defines its own functions after it
    describe("mixin modules", () => {
        it("... should define each function name in one module only", () => {
            const coreSource = fs.readFileSync(path.join(srcDir, "query_filters.js"), "utf8");
            const coreNames = Array.from(coreSource.matchAll(/^QueryFilters\.(\w+) =/gm), (match) => match[1]);
            const owners = new Map(coreNames.map((name) => [name, "query_filters.js"]));
            const duplicates = [];
            mixins.forEach((mixin) => {
                Object.keys(mixin.functions).forEach((name) => {
                    if (owners.has(name)) {
                        duplicates.push(name + " (" + owners.get(name) + ", " + mixin.file + ")");
                    }
                    owners.set(name, mixin.file);
                });
            });

            expect(coreNames.length).toBeGreaterThan(0);
            expect(mixins.length).toBeGreaterThan(0);
            expect(duplicates).toEqual([]);
        });

        it("... should put every module function on QueryFilters unchanged", () => {
            const missing = [];
            mixins.forEach((mixin) => {
                Object.keys(mixin.functions).forEach((name) => {
                    if (QueryFilters[name] !== mixin.functions[name]) {
                        missing.push(name + " (" + mixin.file + ")");
                    }
                });
            });

            expect(missing).toEqual([]);
        });
    });

    it("should run the equality function", () => {
        const op1 = createLiteral("123");
        const op2 = createLiteral("1234");
        const result = QueryFilters.runEqualityFunction(op1, op2, {}, null, null, null);
        expect(result.value).toEqual(false);
    });

    it("should run the lt function", () => {
        const op1 = createLiteral("1");
        const op2 = createLiteral("2");
        const result = QueryFilters.runLtFunction(op1, op2, {});
        expect(result.value).toEqual(true);
    });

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

    it("should run the or function", () => {
        const expr = {
            expressionType: "conditionalor",
            operands: [createLiteralExpression(false), createLiteralExpression(true)],
        };
        const result = QueryFilters.runFilter(expr, {}, null, null, null);
        expect(result.value).toEqual(true);
    });

    it("should run the and function", () => {
        const expr = {
            expressionType: "conditionaland",
            operands: [createLiteralExpression(true), createLiteralExpression(false)],
        };
        const result = QueryFilters.runFilter(expr, {}, null, null, null);
        expect(result.value).toEqual(false);
    });

    it("should run addition", () => {
        const expr = {
            expressionType: "additiveexpression",
            summand: createIntegerExpression(1),
            summands: [{ operator: "+", expression: createIntegerExpression(4) }],
        };
        const result = QueryFilters.runFilter(expr, {}, null, null, null);
        expect(result.value).toEqual(5);
    });

    it("should run multiplication", () => {
        const expr = {
            expressionType: "multiplicativeexpression",
            factor: createIntegerExpression(2),
            factors: [{ operator: "*", expression: createIntegerExpression(3) }],
        };
        const result = QueryFilters.runFilter(expr, {}, null, null, null);
        expect(result.value).toEqual(6);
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

        expect(QueryFilters.isEbvError(arithmetic("additiveexpression", string, "+", createIntegerExpression(1)))).toBe(
            true,
        );
        expect(QueryFilters.isEbvError(arithmetic("additiveexpression", createIntegerExpression(1), "-", string))).toBe(
            true,
        );
        expect(
            QueryFilters.isEbvError(arithmetic("multiplicativeexpression", string, "*", createIntegerExpression(2))),
        ).toBe(true);
        expect(
            QueryFilters.isEbvError(arithmetic("multiplicativeexpression", createIntegerExpression(2), "/", string)),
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

    it("should report the negation of an error as an error", () => {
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
        expect(QueryFilters.isEbvError(divide(createIntegerExpression("1"), createIntegerExpression("0")))).toBe(true);
        expect(
            QueryFilters.isEbvError(
                divide(createLiteralExpression("1.0", xsd + "decimal"), createIntegerExpression("0")),
            ),
        ).toBe(true);
        expect(divide(createLiteralExpression("1", xsd + "double"), createIntegerExpression("0")).value).toBe(
            Number.POSITIVE_INFINITY,
        );
    });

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
            QueryFilters.isEbvError(relational("<", createLiteral(" maybe ", boolean), createLiteral("true", boolean))),
        ).toBe(true);
    });

    it("should run regex filters", () => {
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
                value: { token: "literal", lang: null, type: "http://www.w3.org/2001/XMLSchema#integer", value: "20" },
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

    describe("runIriRefOrFunction", () => {
        const xsd = "http://www.w3.org/2001/XMLSchema#";
        const env = { namespaces: { xsd: xsd, ex: "http://example.org/" }, base: "http://example.org/dir/" };
        const varX = {
            token: "expression",
            expressionType: "atomic",
            primaryexpression: "var",
            value: { token: "var", value: "x" },
        };
        const xsdInteger = { token: "uri", prefix: "xsd", suffix: "integer", value: null };

        [
            {
                name: "should resolve a prefixed IRI without arguments",
                iriref: { token: "uri", prefix: "ex", suffix: "a", value: null },
                args: null,
                bindings: {},
                expected: { token: "uri", value: "http://example.org/a" },
            },
            {
                name: "should resolve a relative IRI against the base",
                iriref: { token: "uri", prefix: null, suffix: null, value: "b" },
                args: null,
                bindings: {},
                expected: { token: "uri", value: "http://example.org/dir/b" },
            },
            {
                name: "should cast a boolean with xsd:integer",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "boolean", value: "true" } },
                expected: { token: "literal", type: xsd + "integer", value: "1" },
            },
            {
                name: "should truncate a float cast with xsd:integer",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "float", value: "2.7" } },
                expected: { token: "literal", type: xsd + "integer", value: "2" },
            },
            {
                name: "should report a malformed string cast with xsd:integer as an error",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "string", value: "1.5" } },
                expected: QueryFilters.ebvError(),
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const result = QueryFilters.runIriRefOrFunction(
                    testCase.iriref,
                    testCase.args,
                    testCase.bindings,
                    null,
                    null,
                    env,
                );
                expect(result).toEqual(testCase.expected);
            });
        });

        it("should leave the argument of a cast unchanged", () => {
            const xsdString = { token: "uri", prefix: "xsd", suffix: "string", value: null };
            const bindings = { x: { token: "literal", value: "3", type: xsd + "integer" } };

            const result = QueryFilters.runIriRefOrFunction(xsdString, [varX], bindings, null, null, env);

            expect(result).toEqual({ token: "literal", value: "3", type: xsd + "string" });
            expect(bindings.x).toEqual({ token: "literal", value: "3", type: xsd + "integer" });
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
