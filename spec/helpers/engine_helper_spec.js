const { QueryEngine } = require("../../src/query_engine/query_engine");
const RDFModel = require("../../src/rdf/rdf_model");
const { Lexicon } = require("../../src/storage/lexicon");

const EngineHelper = require("./engine_helper");
const { registerUri, resolveUri } = require("./lexicon_helper");
const { rejection } = require("./promises_helper");
const { blank, iri, literal, NS, variable, variableExpression } = require("./term_helper");

describe("EngineHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(EngineHelper).sort();

        expect(names).toEqual([
            "createEngine",
            "engineWith",
            "executableUnit",
            "execute",
            "expression",
            "patternInput",
            "queryEnv",
            "queryResults",
            "queryRows",
            "selectUnit",
            "solutionRows",
            "syntaxTree",
            "termRows",
            "tripleRows",
            "withPrefixes",
        ]);
    });

    describe("#createEngine()", () => {
        it("... should resolve with an in-memory engine whose B-trees have the order 2", async () => {
            const engine = await EngineHelper.createEngine();

            expect(engine).toEqual(jasmine.any(QueryEngine));
            expect(engine.lexicon).toEqual(jasmine.any(Lexicon));
            expect(engine.backend.treeOrder).toBe(2);
            expect(engine.unionDefaultGraph).toBe(false);
        });

        it("... should give the B-trees the order of the options", async () => {
            const engine = await EngineHelper.createEngine({ treeOrder: 15 });

            expect(engine.backend.treeOrder).toBe(15);
        });

        it("... should give the engine a union default graph with the option", async () => {
            const engine = await EngineHelper.createEngine({ unionDefaultGraph: true });

            expect(engine.unionDefaultGraph).toBe(true);
        });
    });

    describe("#engineWith()", () => {
        it("... should resolve with an engine holding the data, with ':' and 'xsd:' declared", async () => {
            const engine = await EngineHelper.engineWith(':s :p "1"^^xsd:integer');

            const results = await EngineHelper.execute(
                engine,
                "SELECT ?o { <http://example/s> <http://example/p> ?o }",
            );

            expect(results).toEqual([{ o: literal("1", NS.xsd + "integer") }]);
        });

        it("... should create the engine with the options", async () => {
            const engine = await EngineHelper.engineWith(":s :p :o", { treeOrder: 15 });

            expect(engine.backend.treeOrder).toBe(15);
        });
    });

    describe("#executableUnit()", () => {
        it("... should give the first unit after parseExecutableUnit, with its pattern as algebra", () => {
            const unit = EngineHelper.executableUnit("SELECT ?x { ?x ?p ?o }");

            expect(unit.kind).toBe("select");
            expect(unit.dataset).toEqual({ named: [], implicit: [] });
            expect(unit.pattern).toEqual({
                kind: "BGP",
                value: [{ subject: variable("x"), predicate: variable("p"), object: variable("o") }],
            });
        });
    });

    describe("#execute()", () => {
        it("... should resolve with the result of the query", async () => {
            const engine = await EngineHelper.engineWith(":s :p :o");

            const results = await EngineHelper.execute(
                engine,
                "SELECT ?o { <http://example/s> <http://example/p> ?o }",
            );

            expect(results).toEqual([{ o: iri(NS.ex + "o") }]);
        });

        it("... should run the query unchanged, without the prefixes of the other helpers", async () => {
            const engine = await EngineHelper.engineWith(":s :p :o");

            // without the helpers' PREFIX : the query has an undeclared prefix
            const err = await rejection(EngineHelper.execute(engine, "SELECT ?o { :s :p ?o }"));

            expect(err && err.message).toBe('Undeclared prefix ":"');
        });

        it("... should pass on the error of the query", async () => {
            const engine = await EngineHelper.createEngine();

            const err = await rejection(EngineHelper.execute(engine, "SELECT {"));

            expect(err).toEqual(jasmine.any(Error));
        });

        it("... should pass query and datasets on to engine.execute", async () => {
            const engine = {
                execute: jasmine.createSpy("execute").and.callFake((query, callback) => {
                    callback(null, "result");
                }),
            };
            const defaultDataset = [iri(NS.ex + "d")];
            const namedDataset = [iri(NS.ex + "n")];

            const result = await EngineHelper.execute(engine, "ASK {}", defaultDataset, namedDataset);

            expect(result).toBe("result");
            expect(engine.execute).toHaveBeenCalledOnceWith(
                "ASK {}",
                jasmine.any(Function),
                defaultDataset,
                namedDataset,
            );
        });
    });

    describe("#expression()", () => {
        it("... should give the expression of the projection as the parser gives it", () => {
            const result = EngineHelper.expression("STR(?x)");

            expect(result).toEqual({
                token: "expression",
                expressionType: "builtincall",
                builtincall: "str",
                args: [variableExpression("x")],
            });
        });
    });

    describe("#patternInput()", () => {
        it("... should give the dataset of the store without FROM, with the OIDs of its graphs", async () => {
            const engine = await EngineHelper.engineWith(":s :p :o . GRAPH :g { :s :p :o }");
            const graph = await resolveUri(engine.lexicon, NS.ex + "g");

            const input = await EngineHelper.patternInput(engine, "SELECT ?x { ?x ?p ?o }");

            expect(input.dataset.named).toEqual([jasmine.objectContaining({ value: NS.ex + "g", oid: graph })]);
            expect(input.dataset.implicit).toEqual([
                jasmine.objectContaining({ value: engine.lexicon.defaultGraphUri, oid: 0 }),
            ]);
            expect(input.pattern.kind).toBe("BGP");
            expect(input.env).toEqual(EngineHelper.queryEnv());
        });

        it("... should give the graphs of FROM with their OIDs and no default graph", async () => {
            const engine = await EngineHelper.engineWith("GRAPH :g { :s :p :o }");
            const graph = await resolveUri(engine.lexicon, NS.ex + "g");

            const input = await EngineHelper.patternInput(engine, "SELECT ?x FROM <http://example/g> { ?x ?p ?o }");

            expect(input.dataset.named).toEqual([]);
            expect(input.dataset.implicit).toEqual([jasmine.objectContaining({ value: NS.ex + "g", oid: graph })]);
        });
    });

    describe("#queryEnv()", () => {
        it("... should give an environment without prefixes and base", () => {
            const env = EngineHelper.queryEnv();

            expect(env).toEqual({ outCache: {}, blanks: {}, namespaces: {}, base: null });
        });

        it("... should replace the keys of the overrides and keep the others", () => {
            const env = EngineHelper.queryEnv({ namespaces: { ex: NS.ex }, base: NS.ex });

            expect(env).toEqual({ outCache: {}, blanks: {}, namespaces: { ex: NS.ex }, base: NS.ex });
        });

        it("... should give new objects on each call", () => {
            const first = EngineHelper.queryEnv();

            const second = EngineHelper.queryEnv();

            expect(second.outCache).not.toBe(first.outCache);
            expect(second.blanks).not.toBe(first.blanks);
            expect(second.namespaces).not.toBe(first.namespaces);
        });
    });

    describe("#queryResults()", () => {
        it("... should resolve with the raw results of the query, with ':' and 'xsd:' declared", async () => {
            const engine = await EngineHelper.engineWith(':s :p "1"^^xsd:integer');

            const results = await EngineHelper.queryResults(engine, 'SELECT ?s { ?s :p "1"^^xsd:integer }');

            expect(results).toEqual([{ s: iri(NS.ex + "s") }]);
        });
    });

    describe("#queryRows()", () => {
        it("... should resolve with the termRows of the results, with ':' and 'xsd:' declared", async () => {
            const engine = await EngineHelper.engineWith(':s :p "1"^^xsd:integer');

            const rows = await EngineHelper.queryRows(
                engine,
                'SELECT ?s ?o { ?s :p ?o FILTER(?o = "1"^^xsd:integer) }',
                ["s", "o"],
            );

            expect(rows).toEqual(["s=s o=1^^integer"]);
        });
    });

    describe("#selectUnit()", () => {
        it("... should give the first unit of the parsed query", () => {
            const unit = EngineHelper.selectUnit("SELECT ?x { ?x ?p ?o }");

            expect(unit.kind).toBe("select");
            expect(unit.projection).toEqual([{ token: "variable", kind: "var", value: variable("x") }]);
            expect(unit.pattern.token).toBe("groupgraphpattern");
        });
    });

    describe("#solutionRows()", () => {
        it("... should give the rows of solutions with OIDs, terms and unbound variables", async () => {
            const engine = await EngineHelper.createEngine();
            const o = await registerUri(engine.lexicon, NS.ex + "o");
            const solutions = [{ x: o, y: literal("a"), z: null }];

            const rows = await EngineHelper.solutionRows(engine, solutions, ["x", "y", "z"]);

            expect(rows).toEqual(["x=o y=a z=-"]);
        });
    });

    describe("#syntaxTree()", () => {
        it("... should give the units and the prologue of a query", () => {
            const tree = EngineHelper.syntaxTree("PREFIX ex: <http://example/> SELECT ?x { ?x ex:p ?o }");
            const kinds = tree.units.map((unit) => unit.kind);

            expect(kinds).toEqual(["select"]);
            expect(tree.prologue.declarations).toEqual([{ token: "prefix", prefix: "ex", local: NS.ex }]);
        });

        it("... should give the prologue of each operation of an update", () => {
            const tree = EngineHelper.syntaxTree(
                "PREFIX : <http://example/> INSERT DATA { :a :b :c } ; DELETE DATA { <http://example/a> <http://example/b> <http://example/c> }",
            );
            const kinds = tree.units.map((unit) => unit.kind);
            const declarations = tree.prologues.map((prologue) => prologue.declarations);

            expect(kinds).toEqual(["insertdata", "deletedata"]);
            expect(declarations).toEqual([[{ token: "prefix", prefix: "", local: NS.ex }], []]);
        });
    });

    describe("#termRows()", () => {
        // results: the results of a query; vars: the variables of the rows; rows: the expected rows
        [
            {
                name: "... should give '-' for an unbound variable",
                results: [{ x: null }],
                vars: ["x", "y"],
                rows: ["x=- y=-"],
            },
            {
                name: "... should give '_:' for a blank node",
                results: [{ x: blank("b0") }],
                vars: ["x"],
                rows: ["x=_:"],
            },
            {
                name: "... should remove http://example/ from an IRI",
                results: [{ x: iri(NS.ex + "a") }],
                vars: ["x"],
                rows: ["x=a"],
            },
            {
                name: "... should keep an IRI outside http://example/",
                results: [{ x: iri(NS.foaf + "name") }],
                vars: ["x"],
                rows: ["x=" + NS.foaf + "name"],
            },
            {
                name: "... should give a plain literal and one with a language tag without type",
                results: [{ x: literal("a"), y: literal("b", null, "en") }],
                vars: ["x", "y"],
                rows: ["x=a y=b"],
            },
            {
                name: "... should remove http://example/ from a literal too",
                results: [{ x: literal(NS.ex + "a") }],
                vars: ["x"],
                rows: ["x=a"],
            },
            {
                name: "... should cut the type of a typed literal after its last '#'",
                results: [{ x: literal("1", NS.xsd + "integer") }],
                vars: ["x"],
                rows: ["x=1^^integer"],
            },
            {
                name: "... should give a number value as its string",
                results: [{ x: literal(2.5, NS.xsd + "decimal") }],
                vars: ["x"],
                rows: ["x=2.5^^decimal"],
            },
            {
                name: "... should give one row per result, in result order",
                results: [{ x: literal("b") }, { x: literal("a") }],
                vars: ["x"],
                rows: ["x=b", "x=a"],
            },
            {
                name: "... should give no rows for no results",
                results: [],
                vars: ["x"],
                rows: [],
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const rows = EngineHelper.termRows(testCase.results, testCase.vars);

                expect(rows).toEqual(testCase.rows);
            });
        });
    });

    describe("#tripleRows()", () => {
        // triples: the triples of the graph, as [subject, predicate, object]; rows: the expected rows
        [
            {
                name: "... should give the terms in N-Triples, without http://example/",
                triples: [
                    [
                        new RDFModel.NamedNode(NS.ex + "a"),
                        new RDFModel.NamedNode(NS.foaf + "name"),
                        new RDFModel.Literal("A", "en"),
                    ],
                ],
                rows: ["<a> <" + NS.foaf + 'name> "A"@en'],
            },
            {
                name: "... should give one row per triple, in graph order",
                triples: [
                    [
                        new RDFModel.NamedNode(NS.ex + "b"),
                        new RDFModel.NamedNode(NS.ex + "p"),
                        new RDFModel.Literal("2"),
                    ],
                    [
                        new RDFModel.NamedNode(NS.ex + "a"),
                        new RDFModel.NamedNode(NS.ex + "p"),
                        new RDFModel.Literal("1"),
                    ],
                ],
                rows: ['<b> <p> "2"', '<a> <p> "1"'],
            },
            {
                name: "... should give no rows for an empty graph",
                triples: [],
                rows: [],
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const graph = new RDFModel.Graph();
                testCase.triples.forEach((terms) => graph.add(new RDFModel.Triple(...terms)));

                const rows = EngineHelper.tripleRows(graph);

                expect(rows).toEqual(testCase.rows);
            });
        });
    });

    describe("#withPrefixes()", () => {
        it("... should declare the IRI of NS for a prefix name", async () => {
            const prefixed = EngineHelper.withPrefixes("foaf");
            const engine = await prefixed.engineWith("_:x foaf:name 'Alice'");

            const results = await EngineHelper.execute(engine, "SELECT ?n { ?x <" + NS.foaf + "name> ?n }");

            expect(results).toEqual([{ n: literal("Alice") }]);
        });

        it("... should declare the IRI given for a name", async () => {
            const prefixed = EngineHelper.withPrefixes({ own: "http://example.org/own#" });
            const engine = await prefixed.engineWith("own:a own:p own:o");

            const results = await EngineHelper.execute(engine, "SELECT ?s { ?s <http://example.org/own#p> ?o }");

            expect(results).toEqual([{ s: iri("http://example.org/own#a") }]);
        });

        it("... should keep ':' and 'xsd:' declared", async () => {
            const prefixed = EngineHelper.withPrefixes("foaf");
            const engine = await prefixed.engineWith(':s :p "1"^^xsd:integer');

            const rows = await prefixed.queryRows(engine, 'SELECT ?s { ?s :p "1"^^xsd:integer }', ["s"]);

            expect(rows).toEqual(["s=s"]);
        });

        it("... should throw for a name without IRI", () => {
            expect(() => EngineHelper.withPrefixes("nope")).toThrowError(TypeError, 'no IRI for prefix "nope"');
        });
    });
});
