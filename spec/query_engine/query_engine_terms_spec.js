const QueryEngineTerms = require("../../src/query_engine/query_engine_terms");

const { createEngine, engineWith, queryEnv, queryResults, queryRows, syntaxTree } = require("../helpers/engine_helper");
const { lexiconTermCount, registerUri, resolveUri, retrieve } = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, iri, literal, NS, quad, unknownTerm, variable } = require("../helpers/term_helper");

// the callback methods as promises; their callbacks take no error argument
const copyDenormalizedBindingsPromise = (engine, bindingsList, out) =>
    new Promise((resolve) => {
        engine.copyDenormalizedBindings(bindingsList, out, resolve);
    });
const denormalizeBindingsPromise = (engine, bindings, env) =>
    new Promise((resolve) => {
        engine.denormalizeBindings(bindings, env, resolve);
    });
const denormalizeBindingsListPromise = (engine, bindingsList, env) =>
    new Promise((resolve) => {
        engine.denormalizeBindingsList(bindingsList, env, resolve);
    });
const isDatasetGraphPromise = (engine, graph, dataset) =>
    new Promise((resolve) => {
        engine.isDatasetGraph(graph, dataset, queryEnv(), resolve);
    });
const normalizeDatasetsPromise = (engine, datasets) =>
    new Promise((resolve) => {
        engine.normalizeDatasets(datasets, queryEnv(), resolve);
    });
const normalizeQuadPromise = (engine, input, shouldIndex) =>
    new Promise((resolve) => {
        engine.normalizeQuad(input, queryEnv(), shouldIndex, resolve);
    });
const normalizeTermPromise = (engine, term, env, shouldIndex) =>
    new Promise((resolve) => {
        engine.normalizeTerm(term, env, shouldIndex, resolve);
    });

