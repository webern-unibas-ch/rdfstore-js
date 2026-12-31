const QueryEngineQuery = require("../../src/query_engine/query_engine_query");
const RDFModel = require("../../src/rdf/rdf_model");

const {
    createEngine,
    engineWith,
    executableUnit,
    patternInput,
    queryEnv,
    queryResults,
    queryRows,
    solutionRows,
    syntaxTree,
    termRows,
    tripleRows,
} = require("../helpers/engine_helper");
const { resolveUri } = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { iri, NS, quad, variable } = require("../helpers/term_helper");

// the IRI of the store's default graph
const DEFAULT_GRAPH = "https://github.com/antoniogarrote/rdfstore-js#default_graph";

// the callback methods as promises
const completeDatasetPromise = (engine, unit) =>
    new Promise((resolve) => {
        engine.completeDataset(unit, queryEnv(), resolve);
    });
const executeQueryPromise = (engine, query, defaultDataset, namedDataset) =>
    new Promise((resolve, reject) => {
        engine.executeQuery(syntaxTree(query), settle(resolve, reject), defaultDataset, namedDataset);
    });
const executeSelectPromise = (engine, unit, defaultDataset, namedDataset) =>
    new Promise((resolve, reject) => {
        engine.executeSelect(unit, queryEnv(), defaultDataset, namedDataset, settle(resolve, reject));
    });
const selectSolutionsPromise = (engine, unit, dataset, env) =>
    new Promise((resolve, reject) => {
        engine.selectSolutions(unit, dataset, env, settle(resolve, reject));
    });
const tripleGraphPromise = (engine, subject, graph) =>
    new Promise((resolve, reject) => {
        engine.tripleGraph(subject, graph, settle(resolve, reject));
    });

