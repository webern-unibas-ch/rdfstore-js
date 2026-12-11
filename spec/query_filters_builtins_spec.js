const QueryFilters = require("../src/query_filters").QueryFilters;
const QueryFiltersBuiltins = require("../src/query_filters_builtins");
const { solutionKey } = require("../src/query_filters_base");
const { createEngine, engineWith, queryEnv, queryResults, queryRows, selectUnit } = require("./helpers/engine_helper");
const { blank, integer, iri, literal, NS, variable } = require("./helpers/term_helper");

// the effective boolean values and the error value, as the functions return them
const TRUE = literal(true, NS.xsd + "boolean");
const FALSE = literal(false, NS.xsd + "boolean");
const ERROR = literal(null, "https://github.com/antoniogarrote/js-tools/types#error");

// the expression of a projection, as the parser gives it: expression("STR(?x)")
const expression = (text) => selectUnit("SELECT (" + text + " AS ?v) {}").projection[0].expression;

// the name and the arguments of a built-in call, as runBuiltInCall takes them
const builtInCall = (text) => {
    const call = expression(text);
    return [call.builtincall, call.args];
};

describe("QueryFiltersBuiltins", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersBuiltins).sort();

        expect(names).toEqual(["runBuiltInCall", "runRegex", "runUnaryExpression"]);
    });

    describe("#runBuiltInCall()", () => {
        // EXISTS and NOT EXISTS get the results checkFilters computed, by solution
        describe("... should return the result computed for the solution", () => {
            ["exists", "notexists"].forEach((name) => {
                it("for " + name, () => {
                    const bindings = { s: iri(NS.ex + "a") };
                    const args = { [solutionKey(bindings)]: FALSE };

                    const result = QueryFilters.runBuiltInCall(name, args, bindings, null, null, queryEnv());

                    expect(result).toEqual(FALSE);
                });
            });
        });

        it("... should pass on an error of an argument", () => {
            const [name, args] = builtInCall("STR(-?x)");

            const result = QueryFilters.runBuiltInCall(name, args, { x: literal("a") }, null, null, queryEnv());

            expect(result).toEqual(ERROR);
        });

        // call: the name and the arguments, as builtInCall gives them
        describe("... should return the value of the built-in", () => {
            const datatype = (type) => ({ token: "uri", value: type, prefix: null, suffix: null });
            const typeObject = iri(NS.xsd + "integer");
            [
                {
                    name: "for STR of a language-tagged literal",
                    call: builtInCall("STR(?x)"),
                    bindings: { x: literal("x", null, "en") },
                    expected: literal("x"),
                },
                {
                    name: "for STR of an IRI",
                    call: builtInCall("STR(?x)"),
                    bindings: { x: iri(NS.ex + "a") },
                    expected: literal(NS.ex + "a"),
                },
                // SPARQL makes it an error
                {
                    name: "for STR of a blank node, false",
                    call: builtInCall("STR(?x)"),
                    bindings: { x: blank("_:b") },
                    expected: FALSE,
                },
                {
                    name: "for LANG of a language-tagged literal",
                    call: builtInCall("LANG(?x)"),
                    bindings: { x: literal("x", null, "en") },
                    expected: literal("en"),
                },
                {
                    name: "for LANG of a literal without a tag, the empty string",
                    call: builtInCall("LANG(?x)"),
                    bindings: { x: literal("x") },
                    expected: literal(""),
                },
                {
                    name: "for DATATYPE of a typed literal",
                    call: builtInCall("DATATYPE(?x)"),
                    bindings: { x: integer("1") },
                    expected: datatype(NS.xsd + "integer"),
                },
                {
                    name: "for DATATYPE of a literal whose type is a term",
                    call: builtInCall("DATATYPE(?x)"),
                    bindings: { x: literal("1", typeObject) },
                    expected: typeObject,
                },
                {
                    name: "for DATATYPE of a simple literal, xsd:string",
                    call: builtInCall("DATATYPE(?x)"),
                    bindings: { x: literal("x") },
                    expected: datatype(NS.xsd + "string"),
                },
                {
                    name: "for isLITERAL of a literal",
                    call: builtInCall("isLITERAL(?x)"),
                    bindings: { x: literal("x") },
                    expected: TRUE,
                },
                {
                    name: "for isLITERAL of an IRI",
                    call: builtInCall("isLITERAL(?x)"),
                    bindings: { x: iri(NS.ex + "a") },
                    expected: FALSE,
                },
                {
                    name: "for isBLANK of a blank node",
                    call: builtInCall("isBLANK(?x)"),
                    bindings: { x: blank("_:b") },
                    expected: TRUE,
                },
                {
                    name: "for isBLANK of a literal",
                    call: builtInCall("isBLANK(?x)"),
                    bindings: { x: literal("x") },
                    expected: FALSE,
                },
                {
                    name: "for isURI of an IRI",
                    call: builtInCall("isURI(?x)"),
                    bindings: { x: iri(NS.ex + "a") },
                    expected: TRUE,
                },
                {
                    name: "for isURI of a blank node",
                    call: builtInCall("isURI(?x)"),
                    bindings: { x: blank("_:b") },
                    expected: FALSE,
                },
                // the parser gives isIRI as isuri; isiri comes only from a direct call
                {
                    name: "for isiri of an IRI",
                    call: ["isiri", builtInCall("isIRI(?x)")[1]],
                    bindings: { x: iri(NS.ex + "a") },
                    expected: TRUE,
                },
                {
                    name: "for sameTerm of the same IRI",
                    call: builtInCall("sameTerm(?x, ?y)"),
                    bindings: { x: iri(NS.ex + "a"), y: iri(NS.ex + "a") },
                    expected: TRUE,
                },
                {
                    name: "for sameTerm of different IRIs",
                    call: builtInCall("sameTerm(?x, ?y)"),
                    bindings: { x: iri(NS.ex + "a"), y: iri(NS.ex + "b") },
                    expected: FALSE,
                },
                // RDFTermEquality gives an error for them: they might be the same value
                {
                    name: "for sameTerm of different literals of an unknown type, false",
                    call: builtInCall("sameTerm(?x, ?y)"),
                    bindings: { x: literal("a", NS.ex + "t"), y: literal("b", NS.ex + "t") },
                    expected: FALSE,
                },
                {
                    name: "for langMatches of a tag and *",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: literal("en"), y: literal("*") },
                    expected: TRUE,
                },
                {
                    name: "for langMatches of no tag and *",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: literal(""), y: literal("*") },
                    expected: FALSE,
                },
                {
                    name: "for langMatches of a tag and the same range in another case",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: literal("EN"), y: literal("en") },
                    expected: TRUE,
                },
                {
                    name: "for langMatches of a tag and a range of its first subtag",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: literal("en-US"), y: literal("EN") },
                    expected: TRUE,
                },
                {
                    name: "for langMatches of a tag that only starts with the range",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: literal("english"), y: literal("en") },
                    expected: FALSE,
                },
                {
                    name: "for BOUND of a bound variable",
                    call: builtInCall("BOUND(?x)"),
                    bindings: { x: literal("x") },
                    expected: TRUE,
                },
                {
                    name: "for BOUND of an unbound variable",
                    call: builtInCall("BOUND(?x)"),
                    bindings: {},
                    expected: FALSE,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runBuiltInCall(
                        ...testCase.call,
                        testCase.bindings,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                {
                    name: "for LANG of an IRI",
                    call: builtInCall("LANG(?x)"),
                    bindings: { x: iri(NS.ex + "a") },
                },
                {
                    name: "for DATATYPE of a language-tagged literal",
                    call: builtInCall("DATATYPE(?x)"),
                    bindings: { x: literal("x", null, "en") },
                },
                {
                    name: "for DATATYPE of an IRI",
                    call: builtInCall("DATATYPE(?x)"),
                    bindings: { x: iri(NS.ex + "a") },
                },
                {
                    name: "for langMatches of an IRI",
                    call: builtInCall("langMatches(?x, ?y)"),
                    bindings: { x: iri(NS.ex + "a"), y: literal("*") },
                },
                {
                    name: "for BOUND of no variable",
                    call: ["bound", [variable(null)]],
                    bindings: {},
                },
                {
                    name: "for BNODE of a number",
                    call: builtInCall("BNODE(?x)"),
                    bindings: { x: integer("1") },
                },
                {
                    name: "for BNODE of a language-tagged literal",
                    call: builtInCall("BNODE(?x)"),
                    bindings: { x: literal("k", null, "en") },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runBuiltInCall(
                        ...testCase.call,
                        testCase.bindings,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(ERROR);
                });
            });
        });

        // the first blank node of a new engine is _:bnode1
        describe("... should give a new blank node for BNODE", () => {
            [
                { name: "for no argument", call: builtInCall("BNODE()"), bindings: {} },
                { name: "for a simple literal", call: builtInCall("BNODE(?x)"), bindings: { x: literal("k") } },
                {
                    name: "for an xsd:string",
                    call: builtInCall("BNODE(?x)"),
                    bindings: { x: literal("k", NS.xsd + "string") },
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    const result = QueryFilters.runBuiltInCall(
                        ...testCase.call,
                        testCase.bindings,
                        engine,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(blank("_:bnode1"));
                });
            });
        });

        it("... should give the same blank node for the same string within a solution", async () => {
            const engine = await createEngine();
            const [name, args] = builtInCall("BNODE(?x)");
            const bindings = { x: literal("k") };

            const first = QueryFilters.runBuiltInCall(name, args, bindings, engine, null, queryEnv());
            const second = QueryFilters.runBuiltInCall(name, args, bindings, engine, null, queryEnv());

            expect(first).toEqual(blank("_:bnode1"));
            expect(second).toEqual(first);
        });

        it("... should give another blank node for the same string in another solution", async () => {
            const engine = await createEngine();
            const [name, args] = builtInCall("BNODE(?x)");

            const first = QueryFilters.runBuiltInCall(name, args, { x: literal("k") }, engine, null, queryEnv());
            const second = QueryFilters.runBuiltInCall(name, args, { x: literal("k") }, engine, null, queryEnv());

            expect(first).toEqual(blank("_:bnode1"));
            expect(second).toEqual(blank("_:bnode2"));
        });

        // parseQueryString rejects the built-ins runBuiltInCall doesn't handle
        it("... should throw for an unknown built-in", () => {
            const call = () => QueryFilters.runBuiltInCall("unknown", [], {}, null, null, queryEnv());

            expect(call).toThrowError("Unknown builtin call unknown");
        });

        describe("via a query", () => {
            // data: a literal, an IRI and a blank node as objects of :a
            describe("... should evaluate the built-in", () => {
                const data = ':a :p "x"@en , :b , _:c';
                [
                    {
                        name: "for isLITERAL",
                        query: "SELECT ?o { :a :p ?o FILTER(isLiteral(?o)) }",
                        variables: ["o"],
                        rows: ["o=x"],
                    },
                    {
                        name: "for isIRI",
                        query: "SELECT ?o { :a :p ?o FILTER(isIRI(?o)) }",
                        variables: ["o"],
                        rows: ["o=b"],
                    },
                    {
                        name: "for isBLANK",
                        query: "SELECT ?o { :a :p ?o FILTER(isBlank(?o)) }",
                        variables: ["o"],
                        rows: ["o=_:"],
                    },
                    {
                        name: "for sameTerm",
                        query: "SELECT ?o { :a :p ?o FILTER(sameTerm(?o, :b)) }",
                        variables: ["o"],
                        rows: ["o=b"],
                    },
                    {
                        name: "for LANG",
                        query: "SELECT (LANG(?o) AS ?l) { :a :p ?o FILTER(isLiteral(?o)) }",
                        variables: ["l"],
                        rows: ["l=en"],
                    },
                    {
                        name: "for langMatches",
                        query: 'SELECT ?o { :a :p ?o FILTER(langMatches(LANG(?o), "EN")) }',
                        variables: ["o"],
                        rows: ["o=x"],
                    },
                    {
                        name: "for BOUND",
                        query: "SELECT ?o { :a :p ?o OPTIONAL { ?o :q ?x } FILTER(!BOUND(?x)) } ORDER BY ?o",
                        variables: ["o"],
                        rows: ["o=_:", "o=b", "o=x"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            describe("... should return a computed term without null fields, like a stored one", () => {
                [
                    {
                        name: "for STR of a language-tagged literal",
                        query: 'SELECT ?v { BIND(STR("x"@en) AS ?v) }',
                        expected: literal("x"),
                    },
                    {
                        name: "for the URI of DATATYPE",
                        query: 'SELECT ?v { BIND(DATATYPE("x") AS ?v) }',
                        expected: iri(NS.xsd + "string"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await queryResults(engine, testCase.query);
                        expect(results.length).toBe(1);
                        expect(results[0].v).toEqual(testCase.expected);
                    });
                });
            });

            it("... should return STR of a stored simple literal equal to the literal itself", async () => {
                const engine = await engineWith(':a :p "x"');

                const results = await queryResults(engine, "SELECT ?o (STR(?o) AS ?v) { :a :p ?o }");
                expect(results.length).toBe(1);
                expect(results[0].v).toEqual(results[0].o);
            });

            // data: two solutions of ?s :p ?o
            describe("BNODE (BNodeFunction)", () => {
                const data = ":a :p 1 . :b :p 2";

                // the labels of the variables' values, null for a value that is no blank node
                const blankLabels = (results, variables) =>
                    results.flatMap((result) =>
                        variables.map((v) => (result[v]?.token === "blank" ? result[v].value : null)),
                    );

                // count: the number of blank nodes the query gives, all different
                describe("... should give a new blank node per call", () => {
                    [
                        {
                            name: "for two calls in one solution",
                            query: "SELECT ?x ?y { ?s :p ?o BIND(BNODE() AS ?x) BIND(BNODE() AS ?y) }",
                            variables: ["x", "y"],
                            count: 4,
                        },
                        {
                            name: "for a projected expression",
                            query: "SELECT (BNODE() AS ?x) { ?s :p ?o }",
                            variables: ["x"],
                            count: 2,
                        },
                        {
                            name: "for a string that differs per solution",
                            query: "SELECT ?x { ?s :p ?o BIND(BNODE(STR(?s)) AS ?x) }",
                            variables: ["x"],
                            count: 2,
                        },
                    ].forEach((testCase) => {
                        it(testCase.name, async () => {
                            const engine = await engineWith(data);

                            const results = await queryResults(engine, testCase.query);
                            const labels = blankLabels(results, testCase.variables);
                            expect(labels).not.toContain(null);
                            expect(labels.length).toBe(testCase.count);
                            expect(new Set(labels).size).toBe(testCase.count);
                        });
                    });
                });

                it("... should give the same blank node for the same string within a solution only", async () => {
                    const engine = await engineWith(data);

                    const results = await queryResults(
                        engine,
                        'SELECT ?x ?y { ?s :p ?o BIND(BNODE("k") AS ?x) BIND(BNODE("k") AS ?y) }',
                    );
                    const labels = blankLabels(results, ["x", "y"]);
                    expect(labels.length).toBe(4);
                    expect(labels[1]).toBe(labels[0]);
                    expect(labels[3]).toBe(labels[2]);
                    expect(labels[2]).not.toBe(labels[0]);
                    expect(labels).not.toContain(null);
                });

                describe("... should leave the value unbound for BNODE of no string", () => {
                    [
                        { name: "for a number", query: "SELECT ?x { :a :p ?o BIND(BNODE(1) AS ?x) }" },
                        {
                            name: "for a language-tagged literal",
                            query: 'SELECT ?x { :a :p ?o BIND(BNODE("k"@en) AS ?x) }',
                        },
                    ].forEach((testCase) => {
                        it(testCase.name, async () => {
                            const engine = await engineWith(data);

                            const rows = await queryRows(engine, testCase.query, ["x"]);
                            expect(rows).toEqual(["x=-"]);
                        });
                    });
                });

                it("... should give a blank node inside EXISTS", async () => {
                    const engine = await engineWith(data);

                    const rows = await queryRows(
                        engine,
                        "SELECT ?s { ?s :p ?o FILTER EXISTS { ?s ?q ?v FILTER(isBlank(BNODE())) } } ORDER BY ?s",
                        ["s"],
                    );
                    expect(rows).toEqual(["s=a", "s=b"]);
                });

                it("... should give a blank node that matches no quad of the store", async () => {
                    const engine = await engineWith(data);

                    const rows = await queryRows(engine, "SELECT ?s { ?s :p ?o BIND(BNODE() AS ?x) ?x ?q ?v }", ["s"]);
                    expect(rows).toEqual([]);
                });

                it("... should insert one blank node per solution", async () => {
                    const engine = await engineWith(data);
                    await queryResults(engine, "INSERT { ?x :q ?o } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }");

                    const rows = await queryRows(
                        engine,
                        "SELECT (COUNT(DISTINCT ?x) AS ?n) { ?x :q ?o FILTER(isBlank(?x)) }",
                        ["n"],
                    );
                    expect(rows).toEqual(["n=2^^integer"]);
                });

                it("... should insert the blank node of a solution in every template triple", async () => {
                    const engine = await engineWith(data);
                    await queryResults(engine, "INSERT { ?x :u ?o . ?x :w ?s } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }");

                    const rows = await queryRows(engine, "SELECT ?s ?o { ?x :u ?o ; :w ?s } ORDER BY ?s", ["s", "o"]);
                    expect(rows).toEqual(["s=a o=1^^integer", "s=b o=2^^integer"]);
                });

                it("... should construct the blank node of a solution in every template triple", async () => {
                    const engine = await engineWith(data);

                    const graph = await queryResults(
                        engine,
                        "CONSTRUCT { ?x :r ?o . ?x :t ?s } WHERE { ?s :p ?o BIND(BNODE() AS ?x) }",
                    );
                    const subjects = graph.toArray().map((triple) => triple.subject);
                    const kinds = subjects.map((subject) => subject.interfaceName);
                    expect(kinds).toEqual(["BlankNode", "BlankNode", "BlankNode", "BlankNode"]);
                    expect(new Set(subjects.map(String)).size).toBe(2);
                });
            });
        });
    });

    describe("#runRegex()", () => {
        // runRegex on the parts of a REGEX expression
        const regex = (text, bindings) => {
            const call = expression(text);
            return QueryFilters.runRegex(call.text, call.pattern, call.flags, bindings, null, null, queryEnv());
        };

        describe("... should match the text against the pattern", () => {
            [
                { name: "for a match", call: 'REGEX(?x, "^12")', bindings: { x: literal("123") }, expected: TRUE },
                { name: "for no match", call: 'REGEX(?x, "^2")', bindings: { x: literal("123") }, expected: FALSE },
                {
                    name: "for an xsd:string",
                    call: 'REGEX(?x, "^12")',
                    bindings: { x: literal("123", NS.xsd + "string") },
                    expected: TRUE,
                },
                {
                    name: "for flags in upper case",
                    call: 'REGEX(?x, "A", "I")',
                    bindings: { x: literal("a") },
                    expected: TRUE,
                },
                {
                    name: "for flags from a variable",
                    call: 'REGEX(?x, "A", ?f)',
                    bindings: { x: literal("a"), f: literal("i") },
                    expected: TRUE,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = regex(testCase.call, testCase.bindings);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        describe("... should give an error", () => {
            [
                { name: "for a typed literal", call: 'REGEX(?x, "1")', bindings: { x: integer("1") } },
                { name: "for an IRI", call: 'REGEX(?x, "a")', bindings: { x: iri(NS.ex + "a") } },
                { name: "for an unbound text", call: 'REGEX(?x, "a")', bindings: {} },
                {
                    name: "for a pattern that is no literal",
                    call: "REGEX(?x, ?p)",
                    bindings: { x: literal("a"), p: iri(NS.ex + "a") },
                },
                {
                    name: "for flags that are no literal",
                    call: 'REGEX(?x, "a", ?f)',
                    bindings: { x: literal("a"), f: iri(NS.ex + "i") },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = regex(testCase.call, testCase.bindings);

                    expect(result).toEqual(ERROR);
                });
            });
        });

        describe("... should give an error without a text or a pattern", () => {
            const call = expression('REGEX(?x, "a")');
            [
                { name: "for no text", text: null, pattern: call.pattern },
                { name: "for no pattern", text: call.text, pattern: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const bindings = { x: literal("a") };

                    const result = QueryFilters.runRegex(
                        testCase.text,
                        testCase.pattern,
                        null,
                        bindings,
                        null,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(ERROR);
                });
            });
        });

        describe("via a query", () => {
            describe("... should evaluate regex filters", () => {
                const data =
                    ':a1 :b "atestofsomething" . :a11 :c "test" . :a2 :b "other" . :a3 :d "someother" . :a4 :d 1 ; :b 2 ; :c 3';
                [
                    { name: "for a pattern", query: 'SELECT ?s { ?s ?p ?o FILTER regex(?o, "test") } ORDER BY ?s' },
                    {
                        name: "for a pattern and flags",
                        query: 'SELECT ?s { ?s ?p ?o FILTER regex(?o, "TEST", "i") } ORDER BY ?s',
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, ["s"]);
                        expect(rows).toEqual(["s=a1", "s=a11"]);
                    });
                });
            });
        });
    });

    describe("#runUnaryExpression()", () => {
        // runUnaryExpression on the parts of a unary expression
        const unary = (text, bindings) => {
            const call = expression(text);
            return QueryFilters.runUnaryExpression(
                call.unaryexpression,
                call.expression,
                bindings,
                null,
                null,
                queryEnv(),
            );
        };

        describe("... should return the value of the operator", () => {
            [
                {
                    name: "for ! of a true value",
                    call: "!?x",
                    bindings: { x: literal("true", NS.xsd + "boolean") },
                    expected: FALSE,
                },
                { name: "for ! of a false value", call: "!?x", bindings: { x: literal("") }, expected: TRUE },
                { name: "for + of a number", call: "+?x", bindings: { x: integer("2") }, expected: integer("2") },
                {
                    name: "for - of a number",
                    call: "-?x",
                    bindings: { x: integer("2") },
                    expected: literal(-2, NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = unary(testCase.call, testCase.bindings);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        it("... should negate a copy of the number", () => {
            const bindings = { x: integer("2") };

            unary("-?x", bindings);

            expect(bindings.x).toEqual(integer("2"));
        });

        describe("... should give an error", () => {
            [
                { name: "for ! of a value without an effective boolean value", call: "!?x", x: iri(NS.ex + "a") },
                { name: "for + of a value that is no number", call: "+?x", x: literal("a") },
                { name: "for - of a value that is no number", call: "-?x", x: literal("a") },
                { name: "for the negation of an error", call: "!(?x + 1)", x: literal("a") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = unary(testCase.call, { x: testCase.x });

                    expect(result).toEqual(ERROR);
                });
            });
        });

        describe("via a query", () => {
            describe("... should evaluate the operator", () => {
                [
                    { name: "for !", query: "SELECT (!(?v = 2) AS ?x) { :a :v ?v }", rows: ["x=false^^boolean"] },
                    { name: "for +", query: "SELECT (+?v AS ?x) { :a :v ?v }", rows: ["x=2^^integer"] },
                    { name: "for -", query: "SELECT (-?v AS ?x) { :a :v ?v }", rows: ["x=-2^^integer"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :v 2");

                        const rows = await queryRows(engine, testCase.query, ["x"]);
                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });
});
