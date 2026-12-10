const QueryEngineTerms = require("../src/query_engine_terms");
const { createEngine, engineWith, queryEnv, queryRows } = require("./helpers/engine_helper");
const { blank, EX, iri, literal, unknownTerm, XSD } = require("./helpers/term_helper");

// the callback methods and the lexicon calls as promises; their callbacks take no error argument
const normalizeTermPromise = (engine, term, env, shouldIndex) =>
    new Promise((resolve) => {
        engine.normalizeTerm(term, env, shouldIndex, resolve);
    });
const normalizeDatasetsPromise = (engine, datasets) =>
    new Promise((resolve) => {
        engine.normalizeDatasets(datasets, queryEnv(), resolve);
    });
const isDatasetGraphPromise = (engine, graph, dataset) =>
    new Promise((resolve) => {
        engine.isDatasetGraph(graph, dataset, queryEnv(), resolve);
    });
const normalizeQuadPromise = (engine, quad, shouldIndex) =>
    new Promise((resolve) => {
        engine.normalizeQuad(quad, queryEnv(), shouldIndex, resolve);
    });
const denormalizeBindingsListPromise = (engine, bindingsList, env) =>
    new Promise((resolve) => {
        engine.denormalizeBindingsList(bindingsList, env, resolve);
    });
const copyDenormalizedBindingsPromise = (engine, bindingsList, out) =>
    new Promise((resolve) => {
        engine.copyDenormalizedBindings(bindingsList, out, resolve);
    });
const denormalizeBindingsPromise = (engine, bindings, env) =>
    new Promise((resolve) => {
        engine.denormalizeBindings(bindings, env, resolve);
    });
const registerUriPromise = (engine, uri) =>
    new Promise((resolve) => {
        engine.lexicon.registerUri(uri, resolve);
    });
const resolveUriPromise = (engine, uri) =>
    new Promise((resolve) => {
        engine.lexicon.resolveUri(uri, resolve);
    });
const retrievePromise = (engine, oid) =>
    new Promise((resolve) => {
        engine.lexicon.retrieve(oid, resolve);
    });

