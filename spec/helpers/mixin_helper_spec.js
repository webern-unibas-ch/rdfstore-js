const QueryFilters = require("../../src/query_filters").QueryFilters;
const MixinHelper = require("./mixin_helper");

describe("MixinHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(MixinHelper).sort();

        expect(names).toEqual(["assignedNames", "duplicateNames", "missingNames", "mixinChecks", "mixinModules"]);
    });

    describe("#assignedNames()", () => {
        it("... should give the names the file assigns to the owner, in source order", () => {
            const names = MixinHelper.assignedNames("query_engine.js", "QueryEngine.prototype");

            expect(names).toEqual([
                "setCustomFunctions",
                "registerNsInEnvironment",
                "resolveNsInEnvironment",
                "registerDefaultNamespace",
                "execute",
            ]);
        });

        it("... should give no names for an owner the file doesn't assign to", () => {
            const names = MixinHelper.assignedNames("query_engine.js", "QueryFilters");

            expect(names).toEqual([]);
        });
    });

    describe("#duplicateNames()", () => {
        // modules: the { file, names } in the order they are checked; duplicates: the expected result
        [
            {
                name: "... should give no duplicates for names defined once",
                modules: [
                    { file: "one.js", names: ["a", "b"] },
                    { file: "two.js", names: ["c"] },
                ],
                duplicates: [],
            },
            {
                name: "... should name a duplicate with the files that define it",
                modules: [
                    { file: "one.js", names: ["a", "b"] },
                    { file: "two.js", names: ["b"] },
                ],
                duplicates: ["b (one.js, two.js)"],
            },
            {
                name: "... should name a name defined in three files once per later file",
                modules: [
                    { file: "one.js", names: ["a"] },
                    { file: "two.js", names: ["a"] },
                    { file: "three.js", names: ["a"] },
                ],
                duplicates: ["a (one.js, two.js)", "a (two.js, three.js)"],
            },
            {
                name: "... should give no duplicates for no modules",
                modules: [],
                duplicates: [],
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const duplicates = MixinHelper.duplicateNames(testCase.modules);

                expect(duplicates).toEqual(testCase.duplicates);
            });
        });
    });

    describe("#missingNames()", () => {
        const own = () => "own";
        const mixin = { file: "m.js", functions: { own: own }, names: ["own"] };

        // target: the object the mixin is copied onto; missing: the expected result
        [
            {
                name: "... should give no names for a target that holds the mixin's functions",
                target: { own: own, other: () => "other" },
                missing: [],
            },
            {
                name: "... should name a function that the target replaces",
                target: { own: () => "own" },
                missing: ["own (m.js)"],
            },
            {
                name: "... should name a function that the target lacks",
                target: {},
                missing: ["own (m.js)"],
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const missing = MixinHelper.missingNames(testCase.target, [mixin]);

                expect(missing).toEqual(testCase.missing);
            });
        });
    });

    describe("#mixinChecks()", () => {
        // a mixin module with one function of query_filters_values.js
        const values = { file: "query_filters_values.js", functions: { ebv: QueryFilters.ebv }, names: ["ebv"] };

        it("... should give empty results for mixins that pass the checks", () => {
            const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_filters.js", [values]);

            expect(checks).toEqual({ assigned: [], duplicates: [], missing: [] });
        });

        it("... should name each function a module assigns to the owner itself", () => {
            const core = { file: "query_filters.js", functions: {}, names: [] };

            const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_filters_base.js", [core]);

            expect(checks.assigned).toEqual([
                "checkFilters (query_filters.js)",
                "preprocessExistentialFilters (query_filters.js)",
                "run (query_filters.js)",
                "collect (query_filters.js)",
                "runFilter (query_filters.js)",
                "runExpression (query_filters.js)",
            ]);
        });

        it("... should name a module function that the core file defines too", () => {
            const run = { file: "query_filters_values.js", functions: { run: QueryFilters.run }, names: ["run"] };

            const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_filters.js", [run]);

            expect(checks.duplicates).toEqual(["run (query_filters.js, query_filters_values.js)"]);
        });

        it("... should name a module function that the target doesn't hold", () => {
            const checks = MixinHelper.mixinChecks({}, "QueryFilters", "query_filters.js", [values]);

            expect(checks.missing).toEqual(["ebv (query_filters_values.js)"]);
        });
    });

    describe("#mixinModules()", () => {
        it("... should give the modules with the prefix but the excluded ones, with their exports and names", () => {
            const modules = MixinHelper.mixinModules("query_filters_", ["query_filters_base.js"]);

            const files = modules.map((mixin) => mixin.file);
            const values = modules.find((mixin) => mixin.file === "query_filters_values.js");

            expect(files).toEqual([
                "query_filters_aggregates.js",
                "query_filters_builtins.js",
                "query_filters_functions.js",
                "query_filters_operators.js",
                "query_filters_values.js",
            ]);
            expect(values.functions.ebv).toBe(QueryFilters.ebv);
            expect(values.names).toContain("ebv");
        });
    });
});
