const { QueryFilters } = require("../../src/query_filters/query_filters");
const QueryFiltersFunctions = require("../../src/query_filters/query_filters_functions");

const { createEngine, engineWith, expression, queryEnv, queryResults, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, errorTerm, iri, literal, NS, variable } = require("../helpers/term_helper");

// the IRI and the arguments of an IRI or a function call, as runIriRefOrFunction takes them; the IRIs are written in
// full, as QueryEngineTerms.resolveTerms gives them
const iriCall = (text) => {
    const call = expression(text);
    return [call.iriref, call.args];
};

// an engine as the functions read it: only its custom functions
const engineStub = (customFns) => ({ customFns: customFns });

// the query that binds the value of a call to ?v, in one solution
const bindQuery = (call) => "SELECT ?v { BIND(" + call + " AS ?v) }";

describe("QueryFiltersFunctions", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryFiltersFunctions);

        expect(names).toEqual({ exported: ["runArguments", "runCustomFunction", "runIriRefOrFunction", "runXsdCast"] });
    });

    describe("#runArguments()", () => {
        it("... should return the values of the arguments", () => {
            const args = expression("custom:f(?x, ?y)").args;

            const ops = QueryFilters.runArguments(
                args,
                { x: literal("a"), y: iri(NS.ex + "b") },
                null,
                null,
                queryEnv(),
            );

            expect(ops).toEqual([literal("a"), iri(NS.ex + "b")]);
        });

        it("... should leave a bare variable as it is", () => {
            const args = expression("BOUND(?x)").args;

            const ops = QueryFilters.runArguments(args, { x: literal("a") }, null, null, queryEnv());

            expect(ops).toEqual([variable("x")]);
        });

        it("... should return the error of an argument instead of the values", () => {
            const args = expression("custom:f(?y, -?x)").args;

            const ops = QueryFilters.runArguments(args, { x: literal("a"), y: literal("b") }, null, null, queryEnv());

            expect(ops).toEqual(errorTerm());
        });
    });

    describe("#runCustomFunction()", () => {
        it("... should call the function with QueryFilters and the values of the arguments", () => {
            const f = jasmine.createSpy("f").and.returnValue(literal("ok"));
            const engine = engineStub({ f });

            const result = QueryFilters.runCustomFunction(
                "f",
                expression("custom:f(?x, ?y)").args,
                { x: literal("a"), y: null },
                engine,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("ok"));
            expect(f).toHaveBeenCalledOnceWith(QueryFilters, [literal("a"), null]);
        });

        it("... should pass the values without null fields", () => {
            const f = jasmine.createSpy("f").and.returnValue(literal("ok"));
            const engine = engineStub({ f });

            QueryFilters.runCustomFunction("f", expression("custom:f(1)").args, {}, engine, null, queryEnv());

            expect(f).toHaveBeenCalledOnceWith(QueryFilters, [literal("1", NS.xsd + "integer")]);
        });

        it("... should pass an xsd:string as a simple literal, as results give it", () => {
            const f = jasmine.createSpy("f").and.returnValue(literal("ok"));
            const engine = engineStub({ f });

            QueryFilters.runCustomFunction(
                "f",
                expression("custom:f(?x)").args,
                { x: literal("a", NS.xsd + "string") },
                engine,
                null,
                queryEnv(),
            );

            expect(f).toHaveBeenCalledOnceWith(QueryFilters, [literal("a")]);
        });

        it("... should pass copies of the values, so that the function can't change the solution", () => {
            const bindings = { x: literal("a") };
            const engine = engineStub({
                f: (filters, args) => {
                    args[0].value = "changed";
                    return args[0];
                },
            });

            const result = QueryFilters.runCustomFunction(
                "f",
                expression("custom:f(?x)").args,
                bindings,
                engine,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("changed"));
            expect(bindings.x).toEqual(literal("a"));
        });

        it("... should give a datatype the function returns as a term as its IRI", () => {
            const engine = engineStub({ f: () => literal("1", iri(NS.xsd + "integer")) });

            const result = QueryFilters.runCustomFunction(
                "f",
                expression("custom:f(1)").args,
                {},
                engine,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("1", NS.xsd + "integer"));
        });

        it("... should give the error of an argument without calling the function", () => {
            const f = jasmine.createSpy("f").and.returnValue(literal("ok"));
            const engine = engineStub({ f });

            const result = QueryFilters.runCustomFunction(
                "f",
                expression("custom:f(-?x)").args,
                { x: literal("a") },
                engine,
                null,
                queryEnv(),
            );

            expect(result).toEqual(errorTerm());
            expect(f).not.toHaveBeenCalled();
        });

        describe("... should give an error for a function that isn't registered", () => {
            [
                { name: "for an unknown name", functionName: "missing" },
                { name: "for the name of an Object method", functionName: "toString" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const engine = engineStub({ f: () => literal("ok") });

                    const result = QueryFilters.runCustomFunction(
                        testCase.functionName,
                        expression("custom:" + testCase.functionName + "(?x)").args,
                        { x: literal("a") },
                        engine,
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            it("... should pass the arguments to the function without null fields", async () => {
                const engine = await engineWith(':a :p "x"');
                const record = jasmine.createSpy("record").and.callFake((filters, args) => args[0]);
                engine.setCustomFunctions({ record });

                await queryResults(
                    engine,
                    'SELECT ?r { :a :p ?o BIND("c" AS ?c) BIND(custom:record(?o, "k", 1, ?c, STR(?o), DATATYPE(?o)) AS ?r) }',
                );

                expect(record).toHaveBeenCalledOnceWith(QueryFilters, [
                    literal("x"),
                    literal("k"),
                    literal("1", NS.xsd + "integer"),
                    literal("c"),
                    literal("x"),
                    iri(NS.xsd + "string"),
                ]);
            });

            it("... should pass a cast to xsd:string as a simple literal", async () => {
                const engine = await createEngine();
                const record = jasmine.createSpy("record").and.callFake((filters, args) => args[0]);
                engine.setCustomFunctions({ record });

                await queryResults(engine, 'SELECT ?r { BIND(custom:record(xsd:string("x")) AS ?r) }');

                expect(record).toHaveBeenCalledOnceWith(QueryFilters, [literal("x")]);
            });

            it("... should keep the values of a solution when the function changes its arguments", async () => {
                const engine = await engineWith(':a :p "x"');
                engine.setCustomFunctions({
                    change: (filters, args) => {
                        args[0].value = "changed";
                        return literal("ok");
                    },
                });

                const rows = await queryRows(engine, "SELECT ?o ?r { :a :p ?o BIND(custom:change(?o) AS ?r) }", [
                    "o",
                    "r",
                ]);

                expect(rows).toEqual(["o=x r=ok"]);
            });

            it("... should bind a literal the function returns with its datatype as a term", async () => {
                const engine = await createEngine();
                engine.setCustomFunctions({ one: () => literal("1", iri(NS.xsd + "integer")) });

                const rows = await queryRows(engine, "SELECT ?y { BIND(custom:one(1) AS ?y) }", ["y"]);

                expect(rows).toEqual(["y=1^^integer"]);
            });
        });
    });

    describe("#runIriRefOrFunction()", () => {
        it("... should return an IRI of the query", () => {
            const [iriref, args] = iriCall("<http://example/a>");

            const result = QueryFilters.runIriRefOrFunction(iriref, args, {}, engineStub({}), null, queryEnv());

            expect(result).toEqual(iri(NS.ex + "a"));
        });

        it("... should cast the argument with the constructor function of an XSD type", () => {
            const [iriref, args] = iriCall("<http://www.w3.org/2001/XMLSchema#integer>(?x)");

            const result = QueryFilters.runIriRefOrFunction(
                iriref,
                args,
                { x: literal("true", NS.xsd + "boolean") },
                engineStub({}),
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("1", NS.xsd + "integer"));
        });

        it("... should leave the argument of a cast unchanged", () => {
            const [iriref, args] = iriCall("<http://www.w3.org/2001/XMLSchema#string>(?x)");
            const bindings = { x: literal("3", NS.xsd + "integer") };

            const result = QueryFilters.runIriRefOrFunction(iriref, args, bindings, engineStub({}), null, queryEnv());

            expect(result).toEqual(literal("3", NS.xsd + "string"));
            expect(bindings.x).toEqual(literal("3", NS.xsd + "integer"));
        });

        describe("... should give an error", () => {
            [
                { name: "for a cast without an argument", text: "<http://www.w3.org/2001/XMLSchema#integer>()" },
                { name: "for a cast with two arguments", text: "<http://www.w3.org/2001/XMLSchema#integer>(?x, ?x)" },
                { name: "for an unknown function", text: "<http://example/unknown>(?x)" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const [iriref, args] = iriCall(testCase.text);

                    const result = QueryFilters.runIriRefOrFunction(
                        iriref,
                        args,
                        { x: literal("1") },
                        engineStub({}),
                        null,
                        queryEnv(),
                    );

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        it("... should call a custom function registered under the IRI, with copies of the values", () => {
            const bindings = { x: literal("a") };
            const f = jasmine.createSpy("f").and.callFake((filters, args) => {
                args[0].value = "changed";
                return literal("ok");
            });
            const engine = engineStub({ [NS.ex + "f"]: f });
            const [iriref, args] = iriCall("<http://example/f>(?x)");

            const result = QueryFilters.runIriRefOrFunction(iriref, args, bindings, engine, null, queryEnv());

            expect(result).toEqual(literal("ok"));
            expect(f).toHaveBeenCalledOnceWith(QueryFilters, jasmine.any(Array));
            expect(bindings.x).toEqual(literal("a"));
        });

        it("... should give a datatype a custom function returns as a term as its IRI", () => {
            const engine = engineStub({ [NS.ex + "f"]: () => literal("1", iri(NS.xsd + "integer")) });
            const [iriref, args] = iriCall("<http://example/f>(1)");

            const result = QueryFilters.runIriRefOrFunction(iriref, args, {}, engine, null, queryEnv());

            expect(result).toEqual(literal("1", NS.xsd + "integer"));
        });

        // runCustomFunction gives the error instead (#477)
        it("... should pass the error of an argument on to a custom function", () => {
            const f = jasmine.createSpy("f").and.returnValue(literal("ok"));
            const engine = engineStub({ [NS.ex + "f"]: f });
            const [iriref, args] = iriCall("<http://example/f>(-?x)");

            const result = QueryFilters.runIriRefOrFunction(
                iriref,
                args,
                { x: literal("a") },
                engine,
                null,
                queryEnv(),
            );

            expect(result).toEqual(literal("ok"));
            expect(f).toHaveBeenCalledOnceWith(QueryFilters, [errorTerm()]);
        });

        describe("via a query", () => {
            it("... should give an error for a cast with more than one argument", async () => {
                const engine = await createEngine();

                const rows = await queryRows(engine, bindQuery('xsd:integer("1", "2")'), ["v"]);

                expect(rows).toEqual(["v=-"]);
            });

            it("... should leave the cast variable unchanged in every solution sharing its value", async () => {
                const engine = await engineWith(":a :p 3 . :b :p 3");

                const results = await queryResults(
                    engine,
                    "SELECT ?s ?o ?v { ?s :p ?o BIND(xsd:string(?o) AS ?v) } ORDER BY ?s",
                );
                const objects = results.map((result) => result.o);
                const values = results.map((result) => result.v);

                expect(objects).toEqual([literal("3", NS.xsd + "integer"), literal("3", NS.xsd + "integer")]);
                expect(values).toEqual([literal("3"), literal("3")]);
            });

            it("... should pass the arguments to a custom function without null fields", async () => {
                const engine = await engineWith(':a :p "x"');
                const record = jasmine.createSpy("record").and.callFake((filters, args) => args[0]);
                engine.setCustomFunctions({ [NS.ex + "record"]: record });

                await queryResults(
                    engine,
                    'SELECT ?r { :a :p ?o BIND("c" AS ?c) BIND(:record(?o, "k", 1, ?c, STR(?o), DATATYPE(?o)) AS ?r) }',
                );

                expect(record).toHaveBeenCalledOnceWith(QueryFilters, [
                    literal("x"),
                    literal("k"),
                    literal("1", NS.xsd + "integer"),
                    literal("c"),
                    literal("x"),
                    iri(NS.xsd + "string"),
                ]);
            });

            it("... should keep the values of a solution when a custom function changes its arguments", async () => {
                const engine = await engineWith(':a :p "x"');
                engine.setCustomFunctions({
                    [NS.ex + "change"]: (filters, args) => {
                        args[0].value = "changed";
                        return literal("ok");
                    },
                });

                const rows = await queryRows(engine, "SELECT ?o ?r { :a :p ?o BIND(:change(?o) AS ?r) }", ["o", "r"]);

                expect(rows).toEqual(["o=x r=ok"]);
            });

            // a prefixed IRI as a constant is resolved wherever an expression stands; rows show it without http://example/
            describe("... should resolve a prefixed IRI in an expression (IriConstantsAndGroupedExpressions)", () => {
                // rows: the expected results, in order
                [
                    {
                        name: "for a projection",
                        query: "SELECT (:c AS ?x) (STR(:c) AS ?y) {}",
                        variables: ["x", "y"],
                        rows: ["x=c y=c"],
                    },
                    {
                        name: "for a projection of a grouped query",
                        query: "SELECT ?s (:c AS ?x) { ?s :p ?o } GROUP BY ?s ORDER BY ?s",
                        variables: ["s", "x"],
                        rows: ["s=a x=c", "s=b x=c"],
                    },
                    {
                        name: "for GROUP BY",
                        query: "SELECT ?k (COUNT(*) AS ?n) { ?s :p ?o } GROUP BY (:c AS ?k)",
                        variables: ["k", "n"],
                        rows: ["k=c n=3^^integer"],
                    },
                    {
                        name: "for an aggregate",
                        query: "SELECT (MAX(:c) AS ?x) { ?s :p ?o }",
                        variables: ["x"],
                        rows: ["x=c"],
                    },
                    {
                        name: "for ORDER BY",
                        query: "SELECT ?o { ?s :p ?o } ORDER BY (:c) ?o",
                        variables: ["o"],
                        rows: ["o=1^^integer", "o=2^^integer", "o=3^^integer"],
                    },
                    {
                        name: "for FILTER",
                        query: "SELECT DISTINCT ?s { ?s :p ?o FILTER(STR(?s) = STR(:b)) }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                    {
                        name: "for FILTER inside EXISTS",
                        query: "SELECT DISTINCT ?s { ?s :p ?o FILTER EXISTS { ?s :p ?x FILTER(?s = :b) } }",
                        variables: ["s"],
                        rows: ["s=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p 1 , 2 . :b :p 3");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should resolve a relative IRI of the query against BASE, but not a stored one (IriConstantsAndGroupedExpressions)", async () => {
                const engine = await engineWith("<r> :p 1");

                const results = await queryResults(
                    engine,
                    "BASE <http://example/> SELECT (<d> AS ?x) (?s AS ?y) ?z { ?s <p> ?o BIND(?s AS ?z) }",
                );

                expect(results).toEqual([{ x: iri(NS.ex + "d"), y: iri("r"), z: iri("r") }]);
            });
        });
    });

    describe("#runXsdCast()", () => {
        // type: the XSD type cast to; from: the term cast
        describe("... should give an error", () => {
            [
                { name: "for no value", type: "integer", from: null },
                { name: "for an error", type: "integer", from: errorTerm() },
                { name: "for a language-tagged literal", type: "string", from: literal("3", null, "en") },
                { name: "for a blank node to xsd:string", type: "string", from: blank("b") },
                { name: "for an IRI to a number", type: "integer", from: iri(NS.ex + "a") },
                { name: "for a blank node to a number, whatever its label", type: "integer", from: blank("1") },
                {
                    name: "for a literal of an unknown type to xsd:string",
                    type: "string",
                    from: literal("x", NS.ex + "t"),
                },
                {
                    name: "for an invalid boolean to xsd:string",
                    type: "string",
                    from: literal("yes", NS.xsd + "boolean"),
                },
                {
                    name: "for an invalid integer to xsd:string",
                    type: "string",
                    from: literal("abc", NS.xsd + "integer"),
                },
                {
                    name: "for an invalid date to xsd:string",
                    type: "string",
                    from: literal("2021-02-29", NS.xsd + "date"),
                },
                {
                    name: "for a literal of an unknown type to xsd:boolean",
                    type: "boolean",
                    from: literal("1", NS.ex + "t"),
                },
                { name: "for an invalid string to xsd:boolean", type: "boolean", from: literal("yes") },
                {
                    name: "for an invalid integer to xsd:boolean",
                    type: "boolean",
                    from: literal("1.5", NS.xsd + "integer"),
                },
                {
                    name: "for an invalid boolean to a number",
                    type: "double",
                    from: literal("yes", NS.xsd + "boolean"),
                },
                {
                    name: "for a literal of an unknown type to a number",
                    type: "integer",
                    from: literal("1", NS.ex + "t"),
                },
                { name: "for a string of another form than the type's", type: "integer", from: literal("1.5") },
                {
                    name: "for a number of another form than its type's",
                    type: "double",
                    from: literal("1.5", NS.xsd + "integer"),
                },
                { name: "for INF to xsd:integer", type: "integer", from: literal("INF", NS.xsd + "double") },
                {
                    name: "for a computed infinity to xsd:integer",
                    type: "integer",
                    from: literal(Number.POSITIVE_INFINITY, NS.xsd + "double"),
                },
                { name: "for INF to xsd:decimal", type: "decimal", from: literal("-INF", NS.xsd + "float") },
                { name: "for a value above the range of the type", type: "byte", from: literal("128") },
                { name: "for a value below the range of the type", type: "byte", from: literal("-129") },
                { name: "for a value below a lower bound only", type: "nonNegativeInteger", from: literal("-1") },
                { name: "for a value above an upper bound only", type: "negativeInteger", from: literal("0") },
                {
                    name: "for a literal of an unknown type in the form of a date",
                    type: "date",
                    from: literal("2020-01-01", NS.ex + "t"),
                },
                { name: "for an impossible date", type: "date", from: literal("2021-02-29") },
                {
                    name: "for a string of another form than the type's to a date",
                    type: "dateTime",
                    from: literal("2020-01-01"),
                },
                {
                    name: "for a date of another form than its type's",
                    type: "dateTime",
                    from: literal("2020-01-01T10:00:00", NS.xsd + "date"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runXsdCast(NS.xsd + testCase.type, testCase.from);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        // from: the term cast; value: the value of the xsd:string
        describe("... should cast to xsd:string", () => {
            [
                { name: "for an IRI", from: iri(NS.ex + "a"), value: NS.ex + "a" },
                { name: "for a simple literal", from: literal("x"), value: "x" },
                { name: "for an xsd:string", from: literal("x", NS.xsd + "string"), value: "x" },
                { name: "for a boolean, in canonical form", from: literal("1", NS.xsd + "boolean"), value: "true" },
                { name: "for an integer, in canonical form", from: literal("+007", NS.xsd + "integer"), value: "7" },
                { name: "for a decimal, in canonical form", from: literal("01.50", NS.xsd + "decimal"), value: "1.5" },
                { name: "for a decimal without a fraction", from: literal("1.0", NS.xsd + "decimal"), value: "1" },
                {
                    name: "for a decimal without whole digits",
                    from: literal("-.50", NS.xsd + "decimal"),
                    value: "-0.5",
                },
                {
                    name: "for a negative zero, without its sign",
                    from: literal("-0.0", NS.xsd + "decimal"),
                    value: "0",
                },
                {
                    name: "for a double, in its lexical form",
                    from: literal(" 1.0e1 ", NS.xsd + "double"),
                    value: "1.0e1",
                },
                {
                    name: "for a computed infinity",
                    from: literal(Number.POSITIVE_INFINITY, NS.xsd + "double"),
                    value: "INF",
                },
                {
                    name: "for a large computed integer, without an exponent",
                    from: literal(1e21, NS.xsd + "integer"),
                    value: "1000000000000000000000",
                },
                { name: "for a date, trimmed", from: literal(" 2020-01-01 ", NS.xsd + "date"), value: "2020-01-01" },
                {
                    name: "for a dateTime",
                    from: literal("2020-01-01T10:00:00Z", NS.xsd + "dateTime"),
                    value: "2020-01-01T10:00:00Z",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runXsdCast(NS.xsd + "string", testCase.from);

                    expect(result).toEqual(literal(testCase.value, NS.xsd + "string"));
                });
            });
        });

        describe("... should cast to xsd:boolean", () => {
            [
                { name: "for a string", from: literal(" 1 "), value: true },
                { name: "for an xsd:string", from: literal("false", NS.xsd + "string"), value: false },
                { name: "for a boolean", from: literal("0", NS.xsd + "boolean"), value: false },
                { name: "for a non-zero integer", from: literal("2", NS.xsd + "integer"), value: true },
                { name: "for a zero decimal", from: literal("0.0", NS.xsd + "decimal"), value: false },
                { name: "for NaN", from: literal("NaN", NS.xsd + "double"), value: false },
                { name: "for a computed number", from: literal(0.5, NS.xsd + "double"), value: true },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runXsdCast(NS.xsd + "boolean", testCase.from);

                    expect(result).toEqual(literal(testCase.value, NS.xsd + "boolean"));
                });
            });
        });

        // type: the XSD type cast to; value: the canonical lexical form for an integer type, a number for the others
        describe("... should cast to a number", () => {
            [
                {
                    name: "for true to an integer",
                    type: "integer",
                    from: literal("true", NS.xsd + "boolean"),
                    value: "1",
                },
                { name: "for false to a double", type: "double", from: literal("0", NS.xsd + "boolean"), value: 0 },
                { name: "for a string to an integer, trimmed", type: "integer", from: literal(" +03 "), value: "3" },
                { name: "for a string to a decimal", type: "decimal", from: literal(".5"), value: 0.5 },
                {
                    name: "for an xsd:string to a double",
                    type: "double",
                    from: literal("-INF", NS.xsd + "string"),
                    value: Number.NEGATIVE_INFINITY,
                },
                { name: "for a long to a float", type: "float", from: literal("3", NS.xsd + "long"), value: 3 },
                {
                    name: "for a double to an integer, truncated",
                    type: "integer",
                    from: literal("2.7", NS.xsd + "double"),
                    value: "2",
                },
                {
                    name: "for a float to an integer, truncated",
                    type: "integer",
                    from: literal("2.7", NS.xsd + "float"),
                    value: "2",
                },
                {
                    name: "for a decimal to an integer, truncated",
                    type: "integer",
                    from: literal("-2.7", NS.xsd + "decimal"),
                    value: "-2",
                },
                {
                    name: "for a decimal without whole digits to an integer",
                    type: "integer",
                    from: literal("-.5", NS.xsd + "decimal"),
                    value: "0",
                },
                {
                    name: "for a computed decimal to an integer",
                    type: "integer",
                    from: literal(-2.7, NS.xsd + "decimal"),
                    value: "-2",
                },
                {
                    name: "for a string beyond 2^53 to an integer, keeping every digit",
                    type: "integer",
                    from: literal("12345678901234567890"),
                    value: "12345678901234567890",
                },
                {
                    name: "for a decimal beyond 2^53 to an integer, keeping every digit",
                    type: "integer",
                    from: literal("123456789012345678901.9", NS.xsd + "decimal"),
                    value: "123456789012345678901",
                },
                { name: "for the smallest value of a type", type: "byte", from: literal("-128"), value: "-128" },
                {
                    name: "for the largest value of a type",
                    type: "unsignedLong",
                    from: literal("18446744073709551615"),
                    value: "18446744073709551615",
                },
                { name: "for the lower bound of a type", type: "positiveInteger", from: literal("1"), value: "1" },
                { name: "for the upper bound of a type", type: "nonPositiveInteger", from: literal("0"), value: "0" },
                {
                    name: "for a value below an upper bound only",
                    type: "negativeInteger",
                    from: literal("-99999999999999999999"),
                    value: "-99999999999999999999",
                },
                {
                    name: "for a type without bounds",
                    type: "integer",
                    from: literal("-99999999999999999999"),
                    value: "-99999999999999999999",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runXsdCast(NS.xsd + testCase.type, testCase.from);

                    expect(result).toEqual(literal(testCase.value, NS.xsd + testCase.type));
                });
            });
        });

        // type: the XSD type cast to; value: the lexical form of the result, with the time zone of the term cast
        describe("... should cast to xsd:date and xsd:dateTime", () => {
            [
                {
                    name: "for a string to a date, trimmed",
                    type: "date",
                    from: literal(" 2020-01-01 "),
                    value: "2020-01-01",
                },
                {
                    name: "for an xsd:string to a dateTime",
                    type: "dateTime",
                    from: literal("2020-01-01T10:00:00Z", NS.xsd + "string"),
                    value: "2020-01-01T10:00:00Z",
                },
                {
                    name: "for a date to a dateTime, at its start",
                    type: "dateTime",
                    from: literal("2020-01-01+02:00", NS.xsd + "date"),
                    value: "2020-01-01T00:00:00+02:00",
                },
                {
                    name: "for a dateTime to a date",
                    type: "date",
                    from: literal("2020-01-01T10:00:00+02:00", NS.xsd + "dateTime"),
                    value: "2020-01-01+02:00",
                },
                {
                    name: "for a dateTime at 24:00:00 to a dateTime, as the start of the next day",
                    type: "dateTime",
                    from: literal("2020-12-31T24:00:00+02:00", NS.xsd + "dateTime"),
                    value: "2021-01-01T00:00:00+02:00",
                },
                {
                    name: "for a dateTime at 24:00:00 before year 1 to a date, as the next day",
                    type: "date",
                    from: literal("-0044-03-15T24:00:00Z", NS.xsd + "dateTime"),
                    value: "-0044-03-16Z",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.runXsdCast(NS.xsd + testCase.type, testCase.from);

                    expect(result).toEqual(literal(testCase.value, NS.xsd + testCase.type));
                });
            });
        });

        it("... should leave the term cast unchanged", () => {
            const from = literal(" 2.5 ", NS.xsd + "double");

            QueryFilters.runXsdCast(NS.xsd + "integer", from);

            expect(from).toEqual(literal(" 2.5 ", NS.xsd + "double"));
        });

        describe("via a query", () => {
            // data: the triples of the default graph; rows: the expected values of ?x and ?y
            describe("... should cast strings, dates and dateTimes with xsd:date and xsd:dateTime, keeping the time zone", () => {
                const data = ':a :d "2020-01-01+02:00"^^xsd:date ; :t "2020-01-01T10:00:00+02:00"^^xsd:dateTime';
                [
                    {
                        name: "for strings",
                        query: 'SELECT (xsd:dateTime("2020-01-01T10:00:00Z") AS ?x) (xsd:date("2020-01-01") AS ?y) { :a :d ?d }',
                        rows: ["x=2020-01-01T10:00:00Z^^dateTime y=2020-01-01^^date"],
                    },
                    {
                        name: "for a stored date and dateTime",
                        query: "SELECT (xsd:dateTime(?d) AS ?x) (xsd:date(?t) AS ?y) { :a :d ?d ; :t ?t }",
                        rows: ["x=2020-01-01T00:00:00+02:00^^dateTime y=2020-01-01+02:00^^date"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, ["x", "y"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // call: the cast; rows: the value of ?v
            describe("... should cast years before 1 and after 9999", () => {
                [
                    {
                        name: "for a date before year 1",
                        call: 'xsd:date("-0044-03-15")',
                        rows: ["v=-0044-03-15^^date"],
                    },
                    {
                        name: "for a dateTime after year 9999",
                        call: 'xsd:dateTime("12345-01-01T00:00:00Z")',
                        rows: ["v=12345-01-01T00:00:00Z^^dateTime"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const rows = await queryRows(engine, bindQuery(testCase.call), ["v"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            // call: the cast; expected: the value of ?v
            describe("... should cast with the XSD constructor functions", () => {
                [
                    {
                        name: "for a double to xsd:integer, truncating it",
                        call: 'xsd:integer("2.7"^^xsd:double)',
                        expected: literal("2", NS.xsd + "integer"),
                    },
                    {
                        name: "for a negative decimal to xsd:integer, truncating it",
                        call: 'xsd:integer("-2.7"^^xsd:decimal)',
                        expected: literal("-2", NS.xsd + "integer"),
                    },
                    {
                        name: "for a string to xsd:double, keeping its fraction",
                        call: 'xsd:double("2.7")',
                        expected: literal("2.7", NS.xsd + "double"),
                    },
                    {
                        name: "for a string to xsd:decimal, keeping its fraction",
                        call: 'xsd:decimal("2.7")',
                        expected: literal("2.7", NS.xsd + "decimal"),
                    },
                    {
                        name: "for an integer to xsd:float",
                        call: "xsd:float(3)",
                        expected: literal("3", NS.xsd + "float"),
                    },
                    {
                        name: "for a long to xsd:float",
                        call: 'xsd:float("3"^^xsd:long)',
                        expected: literal("3", NS.xsd + "float"),
                    },
                    {
                        name: "for the string of a language-tagged literal to xsd:integer",
                        call: 'xsd:integer(STR("3"@en))',
                        expected: literal("3", NS.xsd + "integer"),
                    },
                    {
                        name: "for an xsd:string to xsd:boolean",
                        call: 'xsd:boolean("true"^^xsd:string)',
                        expected: literal("true", NS.xsd + "boolean"),
                    },
                    {
                        name: "for a non-zero number to xsd:boolean",
                        call: "xsd:boolean(2)",
                        expected: literal("true", NS.xsd + "boolean"),
                    },
                    {
                        name: "for a string beyond 2^53 to xsd:integer, keeping every digit",
                        call: 'xsd:integer("12345678901234567890")',
                        expected: literal("12345678901234567890", NS.xsd + "integer"),
                    },
                    {
                        name: "for a decimal beyond 2^53 to xsd:integer, keeping every digit",
                        call: 'xsd:integer("123456789012345678901.9"^^xsd:decimal)',
                        expected: literal("123456789012345678901", NS.xsd + "integer"),
                    },
                    {
                        name: "for the largest xsd:unsignedLong",
                        call: 'xsd:unsignedLong("18446744073709551615")',
                        expected: literal("18446744073709551615", NS.xsd + "unsignedLong"),
                    },
                    {
                        name: "for the smallest xsd:byte",
                        call: 'xsd:byte("-128")',
                        expected: literal("-128", NS.xsd + "byte"),
                    },
                    {
                        name: "for a string with whitespace and a sign to xsd:integer, in canonical form",
                        call: 'xsd:integer(" +03 ")',
                        expected: literal("3", NS.xsd + "integer"),
                    },
                    {
                        name: "for a string without leading digits to xsd:decimal",
                        call: 'xsd:decimal(".5")',
                        expected: literal("0.5", NS.xsd + "decimal"),
                    },
                    {
                        name: "for INF to xsd:double",
                        call: 'xsd:double("-INF")',
                        expected: literal("-INF", NS.xsd + "double"),
                    },
                    {
                        name: "for NaN to xsd:double",
                        call: 'xsd:double("NaN")',
                        expected: literal("NaN", NS.xsd + "double"),
                    },
                    {
                        name: "for INF to xsd:string, in its XSD form",
                        call: 'xsd:string(xsd:double("INF"))',
                        expected: literal("INF"),
                    },
                    {
                        name: "for the boolean 1 to xsd:string, in canonical form",
                        call: 'xsd:string("1"^^xsd:boolean)',
                        expected: literal("true"),
                    },
                    {
                        name: "for a string with whitespace to xsd:boolean",
                        call: 'xsd:boolean(" true ")',
                        expected: literal("true", NS.xsd + "boolean"),
                    },
                    {
                        name: "for a string with whitespace to xsd:date",
                        call: 'xsd:date(" 2020-01-01 ")',
                        expected: literal("2020-01-01", NS.xsd + "date"),
                    },
                    {
                        name: "for February 29 of a leap year to xsd:date",
                        call: 'xsd:date("2020-02-29")',
                        expected: literal("2020-02-29", NS.xsd + "date"),
                    },
                    {
                        name: "for an integer to xsd:string, in canonical form",
                        call: 'xsd:string("+007"^^xsd:integer)',
                        expected: literal("7"),
                    },
                    {
                        name: "for a decimal to xsd:string, in canonical form",
                        call: 'xsd:string("1.50"^^xsd:decimal)',
                        expected: literal("1.5"),
                    },
                    {
                        name: "for a decimal without a fraction to xsd:string, as an integer",
                        call: 'xsd:string("1.0"^^xsd:decimal)',
                        expected: literal("1"),
                    },
                    {
                        name: "for a dateTime at 24:00:00 to xsd:date, as the next day",
                        call: 'xsd:date("2020-12-31T24:00:00+02:00"^^xsd:dateTime)',
                        expected: literal("2021-01-01+02:00", NS.xsd + "date"),
                    },
                    {
                        name: "for zero to xsd:boolean",
                        call: "xsd:boolean(0.0)",
                        expected: literal("false", NS.xsd + "boolean"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await queryResults(engine, bindQuery(testCase.call));

                        expect(results).toEqual([{ v: testCase.expected }]);
                    });
                });
            });

            // results give an xsd:string as a simple literal; inside the query the cast keeps its datatype
            it("... should keep xsd:string as the datatype of a cast inside the query", async () => {
                const engine = await createEngine();

                const results = await queryResults(engine, bindQuery("DATATYPE(xsd:string(1))"));

                expect(results).toEqual([{ v: iri(NS.xsd + "string") }]);
            });

            // call: the cast
            describe("... should give an error for a cast with an invalid lexical form or a value out of range", () => {
                [
                    { name: "for a string with trailing characters to xsd:integer", call: 'xsd:integer("3abc")' },
                    { name: "for a hexadecimal string to xsd:integer", call: 'xsd:integer("0x10")' },
                    { name: "for a string with a fraction to xsd:long", call: 'xsd:long("1.5")' },
                    { name: "for a string with an exponent to xsd:short", call: 'xsd:short("1e2")' },
                    {
                        name: "for an xsd:integer with an invalid lexical form",
                        call: 'xsd:integer("abc"^^xsd:integer)',
                    },
                    { name: "for a string with trailing characters to xsd:decimal", call: 'xsd:decimal("2.5x")' },
                    { name: "for a string with an exponent to xsd:decimal", call: 'xsd:decimal("1e3")' },
                    { name: "for a string with trailing characters to xsd:double", call: 'xsd:double("2.5abc")' },
                    { name: "for INF to xsd:decimal", call: 'xsd:decimal("INF"^^xsd:double)' },
                    { name: "for a number above the range of xsd:byte", call: "xsd:byte(300)" },
                    { name: "for a string below the range of xsd:byte", call: 'xsd:byte("-129")' },
                    { name: "for a string above the range of xsd:int", call: 'xsd:int("2147483648")' },
                    { name: "for a string above the range of xsd:long", call: 'xsd:long("9223372036854775808")' },
                    { name: "for a negative number to xsd:unsignedInt", call: "xsd:unsignedInt(-1)" },
                    { name: "for zero to xsd:positiveInteger", call: "xsd:positiveInteger(0)" },
                    { name: "for zero to xsd:negativeInteger", call: "xsd:negativeInteger(0)" },
                    { name: "for a positive number to xsd:nonPositiveInteger", call: "xsd:nonPositiveInteger(1)" },
                    { name: "for a negative string to xsd:nonNegativeInteger", call: 'xsd:nonNegativeInteger("-1")' },
                    { name: "for an invalid boolean to xsd:integer", call: 'xsd:integer("yes"^^xsd:boolean)' },
                    { name: "for an invalid integer to xsd:boolean", call: 'xsd:boolean("abc"^^xsd:integer)' },
                    { name: "for an invalid integer to xsd:string", call: 'xsd:string("abc"^^xsd:integer)' },
                    { name: "for an impossible day to xsd:date", call: 'xsd:date("2021-02-29")' },
                    {
                        name: "for a year of more than four digits with a leading zero to xsd:date",
                        call: 'xsd:date("012345-01-01")',
                    },
                    { name: "for an impossible month to xsd:dateTime", call: 'xsd:dateTime("2020-13-01T00:00:00")' },
                    { name: "for a date string to xsd:dateTime", call: 'xsd:dateTime("2020-01-01")' },
                    { name: "for a dateTime string to xsd:date", call: 'xsd:date("2020-01-01T10:00:00")' },
                    {
                        name: "for a time zone beyond 14 hours to xsd:dateTime",
                        call: 'xsd:dateTime("2020-01-01T10:00:00+14:30")',
                    },
                    {
                        name: "for an xsd:date with a time to xsd:date",
                        call: 'xsd:date("2020-01-01T10:00:00"^^xsd:date)',
                    },
                    { name: "for an impossible xsd:date to xsd:string", call: 'xsd:string("2021-02-29"^^xsd:date)' },
                    { name: "for an invalid xsd:dateTime to xsd:string", call: 'xsd:string("abc"^^xsd:dateTime)' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const rows = await queryRows(engine, bindQuery(testCase.call), ["v"]);

                        expect(rows).toEqual(["v=-"]);
                    });
                });
            });

            // call: the cast
            describe("... should give an error for a cast of a language-tagged literal", () => {
                [
                    { name: "to xsd:string", call: 'xsd:string("y"@en)' },
                    { name: "to xsd:integer", call: 'xsd:integer("3"@en)' },
                    { name: "to xsd:double", call: 'xsd:double("2.5"@en)' },
                    { name: "to xsd:boolean", call: 'xsd:boolean("true"@en)' },
                    { name: "to xsd:dateTime", call: 'xsd:dateTime("2020-01-01T00:00:00Z"@en)' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const rows = await queryRows(engine, bindQuery(testCase.call), ["v"]);

                        expect(rows).toEqual(["v=-"]);
                    });
                });
            });
        });
    });
});
