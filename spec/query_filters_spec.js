const QueryFilters = require("../src/query_filters").QueryFilters;
const { assignedNames, duplicateNames, missingNames, mixinModules } = require("./helpers/mixin_helper");

// the mixin modules that query_filters.js copies onto QueryFilters; query_filters_base.js holds the object itself
// and the helpers they share
const mixins = mixinModules("query_filters_", ["query_filters_base.js"]);
// the functions query_filters.js defines itself, after the Object.assign
const coreNames = assignedNames("query_filters.js", "QueryFilters");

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
            const duplicates = duplicateNames([{ file: "query_filters.js", names: coreNames }, ...mixins]);
            expect(coreNames.length).toBeGreaterThan(0);
            expect(mixins.length).toBeGreaterThan(0);
            expect(duplicates).toEqual([]);
        });

        // a module that assigns to QueryFilters itself bypasses the other checks
        it("... should assign no function to QueryFilters directly", () => {
            const assigned = mixins.flatMap((mixin) => assignedNames(mixin.file, "QueryFilters"));
            expect(assigned).toEqual([]);
        });

        it("... should put every module function on QueryFilters unchanged", () => {
            const missing = missingNames(QueryFilters, mixins);
            expect(missing).toEqual([]);
        });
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