describe("QueryEngineTerms", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineTerms);

        expect(names).toEqual({
            exported: [
                "copyDenormalizedBindings",
                "denormalizeBindings",
                "denormalizeBindingsList",
                "isDatasetGraph",
                "normalizeDatasets",
                "normalizeQuad",
                "normalizeTerm",
                "resolveTerms",
                "resultBindingsList",
                "templateTerms",
            ],
        });
    });

    describe("#copyDenormalizedBindings()", () => {
        it("... should give the terms of the solutions in new solutions", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const bindingsList = [{ unbound: null, term: literal("t"), stored: a }];

            const result = await copyDenormalizedBindingsPromise(engine, bindingsList, {});

            expect(result).toEqual([{ unbound: null, term: literal("t"), stored: iri(NS.ex + "a") }]);
            expect(bindingsList).toEqual([{ unbound: null, term: literal("t"), stored: a }]);
        });

        it("... should keep the term of an OID in the cache", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const out = {};

            await copyDenormalizedBindingsPromise(engine, [{ x: a }], out);

            expect(out).toEqual({ [a]: iri(NS.ex + "a") });
        });

        it("... should take the term of an OID from the cache", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const out = { [a]: literal("cached") };

            const result = await copyDenormalizedBindingsPromise(engine, [{ x: a }], out);

            expect(result).toEqual([{ x: literal("cached") }]);
        });
    });

    describe("#denormalizeBindings()", () => {
        it("... should replace the OIDs of the solution by their terms", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const bindings = { unbound: null, term: literal("t"), stored: a };

            const result = await denormalizeBindingsPromise(engine, bindings, queryEnv());

            expect(result).toBe(bindings);
            expect(result).toEqual({ unbound: null, term: literal("t"), stored: iri(NS.ex + "a") });
        });

        it("... should take the term of an OID from the cache of the environment", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const env = queryEnv();
            env.outCache[a] = literal("cached");

            const result = await denormalizeBindingsPromise(engine, { x: a }, env);

            expect(result).toEqual({ x: literal("cached") });
        });
    });

    describe("#denormalizeBindingsList()", () => {
        it("... should give the terms of the OIDs of each solution, in order", async () => {
            const engine = await createEngine();
            const a = await registerUri(engine.lexicon, NS.ex + "a");
            const b = await registerUri(engine.lexicon, NS.ex + "b");

            const result = await denormalizeBindingsListPromise(engine, [{ x: a }, { x: b }], queryEnv());

            expect(result).toEqual([{ x: iri(NS.ex + "a") }, { x: iri(NS.ex + "b") }]);
        });
    });

    describe("#isDatasetGraph()", () => {
        // the store holds the graphs :g1 and :g2
        const engineWithGraphs = () => engineWith("GRAPH :g1 { :a :p 1 } GRAPH :g2 { :a :p 2 }");

        // the dataset with its named graphs resolved to OIDs, as normalizeDatasets does
        const resolvedDataset = async (engine, dataset) => {
            const resolved = { ...dataset };
            if (resolved.named != null) {
                resolved.named = await Promise.all(
                    resolved.named.map(async (name) => ({ oid: await resolveUri(engine.lexicon, NS.ex + name) })),
                );
            }
            return resolved;
        };

        // graph: the graph asked for; dataset: the dataset (named: the local names of its named graphs;
        // registeredGraphs: the graphs of the store kept on it)
        describe("... should accept a graph of the dataset", () => {
            [
                { name: "for a graph of the store", graph: iri(NS.ex + "g1"), dataset: {} },
                { name: "for one of the named graphs", graph: iri(NS.ex + "g1"), dataset: { named: ["g1"] } },
                {
                    name: "for a graph of the store with the named graphs of a union",
                    graph: iri(NS.ex + "g1"),
                    dataset: { named: ["g2"], union: true },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWithGraphs();
                    const dataset = await resolvedDataset(engine, testCase.dataset);

                    const result = await isDatasetGraphPromise(engine, testCase.graph, dataset);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other graphs", () => {
            [
                {
                    name: "for a named graph the store doesn't hold",
                    graph: iri(NS.ex + "h"),
                    dataset: { named: ["h"] },
                },
                { name: "for a term of no known kind", graph: unknownTerm(), dataset: { registeredGraphs: [null] } },
                {
                    name: "for a graph of the store that isn't one of the named graphs",
                    graph: iri(NS.ex + "g1"),
                    dataset: { named: ["g2"] },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWithGraphs();
                    const dataset = await resolvedDataset(engine, testCase.dataset);

                    const result = await isDatasetGraphPromise(engine, testCase.graph, dataset);

                    expect(result).toBe(false);
                });
            });
        });

        // the callback is under test: its second argument
        it("... should call back with the OID of a graph of the dataset too", async () => {
            const engine = await engineWithGraphs();
            const g1 = await resolveUri(engine.lexicon, NS.ex + "g1");

            const args = await new Promise((resolve) => {
                engine.isDatasetGraph(iri(NS.ex + "g1"), {}, queryEnv(), (...result) => resolve(result));
            });

            expect(args).toEqual([true, g1]);
        });

        it("... should keep the graphs of the store on the dataset", async () => {
            const engine = await engineWithGraphs();
            const g1 = await resolveUri(engine.lexicon, NS.ex + "g1");
            const g2 = await resolveUri(engine.lexicon, NS.ex + "g2");
            const dataset = {};

            await isDatasetGraphPromise(engine, iri(NS.ex + "g1"), dataset);

            expect(dataset.registeredGraphs).toEqual(jasmine.arrayWithExactContents([g1, g2]));
        });

        it("... should take the graphs of the store kept on the dataset", async () => {
            const engine = await engineWithGraphs();
            const dataset = { registeredGraphs: [] };

            const result = await isDatasetGraphPromise(engine, iri(NS.ex + "g1"), dataset);

            expect(result).toBe(false);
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
            const graphOid = await registerUri(engine.lexicon, NS.ex + "g");
            const dataset = iri(NS.ex + "g");

            await normalizeDatasetsPromise(engine, [dataset]);

            expect(dataset.oid).toBe(graphOid);
        });

        it("... should give a graph the store doesn't hold the OID -1", async () => {
            const engine = await createEngine();
            const dataset = iri(NS.ex + "g");

            await normalizeDatasetsPromise(engine, [dataset]);

            expect(dataset.oid).toBe(-1);
        });

        it("... should leave a dataset term of no known kind without OID", async () => {
            const engine = await createEngine();
            const dataset = unknownTerm();

            await normalizeDatasetsPromise(engine, [dataset]);

            expect(dataset.oid).toBe(undefined);
        });

        describe("via a query", () => {
            it("... should match no graph for a named graph the store doesn't hold", async () => {
                const engine = await engineWith("GRAPH :g { :a :p 1 }");

                const rows = await queryRows(engine, "SELECT ?g FROM NAMED :h { GRAPH ?g { ?s ?p ?o } }", ["g"]);

                expect(rows).toEqual([]);
            });
        });
    });

    describe("#normalizeQuad()", () => {
        // the quad :s :p "o" in the graph
        const quadIn = (graph) => quad(iri(NS.ex + "s"), iri(NS.ex + "p"), literal("o"), graph);

        it("... should give the OIDs of the stored terms", async () => {
            const engine = await createEngine();

            const result = await normalizeQuadPromise(engine, quadIn(null), true);
            const subject = await retrieve(engine.lexicon, result.subject);
            const predicate = await retrieve(engine.lexicon, result.predicate);
            const object = await retrieve(engine.lexicon, result.object);

            expect({ subject, predicate, object }).toEqual({
                subject: iri(NS.ex + "s"),
                predicate: iri(NS.ex + "p"),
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
                    const input = quadIn(testCase.graph(engine));

                    const result = await normalizeQuadPromise(engine, input, true);

                    expect(result.graph).toBe(0);
                    // subject, predicate and object only
                    expect(engine.normalizeTerm).toHaveBeenCalledTimes(3);
                });
            });
        });

        it("... should give a named graph the OID of its IRI", async () => {
            const engine = await createEngine();
            const graphOid = await registerUri(engine.lexicon, NS.ex + "g");

            const result = await normalizeQuadPromise(engine, quadIn(iri(NS.ex + "g")), false);

            expect(result.graph).toBe(graphOid);
        });

        describe("... should give null when a term normalizes to nothing", () => {
            ["graph", "subject", "predicate", "object"].forEach((position) => {
                it("for the " + position, async () => {
                    const engine = await createEngine();
                    const input = quadIn(iri(NS.ex + "g"));
                    input[position] = unknownTerm();

                    const result = await normalizeQuadPromise(engine, input, true);

                    expect(result).toBe(null);
                });
            });
        });

        it("... should release the terms it registered before a term that normalizes to nothing", async () => {
            const engine = await createEngine();
            const before = await lexiconTermCount(engine.lexicon);
            const input = quad(iri(NS.ex + "s"), iri(NS.ex + "p"), unknownTerm(), iri(NS.ex + "g"));

            await normalizeQuadPromise(engine, input, true);

            const after = await lexiconTermCount(engine.lexicon);

            expect(after).toBe(before);
        });
    });

    describe("#normalizeTerm()", () => {
        it("... should resolve an IRI to the OID of the stored IRI", async () => {
            const engine = await engineWith(":a :p :b");

            const oid = await normalizeTermPromise(engine, iri(NS.ex + "a"), queryEnv(), false);
            const stored = await retrieve(engine.lexicon, oid);

            expect(stored).toEqual(iri(NS.ex + "a"));
        });

        it("... should give -1 for an IRI the store doesn't hold", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, iri(NS.ex + "a"), queryEnv(), false);

            expect(oid).toBe(-1);
        });

        it("... should register an IRI with shouldIndex", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, iri(NS.ex + "a"), queryEnv(), true);
            const stored = await retrieve(engine.lexicon, oid);

            expect(stored).toEqual(iri(NS.ex + "a"));
        });

        // data: the stored object, written as the term
        describe("... should resolve a literal to the OID of the stored literal", () => {
            [
                { name: "for a simple literal", data: ':s :p "a"', term: literal("a") },
                { name: "for a literal with a language", data: ':s :p "a"@en', term: literal("a", null, "en") },
                { name: "for a typed literal", data: ":s :p 1", term: literal("1", NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);

                    const oid = await normalizeTermPromise(engine, testCase.term, queryEnv(), false);
                    const stored = await retrieve(engine.lexicon, oid);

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
            const stored = await retrieve(engine.lexicon, oid);

            expect(stored).toEqual(literal("a", null, "en"));
        });

        it("... should give the OID a blank node of the store carries", async () => {
            const engine = await createEngine();
            const term = blank("_:b", 7);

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
            const stored = await retrieve(engine.lexicon, oid);

            expect(env.blanks["_:b"]).toBe(oid);
            expect(stored).toEqual(blank("_:" + oid));
        });

        it("... should give a variable its name", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, variable("x"), queryEnv(), false);

            expect(oid).toBe("x");
        });

        it("... should give null for a term of no known kind", async () => {
            const engine = await createEngine();

            const oid = await normalizeTermPromise(engine, unknownTerm(), queryEnv(), true);

            expect(oid).toBe(null);
        });

        describe("via a query", () => {
            it("... should match a blank node in a pattern like a variable, not the stored blank node", async () => {
                const engine = await engineWith(":a :p 1 . _:x :p 2");

                const rows = await queryRows(engine, "SELECT ?o { _:x :p ?o } ORDER BY ?o", ["o"]);

                expect(rows).toEqual(["o=1^^integer", "o=2^^integer"]);
            });
        });
    });

    describe("#resolveTerms()", () => {
        // term: the term in the syntax tree
        describe("... should resolve an IRI of the syntax tree and rebuild it without null fields", () => {
            [
                {
                    name: "for a prefixed name",
                    query: "PREFIX ex: <http://example/> SELECT ?o { ex:a ?p ?o }",
                    term: (tree) => tree.units[0].pattern.patterns[0].triplesContext[0].subject,
                },
                {
                    name: "for the empty prefix",
                    query: "PREFIX : <http://example/> SELECT ?o { :a ?p ?o }",
                    term: (tree) => tree.units[0].pattern.patterns[0].triplesContext[0].subject,
                },
                {
                    name: "for a relative IRI against BASE",
                    query: "BASE <http://example/> SELECT ?o { <a> ?p ?o }",
                    term: (tree) => tree.units[0].pattern.patterns[0].triplesContext[0].subject,
                },
                {
                    name: "for a step of a property path",
                    query: "PREFIX ex: <http://example/> SELECT ?o { ?s <http://example/q>/ex:a ?o }",
                    term: (tree) => tree.units[0].pattern.patterns[0].triplesContext[0].predicate.value[1],
                },
                {
                    name: "for a function IRI",
                    query: "PREFIX ex: <http://example/> SELECT (ex:a(?x) AS ?y) {}",
                    term: (tree) => tree.units[0].projection[0].expression.iriref,
                },
                {
                    name: "for a CONSTRUCT template",
                    query: "PREFIX ex: <http://example/> CONSTRUCT { ex:a ?p ?o } { ?s ?p ?o }",
                    term: (tree) => tree.units[0].template.triplesContext[0].subject,
                },
                {
                    name: "for an operation with the prologue of its own",
                    query: "INSERT DATA { <http://example/b> <http://example/p> 1 } ; PREFIX ex: <http://example/> INSERT DATA { ex:a ex:p 2 }",
                    term: (tree) => tree.units[1].quads[0].subject,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);
                    const term = testCase.term(tree);

                    expect(result).toBe(null);
                    expect(term).toEqual(iri(NS.ex + "a"));
                });
            });
        });

        it("... should resolve a prefix registered as a default", async () => {
            const engine = await createEngine();
            engine.registerDefaultNamespace("ex", NS.ex);
            const tree = syntaxTree("SELECT ?o { ex:a ?p ?o }");

            const result = engine.resolveTerms(tree);
            const term = tree.units[0].pattern.patterns[0].triplesContext[0].subject;

            expect(result).toBe(null);
            expect(term).toEqual(iri(NS.ex + "a"));
        });

        // the literal is the object of the first triple pattern
        describe("... should give a literal its datatype as an IRI string", () => {
            [
                {
                    name: "for a prefixed datatype",
                    query: 'PREFIX ex: <http://example/> SELECT ?s { ?s ?p "1"^^ex:t }',
                },
                {
                    name: "for a relative datatype against BASE",
                    query: 'BASE <http://example/> SELECT ?s { ?s ?p "1"^^<t> }',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);
                    const term = tree.units[0].pattern.patterns[0].triplesContext[0].object;

                    expect(result).toBe(null);
                    expect(term).toEqual(literal("1", NS.ex + "t"));
                });
            });
        });

        // the literal is the object of the first triple pattern
        describe("... should rebuild a literal without null fields", () => {
            [
                { name: "for a simple literal", query: 'SELECT ?s { ?s ?p "x" }', expected: literal("x") },
                {
                    name: "for a literal with a language tag",
                    query: 'SELECT ?s { ?s ?p "x"@de }',
                    expected: literal("x", null, "de"),
                },
                {
                    name: "for a boolean",
                    query: "SELECT ?s { ?s ?p true }",
                    expected: literal(true, NS.xsd + "boolean"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);
                    const term = tree.units[0].pattern.patterns[0].triplesContext[0].object;

                    expect(result).toBe(null);
                    expect(term).toEqual(testCase.expected);
                });
            });
        });

        // first, second: the two places of the IRI ex:a that the parser gives as one object
        describe("... should keep an IRI the parser shares as one object", () => {
            [
                {
                    name: "for the subject of an object list",
                    query: "PREFIX ex: <http://example/> SELECT ?s { ex:a ex:p 1 , 2 }",
                    first: (tree) => tree.units[0].pattern.patterns[0].triplesContext[0].subject,
                    second: (tree) => tree.units[0].pattern.patterns[0].triplesContext[1].subject,
                },
                {
                    name: "for the triples CONSTRUCT WHERE shares between template and pattern",
                    query: "PREFIX ex: <http://example/> CONSTRUCT WHERE { ex:a ex:p ?o }",
                    first: (tree) => tree.units[0].template.triplesContext[0].subject,
                    second: (tree) => tree.units[0].pattern.triplesContext[0].subject,
                },
                {
                    name: "for the left operand of IN",
                    query: "PREFIX ex: <http://example/> SELECT ?x { ?x ?p ?o FILTER(ex:a IN (?x, ?o)) }",
                    first: (tree) => tree.units[0].pattern.filters[0].value.operands[0].op1.iriref,
                    second: (tree) => tree.units[0].pattern.filters[0].value.operands[1].op1.iriref,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);
                    const first = testCase.first(tree);
                    const second = testCase.second(tree);

                    expect(result).toBe(null);
                    expect(first).toBe(second);
                    expect(first).toEqual(iri(NS.ex + "a"));
                });
            });
        });

        it("... should keep blank nodes and variables as the same objects", async () => {
            const engine = await createEngine();
            const tree = syntaxTree("SELECT ?o { _:b ?p ?o }");
            const triple = tree.units[0].pattern.patterns[0].triplesContext[0];
            const { subject, predicate } = triple;

            const result = engine.resolveTerms(tree);

            expect(result).toBe(null);
            expect(triple.subject).toBe(subject);
            expect(triple.predicate).toBe(predicate);
        });

        // message: that of the SyntaxError
        describe("... should give a SyntaxError for an undeclared prefix", () => {
            [
                {
                    name: "in a pattern",
                    query: "SELECT ?o { ex:a ?p ?o }",
                    message: 'Undeclared prefix "ex:"',
                },
                { name: "for the empty prefix", query: "SELECT ?o { :a ?p ?o }", message: 'Undeclared prefix ":"' },
                {
                    name: "in a datatype",
                    query: 'INSERT DATA { <http://example/a> <http://example/p> "1"^^ex:t }',
                    message: 'Undeclared prefix "ex:"',
                },
                {
                    name: "in an expression",
                    query: 'SELECT ("1"^^ex:t AS ?o) {}',
                    message: 'Undeclared prefix "ex:"',
                },
                {
                    name: "in an operation before the one that declares it",
                    query: "INSERT DATA { ex:a ex:p 1 } ; PREFIX ex: <http://example/> INSERT DATA { ex:a ex:p 2 }",
                    message: 'Undeclared prefix "ex:"',
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);

                    expect(result).toEqual(jasmine.any(SyntaxError));
                    expect(result && result.message).toBe(testCase.message);
                });
            });
        });

        // bad: a prefix registered as a default whose namespace makes its IRIs invalid; message: that of the Error
        describe("... should give an Error for an invalid IRI in INSERT DATA", () => {
            [
                {
                    name: "for the subject",
                    query: "INSERT DATA { bad:a <http://example/p> 1 }",
                    message: "Invalid IRI: http://example/{a",
                },
                {
                    name: "for the predicate",
                    query: "INSERT DATA { <http://example/a> bad:p 1 }",
                    message: "Invalid IRI: http://example/{p",
                },
                {
                    name: "for the object",
                    query: "INSERT DATA { <http://example/a> <http://example/p> bad:b }",
                    message: "Invalid IRI: http://example/{b",
                },
                {
                    name: "for the graph",
                    query: "INSERT DATA { GRAPH bad:g { <http://example/a> <http://example/p> 1 } }",
                    message: "Invalid IRI: http://example/{g",
                },
                {
                    name: "for the datatype of a literal",
                    query: 'INSERT DATA { <http://example/a> <http://example/p> "1"^^bad:t }',
                    message: "Invalid datatype IRI: http://example/{t",
                },
                {
                    name: "in an operation after a valid one",
                    query: "INSERT DATA { <http://example/a> <http://example/p> 1 } ; INSERT DATA { bad:a <http://example/p> 2 }",
                    message: "Invalid IRI: http://example/{a",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    engine.registerDefaultNamespace("bad", "http://example/{");
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);

                    expect(result).toEqual(jasmine.any(Error));
                    expect(result && result.message).toBe(testCase.message);
                });
            });
        });

        // terms: the terms the tree of INSERT DATA gets in place of those of its triple, as no parser gives them;
        // message: that of the Error
        describe("... should give an Error for a term of INSERT DATA that the parser doesn't give", () => {
            [
                {
                    name: "for a language tag with a space",
                    terms: { object: literal("x", null, "en us") },
                    message: "Invalid language tag: en us",
                },
                {
                    name: "for an empty language tag",
                    terms: { object: literal("x", null, "") },
                    message: "Invalid language tag: ",
                },
                {
                    name: "for a blank node as predicate",
                    terms: { predicate: blank("b0") },
                    message: "A predicate must be an IRI",
                },
                {
                    name: "for a literal as predicate",
                    terms: { predicate: literal("p") },
                    message: "A predicate must be an IRI",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree("INSERT DATA { <http://example/a> <http://example/p> <http://example/b> }");
                    Object.assign(tree.units[0].quads[0], testCase.terms);

                    const result = engine.resolveTerms(tree);

                    expect(result).toEqual(jasmine.any(Error));
                    expect(result && result.message).toBe(testCase.message);
                });
            });
        });

        // bad: as above; the IRIs it makes invalid are not checked outside INSERT DATA
        describe("... should not check the terms of other requests", () => {
            [
                { name: "for DELETE DATA", query: "DELETE DATA { bad:a <http://example/p> 1 }" },
                { name: "for CLEAR", query: "CLEAR GRAPH bad:g" },
                { name: "for LOAD", query: "LOAD bad:doc" },
                { name: "for a query", query: "SELECT * { bad:a ?p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    engine.registerDefaultNamespace("bad", "http://example/{");
                    const tree = syntaxTree(testCase.query);

                    const result = engine.resolveTerms(tree);

                    expect(result).toBe(null);
                });
            });
        });
    });

    describe("#resultBindingsList()", () => {
        it("... should drop the null fields of the terms, but keep a null value", () => {
            const bindingsList = [{ x: { token: "literal", value: "a", type: null, lang: null }, y: literal(null) }];

            const result = QueryEngineTerms.resultBindingsList(bindingsList);

            expect(result).toBe(bindingsList);
            expect(result).toEqual([{ x: literal("a"), y: literal(null) }]);
        });

        it("... should give an xsd:string literal as a simple literal", () => {
            const bindingsList = [{ x: literal("a", NS.xsd + "string") }];

            const result = QueryEngineTerms.resultBindingsList(bindingsList);

            expect(result).toEqual([{ x: literal("a") }]);
        });

        it("... should keep values that are no terms", () => {
            const bindingsList = [{ x: null, y: 3 }];

            const result = QueryEngineTerms.resultBindingsList(bindingsList);

            expect(result).toEqual([{ x: null, y: 3 }]);
        });

        describe("via a query", () => {
            // data: whether the store holds the same literal, whose OID the BIND value would get
            describe("... should give a computed xsd:string as a simple literal", () => {
                [
                    { name: "without the literal in the store", data: ":a :p 1" },
                    { name: "with the literal in the store", data: ':a :p "x"' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const results = await queryResults(engine, 'SELECT ?v { BIND("x"^^xsd:string AS ?v) }');

                        expect(results).toEqual([{ v: literal("x") }]);
                    });
                });
            });

            it("... should return blank nodes as blank node terms", async () => {
                const engine = await engineWith("_:a :p 1 . _:b :q 2");
                const query = "SELECT ?book WHERE { ?book ?p ?o }";

                const results = await queryResults(engine, query);
                const terms = results.map((result) => result.book);
                const blankTerm = blank(jasmine.any(String));

                expect(terms).toEqual([blankTerm, blankTerm]);
            });
        });
    });

    describe("#templateTerms()", () => {
        // the solution: ?s an IRI, ?b a blank node
        const binding = { s: iri(NS.ex + "a"), b: blank("_:7") };
        const neverNew = () => false;

        it("... should give a variable its value and keep the other terms, a missing one as null", () => {
            const newBlank = jasmine.createSpy("newBlank");
            const terms = [variable("s"), iri(NS.ex + "p"), literal("1"), undefined];

            const instance = QueryEngineTerms.templateTerms(terms, binding, new Map(), newBlank, neverNew);

            expect(instance).toEqual([iri(NS.ex + "a"), iri(NS.ex + "p"), literal("1"), null]);
            expect(newBlank).not.toHaveBeenCalled();
        });

        it("... should give null for an unbound variable, without new blank nodes", () => {
            const newBlank = jasmine.createSpy("newBlank");
            const terms = [blank("x"), iri(NS.ex + "p"), variable("unbound")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, new Map(), newBlank, neverNew);

            expect(instance).toBe(null);
            expect(newBlank).not.toHaveBeenCalled();
        });

        it("... should give a blank node label of the template one new node, kept in fresh", () => {
            const newBlank = jasmine.createSpy("newBlank").and.returnValue(blank("_:n"));
            const fresh = new Map();
            const terms = [blank("x"), iri(NS.ex + "p"), blank("x")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, fresh, newBlank, neverNew);

            expect(instance).toEqual([blank("_:n"), iri(NS.ex + "p"), blank("_:n")]);
            expect(newBlank).toHaveBeenCalledOnceWith();
            expect(fresh).toEqual(new Map([["tx", blank("_:n")]]));
        });

        it("... should take the node of a label from fresh", () => {
            const newBlank = jasmine.createSpy("newBlank");
            const fresh = new Map([["tx", blank("_:n")]]);
            const terms = [blank("x"), iri(NS.ex + "p"), literal("1")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, fresh, newBlank, neverNew);

            expect(instance).toEqual([blank("_:n"), iri(NS.ex + "p"), literal("1")]);
            expect(newBlank).not.toHaveBeenCalled();
        });

        it("... should keep a bound blank node that is not new", () => {
            const newBlank = jasmine.createSpy("newBlank");
            const terms = [variable("b"), iri(NS.ex + "p"), literal("1")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, new Map(), newBlank, neverNew);

            expect(instance).toEqual([blank("_:7"), iri(NS.ex + "p"), literal("1")]);
            expect(newBlank).not.toHaveBeenCalled();
        });

        it("... should give a new bound blank node one new node per label, apart from the template labels", () => {
            const newBlank = jasmine.createSpy("newBlank").and.returnValues(blank("_:n1"), blank("_:n2"));
            const isNew = jasmine.createSpy("isNew").and.returnValue(true);
            const fresh = new Map();
            const terms = [variable("b"), iri(NS.ex + "p"), blank("_:7")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, fresh, newBlank, isNew);

            expect(instance).toEqual([blank("_:n1"), iri(NS.ex + "p"), blank("_:n2")]);
            expect(isNew).toHaveBeenCalledOnceWith(blank("_:7"));
            expect(fresh).toEqual(
                new Map([
                    ["v_:7", blank("_:n1")],
                    ["t_:7", blank("_:n2")],
                ]),
            );
        });

        it("... should give null if newBlank gives no node", () => {
            const newBlank = jasmine.createSpy("newBlank").and.returnValue(null);
            const terms = [blank("x"), iri(NS.ex + "p"), literal("1")];

            const instance = QueryEngineTerms.templateTerms(terms, binding, new Map(), newBlank, neverNew);

            expect(instance).toBe(null);
        });
    });
});
