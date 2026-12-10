const fs = require("node:fs");
const path = require("node:path");
const QueryEngine = require("../src/query_engine").QueryEngine;
const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");

// the mixin modules that query_engine.js copies onto its prototype; query_engine_aggregates.js holds plain functions,
// not methods
const srcDir = path.join(__dirname, "../src");
const mixins = fs
    .readdirSync(srcDir)
    .filter((file) => /^query_engine_\w+\.js$/.test(file) && file !== "query_engine_aggregates.js")
    .map((file) => ({ file: file, methods: require(path.join(srcDir, file)) }));

describe("QueryEngine", () => {
    it("... should provide its functions", () => {
        const mixinNames = new Set(mixins.flatMap((mixin) => Object.keys(mixin.methods)));
        const names = Object.keys(QueryEngine.prototype)
            .filter((name) => !mixinNames.has(name))
            .sort();

        expect(names).toEqual([
            "execute",
            "registerDefaultNamespace",
            "registerNsInEnvironment",
            "resolveNsInEnvironment",
            "setCustomFunctions",
        ]);
    });

    // Object.assign silently overwrites a name defined twice
    describe("mixin modules", () => {
        it("... should define each method name in one module only", () => {
            const owners = {};
            const duplicates = [];
            mixins.forEach((mixin) => {
                Object.keys(mixin.methods).forEach((name) => {
                    if (owners[name]) {
                        duplicates.push(name + " (" + owners[name] + ", " + mixin.file + ")");
                    }
                    owners[name] = mixin.file;
                });
            });

            expect(mixins.length).toBeGreaterThan(0);
            expect(duplicates).toEqual([]);
        });

        it("... should put every module method on the prototype unchanged", () => {
            const missing = [];
            mixins.forEach((mixin) => {
                Object.keys(mixin.methods).forEach((name) => {
                    if (QueryEngine.prototype[name] !== mixin.methods[name]) {
                        missing.push(name + " (" + mixin.file + ")");
                    }
                });
            });

            expect(missing).toEqual([]);
        });
    });

    describe("#registerNsInEnvironment()", () => {
        describe("via a query", () => {
            it("... should resolve an empty prefix against BASE", async () => {
                const engine = await createEngine();

                await execute(
                    engine,
                    'PREFIX ns: <http://example.org/ns#>  PREFIX x:  <http://example.org/x/> PREFIX z:  <http://example.org/x/#> INSERT DATA { x:x ns:p  "d:x ns:p" . x:x x:p   "x:x x:p" . z:x z:p   "z:x z:p" . }',
                );

                const results = await execute(
                    engine,
                    "BASE <http://example.org/x/> PREFIX : <> SELECT * WHERE { :x ?p ?v }",
                );
                expect(results.length).toBe(2);

                for (let i = 0; i < results.length; i++) {
                    const result = results[i];
                    if (result.p.value === "http://example.org/ns#p") {
                        expect(result.v.value).toBe("d:x ns:p");
                    } else if (result.p.value === "http://example.org/x/p") {
                        expect(result.v.value).toBe("x:x x:p");
                    } else {
                        fail("unexpected predicate " + result.p.value);
                    }
                }
            });

            it("... should expand prefixed names in INSERT DATA (PrefixInsertion)", async () => {
                const engine = await createEngine();

                await execute(
                    engine,
                    'PREFIX ns: <http://example.org/ns#>  PREFIX x:  <http://example.org/x/> PREFIX z:  <http://example.org/x/#> INSERT DATA { x:x ns:p  "d:x ns:p" . x:x x:p   "x:x x:p" . z:x z:p   "z:x z:p" . }',
                );

                const results = await execute(engine, "SELECT * { ?s ?p ?o }");
                expect(results.length).toBe(3);

                for (let i = 0; i < results.length; i++) {
                    if (results[i].s.value === "http://example.org/x/x") {
                        if (results[i].p.value === "http://example.org/ns#p") {
                            expect(results[i].o.value).toBe("d:x ns:p");
                        } else if (results[i].p.value === "http://example.org/x/p") {
                            expect(results[i].o.value).toBe("x:x x:p");
                        } else {
                            fail("unexpected solution");
                        }
                    } else if (results[i].s.value === "http://example.org/x/#x") {
                        expect(results[i].p.value).toBe("http://example.org/x/#p");
                        expect(results[i].o.value).toBe("z:x z:p");
                    } else {
                        fail("unexpected solution");
                    }
                }
            });

            it("... should accept BASE and PREFIX in any order (PrologueOrder)", async () => {
                // BASE and PREFIX in any order (checkQueries puts PREFIX declarations first); the IRIs after the last BASE resolve against it
                await checkQueries(":a :p 1", [
                    ["BASE <http://example/> SELECT ?o { <a> :p ?o }", ["o"], ["o=1^^integer"]],
                    [
                        "BASE <http://other/> PREFIX q: <http://example/> BASE <http://example/> SELECT ?o { <a> q:p ?o }",
                        ["o"],
                        ["o=1^^integer"],
                    ],
                ]);
            });
        });
    });

    describe("#execute()", () => {
        describe("via a query", () => {
            it("... should match keywords in any case (MixedCaseKeywords)", async () => {
                const engine = await createEngine();

                await execute(engine, "prefix : <http://example/> insert data { :b :p 2 . :c :p 3 . :c :q 4 }");

                const results = await execute(
                    engine,
                    "Prefix : <http://example/> Select Distinct ?s (Count(?v) As ?n) Where { ?s :p ?v Optional { ?s :q ?w } Filter(?v > 1) } Group By ?s Having (Count(?v) > 0) Order By Desc(?s) Limit 5",
                );
                expect(termRows(results, ["s", "n"])).toEqual(["s=c n=1^^integer", "s=b n=1^^integer"]);
            });

            it("... should read double literals and compute with them (DoubleLiterals)", async () => {
                const engine = await createEngine();

                await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p 2e1 . :b :p 1.0e0 }");

                let results = await execute(
                    engine,
                    "PREFIX : <http://example/> SELECT ?s ?v (?v + 1e0 AS ?x) { ?s :p ?v } ORDER BY ?s",
                );
                expect(termRows(results, ["s", "v", "x"])).toEqual([
                    "s=a v=2e1^^double x=21^^double",
                    "s=b v=1.0e0^^double x=2^^double",
                ]);

                results = await execute(engine, "PREFIX : <http://example/> SELECT ?s { ?s :p 1.0e0 }");
                expect(termRows(results, ["s"])).toEqual(["s=b"]);
            });
        });
    });
});