describe("QueryEngineQuery", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineQuery);

        expect(names).toEqual({
            exported: [
                "completeDataset",
                "datasetChoice",
                "defaultGraphTerms",
                "executeQuery",
                "executeSelect",
                "namedGraphTerms",
                "selectSolutions",
                "tripleGraph",
            ],
        });
    });

    describe("#completeDataset()", () => {
        // a triple in the default graph and one in the named graph :g
        const data = ':a :p "d" . GRAPH :g { :c :p "g" }';

        // kind: the kind of the unit (modify: the WHERE part of an update); union: the store option
        // unionDefaultGraph; implicit, named: the IRIs of the completed dataset
        describe("... should give a unit without a dataset the dataset of the store, all its graphs named", () => {
            [
                {
                    name: "for a query, with the default graph of the store",
                    kind: "select",
                    union: false,
                    implicit: [DEFAULT_GRAPH],
                    named: [NS.ex + "g"],
                },
                {
                    name: "for an update with unionDefaultGraph, with the default graph of the store",
                    kind: "modify",
                    union: true,
                    implicit: [DEFAULT_GRAPH],
                    named: [NS.ex + "g"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data, { unionDefaultGraph: testCase.union });
                    const unit = executableUnit("SELECT * {}");
                    unit.kind = testCase.kind;

                    await completeDatasetPromise(engine, unit);

                    const implicit = unit.dataset.implicit.map((graph) => graph.value);
                    const named = unit.dataset.named.map((graph) => graph.value);
                    expect(implicit).toEqual(testCase.implicit);
                    expect(named).toEqual(testCase.named);
                });
            });
        });

        it("... should give a query without a dataset with unionDefaultGraph a variable as its default graph, which matches every graph, all graphs named", async () => {
            const engine = await engineWith(data, { unionDefaultGraph: true });
            const unit = executableUnit("SELECT * {}");

            await completeDatasetPromise(engine, unit);

            const named = unit.dataset.named.map((graph) => graph.value);
            expect(unit.dataset.implicit).toEqual([variable("_")]);
            expect(named).toEqual([NS.ex + "g"]);
        });

        it("... should give an update with WITH its graph as the default graph, all graphs named", async () => {
            const engine = await engineWith(data);
            const unit = { ...executableUnit("SELECT * {}"), kind: "modify", with: iri(NS.ex + "g") };

            await completeDatasetPromise(engine, unit);

            const implicit = unit.dataset.implicit.map((graph) => graph.value);
            const named = unit.dataset.named.map((graph) => graph.value);
            expect(implicit).toEqual([NS.ex + "g"]);
            expect(named).toEqual([NS.ex + "g"]);
            expect(unit.with).toEqual(iri(NS.ex + "g"));
        });

        // query: gives the dataset; implicit, named: the IRIs of the dataset after the call
        describe("... should keep a dataset the unit gives", () => {
            [
                {
                    name: "for FROM alone, without named graphs",
                    query: "SELECT * FROM <http://example/g> {}",
                    implicit: [NS.ex + "g"],
                    named: [],
                },
                {
                    name: "for FROM NAMED alone, with an empty default graph",
                    query: "SELECT * FROM NAMED <http://example/g> {}",
                    implicit: [],
                    named: [NS.ex + "g"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data, { unionDefaultGraph: true });
                    const unit = executableUnit(testCase.query);

                    await completeDatasetPromise(engine, unit);

                    const implicit = unit.dataset.implicit.map((graph) => graph.value);
                    const named = unit.dataset.named.map((graph) => graph.value);
                    expect(implicit).toEqual(testCase.implicit);
                    expect(named).toEqual(testCase.named);
                });
            });
        });

        it("... should list each graph the store holds once and drop the others", async () => {
            const engine = await engineWith(data);
            const unit = executableUnit(
                "SELECT * FROM <http://example/x> FROM <http://example/g> FROM <http://example/g> FROM NAMED <http://example/x> FROM NAMED <http://example/a> FROM NAMED <http://example/g> FROM NAMED <http://example/g> {}",
            );

            await completeDatasetPromise(engine, unit);

            const implicit = unit.dataset.implicit.map((graph) => graph.value);
            const named = unit.dataset.named.map((graph) => graph.value);
            expect(implicit).toEqual([NS.ex + "g"]);
            expect(named).toEqual([NS.ex + "g"]);
        });

        it("... should give the graphs of the dataset their OIDs", async () => {
            const engine = await engineWith(data);
            const graph = await resolveUri(engine.lexicon, NS.ex + "g");
            const unit = executableUnit("SELECT * {}");

            await completeDatasetPromise(engine, unit);

            expect(unit.dataset.implicit).toEqual([jasmine.objectContaining({ value: DEFAULT_GRAPH, oid: 0 })]);
            expect(unit.dataset.named).toEqual([jasmine.objectContaining({ value: NS.ex + "g", oid: graph })]);
        });

        it("... should take the OIDs of the store's graphs from its list of graphs, without a lookup", async () => {
            const engine = await engineWith(data);
            const unit = executableUnit("SELECT * {}");
            spyOn(engine.lexicon, "resolveUri").and.callThrough();

            await completeDatasetPromise(engine, unit);

            expect(engine.lexicon.resolveUri).not.toHaveBeenCalled();
        });

        describe("via a query", () => {
            // kind: the kind of the unit (modify: the WHERE part of an update); union: the store option
            // unionDefaultGraph
            describe("... should read the default graph of the completed dataset", () => {
                [
                    {
                        name: "for a query, the default graph of the store",
                        kind: "select",
                        union: false,
                        rows: ["o=d"],
                    },
                    {
                        name: "for a query with unionDefaultGraph, the merge of all graphs",
                        kind: "select",
                        union: true,
                        rows: ["o=d", "o=g"],
                    },
                    {
                        name: "for an update with unionDefaultGraph, the default graph of the store",
                        kind: "modify",
                        union: true,
                        rows: ["o=d"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data, { unionDefaultGraph: testCase.union });
                        const unit = executableUnit("SELECT ?o { ?s <http://example/p> ?o } ORDER BY ?o");
                        unit.kind = testCase.kind;

                        const result = await executeSelectPromise(engine, unit);
                        const rows = await solutionRows(engine, result, ["o"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // a FROM NAMED graph the store doesn't hold is no graph of the dataset; rows: sorted
            describe("... should leave out a named graph the store doesn't hold", () => {
                [
                    {
                        name: "for GRAPH ?g and an empty group",
                        query: "SELECT ?g FROM NAMED :x FROM NAMED :g { GRAPH ?g {} }",
                        variables: ["g"],
                        rows: ["g=g"],
                    },
                    {
                        name: "for GRAPH ?g and an IRI the store holds as a term, not as a graph",
                        query: "SELECT ?g FROM NAMED :a FROM NAMED :g { GRAPH ?g {} }",
                        variables: ["g"],
                        rows: ["g=g"],
                    },
                    {
                        name: "for GRAPH with the IRI of another graph the store doesn't hold",
                        query: "SELECT * FROM NAMED :x { GRAPH :y {} }",
                        variables: [],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#datasetChoice()", () => {
        // dataset: the graphs of the unit; union: the store option unionDefaultGraph; kind: of the unit
        describe('... should give "given" for a dataset of the unit', () => {
            [
                {
                    name: "for FROM",
                    dataset: { implicit: [iri(NS.ex + "g")], named: [] },
                    union: false,
                    kind: "select",
                },
                {
                    name: "for FROM NAMED alone",
                    dataset: { implicit: [], named: [iri(NS.ex + "g")] },
                    union: false,
                    kind: "select",
                },
                {
                    name: "for FROM with unionDefaultGraph",
                    dataset: { implicit: [iri(NS.ex + "g")], named: [] },
                    union: true,
                    kind: "select",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const choice = QueryEngineQuery.datasetChoice(testCase.dataset, testCase.union, testCase.kind);

                    expect(choice).toBe("given");
                });
            });
        });

        describe('... should give "union" for a query without a dataset with unionDefaultGraph', () => {
            ["select", "ask", "construct"].forEach((kind) => {
                it("for " + kind, () => {
                    const choice = QueryEngineQuery.datasetChoice({ implicit: [], named: [] }, true, kind);

                    expect(choice).toBe("union");
                });
            });
        });

        describe('... should give "store" without a dataset', () => {
            [
                { name: "for a query", union: false, kind: "select" },
                { name: "for an update with unionDefaultGraph", union: true, kind: "modify" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const choice = QueryEngineQuery.datasetChoice(
                        { implicit: [], named: [] },
                        testCase.union,
                        testCase.kind,
                    );

                    expect(choice).toBe("store");
                });
            });
        });
    });

    describe("#defaultGraphTerms()", () => {
        it("... should give the FROM graphs", async () => {
            const engine = await createEngine({ unionDefaultGraph: true });
            const unit = {
                kind: "select",
                dataset: { implicit: [iri(NS.ex + "g"), iri(NS.ex + "h")], named: [iri(NS.ex + "n")] },
            };

            const graphs = engine.defaultGraphTerms(unit);

            expect(graphs).toEqual([iri(NS.ex + "g"), iri(NS.ex + "h")]);
        });

        it("... should give no graph for FROM NAMED alone", async () => {
            const engine = await createEngine({ unionDefaultGraph: true });
            const unit = { kind: "select", dataset: { implicit: [], named: [iri(NS.ex + "n")] } };

            const graphs = engine.defaultGraphTerms(unit);

            expect(graphs).toEqual([]);
        });

        // union: the store option unionDefaultGraph; kind: of the unit (modify: the WHERE part of an update)
        describe("... should give the default graph of the store without a dataset", () => {
            [
                { name: "for a query", union: false, kind: "select" },
                { name: "for an update with unionDefaultGraph", union: true, kind: "modify" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine({ unionDefaultGraph: testCase.union });
                    const unit = { kind: testCase.kind, dataset: { implicit: [], named: [] } };

                    const graphs = engine.defaultGraphTerms(unit);

                    expect(graphs).toEqual([iri(DEFAULT_GRAPH)]);
                });
            });
        });

        it("... should give the WITH graph of an update, as a copy", async () => {
            const engine = await createEngine();
            const unit = { kind: "modify", with: iri(NS.ex + "g"), dataset: { implicit: [], named: [] } };

            const graphs = engine.defaultGraphTerms(unit);

            expect(graphs).toEqual([iri(NS.ex + "g")]);
            expect(graphs[0]).not.toBe(unit.with);
        });

        it("... should give a variable, which matches every graph, for a query without a dataset with unionDefaultGraph", async () => {
            const engine = await createEngine({ unionDefaultGraph: true });
            const unit = { kind: "select", dataset: { implicit: [], named: [] } };

            const graphs = engine.defaultGraphTerms(unit);

            expect(graphs).toEqual([variable("_")]);
        });
    });

    describe("#executeQuery()", () => {
        // one query per query form; form: its result as a matcher
        const queryForms = [
            { name: "for a SELECT", query: "SELECT ?o { ?s <http://example/p> ?o }", form: jasmine.any(Array) },
            { name: "for an ASK", query: "ASK { ?s <http://example/p> ?o }", form: jasmine.any(Boolean) },
            {
                name: "for a CONSTRUCT",
                query: "CONSTRUCT WHERE { ?s <http://example/p> ?o }",
                form: jasmine.any(RDFModel.Graph),
            },
        ];

        describe("... should give each query form its result", () => {
            queryForms.forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(':a :p "d"');

                    const result = await executeQueryPromise(engine, testCase.query);

                    expect(result).toEqual(testCase.form);
                });
            });
        });

        describe("... should pass the datasets of the call on to executeSelect", () => {
            queryForms.forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(':a :p "d"');
                    spyOn(engine, "executeSelect").and.callThrough();
                    const defaultDataset = [iri(NS.ex + "g")];
                    const namedDataset = [iri(NS.ex + "h")];

                    await executeQueryPromise(engine, testCase.query, defaultDataset, namedDataset);

                    expect(engine.executeSelect).toHaveBeenCalledOnceWith(
                        jasmine.any(Object),
                        jasmine.any(Object),
                        defaultDataset,
                        namedDataset,
                        jasmine.any(Function),
                    );
                });
            });
        });

        describe("... should pass on an error of executeSelect", () => {
            queryForms.forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(':a :p "d"');
                    spyOn(engine, "executeSelect").and.callFake((unit, env, defaultDataset, namedDataset, callback) => {
                        callback(new Error("select failed"));
                    });

                    const err = await rejection(executeQueryPromise(engine, testCase.query));

                    expect(err && err.message).toBe("select failed");
                });
            });
        });

        describe("via a query", () => {
            describe("... should return the solutions of a SELECT as rows", () => {
                [
                    {
                        name: "for solutions",
                        query: "SELECT ?s ?o { ?s :p ?o } ORDER BY ?o",
                        variables: ["s", "o"],
                        rows: ["s=a o=d", "s=a o=e", "s=b o=f"],
                    },
                    {
                        name: "for groups",
                        query: "SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "n"],
                        rows: ["s=a n=2^^integer", "s=b n=1^^integer"],
                    },
                    {
                        name: "for groups joined with the VALUES after the query",
                        query: "SELECT ?s (COUNT(?o) AS ?n) ?v { ?s :p ?o } GROUP BY ?s ORDER BY ?s VALUES (?s ?v) { (:a 1) (:a 2) (:c 3) }",
                        variables: ["s", "n", "v"],
                        rows: ["s=a n=2^^integer v=1^^integer", "s=a n=2^^integer v=2^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p "d" , "e" . :b :p "f"');

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // query: a SELECT whose expression fails for the string "d", leaving ?m unbound
            describe("... should give an unbound projected name as null", () => {
                [
                    { name: "for solutions", query: "SELECT ?s (?o + 1 AS ?m) { ?s :p ?o }" },
                    { name: "for groups", query: "SELECT ?s (SUM(?o) AS ?m) { ?s :p ?o } GROUP BY ?s" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p "d"');

                        const results = await queryResults(engine, testCase.query);

                        expect(results).toEqual([{ s: iri(NS.ex + "a"), m: null }]);
                    });
                });
            });

            it("... should answer true for an ASK whose pattern has a solution", async () => {
                const engine = await engineWith(':a :p "d"');

                const result = await queryResults(engine, 'ASK { :a :p "d" }');

                expect(result).toBe(true);
            });

            // query: an ASK with VALUES after it; result: its answer
            describe("... should join the VALUES after an ASK with its pattern", () => {
                [
                    { name: "for a matching row", query: 'ASK { :a :p ?o } VALUES ?o { "x" "d" }', result: true },
                    { name: "for no matching row", query: 'ASK { :a :p ?o } VALUES ?o { "x" }', result: false },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p "d"');

                        const result = await queryResults(engine, testCase.query);

                        expect(result).toBe(testCase.result);
                    });
                });
            });

            it("... should answer false for an ASK whose pattern has none", async () => {
                const engine = await engineWith(':a :p "d"');

                const result = await queryResults(engine, 'ASK { :a :p "x" }');

                expect(result).toBe(false);
            });

            // query: a grouped ASK; result: whether a group passes HAVING (and joins the VALUES after the query)
            describe("... should answer whether a group of a grouped ASK is left", () => {
                [
                    { name: "for GROUP BY", query: "ASK { ?s :p ?o } GROUP BY ?s", result: true },
                    {
                        name: "for a group that passes HAVING",
                        query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 2)",
                        result: true,
                    },
                    {
                        name: "for no group that passes HAVING",
                        query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 3)",
                        result: false,
                    },
                    {
                        name: "for the single group of HAVING",
                        query: "ASK { ?s :p ?o } HAVING (COUNT(?o) = 4)",
                        result: true,
                    },
                    // the single group of SPARQL 1.1 18.2.4.1 exists without solutions, GROUP BY gives no group
                    {
                        name: "for the single group of a pattern without solutions",
                        query: "ASK { ?s :none ?o } HAVING (COUNT(?o) = 0)",
                        result: true,
                    },
                    {
                        name: "for GROUP BY over a pattern without solutions",
                        query: "ASK { ?s :none ?o } GROUP BY ?s HAVING (COUNT(?o) = 0)",
                        result: false,
                    },
                    {
                        name: "for a group that passes HAVING and joins the VALUES after the query",
                        query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 2) VALUES ?s { :a }",
                        result: true,
                    },
                    {
                        name: "for a group that passes HAVING but doesn't join the VALUES after the query",
                        query: "ASK { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 2) VALUES ?s { :b }",
                        result: false,
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 , 2 , 3 . :b :p 4");

                        const result = await queryResults(engine, testCase.query);

                        expect(result).toBe(testCase.result);
                    });
                });
            });

            // triples: the triples of the resulting graph, in order
            [
                {
                    name: "... should build the template for each solution",
                    query: "CONSTRUCT { ?s :q ?o } WHERE { ?s :p ?o }",
                    triples: ['<a> <q> "d"', '<b> <q> "e"'],
                },
                {
                    name: "... should resolve a relative IRI of the template against BASE",
                    query: "BASE <http://other/> CONSTRUCT { ?s <q> ?o } WHERE { ?s :p ?o }",
                    triples: ['<a> <http://other/q> "d"', '<b> <http://other/q> "e"'],
                },
                {
                    name: "... should build the pattern for each solution for CONSTRUCT WHERE",
                    query: "CONSTRUCT WHERE { ?s :p ?o }",
                    triples: ['<a> <p> "d"', '<b> <p> "e"'],
                },
                {
                    name: "... should give each solution a new blank node for a blank node of the template",
                    query: "CONSTRUCT { ?s :q _:x } WHERE { ?s :p ?o }",
                    triples: ["<a> <q> _:b1", "<b> <q> _:b2"],
                },
                {
                    name: "... should give a blank node label of the template one blank node per solution",
                    query: "CONSTRUCT { ?s :q _:x . _:x :r ?o } WHERE { ?s :p ?o }",
                    triples: ["<a> <q> _:b1", '_:b1 <r> "d"', "<b> <q> _:b2", '_:b2 <r> "e"'],
                },
                {
                    name: "... should keep the nodes of a collection of the template linked",
                    query: "CONSTRUCT { ?s :q (1 2) } WHERE { ?s :p ?o }",
                    triples: [
                        `_:b1 <${NS.rdf}first> "1"^^<${NS.xsd}integer>`,
                        `_:b1 <${NS.rdf}rest> _:b2`,
                        `_:b2 <${NS.rdf}first> "2"^^<${NS.xsd}integer>`,
                        `_:b2 <${NS.rdf}rest> <${NS.rdf}nil>`,
                        "<a> <q> _:b1",
                        `_:b3 <${NS.rdf}first> "1"^^<${NS.xsd}integer>`,
                        `_:b3 <${NS.rdf}rest> _:b4`,
                        `_:b4 <${NS.rdf}first> "2"^^<${NS.xsd}integer>`,
                        `_:b4 <${NS.rdf}rest> <${NS.rdf}nil>`,
                        "<b> <q> _:b3",
                    ],
                },
                {
                    name: "... should keep the datatype of a typed literal of the template",
                    query: 'CONSTRUCT { ?s :q "1"^^xsd:integer } WHERE { ?s :p ?o }',
                    triples: [`<a> <q> "1"^^<${NS.xsd}integer>`, `<b> <q> "1"^^<${NS.xsd}integer>`],
                },
                {
                    name: "... should give an xsd:string literal of the template as a simple literal",
                    query: 'CONSTRUCT { ?s :q "x"^^xsd:string } WHERE { ?s :p ?o }',
                    triples: ['<a> <q> "x"', '<b> <q> "x"'],
                },
                {
                    name: "... should give a computed xsd:string as a simple literal",
                    query: "CONSTRUCT { ?s :q ?v } WHERE { ?s :p ?o BIND(xsd:string(1) AS ?v) }",
                    triples: ['<a> <q> "1"', '<b> <q> "1"'],
                },
                {
                    name: "... should leave out a template triple with an unbound variable",
                    query: "CONSTRUCT { ?s :q ?unbound . ?s :r ?o } WHERE { ?s :p ?o }",
                    triples: ['<a> <r> "d"', '<b> <r> "e"'],
                },
                {
                    name: "... should give an empty graph for an empty template",
                    query: "CONSTRUCT { } WHERE { ?s :p ?o }",
                    triples: [],
                },
                {
                    name: "... should give an empty graph for an empty CONSTRUCT WHERE",
                    query: "CONSTRUCT WHERE { }",
                    triples: [],
                },
                {
                    name: "... should build the template for the solutions joined with the VALUES after the query",
                    query: 'CONSTRUCT { ?s :q ?o } WHERE { ?s :p ?o } VALUES ?o { "e" }',
                    triples: ['<b> <q> "e"'],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(':a :p "d" . :b :p "e"');

                    const graph = await queryResults(engine, testCase.query);
                    const triples = tripleRows(graph);

                    expect(triples).toEqual(testCase.triples);
                });
            });

            it("... should give a simple literal and its xsd:string form as one triple, as the store holds them", async () => {
                const engine = await createEngine();
                await queryResults(engine, 'INSERT DATA { :a :p "x", "x"^^xsd:string }');

                const graph = await queryResults(engine, "CONSTRUCT WHERE { ?s :p ?o }");
                const triples = tripleRows(graph);

                expect(triples).toEqual(['<a> <p> "x"']);
            });

            it("... should give an anonymous blank node of the template one blank node per solution (ConstructBlankNodes)", async () => {
                const engine = await engineWith("GRAPH :people { :r a :Person . :s a :Person } :t a :Person");

                const graph = await queryResults(
                    engine,
                    'CONSTRUCT { ?s :item [ a :Item ; :prop1 "Value of property 1" ; :prop2 "Value of property 2" ] } FROM :people WHERE { ?s a :Person }',
                );
                const triples = tripleRows(graph);

                expect(triples).toEqual([
                    "_:b1 <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <Item>",
                    '_:b1 <prop1> "Value of property 1"',
                    '_:b1 <prop2> "Value of property 2"',
                    "<r> <item> _:b1",
                    "_:b2 <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <Item>",
                    '_:b2 <prop1> "Value of property 1"',
                    '_:b2 <prop2> "Value of property 2"',
                    "<s> <item> _:b2",
                ]);
            });

            it("... should keep a blank node of the data that several solutions bind", async () => {
                const engine = await engineWith("_:x :p 1 , 2");

                const graph = await queryResults(engine, "CONSTRUCT { ?b :q ?o } WHERE { ?b :p ?o }");
                const subjects = graph.toArray().map((triple) => triple.subject.toNT());

                expect(subjects.length).toBe(2);
                expect(subjects[0]).toBe(subjects[1]);
            });

            // RDFModel.buildLiteral builds the literal from Terms.outputTerm, without null fields
            it("... should build literals from computed values without language or datatype", async () => {
                const engine = await createEngine();

                const graph = await queryResults(
                    engine,
                    'CONSTRUCT { :A :str ?v . :A :const ?c } WHERE { BIND(STR("z"@en) AS ?v) BIND("c" AS ?c) }',
                );
                const objects = graph.toArray().map((triple) => ({
                    literal: triple.object.toNT(),
                    interfaceName: triple.object.interfaceName,
                    hasLanguage: "language" in triple.object,
                    hasDatatype: "datatype" in triple.object,
                }));

                expect(objects).toEqual([
                    { literal: '"z"', interfaceName: "Literal", hasLanguage: false, hasDatatype: false },
                    { literal: '"c"', interfaceName: "Literal", hasLanguage: false, hasDatatype: false },
                ]);
            });

            // triples: the triples of the resulting graph, in order (the groups in the order of their keys)
            describe("... should build the template for each group of a grouped CONSTRUCT", () => {
                [
                    {
                        name: "for GROUP BY",
                        query: "CONSTRUCT { ?s :q :r } WHERE { ?s :p ?o } GROUP BY ?s",
                        triples: ["<a> <q> <r>", "<b> <q> <r>"],
                    },
                    {
                        name: "for the groups that pass HAVING",
                        query: "CONSTRUCT { ?s :q :r } WHERE { ?s :p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1)",
                        triples: ["<a> <q> <r>"],
                    },
                    {
                        name: "for the alias of a grouped expression",
                        query: "CONSTRUCT { :x :q ?k } WHERE { ?s :p ?o } GROUP BY (STR(?s) AS ?k)",
                        triples: ['<x> <q> "a"', '<x> <q> "b"'],
                    },
                    {
                        name: "for the groups joined with the VALUES after the query",
                        query: "CONSTRUCT { ?s :rank ?rank } WHERE { ?s :p ?o } GROUP BY ?s VALUES (?s ?rank) { (:a 1) (:c 3) }",
                        triples: [`<a> <rank> "1"^^<${NS.xsd}integer>`],
                    },
                    {
                        name: "for the single group of HAVING",
                        query: "CONSTRUCT { :x :q :r } WHERE { ?s :p ?o } HAVING (COUNT(?o) = 4)",
                        triples: ["<x> <q> <r>"],
                    },
                    {
                        name: "for no group that passes HAVING",
                        query: "CONSTRUCT { :x :q :r } WHERE { ?s :p ?o } HAVING (COUNT(?o) > 4)",
                        triples: [],
                    },
                    {
                        name: "for a blank node of the template, one per group",
                        query: "CONSTRUCT { ?s :q _:x } WHERE { ?s :p ?o } GROUP BY ?s",
                        triples: ["<a> <q> _:b1", "<b> <q> _:b2"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 , 2 , 3 . :b :p 4");

                        const graph = await queryResults(engine, testCase.query);
                        const triples = tripleRows(graph);

                        expect(triples).toEqual(testCase.triples);
                    });
                });
            });

            // a group's variables come as terms, other solutions as OIDs: both give the blank node of the store its label
            it("... should give a blank node of the data in a grouped CONSTRUCT as without grouping", async () => {
                const engine = await engineWith("_:x :p 1 , 2");

                const groupedGraph = await queryResults(
                    engine,
                    "CONSTRUCT { ?b :q :r } WHERE { ?b :p ?o } GROUP BY ?b",
                );
                const grouped = tripleRows(groupedGraph);
                const ungroupedGraph = await queryResults(engine, "CONSTRUCT { ?b :q :r } WHERE { ?b :p ?o }");
                const ungrouped = tripleRows(ungroupedGraph);

                expect(grouped.length).toBe(1);
                expect(grouped).toEqual(ungrouped);
            });
        });
    });

    describe("#executeSelect()", () => {
        // the data of the specs that evaluate a query: "g" is in the named graph, the others in the default graph
        const data = ':a :p "d" , "e" . :b :p "f" . GRAPH :g { :c :p "g" }';

        it("... should reject a unit without a pattern to evaluate (INSERT DATA)", async () => {
            const engine = await createEngine();

            const err = await rejection(executeSelectPromise(engine, { kind: "insertdata" }));

            expect(err && err.message).toBe("Cannot execute insertdata query as a select query");
        });

        // defaultDataset, namedDataset: the graphs passed to executeSelect; the query reads the default and the named
        // graphs, whose dataset (graph :h) they replace as a whole
        describe("... should read the graphs passed in place of the dataset of the query", () => {
            [
                { name: "for a default graph", defaultDataset: [iri(NS.ex + "g")], namedDataset: null },
                { name: "for named graphs", defaultDataset: null, namedDataset: [iri(NS.ex + "g")] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith('GRAPH :g { :a :p "g" } GRAPH :h { :a :p "h" }');
                    const unit = executableUnit(
                        "SELECT ?o FROM <http://example/h> FROM NAMED <http://example/h> { { ?s <http://example/p> ?o } UNION { GRAPH ?g { ?s <http://example/p> ?o } } }",
                    );

                    const result = await executeSelectPromise(
                        engine,
                        unit,
                        testCase.defaultDataset,
                        testCase.namedDataset,
                    );
                    const rows = await solutionRows(engine, result, ["o"]);

                    expect(rows).toEqual(["o=g"]);
                });
            });
        });

        it("... should pass the unit and its completed dataset on to selectSolutions", async () => {
            const engine = await engineWith(data);
            const selectSolutions = spyOn(engine, "selectSolutions").and.callThrough();
            const unit = executableUnit("SELECT ?o { ?s <http://example/p> ?o }");

            await executeSelectPromise(engine, unit);

            expect(selectSolutions).toHaveBeenCalledOnceWith(
                unit,
                {
                    implicit: [jasmine.objectContaining({ value: DEFAULT_GRAPH, oid: 0 })],
                    named: [jasmine.objectContaining({ value: NS.ex + "g" })],
                },
                jasmine.any(Object),
                jasmine.any(Function),
            );
        });
    });

    describe("#namedGraphTerms()", () => {
        it("... should give the FROM NAMED graphs, each once", async () => {
            const engine = await createEngine();
            const unit = {
                kind: "select",
                dataset: {
                    implicit: [iri(NS.ex + "f")],
                    named: [iri(NS.ex + "g"), iri(NS.ex + "h"), iri(NS.ex + "g")],
                },
            };

            const graphs = engine.namedGraphTerms(unit);

            expect(graphs).toEqual([iri(NS.ex + "g"), iri(NS.ex + "h")]);
        });

        it("... should give no graph for FROM alone", async () => {
            const engine = await createEngine();
            const unit = { kind: "select", dataset: { implicit: [iri(NS.ex + "f")], named: [] } };

            const graphs = engine.namedGraphTerms(unit);

            expect(graphs).toEqual([]);
        });

        // union: the store option unionDefaultGraph; unit: without a dataset (modify: the WHERE part of an update)
        describe("... should give null, for every graph of the store, without a dataset", () => {
            [
                { name: "for a query", union: false, unit: { kind: "select" } },
                { name: "for a query with unionDefaultGraph", union: true, unit: { kind: "select" } },
                { name: "for an update", union: false, unit: { kind: "modify" } },
                { name: "for an update with WITH", union: false, unit: { kind: "modify", with: iri(NS.ex + "g") } },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine({ unionDefaultGraph: testCase.union });
                    const unit = { ...testCase.unit, dataset: { implicit: [], named: [] } };

                    const graphs = engine.namedGraphTerms(unit);

                    expect(graphs).toBe(null);
                });
            });
        });
    });

    describe("#selectSolutions()", () => {
        // the data of the specs: "g" is in the named graph, the others in the default graph
        const data = ':a :p "d" , "e" . :b :p "f" . GRAPH :g { :c :p "g" }';

        it("... should read the dataset passed, not the dataset of the unit", async () => {
            const engine = await engineWith(data);
            const { dataset, env } = await patternInput(engine, "SELECT * FROM <http://example/g> {}");
            const unit = executableUnit("SELECT ?o FROM <http://example/h> { ?s <http://example/p> ?o }");

            const result = await selectSolutionsPromise(engine, unit, dataset, env);
            const rows = await solutionRows(engine, result, ["o"]);

            expect(rows).toEqual(["o=g"]);
        });

        // result: what the evaluation of the pattern calls back with
        describe("... should report a failed evaluation of the pattern", () => {
            [
                { name: "for an error", err: new Error("pattern failed"), message: "pattern failed" },
                { name: "for no result", err: null, message: "Error executing SELECT query." },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
                        callback(testCase.err, null);
                    });
                    const query = "SELECT ?o { ?s <http://example/p> ?o }";
                    const { dataset, env } = await patternInput(engine, query);
                    const unit = executableUnit(query);

                    const err = await rejection(selectSolutionsPromise(engine, unit, dataset, env));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });

        // stage: the engine method that fails, e.g. evaluating an EXISTS
        describe("... should pass on an error of the SELECT expressions or of ORDER BY", () => {
            [
                { name: "for the SELECT expressions", stage: "extendBindings" },
                { name: "for ORDER BY", stage: "applyOrderBy" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    spyOn(engine, testCase.stage).and.callFake((...args) => {
                        args.at(-1)(new Error("stage failed"));
                    });
                    const query = "SELECT ?o (STR(?o) AS ?x) { ?s <http://example/p> ?o } ORDER BY ?o";
                    const { dataset, env } = await patternInput(engine, query);
                    const unit = executableUnit(query);

                    const err = await rejection(selectSolutionsPromise(engine, unit, dataset, env));

                    expect(err && err.message).toBe("stage failed");
                });
            });
        });

        // query: without GROUP BY; rows: one row for the single group
        describe("... should evaluate the solutions as one group", () => {
            [
                {
                    name: "for an aggregate in SELECT",
                    query: "SELECT (COUNT(?o) AS ?x) { ?s <http://example/p> ?o }",
                    rows: ["x=3^^integer"],
                },
                {
                    name: "for an aggregate in ORDER BY",
                    query: "SELECT (2 AS ?x) { ?s <http://example/p> ?o } ORDER BY (COUNT(?s))",
                    rows: ["x=2^^integer"],
                },
                {
                    name: "for HAVING",
                    query: "SELECT (2 AS ?x) { ?s <http://example/p> ?o } HAVING (COUNT(?s) > 1)",
                    rows: ["x=2^^integer"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const { dataset, env } = await patternInput(engine, testCase.query);
                    const unit = executableUnit(testCase.query);

                    const result = await selectSolutionsPromise(engine, unit, dataset, env);
                    const rows = await solutionRows(engine, result, ["x"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        it("... should keep only the groups that pass HAVING", async () => {
            const engine = await engineWith(data);
            const query = "SELECT ?s { ?s <http://example/p> ?o } GROUP BY ?s HAVING (COUNT(?o) > 1)";
            const { dataset, env } = await patternInput(engine, query);
            const unit = executableUnit(query);

            const result = await selectSolutionsPromise(engine, unit, dataset, env);
            const rows = await solutionRows(engine, result, ["s"]);

            expect(rows).toEqual(["s=a"]);
        });

        describe("... should apply ORDER BY, DISTINCT, LIMIT and OFFSET", () => {
            [
                {
                    name: "for groups",
                    query: "SELECT DISTINCT (COUNT(?o) AS ?x) { ?s <http://example/p> ?o } GROUP BY ?s ORDER BY DESC(?x) LIMIT 1 OFFSET 1",
                    rows: ["x=1^^integer"],
                },
                {
                    name: "for solutions",
                    query: "SELECT DISTINCT (?s AS ?x) { ?s <http://example/p> ?o } ORDER BY DESC(?s) LIMIT 1 OFFSET 1",
                    rows: ["x=a"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(data);
                    const { dataset, env } = await patternInput(engine, testCase.query);
                    const unit = executableUnit(testCase.query);

                    const result = await selectSolutionsPromise(engine, unit, dataset, env);
                    const rows = await solutionRows(engine, result, ["x"]);

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });

        describe("via a query", () => {
            // each of the three subjects has one value, so every group counts 1
            describe("... should apply LIMIT and OFFSET to groups (GroupByWithSolutionModifiers)", () => {
                [
                    {
                        name: "for LIMIT",
                        query: "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s LIMIT 1",
                        rows: ["count=1^^integer"],
                    },
                    {
                        name: "for OFFSET",
                        query: "SELECT ?s (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s OFFSET 1",
                        rows: ["count=1^^integer", "count=1^^integer"],
                    },
                    {
                        name: "for DISTINCT",
                        query: "SELECT DISTINCT (COUNT(?v) AS ?count) {  ?s :p ?v . } GROUP BY ?s",
                        rows: ["count=1^^integer"],
                    },
                    {
                        name: "for LIMIT 0 without GROUP BY",
                        query: "SELECT (COUNT(?v) AS ?count) {  ?s :p ?v . } LIMIT 0",
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 :p 1 . :s2 :p 2 . :s3 :p 3");

                        const rows = await queryRows(engine, testCase.query, ["count"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // keys: the keys of every result, in order; rows: the termRows of the results for these keys, sorted
            describe("... should give with SELECT * every variable in scope of the pattern, null where a solution doesn't bind it", () => {
                const starData = `
                    :s1 :p :a1 .
                    :s2 :q :b1 .
                    GRAPH :g { :s3 :p :a3 . :s4 :q :b4 }`;

                [
                    {
                        name: "for UNION",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } }",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        name: "for a nested UNION",
                        query: "SELECT * { { ?s :p ?a } UNION { { ?s :q ?b } UNION { ?s :p ?c } } }",
                        keys: "s a b c",
                        rows: ["s=s1 a=- b=- c=a1", "s=s1 a=a1 b=- c=-", "s=s2 a=- b=b1 c=-"],
                    },
                    {
                        name: "for UNION inside GRAPH ?g",
                        query: "SELECT * FROM NAMED :g { GRAPH ?g { { ?s :p ?a } UNION { ?s :q ?b } } }",
                        keys: "s a b g",
                        rows: ["s=s3 a=a3 b=- g=g", "s=s4 a=- b=b4 g=g"],
                    },
                    {
                        name: "for UNION inside GRAPH <iri>",
                        query: "SELECT * { GRAPH :g { { ?s :p ?a } UNION { ?s :q ?b } } }",
                        keys: "s a b",
                        rows: ["s=s3 a=a3 b=-", "s=s4 a=- b=b4"],
                    },
                    {
                        name: "for OPTIONAL without any match",
                        query: "SELECT * { ?s :p ?a OPTIONAL { ?s :none ?x } }",
                        keys: "s a x",
                        rows: ["s=s1 a=a1 x=-"],
                    },
                    {
                        name: "for UNDEF in VALUES inside the pattern",
                        query: "SELECT * { ?s ?p ?o VALUES (?s ?v) { (:s1 1) (:s2 UNDEF) } }",
                        keys: "s p o v",
                        rows: ["s=s1 p=p o=a1 v=1^^integer", "s=s2 p=q o=b1 v=-"],
                    },
                    {
                        name: "for UNDEF in VALUES after the query",
                        query: "SELECT * { ?s ?p ?o } VALUES (?s ?v) { (:s1 1) (:s2 UNDEF) }",
                        keys: "s p o v",
                        rows: ["s=s1 p=p o=a1 v=1^^integer", "s=s2 p=q o=b1 v=-"],
                    },
                    {
                        name: "for DISTINCT",
                        query: "SELECT DISTINCT * { { ?s :p ?a } UNION { ?s :q ?b } }",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        name: "for ORDER BY",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } } ORDER BY DESC(?s)",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        name: "for LIMIT and OFFSET",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } } ORDER BY ?s LIMIT 1 OFFSET 1",
                        keys: "s a b",
                        rows: ["s=s2 a=- b=b1"],
                    },
                    {
                        name: "for FILTER",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } FILTER(?s != :s9) }",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        name: "for MINUS, without the variables of its right side",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } MINUS { ?s :r ?m } }",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        name: "for BIND",
                        query: "SELECT * { { ?s :p ?a } UNION { ?s :q ?b } BIND(?a AS ?n) }",
                        keys: "s a b n",
                        rows: ["s=s1 a=a1 b=- n=a1", "s=s2 a=- b=b1 n=-"],
                    },
                    {
                        name: "for blank nodes, which are no variables",
                        query: "SELECT * { { _:x :p ?a } UNION { _:y :q ?b } }",
                        keys: "a b",
                        rows: ["a=- b=b1", "a=a1 b=-"],
                    },
                    {
                        name: "for a subquery with SELECT *",
                        query: "SELECT * { { SELECT * { { ?s :p ?a } UNION { ?s :q ?b } } } }",
                        keys: "s a b",
                        rows: ["s=s1 a=a1 b=-", "s=s2 a=- b=b1"],
                    },
                    {
                        // the subquery's solution of :s1 leaves ?b unbound, so it joins with any ?b
                        name: "for a subquery with SELECT * joined on a variable it leaves unbound",
                        query: "SELECT * { { SELECT * { { ?s :p ?a } UNION { ?s :q ?b } } } ?x :q ?b }",
                        keys: "s a b x",
                        rows: ["s=s1 a=a1 b=b1 x=s2", "s=s2 a=- b=b1 x=s2"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(starData);

                        const results = await queryResults(engine, testCase.query);
                        const keys = [...new Set(results.map((result) => Object.keys(result).join(" ")))];
                        const rows = termRows(results, testCase.keys.split(" ")).sort();
                        const values = results.flatMap((result) => Object.values(result));

                        expect(keys).toEqual([testCase.keys]);
                        expect(rows).toEqual(testCase.rows);
                        expect(values).not.toContain(undefined);
                    });
                });
            });
        });
    });

    describe("#tripleGraph()", () => {
        // the contract with the grammar: the tree is the one the parser gives for the same query, its IRIs resolved;
        // subject: the argument
        describe("... should run the parser's tree of the CONSTRUCT query", () => {
            [
                {
                    name: "for all triples of the graph",
                    subject: null,
                    query: "CONSTRUCT { ?s ?p ?o } FROM <http://example/g> WHERE { ?s ?p ?o }",
                },
                {
                    name: "for a subject",
                    subject: NS.ex + "a",
                    query: "CONSTRUCT { <http://example/a> ?p ?o } FROM <http://example/g> WHERE { <http://example/a> ?p ?o }",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const tree = syntaxTree(testCase.query);
                    engine.resolveTerms(tree);
                    const executeTree = spyOn(engine, "executeTree");
                    const callback = jasmine.createSpy("callback");

                    engine.tripleGraph(testCase.subject, NS.ex + "g", callback);

                    expect(executeTree).toHaveBeenCalledOnceWith(tree, callback);
                });
            });
        });

        // subject, graph: the arguments, "default" for the IRI of the default graph
        describe("... should give the triples of the graph", () => {
            [
                {
                    name: "for a named graph",
                    subject: null,
                    graph: NS.ex + "g",
                    rows: ["<a> <p> <o2>", "<b> <p> <o3>"],
                },
                { name: "for the default graph", subject: null, graph: "default", rows: ["<a> <p> <o1>"] },
                { name: "for a subject", subject: NS.ex + "b", graph: NS.ex + "g", rows: ["<b> <p> <o3>"] },
                {
                    name: "for a graph name a query can't hold",
                    subject: null,
                    graph: NS.ex + "g>h",
                    rows: ["<s\\u003Et> <p> <o4>"],
                },
                {
                    name: "for a subject a query can't hold",
                    subject: NS.ex + "s>t",
                    graph: NS.ex + "g>h",
                    rows: ["<s\\u003Et> <p> <o4>"],
                },
                {
                    name: "for a graph name with the text of a pattern, which names no graph",
                    subject: null,
                    graph: "http://example/x> { ?x ?y ?z } } UNION { GRAPH <http://example/g",
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :o1 . GRAPH :g { :a :p :o2 . :b :p :o3 }");
                    const unusual = quad(iri(NS.ex + "s>t"), iri(NS.ex + "p"), iri(NS.ex + "o4"), iri(NS.ex + "g>h"));
                    await new Promise((resolve, reject) => {
                        engine.batchLoad([unusual], settle(resolve, reject));
                    });
                    const graph = testCase.graph === "default" ? engine.lexicon.defaultGraphUri : testCase.graph;

                    const result = await tripleGraphPromise(engine, testCase.subject, graph);
                    const rows = tripleRows(result).sort();

                    expect(rows).toEqual(testCase.rows);
                });
            });
        });
    });
});
