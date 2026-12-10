const fs = require("node:fs");
const path = require("node:path");
const QueryEngine = require("../src/query_engine").QueryEngine;
const { createEngine, engineWith, execute, queryEnv, queryRows, termRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");
const { EX } = require("./helpers/term_helper");

// the mixin modules that query_engine.js copies onto its prototype; query_engine_aggregates.js holds plain functions,
// not methods
const srcDir = path.join(__dirname, "../src");
const mixins = fs
    .readdirSync(srcDir)
    .filter((file) => /^query_engine_\w+\.js$/.test(file) && file !== "query_engine_aggregates.js")
    .map((file) => ({ file: file, methods: require(path.join(srcDir, file)) }));

// a prologue as the parser gives it, with its BASE and PREFIX declarations
const prologue = (...declarations) => ({ token: "prologue", declarations: declarations });
const base = (value) => ({ token: "base", value: value });
const prefix = (name, local) => ({ token: "prefix", prefix: name, local: local });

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

    describe("#setCustomFunctions()", () => {
        it("... should replace the custom functions of the engine", async () => {
            const engine = await createEngine();
            const customFns = { twice: (queryEngine, args) => args[0] };

            engine.setCustomFunctions(customFns);

            expect(engine.customFns).toBe(customFns);
        });

        describe("via a query", () => {
            it("... should let a query call the functions", async () => {
                const engine = await engineWith(':a :p "x"');
                engine.setCustomFunctions({ same: (queryEngine, args) => args[0] });

                const rows = await queryRows(engine, "SELECT ?v { :a :p ?o BIND(custom:same(?o) AS ?v) }", ["v"]);
                expect(rows).toEqual(["v=x"]);
            });
        });
    });

    describe("#registerNsInEnvironment()", () => {
        // defaults: the prefixes registered with registerDefaultNamespace; env: the environment before the call;
        // expected: its namespaces and base after the call
        [
            {
                name: "... should start a new environment with the default prefixes",
                defaults: { ex: EX },
                env: {},
                prologue: null,
                expected: { namespaces: { ex: EX }, base: null },
            },
            {
                name: "... should keep the namespaces of an environment in place of the default prefixes",
                defaults: { ex: EX },
                env: { namespaces: { q: "http://other/" } },
                prologue: null,
                expected: { namespaces: { q: "http://other/" }, base: null },
            },
            {
                name: "... should add the PREFIX declarations",
                defaults: {},
                env: { namespaces: { q: "http://other/" } },
                prologue: prologue(prefix("p", EX + "p#")),
                expected: { namespaces: { q: "http://other/", p: EX + "p#" }, base: null },
            },
            {
                name: "... should resolve a BASE against the BASE before it",
                defaults: {},
                env: { base: EX },
                prologue: prologue(base("a/"), base("b/")),
                expected: { namespaces: {}, base: EX + "a/b/" },
            },
            {
                name: "... should resolve a PREFIX against the BASE in effect at its declaration",
                defaults: {},
                env: { base: EX },
                prologue: prologue(prefix("p", "x/"), base("http://other/"), prefix("q", "y/")),
                expected: { namespaces: { p: EX + "x/", q: "http://other/y/" }, base: "http://other/" },
            },
            {
                name: "... should ignore a declaration of another kind",
                defaults: {},
                env: {},
                prologue: prologue({ token: "other", prefix: "p", local: EX }),
                expected: { namespaces: {}, base: null },
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();
                Object.entries(testCase.defaults).forEach(([name, iri]) => {
                    engine.registerDefaultNamespace(name, iri);
                });
                const env = { ...testCase.env };

                engine.registerNsInEnvironment(testCase.prologue, env);

                expect({ namespaces: env.namespaces, base: env.base }).toEqual(testCase.expected);
            });
        });

        it("... should copy the namespaces of the environment instead of changing them", async () => {
            const engine = await createEngine();
            const namespaces = { q: "http://other/" };
            const env = { namespaces: namespaces };

            engine.registerNsInEnvironment(prologue(prefix("p", EX)), env);

            expect(namespaces).toEqual({ q: "http://other/" });
            expect(env.namespaces).not.toBe(namespaces);
        });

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
                const rows = termRows(results, ["p", "v"]);
                expect(rows).toEqual(
                    jasmine.arrayWithExactContents([
                        "p=http://example.org/ns#p v=d:x ns:p",
                        "p=http://example.org/x/p v=x:x x:p",
                    ]),
                );
            });

            it("... should expand prefixed names in INSERT DATA (PrefixInsertion)", async () => {
                const engine = await createEngine();
                await execute(
                    engine,
                    'PREFIX ns: <http://example.org/ns#>  PREFIX x:  <http://example.org/x/> PREFIX z:  <http://example.org/x/#> INSERT DATA { x:x ns:p  "d:x ns:p" . x:x x:p   "x:x x:p" . z:x z:p   "z:x z:p" . }',
                );

                const results = await execute(engine, "SELECT * { ?s ?p ?o }");
                const rows = termRows(results, ["s", "p", "o"]);
                expect(rows).toEqual(
                    jasmine.arrayWithExactContents([
                        "s=http://example.org/x/x p=http://example.org/ns#p o=d:x ns:p",
                        "s=http://example.org/x/x p=http://example.org/x/p o=x:x x:p",
                        "s=http://example.org/x/#x p=http://example.org/x/#p o=z:x z:p",
                    ]),
                );
            });

            // the helpers put their PREFIX declarations before the query, so BASE comes after them
            describe("... should accept BASE and PREFIX in any order (PrologueOrder)", () => {
                [
                    { name: "for a BASE alone", query: "BASE <http://example/> SELECT ?o { <a> :p ?o }" },
                    {
                        name: "for a PREFIX between two BASEs, resolving the IRIs after the last BASE against it",
                        query: "BASE <http://other/> PREFIX q: <http://example/> BASE <http://example/> SELECT ?o { <a> q:p ?o }",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1");

                        const rows = await queryRows(engine, testCase.query, ["o"]);
                        expect(rows).toEqual(["o=1^^integer"]);
                    });
                });
            });
        });
    });

    describe("#resolveNsInEnvironment()", () => {
        [
            { name: "... should give the IRI of a declared prefix", prefix: "ex", expected: EX },
            { name: "... should give undefined for an undeclared prefix", prefix: "q", expected: undefined },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();
                const env = { ...queryEnv(), namespaces: { ex: EX } };

                const resolved = engine.resolveNsInEnvironment(testCase.prefix, env);

                expect(resolved).toBe(testCase.expected);
            });
        });
    });

    describe("#registerDefaultNamespace()", () => {
        it("... should declare the prefix in every new environment", async () => {
            const engine = await createEngine();
            const env = {};

            engine.registerDefaultNamespace("ex", EX);
            engine.registerNsInEnvironment(null, env);

            expect(env.namespaces).toEqual({ ex: EX });
        });

        describe("via a query", () => {
            it("... should resolve the prefix in a query that doesn't declare it", async () => {
                const engine = await engineWith(":a :p 1");
                engine.registerDefaultNamespace("ex", EX);

                const rows = await queryRows(engine, "SELECT ?o { ex:a ex:p ?o }", ["o"]);
                expect(rows).toEqual(["o=1^^integer"]);
            });
        });
    });

    describe("#execute()", () => {
        it("... should run an update inside a graph modification", async () => {
            const engine = await createEngine();
            spyOn(engine.callbacksBackend, "startGraphModification").and.callThrough();
            spyOn(engine.callbacksBackend, "endGraphModification").and.callThrough();

            const result = await execute(engine, "INSERT DATA { <http://example/a> <http://example/p> 1 }");

            expect(result).toBe(true);
            expect(engine.callbacksBackend.startGraphModification).toHaveBeenCalledTimes(1);
            expect(engine.callbacksBackend.endGraphModification).toHaveBeenCalledTimes(1);
        });

        it("... should update the lexicon after an update when the lexicon can", async () => {
            const engine = await createEngine();
            engine.lexicon.updateAfterWrite = jasmine.createSpy("updateAfterWrite");

            await execute(engine, "INSERT DATA { <http://example/a> <http://example/p> 1 }");

            expect(engine.lexicon.updateAfterWrite).toHaveBeenCalledTimes(1);
        });

        // update: how executeUpdate fails
        describe("... should cancel the graph modification of an update", () => {
            [
                {
                    name: "for an update that fails",
                    update: (syntaxTree, callback) => callback(new Error("update failed")),
                    message: "update failed",
                },
                {
                    name: "for an update that throws",
                    update: () => {
                        throw new Error("update threw");
                    },
                    message: "update threw",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    spyOn(engine, "executeUpdate").and.callFake(testCase.update);
                    spyOn(engine.callbacksBackend, "cancelGraphModification").and.callThrough();
                    spyOn(engine.callbacksBackend, "endGraphModification").and.callThrough();

                    const err = await rejection(
                        execute(engine, "INSERT DATA { <http://example/a> <http://example/p> 1 }"),
                    );
                    expect(err && err.message).toBe(testCase.message);
                    expect(engine.callbacksBackend.cancelGraphModification).toHaveBeenCalledTimes(1);
                    expect(engine.callbacksBackend.endGraphModification).not.toHaveBeenCalled();
                });
            });
        });

        // syntaxTree: what the parser gives (the AQT never gives these)
        describe("... should reject a syntax tree it can't run", () => {
            [
                { name: "for none", syntaxTree: null, message: "Error parsing query string" },
                {
                    name: "for a query of another kind",
                    syntaxTree: { token: "query", kind: "other" },
                    message: "Cannot execute query of kind other",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    spyOn(engine.abstractQueryTree, "parseQueryString").and.returnValue(testCase.syntaxTree);

                    const err = await rejection(execute(engine, "SELECT * {}"));
                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });

        it("... should let an exception of the callback propagate instead of calling the callback again", async () => {
            const engine = await createEngine();
            spyOn(engine.abstractQueryTree, "parseQueryString").and.returnValue(null);
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);

            let caught = null;
            try {
                engine.execute("SELECT * {}", callback);
            } catch (e) {
                caught = e;
            }

            expect(caught).toBe(thrown);
            expect(callback).toHaveBeenCalledTimes(1);
        });

        // the parser reads the query with its \uXXXX escapes decoded
        describe("... should give the position of a syntax error in the text of the caller", () => {
            [
                {
                    name: "for a query with \\u escapes",
                    query: 'SELECT * { ?s ?p "\\u00e9" ?? }',
                    start: { offset: 26, line: 1, column: 27 },
                },
                {
                    name: "for a query without escapes",
                    query: 'SELECT * { ?s ?p "e" ?? }',
                    start: { offset: 21, line: 1, column: 22 },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = await rejection(execute(engine, testCase.query));
                    expect(err && err.location && err.location.start).toEqual(testCase.start);
                });
            });
        });

        describe("via a query", () => {
            it("... should match keywords in any case (MixedCaseKeywords)", async () => {
                const engine = await createEngine();
                await execute(engine, "prefix : <http://example/> insert data { :b :p 2 . :c :p 3 . :c :q 4 }");

                const results = await execute(
                    engine,
                    "Prefix : <http://example/> Select Distinct ?s (Count(?v) As ?n) Where { ?s :p ?v Optional { ?s :q ?w } Filter(?v > 1) } Group By ?s Having (Count(?v) > 0) Order By Desc(?s) Limit 5",
                );
                const rows = termRows(results, ["s", "n"]);
                expect(rows).toEqual(["s=c n=1^^integer", "s=b n=1^^integer"]);
            });

            describe("... should read double literals (DoubleLiterals)", () => {
                [
                    {
                        name: "for computing with them",
                        query: "SELECT ?s ?v (?v + 1e0 AS ?x) { ?s :p ?v } ORDER BY ?s",
                        variables: ["s", "v", "x"],
                        rows: ["s=a v=2e1^^double x=21^^double", "s=b v=1.0e0^^double x=2^^double"],
                    },
                    {
                        name: "for matching them",
                        query: "SELECT ?s { ?s :p 1.0e0 }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 2e1 . :b :p 1.0e0");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });
});
