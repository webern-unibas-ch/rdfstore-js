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
});
