const QueryEngine = require("../../src/query_engine").QueryEngine;
const QueryFilters = require("../../src/query_filters").QueryFilters;
const MixinHelper = require("./mixin_helper");

describe("MixinHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(MixinHelper).sort();

        expect(names).toEqual(["mixinChecks", "mixinSetup"]);
    });

    describe("#mixinChecks()", () => {
        // a mixin module: a file of src/ (whose source the check reads) with the functions given here
        const mixin = (file, functions) => ({ file: file, functions: functions, names: Object.keys(functions) });
        const values = mixin("query_filters_values.js", { ebv: QueryFilters.ebv });

        it("... should give the core names and empty lists for mixins that pass the checks", () => {
            const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_filters.js", [values]);

            expect(checks).toEqual({
                assigned: [],
                core: ["checkFilters", "preprocessExistentialFilters", "run", "collect", "runFilter", "runExpression"],
                duplicates: [],
                missing: [],
            });
        });

        describe("assigned", () => {
            it("... should name each function a module assigns to the owner itself", () => {
                const core = mixin("query_filters.js", {});

                const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_filters.js", [core]);

                expect(checks.assigned).toEqual([
                    "checkFilters (query_filters.js)",
                    "preprocessExistentialFilters (query_filters.js)",
                    "run (query_filters.js)",
                    "collect (query_filters.js)",
                    "runFilter (query_filters.js)",
                    "runExpression (query_filters.js)",
                ]);
            });
        });

        describe("core", () => {
            it("... should give the names the core file assigns to the owner, in source order", () => {
                const checks = MixinHelper.mixinChecks(
                    QueryEngine.prototype,
                    "QueryEngine.prototype",
                    "query_engine.js",
                    [],
                );

                expect(checks.core).toEqual([
                    "setCustomFunctions",
                    "registerNsInEnvironment",
                    "resolveNsInEnvironment",
                    "registerDefaultNamespace",
                    "execute",
                ]);
            });

            it("... should give no names for an owner the core file doesn't assign to", () => {
                const checks = MixinHelper.mixinChecks(QueryFilters, "QueryFilters", "query_engine.js", []);

                expect(checks.core).toEqual([]);
            });
        });

        describe("duplicates", () => {
            // mixins: the modules in the order they are checked, after query_filters.js; duplicates: the expected result
            [
                {
                    name: "... should give no duplicates for names defined once",
                    mixins: [
                        mixin("query_filters_aggregates.js", { a: () => "a", b: () => "b" }),
                        mixin("query_filters_builtins.js", { c: () => "c" }),
                    ],
                    duplicates: [],
                },
                {
                    name: "... should name a duplicate with the files that define it",
                    mixins: [
                        mixin("query_filters_aggregates.js", { a: () => "a", b: () => "b" }),
                        mixin("query_filters_builtins.js", { b: () => "b" }),
                    ],
                    duplicates: ["b (query_filters_aggregates.js, query_filters_builtins.js)"],
                },
                {
                    name: "... should name a name defined in three modules once per later module",
                    mixins: [
                        mixin("query_filters_aggregates.js", { a: () => "a" }),
                        mixin("query_filters_builtins.js", { a: () => "a" }),
                        mixin("query_filters_functions.js", { a: () => "a" }),
                    ],
                    duplicates: [
                        "a (query_filters_aggregates.js, query_filters_builtins.js)",
                        "a (query_filters_builtins.js, query_filters_functions.js)",
                    ],
                },
                {
                    name: "... should name a module function that the core file defines too",
                    mixins: [mixin("query_filters_values.js", { run: QueryFilters.run })],
                    duplicates: ["run (query_filters.js, query_filters_values.js)"],
                },
                {
                    name: "... should give no duplicates for no modules",
                    mixins: [],
                    duplicates: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const checks = MixinHelper.mixinChecks(
                        QueryFilters,
                        "QueryFilters",
                        "query_filters.js",
                        testCase.mixins,
                    );

                    expect(checks.duplicates).toEqual(testCase.duplicates);
                });
            });
        });

        describe("missing", () => {
            // target: the object the module ebv of query_filters_values.js is copied onto; missing: the expected result
            [
                {
                    name: "... should give no missing functions for a target that holds the module's functions",
                    target: { ebv: QueryFilters.ebv, other: () => "other" },
                    missing: [],
                },
                {
                    name: "... should name a module function that the target replaces",
                    target: { ebv: () => "ebv" },
                    missing: ["ebv (query_filters_values.js)"],
                },
                {
                    name: "... should name a module function that the target lacks",
                    target: {},
                    missing: ["ebv (query_filters_values.js)"],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const checks = MixinHelper.mixinChecks(testCase.target, "QueryFilters", "query_filters.js", [
                        values,
                    ]);

                    expect(checks.missing).toEqual(testCase.missing);
                });
            });
        });
    });

    describe("#mixinSetup()", () => {
        const setup = MixinHelper.mixinSetup(QueryFilters, "QueryFilters", "query_filters.js", [
            "query_filters_base.js",
        ]);

        it("... should give the modules with the core file's prefix but the excluded ones, with their exports and names", () => {
            const files = setup.modules.map((mixin) => mixin.file);
            const values = setup.modules.find((mixin) => mixin.file === "query_filters_values.js");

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

        it("... should give the checks of the modules, empty for those of QueryFilters", () => {
            expect(setup.assigned).toEqual([]);
            expect(setup.duplicates).toEqual([]);
            expect(setup.missing).toEqual([]);
        });
    });
});
