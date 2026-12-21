const QueryEngine = require("../../src/query_engine/query_engine").QueryEngine;

const {
    createEngine,
    engineWith,
    execute,
    queryEnv,
    queryRows,
    syntaxTree,
    termRows,
    withPrefixes,
} = require("../helpers/engine_helper");
const { mixinSetup } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, literal, NS, quad } = require("../helpers/term_helper");

// the mixin modules query_engine_*.js that query_engine.js copies onto its prototype, with their checks and the
// methods query_engine.js defines itself (core); query_engine_group_plan.js holds plain functions, not methods
const mixins = mixinSetup(QueryEngine.prototype, "QueryEngine.prototype", "query_engine.js", [
    "query_engine_group_plan.js",
]);

// a prologue as the parser gives it, with its BASE and PREFIX declarations
const prologue = (...declarations) => ({ token: "prologue", declarations: declarations });
const base = (value) => ({ token: "base", value: value });
const prefix = (name, local) => ({ token: "prefix", prefix: name, local: local });

// the callback method as a promise
const executeTreePromise = (engine, tree, defaultDataset, namedDataset) =>
    new Promise((resolve, reject) => {
        engine.executeTree(tree, settle(resolve, reject), defaultDataset, namedDataset);
    });

describe("QueryEngine", () => {
    it("... should provide its functions", () => {
        const mixinNames = new Set(mixins.modules.flatMap((mixin) => mixin.names));
        const names = Object.keys(QueryEngine.prototype)
            .filter((name) => !mixinNames.has(name))
            .sort();

        expect(names).toEqual([
            "execute",
            "executeTree",
            "parseQuery",
            "registerDefaultNamespace",
            "registerNsInEnvironment",
            "resolveNsInEnvironment",
            "setCustomFunctions",
        ]);
    });

    describe("mixin modules", () => {
        it("... should define each method name in one module only", () => {
            expect(mixins.core.length).toBeGreaterThan(0);
            expect(mixins.modules.length).toBeGreaterThan(0);
            expect(mixins.duplicates).toEqual([]);
        });

        it("... should assign no method to QueryEngine.prototype directly", () => {
            expect(mixins.assigned).toEqual([]);
        });

        it("... should put every module method on the prototype unchanged", () => {
            expect(mixins.missing).toEqual([]);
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

        it("... should let an exception of the callback propagate instead of calling the callback again", async () => {
            const engine = await createEngine();
            spyOn(engine.abstractQueryTree, "parseQueryString").and.returnValue(null);
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);

            const call = () => engine.execute("SELECT * {}", callback);

            expect(call).toThrow(thrown);
            expect(callback).toHaveBeenCalledTimes(1);
        });

        it("... should pass a syntax error to the callback, with its position in the text of the caller", async () => {
            const engine = await createEngine();

            const err = await rejection(execute(engine, 'SELECT * { ?s ?p "\\u00e9" ?? }'));

            expect(err && err.name).toBe("SyntaxError");
            expect(err && err.location && err.location.start).toEqual({ offset: 26, line: 1, column: 27 });
        });

        describe("via a query", () => {
            // \U0001F600: 😀, \U000000e9: é
            describe("... should decode \\U escapes", () => {
                [
                    {
                        name: "in a string",
                        update: 'INSERT DATA { <http://example/a> <http://example/p> "\\U0001F600" }',
                        row: "s=a o=😀",
                    },
                    {
                        name: "in an IRI",
                        update: "INSERT DATA { <http://example/\\U000000e9> <http://example/p> <http://example/o> }",
                        row: "s=é o=o",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();
                        await execute(engine, testCase.update);

                        const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "o"]);

                        expect(rows).toEqual([testCase.row]);
                    });
                });
            });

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

    describe("#executeTree()", () => {
        // the trees as the parser gives them, without a prologue
        const insertTree = () => ({
            token: "query",
            kind: "update",
            units: [
                {
                    token: "executableunit",
                    kind: "insertdata",
                    quads: [quad(iri(NS.ex + "a>b"), iri(NS.ex + "p"), literal("1"))],
                },
            ],
        });

        it("... should run an update, with a term that a query can't hold", async () => {
            const engine = await createEngine();

            const result = await executeTreePromise(engine, insertTree());

            const rows = await queryRows(engine, "SELECT * { ?s ?p ?o }", ["s", "p", "o"]);

            expect(result).toBe(true);
            expect(rows).toEqual(["s=a>b p=p o=1"]);
        });

        it("... should run a query on the given datasets", async () => {
            const engine = await engineWith(":a :p 1 . GRAPH :g { :a :p 2 }");
            const tree = syntaxTree("SELECT ?o { ?s ?p ?o }");

            const results = await executeTreePromise(engine, tree, [iri(NS.ex + "g")], []);
            const rows = termRows(results, ["o"]);

            expect(rows).toEqual(["o=2^^integer"]);
        });

        // update: how executeUpdate fails
        describe("... should cancel the graph modification of an update", () => {
            [
                {
                    name: "for an update that fails",
                    update: (tree, callback) => callback(new Error("update failed")),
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

                    const err = await rejection(executeTreePromise(engine, insertTree()));

                    expect(err && err.message).toBe(testCase.message);
                    expect(engine.callbacksBackend.cancelGraphModification).toHaveBeenCalledTimes(1);
                    expect(engine.callbacksBackend.endGraphModification).not.toHaveBeenCalled();
                });
            });
        });

        describe("... should reject a syntax tree it can't run", () => {
            [
                { name: "for no syntax tree", tree: null, message: "Error parsing query string" },
                {
                    name: "for a query of another kind",
                    tree: { token: "query", kind: "other" },
                    message: "Cannot execute query of kind other",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = await rejection(executeTreePromise(engine, testCase.tree));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });

        it("... should let an exception of the callback propagate instead of calling the callback again", async () => {
            const engine = await createEngine();
            const thrown = new Error("thrown by the callback");
            const callback = jasmine.createSpy("callback").and.throwError(thrown);

            const call = () => engine.executeTree(null, callback);

            expect(call).toThrow(thrown);
            expect(callback).toHaveBeenCalledTimes(1);
        });
    });

    describe("#parseQuery()", () => {
        // the error that parseQuery throws, or null
        const parseError = function (engine, query) {
            try {
                engine.parseQuery(query);
                return null;
            } catch (e) {
                return e;
            }
        };

        it("... should parse the query with its escapes decoded", async () => {
            const engine = await createEngine();

            const tree = engine.parseQuery('SELECT * { ?s ?p "\\u00e9\\U0001F600" }');

            expect(tree).toEqual(syntaxTree('SELECT * { ?s ?p "é😀" }'));
        });

        // the parser reads the query with its escapes decoded
        describe("... should give the position of a syntax error in the text of the caller", () => {
            [
                {
                    name: "for a query with \\u escapes",
                    query: 'SELECT * { ?s ?p "\\u00e9" ?? }',
                    start: { offset: 26, line: 1, column: 27 },
                },
                {
                    // \U0001F600 decodes to a surrogate pair: two code units
                    name: "for a query with \\U escapes",
                    query: 'SELECT * { ?s ?p "\\U0001F600" ?? }',
                    start: { offset: 30, line: 1, column: 31 },
                },
                {
                    name: "for a query without escapes",
                    query: 'SELECT * { ?s ?p "e" ?? }',
                    start: { offset: 21, line: 1, column: 22 },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = parseError(engine, testCase.query);

                    expect(err && err.name).toBe("SyntaxError");
                    expect(err && err.location && err.location.start).toEqual(testCase.start);
                });
            });
        });

        // the escape stays in the text, and the parser rejects the term that holds its backslash
        describe("... should reject an escape that is no character", () => {
            [
                {
                    name: "for a lone surrogate",
                    query: 'SELECT * { ?s ?p "\\u00e9" . ?s ?p "\\uD800" }',
                    start: { offset: 34, line: 1, column: 35 },
                },
                {
                    name: "for a code point above 10FFFF",
                    query: 'SELECT * { ?s ?p "\\u00e9" . ?s ?p <http://example/\\U00110000> }',
                    start: { offset: 34, line: 1, column: 35 },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const err = parseError(engine, testCase.query);

                    expect(err && err.name).toBe("SyntaxError");
                    expect(err && err.location && err.location.start).toEqual(testCase.start);
                });
            });
        });
    });

    describe("#registerDefaultNamespace()", () => {
        it("... should add the prefix to the default prefixes", async () => {
            const engine = await createEngine();

            engine.registerDefaultNamespace("ex", NS.ex);

            expect(engine.defaultPrefixes).toEqual({ ex: NS.ex });
        });

        describe("via a query", () => {
            it("... should resolve the prefix in a query that doesn't declare it", async () => {
                const engine = await engineWith(":a :p 1");
                engine.registerDefaultNamespace("ex", NS.ex);

                const rows = await queryRows(engine, "SELECT ?o { ex:a ex:p ?o }", ["o"]);

                expect(rows).toEqual(["o=1^^integer"]);
            });
        });
    });

    describe("#registerNsInEnvironment()", () => {
        // defaults: the prefixes registered with registerDefaultNamespace; env: the environment before the call;
        // expected: its namespaces and base after the call
        [
            {
                name: "... should start a new environment with the default prefixes",
                defaults: { ex: NS.ex },
                env: {},
                prologue: null,
                expected: { namespaces: { ex: NS.ex }, base: null },
            },
            {
                name: "... should keep the namespaces of an environment in place of the default prefixes",
                defaults: { ex: NS.ex },
                env: { namespaces: { q: "http://other/" } },
                prologue: null,
                expected: { namespaces: { q: "http://other/" }, base: null },
            },
            {
                name: "... should add the PREFIX declarations",
                defaults: {},
                env: { namespaces: { q: "http://other/" } },
                prologue: prologue(prefix("p", NS.ex + "p#")),
                expected: { namespaces: { q: "http://other/", p: NS.ex + "p#" }, base: null },
            },
            {
                name: "... should resolve a BASE against the BASE before it",
                defaults: {},
                env: { base: NS.ex },
                prologue: prologue(base("a/"), base("b/")),
                expected: { namespaces: {}, base: NS.ex + "a/b/" },
            },
            {
                name: "... should resolve a PREFIX against the BASE in effect at its declaration",
                defaults: {},
                env: { base: NS.ex },
                prologue: prologue(prefix("p", "x/"), base("http://other/"), prefix("q", "y/")),
                expected: { namespaces: { p: NS.ex + "x/", q: "http://other/y/" }, base: "http://other/" },
            },
            {
                name: "... should ignore a declaration of another kind",
                defaults: {},
                env: {},
                prologue: prologue({ token: "other", prefix: "p", local: NS.ex }),
                expected: { namespaces: {}, base: null },
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();
                Object.entries(testCase.defaults).forEach(([name, ns]) => {
                    engine.registerDefaultNamespace(name, ns);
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

            engine.registerNsInEnvironment(prologue(prefix("p", NS.ex)), env);

            expect(namespaces).toEqual({ q: "http://other/" });
            expect(env.namespaces).not.toBe(namespaces);
        });

        describe("via a query", () => {
            // the data of two specs, with three prefixes, two of them for the same IRI with and without "#"
            const prefixed = withPrefixes({
                ns: "http://example.org/ns#",
                x: "http://example.org/x/",
                z: "http://example.org/x/#",
            });
            const data = `
                x:x ns:p "d:x ns:p" .
                x:x x:p "x:x x:p" .
                z:x z:p "z:x z:p" .
            `;

            it("... should resolve an empty prefix against BASE", async () => {
                const engine = await prefixed.engineWith(data);

                const results = await execute(
                    engine,
                    "BASE <http://example.org/x/> PREFIX : <> SELECT * WHERE { :x ?p ?v }",
                );
                const rows = termRows(results, ["p", "v"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["p=http://example.org/ns#p v=d:x ns:p", "p=http://example.org/x/p v=x:x x:p"]);
            });

            it("... should expand prefixed names in INSERT DATA (PrefixInsertion)", async () => {
                const engine = await prefixed.engineWith(data);

                const results = await execute(engine, "SELECT * { ?s ?p ?o }");
                const rows = termRows(results, ["s", "p", "o"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual([
                    "s=http://example.org/x/#x p=http://example.org/x/#p o=z:x z:p",
                    "s=http://example.org/x/x p=http://example.org/ns#p o=d:x ns:p",
                    "s=http://example.org/x/x p=http://example.org/x/p o=x:x x:p",
                ]);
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
            { name: "... should give the IRI of a declared prefix", prefix: "ex", expected: NS.ex },
            { name: "... should give undefined for an undeclared prefix", prefix: "q", expected: undefined },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const engine = await createEngine();
                const env = queryEnv({ namespaces: { ex: NS.ex } });

                const resolved = engine.resolveNsInEnvironment(testCase.prefix, env);

                expect(resolved).toBe(testCase.expected);
            });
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
});