describe("QueryEngineTerms", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryEngineTerms).sort();

        expect(names).toEqual([
            "copyDenormalizedBindings",
            "denormalizeBindings",
            "denormalizeBindingsList",
            "isDatasetGraph",
            "normalizeDatasets",
            "normalizeQuad",
            "normalizeTerm",
            "resultBindingsList",
        ]);
    });

    describe("#normalizeTerm()", () => {
        // term: the term as the query gives it; env: changes to queryEnv()
        describe("... should resolve an IRI to the OID of the stored IRI", () => {
            [
                { name: "for a full IRI", term: iri(EX + "a"), env: {} },
                {
                    name: "for a prefixed name",
                    term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                    env: { namespaces: { ex: EX } },
                },
                { name: "for a relative IRI against the base", term: iri("a"), env: { base: EX } },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b");
                    const env = { ...queryEnv(), ...testCase.env };

                    const oid = await normalizeTermPromise(engine, testCase.term, env, false);
                    const stored = await retrievePromise(engine, oid);
                    expect(stored).toEqual(iri(EX + "a"));
                });
            });
        });

        it("... should give -1 for an IRI the store doesn't hold", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, iri(EX + "a"), queryEnv(), false);
            expect(oid).toBe(-1);
        });

        it("... should register an IRI with shouldIndex", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, iri(EX + "a"), queryEnv(), true);
            const stored = await retrievePromise(engine, oid);
            expect(stored).toEqual(iri(EX + "a"));
        });

        // data: the stored object, written as the term
        describe("... should resolve a literal to the OID of the stored literal", () => {
            [
                { name: "for a simple literal", data: ':s :p "a"', term: literal("a") },
                { name: "for a literal with a language", data: ':s :p "a"@en', term: literal("a", null, "en") },
                { name: "for a typed literal", data: ":s :p 1", term: literal("1", XSD + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const oid = await normalizeTermPromise(engine, testCase.term, queryEnv(), false);
                    const stored = await retrievePromise(engine, oid);
                    expect(stored).toEqual(testCase.term);
                });
            });
        });

        it("... should give -1 for a literal the store doesn't hold", async () => {
            const engine = await engineWith(':s :p "a"@en');

            const oid = await normalizeTermPromise(engine, literal("a"), queryEnv(), false);
            expect(oid).toBe(-1);
        });

        it("... should register a literal with shouldIndex", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, literal("a", null, "en"), queryEnv(), true);
            const stored = await retrievePromise(engine, oid);
            expect(stored).toEqual(literal("a", null, "en"));
        });

        it("... should give the OID a blank node of the store carries", async () => {
            const engine = await createEngine();
            const term = { token: "blank", value: "_:b", oid: 7 };

            const oid = await normalizeTermPromise(engine, term, queryEnv(), true);
            expect(oid).toBe(7);
        });

        it("... should give a blank node without shouldIndex a variable name of its own", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, blank("_:b"), queryEnv(), false);
            expect(oid).toBe("blank:_:b");
        });

        it("... should give a blank node with shouldIndex the OID its label has in the environment", async () => {
            const engine = await createEngine();
            const env = queryEnv();
            env.blanks["_:b"] = 42;

            const oid = await normalizeTermPromise(engine, blank("_:b"), env, true);
            expect(oid).toBe(42);
        });

        it("... should register a new blank node with shouldIndex and keep its OID for the label", async () => {
            const engine = await createEngine();
            const env = queryEnv();

            const oid = await normalizeTermPromise(engine, blank("_:b"), env, true);
            const stored = await retrievePromise(engine, oid);
            expect(env.blanks["_:b"]).toBe(oid);
            expect(stored).toEqual(blank("_:" + oid));
        });

        it("... should give a variable its name", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, { token: "var", value: "x" }, queryEnv(), false);
            expect(oid).toBe("x");
        });

        it("... should give null for a term of no known kind", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, unknownTerm(), queryEnv(), true);
            expect(oid).toBeNull();
        });

        describe("via a query", () => {
            it("... should match a blank node in a pattern like a variable, not the stored blank node", async () => {
                const engine = await engineWith(":a :p 1 . _:x :p 2");

                const rows = await queryRows(engine, "SELECT ?o { _:x :p ?o } ORDER BY ?o", ["o"]);
                expect(rows).toEqual(["o=1^^integer", "o=2^^integer"]);
            });
        });
    });

    describe("#normalizeDatasets()", () => {
        it("... should give the default graph its OID without normalizing it", async () => {
            const engine = await createEngine();
            spyOn(engine, "normalizeTerm").and.callThrough();
            const dataset = iri(engine.lexicon.defaultGraphUri);

            await normalizeDatasetsPromise(engine, [dataset]);
            expect(dataset.oid).toBe(engine.lexicon.defaultGraphOid);
            expect(engine.normalizeTerm).not.toHaveBeenCalled();
        });

        it("... should give a graph the OID of the stored IRI", async () => {
            const engine = await createEngine();
            const graphOid = await registerUriPromise(engine, EX + "g");
            const dataset = iri(EX + "g");

            await normalizeDatasetsPromise(engine, [dataset]);
            expect(dataset.oid).toBe(graphOid);
        });

        it("... should give a graph the store doesn't hold the OID -1", async () => {
            const engine = await createEngine();
            const dataset = iri(EX + "g");

            await normalizeDatasetsPromise(engine, [dataset]);
            expect(dataset.oid).toBe(-1);
        });

        it("... should leave a dataset term of no known kind without OID", async () => {
            const engine = await createEngine();
            const dataset = unknownTerm();

            await normalizeDatasetsPromise(engine, [dataset]);
            expect(dataset.oid).toBeUndefined();
        });

        describe("via a query", () => {
            it("... should match no graph for a named graph the store doesn't hold", async () => {
                const engine = await engineWith("GRAPH :g { :a :p 1 }");

                const rows = await queryRows(engine, "SELECT ?g FROM NAMED :h { GRAPH ?g { ?s ?p ?o } }", ["g"]);
                expect(rows).toEqual([]);
            });
        });
    });

    describe("#isDatasetGraph()", () => {
        // the store holds the graphs :g1 and :g2
        const engineWithGraphs = () => engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

        // graph: the graph asked for; dataset: the dataset (named: the local names of its named graphs, resolved as
        // normalizeDatasets does; registeredGraphs: the graphs of the store kept on it)
        describe("... should tell whether a graph is a graph of the dataset", () => {
            [
                {
                    name: "for a named graph the store doesn't hold",
                    graph: iri(EX + "h"),
                    dataset: { named: ["h"] },
                    result: false,
                },
                {
                    name: "for a term of no known kind",
                    graph: unknownTerm(),
                    dataset: { registeredGraphs: [null] },
                    result: false,
                },
                { name: "for a graph of the store", graph: iri(EX + "g1"), dataset: {}, result: true },
                {
                    name: "for one of the named graphs",
                    graph: iri(EX + "g1"),
                    dataset: { named: ["g1"] },
                    result: true,
                },
                {
                    name: "for a graph of the store that isn't one of the named graphs",
                    graph: iri(EX + "g1"),
                    dataset: { named: ["g2"] },
                    result: false,
                },
                {
                    name: "for a graph of the store with the named graphs of a union",
                    graph: iri(EX + "g1"),
                    dataset: { named: ["g2"], union: true },
                    result: true,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWithGraphs();
                    const dataset = { ...testCase.dataset };
                    if (dataset.named != null) {
                        dataset.named = await Promise.all(
                            dataset.named.map(async (name) => ({ oid: await resolveUriPromise(engine, EX + name) })),
                        );
                    }

                    const result = await isDatasetGraphPromise(engine, testCase.graph, dataset);
                    expect(result).toBe(testCase.result);
                });
            });
        });

        it("... should keep the graphs of the store on the dataset", async () => {
            const engine = await engineWithGraphs();
            const g1 = await resolveUriPromise(engine, EX + "g1");
            const g2 = await resolveUriPromise(engine, EX + "g2");
            const dataset = {};

            await isDatasetGraphPromise(engine, iri(EX + "g1"), dataset);
            expect(dataset.registeredGraphs).toEqual(jasmine.arrayWithExactContents([g1, g2]));
        });

        it("... should take the graphs of the store kept on the dataset", async () => {
            const engine = await engineWithGraphs();
            const dataset = { registeredGraphs: [] };

            const result = await isDatasetGraphPromise(engine, iri(EX + "g1"), dataset);
            expect(result).toBeFalse();
        });
    });

    describe("#normalizeQuad()", () => {
        // the quad :s :p "o" in the graph
        const quadIn = (graph) => ({
            subject: iri(EX + "s"),
            predicate: iri(EX + "p"),
            object: literal("o"),
            graph: graph,
        });

        it("... should give the OIDs of the stored terms", async () => {
            const engine = await createEngine();

            const result = await normalizeQuadPromise(engine, quadIn(null), true);
            const subject = await retrievePromise(engine, result.subject);
            const predicate = await retrievePromise(engine, result.predicate);
            const object = await retrievePromise(engine, result.object);
            expect({ subject, predicate, object }).toEqual({
                subject: iri(EX + "s"),
                predicate: iri(EX + "p"),
                object: literal("o"),
            });
        });

        describe("... should give the default graph the OID 0 without normalizing it", () => {
            [
                { name: "for no graph", graph: () => null },
                { name: "for the default graph IRI", graph: (engine) => iri(engine.lexicon.defaultGraphUri) },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    spyOn(engine, "normalizeTerm").and.callThrough();
                    const quad = quadIn(testCase.graph(engine));

                    const result = await normalizeQuadPromise(engine, quad, true);
                    expect(result.graph).toBe(0);
                    // subject, predicate and object only
                    expect(engine.normalizeTerm).toHaveBeenCalledTimes(3);
                });
            });
        });

        it("... should give a named graph the OID of its IRI", async () => {
            const engine = await createEngine();
            const graphOid = await registerUriPromise(engine, EX + "g");

            const result = await normalizeQuadPromise(engine, quadIn(iri(EX + "g")), false);
            expect(result.graph).toBe(graphOid);
        });

        describe("... should give null when a term normalizes to nothing", () => {
            ["graph", "subject", "predicate", "object"].forEach((position) => {
                it("for the " + position, async () => {
                    const engine = await createEngine();
                    const quad = quadIn(iri(EX + "g"));
                    quad[position] = unknownTerm();

                    const result = await normalizeQuadPromise(engine, quad, true);
                    expect(result).toBeNull();
                });
            });
        });
    });

    describe("#denormalizeBindingsList()", () => {
        it("... should give the terms of the OIDs of each solution, in order", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const b = await registerUriPromise(engine, EX + "b");

            const result = await denormalizeBindingsListPromise(engine, [{ x: a }, { x: b }], queryEnv());
            expect(result).toEqual([{ x: iri(EX + "a") }, { x: iri(EX + "b") }]);
        });
    });

    describe("#resultBindingsList()", () => {
        it("... should drop the null fields of the terms, but keep a null value", () => {
            const bindingsList = [
                { x: { token: "literal", value: "a", type: null, lang: null }, y: { token: "literal", value: null } },
            ];

            const result = QueryEngineTerms.resultBindingsList(bindingsList);
            expect(result).toBe(bindingsList);
            expect(result).toEqual([{ x: literal("a"), y: { token: "literal", value: null } }]);
        });

        it("... should keep values that are no terms", () => {
            const bindingsList = [{ x: null, y: 3 }];

            const result = QueryEngineTerms.resultBindingsList(bindingsList);
            expect(result).toEqual([{ x: null, y: 3 }]);
        });
    });

    describe("#copyDenormalizedBindings()", () => {
        it("... should give the terms of the solutions in new solutions", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const bindingsList = [{ unbound: null, term: literal("t"), stored: a }];

            const result = await copyDenormalizedBindingsPromise(engine, bindingsList, {});
            expect(result).toEqual([{ unbound: null, term: literal("t"), stored: iri(EX + "a") }]);
            expect(bindingsList).toEqual([{ unbound: null, term: literal("t"), stored: a }]);
        });

        it("... should keep the term of an OID in the cache", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const out = {};

            await copyDenormalizedBindingsPromise(engine, [{ x: a }], out);
            expect(out).toEqual({ [a]: iri(EX + "a") });
        });

        it("... should take the term of an OID from the cache", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const out = { [a]: literal("cached") };

            const result = await copyDenormalizedBindingsPromise(engine, [{ x: a }], out);
            expect(result).toEqual([{ x: literal("cached") }]);
        });
    });

    describe("#denormalizeBindings()", () => {
        it("... should replace the OIDs of the solution by their terms", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const bindings = { unbound: null, term: literal("t"), stored: a };

            const result = await denormalizeBindingsPromise(engine, bindings, queryEnv());
            expect(result).toBe(bindings);
            expect(result).toEqual({ unbound: null, term: literal("t"), stored: iri(EX + "a") });
        });

        it("... should take the term of an OID from the cache of the environment", async () => {
            const engine = await createEngine();
            const a = await registerUriPromise(engine, EX + "a");
            const env = queryEnv();
            env.outCache[a] = literal("cached");

            const result = await denormalizeBindingsPromise(engine, { x: a }, env);
            expect(result).toEqual({ x: literal("cached") });
        });
    });
});
