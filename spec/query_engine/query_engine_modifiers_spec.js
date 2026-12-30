const QueryEngineModifiers = require("../../src/query_engine/query_engine_modifiers");

const {
    createEngine,
    engineWith,
    executableUnit,
    queryEnv,
    queryRows,
    selectUnit,
    withPrefixes,
} = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { blank, iri, literal, NS } = require("../helpers/term_helper");

// engineWith and queryRows for the upstream specs, which use the FOAF vocabulary
const prefixed = withPrefixes("foaf");

// the callback methods as promises; applySingleOrderBy's callback takes no error argument
const applyOrderByPromise = (engine, order, bindingsList, env = queryEnv()) =>
    new Promise((resolve, reject) => {
        engine.applyOrderBy(order, bindingsList, null, env, settle(resolve, reject));
    });
const applySingleOrderByPromise = (engine, order, bindings) =>
    new Promise((resolve) => {
        engine.applySingleOrderBy(order, bindings, null, queryEnv(), resolve);
    });
const extendBindingsPromise = (engine, projection, results, env = queryEnv()) =>
    new Promise((resolve, reject) => {
        engine.extendBindings(projection, results, null, env, settle(resolve, reject));
    });

describe("QueryEngineModifiers", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryEngineModifiers);

        expect(names).toEqual({
            exported: [
                "applyLimitOffset",
                "applyModifier",
                "applyOrderBy",
                "applySingleOrderBy",
                "compareFilteredBindings",
                "extendBindings",
                "projectBindings",
            ],
        });
    });

    describe("#applyLimitOffset()", () => {
        it("... should return the solutions unchanged without LIMIT and OFFSET", () => {
            const solutions = [1, 2, 3];

            const result = QueryEngineModifiers.applyLimitOffset(null, null, solutions);

            expect(result).toBe(solutions);
        });

        // the solutions are [1, 2, 3, 4, 5]
        describe("... should return the solutions between OFFSET and LIMIT", () => {
            [
                { name: "for an OFFSET alone", offset: 2, limit: null, expected: [3, 4, 5] },
                { name: "for a LIMIT alone", offset: null, limit: 2, expected: [1, 2] },
                { name: "for OFFSET and LIMIT", offset: 1, limit: 2, expected: [2, 3] },
                { name: "for LIMIT 0", offset: 0, limit: 0, expected: [] },
                { name: "for a LIMIT beyond the end", offset: null, limit: 10, expected: [1, 2, 3, 4, 5] },
                { name: "for an OFFSET beyond the end", offset: 10, limit: null, expected: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineModifiers.applyLimitOffset(
                        testCase.offset,
                        testCase.limit,
                        [1, 2, 3, 4, 5],
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("via a query", () => {
            it("... should return at most LIMIT solutions (Limit1)", async () => {
                const engine = await prefixed.engineWith(`
                    _:x foaf:name 'Alice' .
                    _:x foaf:mbox <mailto:alice@example.com> .
                    _:y foaf:name 'Alice' .
                    _:y foaf:mbox <mailto:asmith@example.com> .
                    _:z foaf:name 'Alice' .
                    _:z foaf:mbox <mailto:alice.smith@example.com> .
                `);
                const query = "SELECT ?name WHERE { ?x foaf:name ?name } LIMIT 2";

                const rows = await prefixed.queryRows(engine, query, ["name"]);

                expect(rows).toEqual(["name=Alice", "name=Alice"]);
            });
        });
    });

    describe("#applyModifier()", () => {
        describe("... should return the solutions unchanged without DISTINCT", () => {
            [
                { name: "for no modifier", modifier: null },
                { name: "for REDUCED", modifier: "REDUCED" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const solutions = [{ x: iri(NS.ex + "a") }, { x: iri(NS.ex + "a") }];

                    const result = QueryEngineModifiers.applyModifier(testCase.modifier, solutions);

                    expect(result).toBe(solutions);
                });
            });
        });

        // solutions: two solutions; count: how many DISTINCT keeps
        describe("... should keep one solution per distinct term with DISTINCT", () => {
            [
                { name: "for equal literals", solutions: [{ x: literal("a") }, { x: literal("a") }], count: 1 },
                {
                    name: "for literals with different languages",
                    solutions: [{ x: literal("a", null, "en") }, { x: literal("a", null, "de") }],
                    count: 2,
                },
                {
                    name: "for literals with different datatypes",
                    solutions: [{ x: literal("1", NS.xsd + "integer") }, { x: literal("1", NS.xsd + "string") }],
                    count: 2,
                },
                {
                    name: "for equal IRIs",
                    solutions: [{ x: iri(NS.ex + "a") }, { x: iri(NS.ex + "a") }],
                    count: 1,
                },
                {
                    name: "for different blank nodes",
                    solutions: [{ x: blank("_:b1") }, { x: blank("_:b2") }],
                    count: 2,
                },
                { name: "for unbound values", solutions: [{ x: null }, { x: null }], count: 1 },
                { name: "for an unbound and a bound value", solutions: [{ x: null }, { x: literal("a") }], count: 2 },
                { name: "for equal stored term IDs", solutions: [{ x: 1 }, { x: 1 }], count: 1 },
                { name: "for different stored term IDs", solutions: [{ x: 1 }, { x: 2 }], count: 2 },
                {
                    name: "for the same texts split differently between two variables",
                    solutions: [
                        { x: literal("ab"), y: literal("c") },
                        { x: literal("a"), y: literal("bc") },
                    ],
                    count: 2,
                },
                {
                    name: "for a literal with a language and one with the tag in its text",
                    solutions: [{ x: literal("a", null, "en") }, { x: literal("aen") }],
                    count: 2,
                },
                {
                    name: "for the same value bound to different variables",
                    solutions: [
                        { x: literal("a"), y: null },
                        { x: null, y: literal("a") },
                    ],
                    count: 2,
                },
                { name: "for different values that are no terms", solutions: [{ x: "a" }, { x: "b" }], count: 2 },
                {
                    name: "for a computed number and its stored form",
                    solutions: [
                        { x: literal(Number.POSITIVE_INFINITY, NS.xsd + "double") },
                        { x: literal("INF", NS.xsd + "double") },
                    ],
                    count: 1,
                },
                {
                    name: "for a simple literal and its xsd:string form",
                    solutions: [{ x: literal("a") }, { x: literal("a", NS.xsd + "string") }],
                    count: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryEngineModifiers.applyModifier("DISTINCT", testCase.solutions);

                    expect(result.length).toBe(testCase.count);
                });
            });
        });

        it("... should keep the first of equal solutions in input order with DISTINCT", () => {
            const solutions = [{ x: literal("a") }, { x: literal("b") }, { x: literal("a") }];

            const result = QueryEngineModifiers.applyModifier("DISTINCT", solutions);

            expect(result.length).toBe(2);
            expect(result[0]).toBe(solutions[0]);
            expect(result[1]).toBe(solutions[1]);
        });

        describe("via a query", () => {
            it("... should remove duplicate solutions with DISTINCT (OptionalDistinct1)", async () => {
                const engine = await prefixed.engineWith(`
                    _:x foaf:name 'Alice' .
                    _:x foaf:mbox <mailto:alice@example.com> .
                    _:y foaf:name 'Alice' .
                    _:y foaf:mbox <mailto:asmith@example.com> .
                    _:z foaf:name 'Alice' .
                    _:z foaf:mbox <mailto:alice.smith@example.com> .
                `);
                const query = "SELECT DISTINCT ?name WHERE { ?x foaf:name ?name }";

                const rows = await prefixed.queryRows(engine, query, ["name"]);

                expect(rows).toEqual(["name=Alice"]);
            });

            // query: SELECT DISTINCT over expression aliases; rows: the solutions it keeps, sorted (a row has no
            // language tag)
            describe("... should keep different solutions of expression aliases apart with DISTINCT", () => {
                [
                    {
                        name: "for the same texts split differently between two variables",
                        query: "SELECT DISTINCT (STR(?a) AS ?x) (STR(?b) AS ?y) { ?s :p ?a ; :q ?b }",
                        variables: ["x", "y"],
                        rows: ["x=a y=bc", "x=ab y=c"],
                    },
                    {
                        name: "for a literal with a language and one with the tag in its text",
                        query: "SELECT DISTINCT (?a AS ?x) { ?s :r ?a }",
                        variables: ["x"],
                        rows: ["x=a", "x=aen"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(
                            ':s1 :p "ab" ; :q "c" . :s2 :p "a" ; :q "bc" . :s3 :r "a"@en . :s4 :r "aen"',
                        );

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            it("... should keep one of a simple literal and its xsd:string form with DISTINCT", async () => {
                const engine = await createEngine();
                const query = 'SELECT DISTINCT ?x { { BIND("a" AS ?x) } UNION { BIND("a"^^xsd:string AS ?x) } }';

                const rows = await queryRows(engine, query, ["x"]);

                expect(rows).toEqual(["x=a"]);
            });
        });
    });

    describe("#applyOrderBy()", () => {
        describe("... should return the solutions unchanged without ORDER BY", () => {
            [
                { name: "for no order", order: null },
                { name: "for an empty order", order: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const solutions = [{ x: literal("b") }, { x: literal("a") }];

                    const result = await applyOrderByPromise(engine, testCase.order, solutions);

                    expect(result).toBe(solutions);
                });
            });
        });

        it("... should order the solutions by the keys in turn", async () => {
            const engine = await createEngine();
            const order = selectUnit("SELECT * {} ORDER BY ?x DESC(?y)").order;
            const solutions = [
                { x: literal("b"), y: literal("1", NS.xsd + "integer") },
                { x: literal("a"), y: literal("2", NS.xsd + "integer") },
                { x: literal("a"), y: literal("10", NS.xsd + "integer") },
            ];

            const result = await applyOrderByPromise(engine, order, solutions);

            expect(result).toEqual([solutions[2], solutions[1], solutions[0]]);
        });

        it("... should keep the input order of solutions with equal keys", async () => {
            const engine = await createEngine();
            const order = selectUnit("SELECT * {} ORDER BY ?x").order;
            const solutions = [
                { x: literal("a"), id: 1 },
                { x: literal("a"), id: 2 },
                { x: literal("a"), id: 3 },
            ];

            const result = await applyOrderByPromise(engine, order, solutions);
            const ids = result.map((solution) => solution.id);

            expect(ids).toEqual([1, 2, 3]);
        });

        it("... should pass on an error of an EXISTS evaluation", async () => {
            const engine = await createEngine();
            const order = executableUnit("SELECT * {} ORDER BY EXISTS { ?s ?p ?o }").order;
            spyOn(engine, "executeSelectUnit").and.callFake((projection, dataset, pattern, env, callback) => {
                callback(new Error("evaluation failed"));
            });

            const err = await rejection(applyOrderByPromise(engine, order, [{ s: iri(NS.ex + "a") }]));

            expect(err && err.message).toBe("evaluation failed");
        });

        describe("via a query", () => {
            // data: the triples inserted into the default graph; rows: the expected results, in order
            [
                {
                    name: "... should order solutions ascending (OrderBy1)",
                    data: `
                        _:x foaf:name 'Bob' .
                        _:x foaf:mbox <mailto:alice@example.com> .
                        _:y foaf:name 'Alice' .
                        _:y foaf:mbox <mailto:asmith@example.com> .
                        _:z foaf:name 'Marie' .
                        _:z foaf:mbox <mailto:alice.smith@example.com> .
                    `,
                    query: "SELECT ?name WHERE { ?x foaf:name ?name } ORDER BY ?name",
                    variables: ["name"],
                    rows: ["name=Alice", "name=Bob", "name=Marie"],
                },
                {
                    name: "... should order solutions descending (OrderBy2)",
                    data: `
                        _:x foaf:name 'Bob' .
                        _:x foaf:mbox <mailto:alice@example.com> .
                        _:y foaf:name 'Alice' .
                        _:y foaf:mbox <mailto:asmith@example.com> .
                        _:z foaf:name 'Marie' .
                        _:z foaf:mbox <mailto:alice.smith@example.com> .
                    `,
                    query: "SELECT ?name WHERE { ?x foaf:name ?name } ORDER BY DESC(?name)",
                    variables: ["name"],
                    rows: ["name=Marie", "name=Bob", "name=Alice"],
                },
                {
                    name: "... should order IRIs with ASC (OrderBy3)",
                    data: `
                        _:x foaf:name 'Bob' .
                        _:x foaf:mbox <mailto:bob@example.com> .
                        _:y foaf:name 'Alice' .
                        _:y foaf:mbox <mailto:alice@example.com> .
                        _:z foaf:name 'Marie' .
                        _:z foaf:mbox <mailto:marie@example.com> .
                    `,
                    query: "SELECT ?mbox WHERE { ?x foaf:mbox ?mbox } ORDER BY ASC(?mbox)",
                    variables: ["mbox"],
                    rows: [
                        "mbox=mailto:alice@example.com",
                        "mbox=mailto:bob@example.com",
                        "mbox=mailto:marie@example.com",
                    ],
                },
                {
                    name: "... should order by several keys (OrderBy4)",
                    data: `
                        _:x foaf:name 'Bob' .
                        _:x foaf:test1 'b' .
                        _:y foaf:name 'Alice' .
                        _:y foaf:test1 'a' .
                        _:z foaf:name 'Marie' .
                        _:z foaf:test1 'a' .
                    `,
                    query: "SELECT ?name WHERE { ?x foaf:test1 ?test . ?x foaf:name ?name } ORDER BY ASC(?test) ASC(?name)",
                    variables: ["name"],
                    rows: ["name=Alice", "name=Marie", "name=Bob"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await prefixed.engineWith(testCase.data);

                    const rows = await prefixed.queryRows(engine, testCase.query, testCase.variables);

                    expect(rows).toEqual(testCase.rows);
                });
            });

            // :a and :c have :q, :b has none, without ORDER BY in the order b, a, c; false orders before true, equal
            // keys keep their order
            describe("... should order by the value of EXISTS", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s { ?s :p ?o } ORDER BY DESC(EXISTS { ?s :q ?o })",
                        rows: ["s=a", "s=c", "s=b"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s { ?s :p ?o } ORDER BY NOT EXISTS { ?s :q ?o }",
                        rows: ["s=a", "s=c", "s=b"],
                    },
                    {
                        name: "for EXISTS in a later key",
                        query: "SELECT ?s { ?s :p ?o } ORDER BY DESC(?o > 0) DESC(EXISTS { ?s :q ?o })",
                        rows: ["s=a", "s=c", "s=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2 . :c :p 3 . :c :q 3");

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // an aggregate is a BuiltInCall, which an ORDER BY condition can be without brackets (SPARQL 1.1 [121])
            it("... should order the groups by an aggregate without brackets", async () => {
                const engine = await engineWith(":a :p 1, 2, 3 . :b :p 1 . :c :p 1, 2");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?o } GROUP BY ?s ORDER BY COUNT(?o)", ["s"]);

                expect(rows).toEqual(["s=b", "s=c", "s=a"]);
            });
        });
    });

    describe("#applySingleOrderBy()", () => {
        it("... should evaluate each ORDER BY expression on the solution, undefined for an unbound variable", async () => {
            const engine = await createEngine();
            const order = selectUnit("SELECT * {} ORDER BY ?x STR(?y) ?unbound").order;
            const bindings = { x: iri(NS.ex + "a"), y: iri(NS.ex + "b") };

            const result = await applySingleOrderByPromise(engine, order, bindings);

            expect(result.binding).toBe(bindings);
            expect(result.value).toEqual([iri(NS.ex + "a"), literal(NS.ex + "b"), undefined]);
        });
    });

    describe("#compareFilteredBindings()", () => {
        // compares the values of one ORDER BY key, as applySingleOrderBy gives them
        const compare = (engine, termA, termB, direction) =>
            engine.compareFilteredBindings(
                { value: [termA] },
                { value: [termB] },
                [{ direction: direction }],
                queryEnv(),
            );

        // a sorts before b, ascending
        const UNBOUND_BLANK = { a: null, b: blank("_:b1") };
        const BLANK_IRI = { a: blank("_:b1"), b: iri(NS.ex + "a") };
        const IRI_SIMPLE = { a: iri(NS.ex + "z"), b: literal("a") };
        const SIMPLE_TYPED = { a: literal("z"), b: literal("1", NS.xsd + "integer") };
        const SIMPLE_STRING = { a: literal("a"), b: literal("b", NS.xsd + "string") };
        const TAGGED_SIMPLE = { a: literal("a", null, "en"), b: literal("b") };
        const INTEGERS = { a: literal("2", NS.xsd + "integer"), b: literal("10", NS.xsd + "integer") };

        describe("... should give -1 ascending", () => {
            [
                { name: "for unbound before a blank node", first: UNBOUND_BLANK.a, second: UNBOUND_BLANK.b },
                { name: "for a blank node before an IRI", first: BLANK_IRI.a, second: BLANK_IRI.b },
                { name: "for an IRI before a simple literal", first: IRI_SIMPLE.a, second: IRI_SIMPLE.b },
                { name: "for a simple literal before a typed literal", first: SIMPLE_TYPED.a, second: SIMPLE_TYPED.b },
                {
                    name: "for an xsd:string like a simple literal, by value",
                    first: SIMPLE_STRING.a,
                    second: SIMPLE_STRING.b,
                },
                {
                    name: "for a language-tagged like a simple literal, by value",
                    first: TAGGED_SIMPLE.a,
                    second: TAGGED_SIMPLE.b,
                },
                { name: "for numbers by value, not by lexical form", first: INTEGERS.a, second: INTEGERS.b },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = compare(engine, testCase.first, testCase.second, "ASC");

                    expect(result).toBe(-1);
                });
            });
        });

        describe("... should give 1 ascending", () => {
            [
                { name: "for a blank node after unbound", first: UNBOUND_BLANK.b, second: UNBOUND_BLANK.a },
                { name: "for an IRI after a blank node", first: BLANK_IRI.b, second: BLANK_IRI.a },
                { name: "for a simple literal after an IRI", first: IRI_SIMPLE.b, second: IRI_SIMPLE.a },
                { name: "for a typed literal after a simple literal", first: SIMPLE_TYPED.b, second: SIMPLE_TYPED.a },
                {
                    name: "for an xsd:string like a simple literal, by value",
                    first: SIMPLE_STRING.b,
                    second: SIMPLE_STRING.a,
                },
                {
                    name: "for a language-tagged like a simple literal, by value",
                    first: TAGGED_SIMPLE.b,
                    second: TAGGED_SIMPLE.a,
                },
                { name: "for numbers by value, not by lexical form", first: INTEGERS.b, second: INTEGERS.a },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = compare(engine, testCase.first, testCase.second, "ASC");

                    expect(result).toBe(1);
                });
            });
        });

        describe("... should give 1 descending", () => {
            [
                { name: "for unbound before a blank node", first: UNBOUND_BLANK.a, second: UNBOUND_BLANK.b },
                { name: "for a blank node before an IRI", first: BLANK_IRI.a, second: BLANK_IRI.b },
                { name: "for an IRI before a simple literal", first: IRI_SIMPLE.a, second: IRI_SIMPLE.b },
                { name: "for a simple literal before a typed literal", first: SIMPLE_TYPED.a, second: SIMPLE_TYPED.b },
                {
                    name: "for an xsd:string like a simple literal, by value",
                    first: SIMPLE_STRING.a,
                    second: SIMPLE_STRING.b,
                },
                {
                    name: "for a language-tagged like a simple literal, by value",
                    first: TAGGED_SIMPLE.a,
                    second: TAGGED_SIMPLE.b,
                },
                { name: "for numbers by value, not by lexical form", first: INTEGERS.a, second: INTEGERS.b },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = compare(engine, testCase.first, testCase.second, "DESC");

                    expect(result).toBe(1);
                });
            });
        });

        describe("... should give 0", () => {
            [
                { name: "for equal terms", a: literal("a"), b: literal("a") },
                { name: "for two unbound values", a: null, b: null },
                { name: "for two different blank nodes", a: blank("_:b1"), b: blank("_:b2") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = compare(engine, testCase.a, testCase.b, "ASC");

                    expect(result).toBe(0);
                });
            });
        });

        // the first keys are equal, the second key is DESC
        describe("... should compare the next key when the first ones are equal", () => {
            const smaller = { value: [literal("a"), literal("1", NS.xsd + "integer")] };
            const greater = { value: [literal("a"), literal("2", NS.xsd + "integer")] };
            [
                { name: "for a smaller second key first", first: smaller, second: greater, expected: 1 },
                { name: "for a greater second key first", first: greater, second: smaller, expected: -1 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const order = [{ direction: "ASC" }, { direction: "DESC" }];

                    const result = engine.compareFilteredBindings(testCase.first, testCase.second, order, queryEnv());

                    expect(result).toBe(testCase.expected);
                });
            });
        });

        describe("via a query", () => {
            // query: orders the values of ?v; rows: the expected results, in order. The store holds an xsd:string as a
            // simple literal: a cast of a tagged literal gives the xsd:string form, which results give as a simple
            // literal (sorted as a typed literal, it would come after "b").
            describe("... should order typed literals by value (OrderByTypedValues)", () => {
                [
                    {
                        name: "for xsd:string together with simple literals, by value, not by lexical form",
                        query: "SELECT ?v { { :a :s ?v } UNION { :a :c ?o BIND(xsd:string(STR(?o)) AS ?v) } } ORDER BY ?v",
                        rows: ["v=a", "v=ab", "v=b"],
                    },
                    {
                        name: "for invalid dates by lexical form, whatever the input order",
                        query: "SELECT ?v { :a :x ?v } ORDER BY ?v",
                        rows: ["v=2020-01-01^^date", "v=bar^^date", "v=foo^^date"],
                    },
                    {
                        name: "for booleans",
                        query: "SELECT ?v { :a :b ?v } ORDER BY ?v",
                        rows: ["v=false^^boolean", "v=1^^boolean"],
                    },
                    {
                        name: "for dateTimes in different time zones",
                        query: "SELECT ?v { :a :t ?v } ORDER BY ?v",
                        rows: ["v=2020-01-01T10:00:00+05:00^^dateTime", "v=2020-01-01T06:00:00Z^^dateTime"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            :a :s "b" ; :c "ab"@de , "a"@de .
                            :a :x "foo"^^xsd:date , "2020-01-01"^^xsd:date , "bar"^^xsd:date .
                            :a :b "1"^^xsd:boolean , "false"^^xsd:boolean .
                            :a :t "2020-01-01T10:00:00+05:00"^^xsd:dateTime , "2020-01-01T06:00:00Z"^^xsd:dateTime
                        `);

                        const rows = await queryRows(engine, testCase.query, ["v"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // unbound values and blank nodes are equal among themselves: the second key ?s decides. The xsd:string of
            // :s3 comes from a cast of a tagged literal, as the store holds an xsd:string as a simple literal; results
            // give it as a simple literal.
            describe("... should order unbound values, blank nodes, IRIs, simple literals, then typed literals (OrderByKinds)", () => {
                [
                    {
                        name: "ascending",
                        order: "?o ?s",
                        rows: [
                            "s=s6 o=-",
                            "s=s7 o=-",
                            "s=s5 o=_:",
                            "s=s8 o=_:",
                            "s=s4 o=iri",
                            "s=s3 o=a",
                            "s=s2 o=b",
                            "s=s9 o=c",
                            "s=s1 o=2^^integer",
                        ],
                    },
                    {
                        name: "descending",
                        order: "DESC(?o) ?s",
                        rows: [
                            "s=s1 o=2^^integer",
                            "s=s9 o=c",
                            "s=s2 o=b",
                            "s=s3 o=a",
                            "s=s4 o=iri",
                            "s=s5 o=_:",
                            "s=s8 o=_:",
                            "s=s6 o=-",
                            "s=s7 o=-",
                        ],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(`
                            :s1 :v 2 .
                            :s2 :v "b" .
                            :s3 :w "a"@de .
                            :s4 :v :iri .
                            :s5 :v _:b .
                            :s6 :p :x .
                            :s7 :p :x .
                            :s8 :v _:c .
                            :s9 :v "c"@en
                        `);

                        const rows = await queryRows(
                            engine,
                            "SELECT ?s ?o { ?s ?p ?any OPTIONAL { { ?s :v ?o } UNION { ?s :w ?a BIND(xsd:string(STR(?a)) AS ?o) } } } ORDER BY " +
                                testCase.order,
                            ["s", "o"],
                        );

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#extendBindings()", () => {
        describe("... should return the solutions unchanged without aliases", () => {
            [
                { name: "for SELECT * {}", query: "SELECT * {}" },
                { name: "for SELECT ?x {}", query: "SELECT ?x {}" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const projection = selectUnit(testCase.query).projection;
                    const solutions = [{ x: iri(NS.ex + "a") }];

                    const result = await extendBindingsPromise(engine, projection, solutions);

                    expect(result).toBe(solutions);
                });
            });
        });

        // parseSelect gives ASK and CONSTRUCT an empty SELECT list
        it("... should return the solutions unchanged for an empty SELECT list", async () => {
            const engine = await createEngine();
            const solutions = [{ x: iri(NS.ex + "a") }];

            const result = await extendBindingsPromise(engine, [], solutions);

            expect(result).toBe(solutions);
        });

        it("... should add each alias to a copy of the solution", async () => {
            const engine = await createEngine();
            const projection = selectUnit("SELECT ?x (STR(?x) AS ?s) {}").projection;
            const solutions = [{ x: iri(NS.ex + "a") }];

            const result = await extendBindingsPromise(engine, projection, solutions);

            expect(result).toEqual([{ x: iri(NS.ex + "a"), s: literal(NS.ex + "a") }]);
            expect(result[0]).not.toBe(solutions[0]);
            expect(solutions).toEqual([{ x: iri(NS.ex + "a") }]);
        });

        it("... should leave an alias unbound when its expression gives an error", async () => {
            const engine = await createEngine();
            const projection = selectUnit("SELECT ?x (?x + 1 AS ?e) {}").projection;

            const result = await extendBindingsPromise(engine, projection, [{ x: iri(NS.ex + "a") }]);

            expect(result).toEqual([{ x: iri(NS.ex + "a"), e: null }]);
        });

        // the pattern of an EXISTS may use any variable of the solution, not only those of the expressions
        it("... should evaluate the pattern of an EXISTS with the whole solution", async () => {
            const engine = await createEngine();
            const projection = executableUnit("SELECT (EXISTS { ?s ?p ?o } AS ?e) {}").projection;
            const evaluate = spyOn(engine, "executeSelectUnit").and.callFake(
                (proj, dataset, pattern, env, callback) => {
                    callback(null, []);
                },
            );

            await extendBindingsPromise(engine, projection, [{ s: iri(NS.ex + "a"), y: iri(NS.ex + "b") }]);

            expect(evaluate).toHaveBeenCalledOnceWith(
                jasmine.anything(),
                null,
                jasmine.anything(),
                jasmine.objectContaining({ existsBindings: { s: iri(NS.ex + "a"), y: iri(NS.ex + "b") } }),
                jasmine.any(Function),
            );
        });

        it("... should pass on an error of an EXISTS evaluation", async () => {
            const engine = await createEngine();
            const projection = executableUnit("SELECT (EXISTS { ?s ?p ?o } AS ?e) {}").projection;
            spyOn(engine, "executeSelectUnit").and.callFake((proj, dataset, pattern, env, callback) => {
                callback(new Error("evaluation failed"));
            });

            const err = await rejection(extendBindingsPromise(engine, projection, [{ s: iri(NS.ex + "a") }]));

            expect(err && err.message).toBe("evaluation failed");
        });

        // query: a SELECT whose second expression uses the alias of the first; extended: the solution over x = 1
        describe("... should evaluate an expression on the aliases before it", () => {
            [
                {
                    name: "for an alias",
                    query: "SELECT (STR(?x) AS ?k) (?k AS ?m) {}",
                    extended: { x: literal("1", NS.xsd + "integer"), k: literal("1"), m: literal("1") },
                },
                {
                    name: "for an expression over an alias",
                    query: "SELECT (?x + 1 AS ?k) (?k + 1 AS ?m) {}",
                    extended: {
                        x: literal("1", NS.xsd + "integer"),
                        k: literal("2", NS.xsd + "integer"),
                        m: literal("3", NS.xsd + "integer"),
                    },
                },
                {
                    name: "for an alias left unbound by an error",
                    query: "SELECT (LANG(<http://example/a>) AS ?k) (BOUND(?k) AS ?m) {}",
                    extended: {
                        x: literal("1", NS.xsd + "integer"),
                        k: null,
                        m: literal("false", NS.xsd + "boolean"),
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();
                    const projection = selectUnit(testCase.query).projection;

                    const result = await extendBindingsPromise(engine, projection, [
                        { x: literal("1", NS.xsd + "integer") },
                    ]);

                    expect(result).toEqual([testCase.extended]);
                });
            });
        });

        describe("via a query", () => {
            // rows: the results over :a :p 1 (#542)
            describe("... should evaluate an expression on the aliases before it (projexp03)", () => {
                [
                    {
                        name: "for an alias",
                        query: "SELECT (STR(?o) AS ?k) (?k AS ?m) { ?s :p ?o }",
                        rows: ["k=1 m=1"],
                    },
                    {
                        name: "for an expression over an alias",
                        query: "SELECT (?o + 1 AS ?k) (?k + 1 AS ?m) { ?s :p ?o }",
                        rows: ["k=2^^integer m=3^^integer"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1");

                        const rows = await queryRows(engine, testCase.query, ["k", "m"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should order by a projected expression (OrderByProjectedExpression)", async () => {
                const engine = await engineWith(":b :p 2 . :c :p 3 . :d :p :u");

                const rows = await queryRows(
                    engine,
                    "SELECT ?s (?v * 2 AS ?d) { ?s :p ?v } ORDER BY DESC(?d) LIMIT 2",
                    ["s", "d"],
                );

                expect(rows).toEqual(["s=c d=6^^integer", "s=b d=4^^integer"]);
            });

            // LANG of an IRI and the negation of a string or an IRI are errors; rows: the expected results, in order
            describe("... should bind each projected expression of a solution, leaving one with an error unbound (ProjectedExpressions)", () => {
                [
                    {
                        name: "for expressions without an error",
                        query: "SELECT ?s (STR(?v) AS ?x) (?v AS ?y) { ?s :p ?v } ORDER BY ?s",
                        variables: ["s", "x", "y"],
                        rows: ["s=a x=x y=x", "s=b x=2 y=2^^integer", "s=c x=u y=u"],
                    },
                    {
                        name: "for expressions with an error, keeping the solution",
                        query: "SELECT ?s (LANG(?v) AS ?x) (-?v AS ?z) { ?s :p ?v } ORDER BY ?s",
                        variables: ["s", "x", "z"],
                        rows: ["s=a x=en z=-", "s=b x= z=-2^^integer", "s=c x=- z=-"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(':a :p "x"@en . :b :p 2 . :c :p :u');

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // :a has :q 1, :b has no :q; the pattern of EXISTS sees the whole solution, also variables no other
            // expression uses
            describe("... should bind the value of EXISTS for each solution", () => {
                [
                    {
                        name: "for EXISTS",
                        query: "SELECT ?s (EXISTS { ?s :q ?o } AS ?x) { ?s :p ?o } ORDER BY ?s",
                        rows: ["s=a x=true^^boolean", "s=b x=false^^boolean"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?s (NOT EXISTS { ?s :q ?o } AS ?x) { ?s :p ?o } ORDER BY ?s",
                        rows: ["s=a x=false^^boolean", "s=b x=true^^boolean"],
                    },
                    // the EXISTS pattern sees the alias before it
                    {
                        name: "for an EXISTS on an earlier alias",
                        query: "SELECT ?s (?o AS ?v) (EXISTS { ?s :q ?v } AS ?x) { ?s :p ?o } ORDER BY ?s",
                        rows: ["s=a x=true^^boolean", "s=b x=false^^boolean"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 . :a :q 1 . :b :p 2");

                        const rows = await queryRows(engine, testCase.query, ["s", "x"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // query: a SELECT over a blank node of the store, as an OID (?s) or as a term (the alias ?t)
            describe("... should match a blank node of the store in EXISTS", () => {
                [
                    {
                        name: "for a variable of the pattern",
                        query: "SELECT ?o (EXISTS { ?s :q ?o } AS ?x) { ?s :p ?o } ORDER BY ?o",
                    },
                    {
                        name: "for an earlier alias",
                        query: "SELECT ?o (?s AS ?t) (EXISTS { ?t :q ?o } AS ?x) { ?s :p ?o } ORDER BY ?o",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith("_:x :p 1 . _:x :q 1 . :b :p 2");

                        const rows = await queryRows(engine, testCase.query, ["o", "x"]);

                        expect(rows).toEqual(["o=1^^integer x=true^^boolean", "o=2^^integer x=false^^boolean"]);
                    });
                });
            });
        });
    });

    describe("#projectBindings()", () => {
        it("... should keep only the projected variables and aliases, in projection order", () => {
            const unit = executableUnit("SELECT ?s ?x (STR(?x) AS ?a) {}");

            const result = QueryEngineModifiers.projectBindings(unit, [{ x: 1, a: 2, other: 3, s: 4 }]);
            const names = Object.keys(result[0]);

            expect(result).toEqual([{ s: 4, x: 1, a: 2 }]);
            expect(names).toEqual(["s", "x", "a"]);
        });

        it("... should project a variable missing from the solution as undefined", () => {
            const unit = executableUnit("SELECT ?x ?missing {}");

            const result = QueryEngineModifiers.projectBindings(unit, [{ x: 1 }]);
            const names = Object.keys(result[0]);

            expect(names).toEqual(["x", "missing"]);
            expect(result[0].missing).toBe(undefined);
        });

        it("... should project the variables in scope of the pattern for SELECT *, in order, missing ones as undefined", () => {
            const unit = executableUnit("SELECT * { ?s :p ?x OPTIONAL { ?s :q ?y } }");

            const result = QueryEngineModifiers.projectBindings(unit, [{ x: 1, other: 2, s: 3 }]);
            const names = Object.keys(result[0]);

            expect(names).toEqual(["s", "x", "y"]);
            expect(result[0].y).toBe(undefined);
        });

        describe("... should return the solutions of other units unchanged", () => {
            [
                { name: "for ASK", query: "ASK { ?s :p ?o }" },
                { name: "for CONSTRUCT", query: "CONSTRUCT { ?s :p ?o } WHERE { ?s :p ?o }" },
                { name: "for the WHERE part of an update", query: "DELETE { ?s :p ?o } WHERE { ?s :p ?o }" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = executableUnit(testCase.query);
                    const solutions = [{ s: 1 }];

                    const result = QueryEngineModifiers.projectBindings(unit, solutions);

                    expect(result).toBe(solutions);
                });
            });
        });
    });
});
