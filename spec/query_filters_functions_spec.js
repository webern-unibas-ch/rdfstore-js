const QueryFilters = require("../src/query_filters").QueryFilters;
const QueryFiltersFunctions = require("../src/query_filters_functions");
const Store = require("../src/store");
const { checkQueries, createEngine, execute } = require("./helpers/engine_helper");

describe("QueryFiltersFunctions", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersFunctions).sort();

        expect(names).toEqual(["runArguments", "runCustomFunction", "runIriRefOrFunction", "runXsdCast"]);
    });

    describe("#runCustomFunction()", () => {
        describe("via a query", () => {
            // functionName: the name the function is registered under; call: how the BIND calls it
            describe("should pass the arguments to a custom function without null fields", () => {
                [{ name: "when it is registered by name", functionName: "record", call: "custom:record" }].forEach(
                    (testCase) => {
                        it(testCase.name, async () => {
                            const store = await Store.promises.create({ name: "test", overwrite: true });
                            await store.promises.load("text/n3", '<http://test.com/A> <http://test.com/prop> "x".');
                            let received = null;
                            store.registerCustomFunction(testCase.functionName, (engine, args) => {
                                received = args;
                                return args[0];
                            });

                            await store.promises.execute(
                                'SELECT ?r { ?s ?p ?o BIND("c" AS ?c) BIND(' +
                                    testCase.call +
                                    '(?o, "k", 1, ?c, STR(?o), DATATYPE(?o)) AS ?r) }',
                            );
                            expect(received).toEqual([
                                { token: "literal", value: "x" },
                                { token: "literal", value: "k" },
                                { token: "literal", value: "1", type: "http://www.w3.org/2001/XMLSchema#integer" },
                                { token: "literal", value: "c" },
                                { token: "literal", value: "x" },
                                { token: "uri", value: "http://www.w3.org/2001/XMLSchema#string" },
                            ]);
                        });
                    },
                );
            });

            // functionName: the name the function is registered under; call: how the BIND calls it
            describe("should keep the values of a solution when a custom function changes its arguments", () => {
                [{ name: "when it is registered by name", functionName: "change", call: "custom:change" }].forEach(
                    (testCase) => {
                        it(testCase.name, async () => {
                            const store = await Store.promises.create({ name: "test", overwrite: true });
                            await store.promises.load("text/n3", '<http://test.com/A> <http://test.com/prop> "x".');
                            store.registerCustomFunction(testCase.functionName, (engine, args) => {
                                args[0].value = "changed";
                                return { token: "literal", value: "ok" };
                            });

                            const results = await store.promises.execute(
                                "SELECT ?o ?r { ?s ?p ?o BIND(" + testCase.call + "(?o) AS ?r) }",
                            );
                            expect(results.length).toBe(1);
                            expect(results[0].o).toEqual({ token: "literal", value: "x" });
                        });
                    },
                );
            });
        });
    });

    describe("#runIriRefOrFunction()", () => {
        const xsd = "http://www.w3.org/2001/XMLSchema#";
        const env = { namespaces: { xsd: xsd, ex: "http://example.org/" }, base: "http://example.org/dir/" };
        const varX = {
            token: "expression",
            expressionType: "atomic",
            primaryexpression: "var",
            value: { token: "var", value: "x" },
        };
        const xsdInteger = { token: "uri", prefix: "xsd", suffix: "integer", value: null };

        [
            {
                name: "should resolve a prefixed IRI without arguments",
                iriref: { token: "uri", prefix: "ex", suffix: "a", value: null },
                args: null,
                bindings: {},
                expected: { token: "uri", value: "http://example.org/a" },
            },
            {
                name: "should resolve a relative IRI against the base",
                iriref: { token: "uri", prefix: null, suffix: null, value: "b" },
                args: null,
                bindings: {},
                expected: { token: "uri", value: "http://example.org/dir/b" },
            },
            {
                name: "should cast a boolean with xsd:integer",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "boolean", value: "true" } },
                expected: { token: "literal", type: xsd + "integer", value: "1" },
            },
            {
                name: "should truncate a float cast with xsd:integer",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "float", value: "2.7" } },
                expected: { token: "literal", type: xsd + "integer", value: "2" },
            },
            {
                name: "should report a malformed string cast with xsd:integer as an error",
                iriref: xsdInteger,
                args: [varX],
                bindings: { x: { token: "literal", type: xsd + "string", value: "1.5" } },
                expected: QueryFilters.ebvError(),
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const result = QueryFilters.runIriRefOrFunction(
                    testCase.iriref,
                    testCase.args,
                    testCase.bindings,
                    null,
                    null,
                    env,
                );
                expect(result).toEqual(testCase.expected);
            });
        });

        it("should leave the argument of a cast unchanged", () => {
            const xsdString = { token: "uri", prefix: "xsd", suffix: "string", value: null };
            const bindings = { x: { token: "literal", value: "3", type: xsd + "integer" } };

            const result = QueryFilters.runIriRefOrFunction(xsdString, [varX], bindings, null, null, env);

            expect(result).toEqual({ token: "literal", value: "3", type: xsd + "string" });
            expect(bindings.x).toEqual({ token: "literal", value: "3", type: xsd + "integer" });
        });

        describe("via a query", () => {
            it("should give an error for a cast with more than one argument", async () => {
                await checkQueries(":a :p 1", [['SELECT ?v { BIND(xsd:integer("1", "2") AS ?v) }', ["v"], ["v=-"]]]);
            });

            it("should leave the cast variable unchanged in every solution sharing its value", async () => {
                const engine = await createEngine();

                await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p 3 . :b :p 3 }");

                const results = await execute(
                    engine,
                    "PREFIX : <http://example/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?s ?o ?v { ?s :p ?o BIND(xsd:string(?o) AS ?v) } ORDER BY ?s",
                );
                expect(results.length).toBe(2);
                results.forEach((result) => {
                    expect(result.o).toEqual({
                        token: "literal",
                        value: "3",
                        type: "http://www.w3.org/2001/XMLSchema#integer",
                    });
                    expect(result.v).toEqual({
                        token: "literal",
                        value: "3",
                        type: "http://www.w3.org/2001/XMLSchema#string",
                    });
                });
            });

            // functionName: the name the function is registered under; call: how the BIND calls it
            describe("should pass the arguments to a custom function without null fields", () => {
                [
                    {
                        name: "when it is registered under a URI",
                        functionName: "http://test.com/record",
                        call: "<http://test.com/record>",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create({ name: "test", overwrite: true });
                        await store.promises.load("text/n3", '<http://test.com/A> <http://test.com/prop> "x".');
                        let received = null;
                        store.registerCustomFunction(testCase.functionName, (engine, args) => {
                            received = args;
                            return args[0];
                        });

                        await store.promises.execute(
                            'SELECT ?r { ?s ?p ?o BIND("c" AS ?c) BIND(' +
                                testCase.call +
                                '(?o, "k", 1, ?c, STR(?o), DATATYPE(?o)) AS ?r) }',
                        );
                        expect(received).toEqual([
                            { token: "literal", value: "x" },
                            { token: "literal", value: "k" },
                            { token: "literal", value: "1", type: "http://www.w3.org/2001/XMLSchema#integer" },
                            { token: "literal", value: "c" },
                            { token: "literal", value: "x" },
                            { token: "uri", value: "http://www.w3.org/2001/XMLSchema#string" },
                        ]);
                    });
                });
            });

            // functionName: the name the function is registered under; call: how the BIND calls it
            describe("should keep the values of a solution when a custom function changes its arguments", () => {
                [
                    {
                        name: "when it is registered under a URI",
                        functionName: "http://test.com/change",
                        call: "<http://test.com/change>",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const store = await Store.promises.create({ name: "test", overwrite: true });
                        await store.promises.load("text/n3", '<http://test.com/A> <http://test.com/prop> "x".');
                        store.registerCustomFunction(testCase.functionName, (engine, args) => {
                            args[0].value = "changed";
                            return { token: "literal", value: "ok" };
                        });

                        const results = await store.promises.execute(
                            "SELECT ?o ?r { ?s ?p ?o BIND(" + testCase.call + "(?o) AS ?r) }",
                        );
                        expect(results.length).toBe(1);
                        expect(results[0].o).toEqual({ token: "literal", value: "x" });
                    });
                });
            });
        });
    });

    describe("#runXsdCast()", () => {
        describe("via a query", () => {
            it("should cast strings, dates and dateTimes with xsd:date and xsd:dateTime, keeping the time zone", async () => {
                await checkQueries(
                    ':a :d "2020-01-01+02:00"^^xsd:date ; :t "2020-01-01T10:00:00+02:00"^^xsd:dateTime',
                    [
                        [
                            'SELECT (xsd:dateTime("2020-01-01T10:00:00Z") AS ?x) (xsd:date("2020-01-01") AS ?y) { :a :d ?d }',
                            ["x", "y"],
                            ["x=2020-01-01T10:00:00Z^^dateTime y=2020-01-01^^date"],
                        ],
                        [
                            "SELECT (xsd:dateTime(?d) AS ?x) (xsd:date(?t) AS ?y) { :a :d ?d ; :t ?t }",
                            ["x", "y"],
                            ["x=2020-01-01T00:00:00+02:00^^dateTime y=2020-01-01+02:00^^date"],
                        ],
                        // a string must have the lexical form of the target type and a valid value
                        [
                            'SELECT (xsd:dateTime("2020-01-01") AS ?x) (xsd:date("2020-01-01T10:00:00") AS ?y) (xsd:dateTime("2020-13-01T00:00:00") AS ?z) { :a :d ?d }',
                            ["x", "y", "z"],
                            ["x=- y=- z=-"],
                        ],
                    ],
                );
            });

            describe("should cast with the XSD constructor functions", () => {
                const xsd = "http://www.w3.org/2001/XMLSchema#";
                [
                    {
                        name: "a double to xsd:integer, truncating it",
                        call: 'xsd:integer("2.7"^^xsd:double)',
                        expected: { token: "literal", value: "2", type: xsd + "integer" },
                    },
                    {
                        name: "a negative decimal to xsd:integer, truncating it",
                        call: 'xsd:integer("-2.7"^^xsd:decimal)',
                        expected: { token: "literal", value: "-2", type: xsd + "integer" },
                    },
                    {
                        name: "a string to xsd:double, keeping its fraction",
                        call: 'xsd:double("2.7")',
                        expected: { token: "literal", value: "2.7", type: xsd + "double" },
                    },
                    {
                        name: "a string to xsd:decimal, keeping its fraction",
                        call: 'xsd:decimal("2.7")',
                        expected: { token: "literal", value: "2.7", type: xsd + "decimal" },
                    },
                    {
                        name: "an integer to xsd:float",
                        call: "xsd:float(3)",
                        expected: { token: "literal", value: "3", type: xsd + "float" },
                    },
                    {
                        name: "a long to xsd:float",
                        call: 'xsd:float("3"^^xsd:long)',
                        expected: { token: "literal", value: "3", type: xsd + "float" },
                    },
                    {
                        name: "the string of a language-tagged literal to xsd:integer",
                        call: 'xsd:integer(STR("3"@en))',
                        expected: { token: "literal", value: "3", type: xsd + "integer" },
                    },
                    {
                        name: "an xsd:string to xsd:boolean",
                        call: 'xsd:boolean("true"^^xsd:string)',
                        expected: { token: "literal", value: "true", type: xsd + "boolean" },
                    },
                    {
                        name: "a non-zero number to xsd:boolean",
                        call: "xsd:boolean(2)",
                        expected: { token: "literal", value: "true", type: xsd + "boolean" },
                    },
                    {
                        name: "a string beyond 2^53 to xsd:integer, keeping every digit",
                        call: 'xsd:integer("12345678901234567890")',
                        expected: { token: "literal", value: "12345678901234567890", type: xsd + "integer" },
                    },
                    {
                        name: "a decimal beyond 2^53 to xsd:integer, keeping every digit",
                        call: 'xsd:integer("123456789012345678901.9"^^xsd:decimal)',
                        expected: { token: "literal", value: "123456789012345678901", type: xsd + "integer" },
                    },
                    {
                        name: "the largest xsd:unsignedLong",
                        call: 'xsd:unsignedLong("18446744073709551615")',
                        expected: { token: "literal", value: "18446744073709551615", type: xsd + "unsignedLong" },
                    },
                    {
                        name: "the smallest xsd:byte",
                        call: 'xsd:byte("-128")',
                        expected: { token: "literal", value: "-128", type: xsd + "byte" },
                    },
                    {
                        name: "a string with whitespace and a sign to xsd:integer, in canonical form",
                        call: 'xsd:integer(" +03 ")',
                        expected: { token: "literal", value: "3", type: xsd + "integer" },
                    },
                    {
                        name: "a string without leading digits to xsd:decimal",
                        call: 'xsd:decimal(".5")',
                        expected: { token: "literal", value: "0.5", type: xsd + "decimal" },
                    },
                    {
                        name: "INF to xsd:double",
                        call: 'xsd:double("-INF")',
                        expected: { token: "literal", value: "-INF", type: xsd + "double" },
                    },
                    {
                        name: "NaN to xsd:double",
                        call: 'xsd:double("NaN")',
                        expected: { token: "literal", value: "NaN", type: xsd + "double" },
                    },
                    {
                        name: "INF to xsd:string, in its XSD form",
                        call: 'xsd:string(xsd:double("INF"))',
                        expected: { token: "literal", value: "INF", type: xsd + "string" },
                    },
                    {
                        name: "the boolean 1 to xsd:string, in canonical form",
                        call: 'xsd:string("1"^^xsd:boolean)',
                        expected: { token: "literal", value: "true", type: xsd + "string" },
                    },
                    {
                        name: "a string with whitespace to xsd:boolean",
                        call: 'xsd:boolean(" true ")',
                        expected: { token: "literal", value: "true", type: xsd + "boolean" },
                    },
                    {
                        name: "a string with whitespace to xsd:date",
                        call: 'xsd:date(" 2020-01-01 ")',
                        expected: { token: "literal", value: "2020-01-01", type: xsd + "date" },
                    },
                    {
                        name: "February 29 of a leap year to xsd:date",
                        call: 'xsd:date("2020-02-29")',
                        expected: { token: "literal", value: "2020-02-29", type: xsd + "date" },
                    },
                    {
                        name: "an integer to xsd:string, in canonical form",
                        call: 'xsd:string("+007"^^xsd:integer)',
                        expected: { token: "literal", value: "7", type: xsd + "string" },
                    },
                    {
                        name: "a decimal to xsd:string, in canonical form",
                        call: 'xsd:string("1.50"^^xsd:decimal)',
                        expected: { token: "literal", value: "1.5", type: xsd + "string" },
                    },
                    {
                        name: "a decimal without a fraction to xsd:string, as an integer",
                        call: 'xsd:string("1.0"^^xsd:decimal)',
                        expected: { token: "literal", value: "1", type: xsd + "string" },
                    },
                    {
                        name: "a dateTime at 24:00:00 to xsd:date, as the next day",
                        call: 'xsd:date("2020-12-31T24:00:00+02:00"^^xsd:dateTime)',
                        expected: { token: "literal", value: "2021-01-01+02:00", type: xsd + "date" },
                    },
                    {
                        name: "zero to xsd:boolean",
                        call: "xsd:boolean(0.0)",
                        expected: { token: "literal", value: "false", type: xsd + "boolean" },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await execute(
                            engine,
                            "PREFIX xsd: <" + xsd + "> SELECT ?v { BIND(" + testCase.call + " AS ?v) }",
                        );
                        expect(results.length).toBe(1);
                        expect(results[0].v).toEqual(testCase.expected);
                    });
                });
            });

            describe("should give an error for a cast with an invalid lexical form or a value out of range", () => {
                [
                    { name: "a string with trailing characters to xsd:integer", call: 'xsd:integer("3abc")' },
                    { name: "a hexadecimal string to xsd:integer", call: 'xsd:integer("0x10")' },
                    { name: "a string with a fraction to xsd:long", call: 'xsd:long("1.5")' },
                    { name: "a string with an exponent to xsd:short", call: 'xsd:short("1e2")' },
                    { name: "an xsd:integer with an invalid lexical form", call: 'xsd:integer("abc"^^xsd:integer)' },
                    { name: "a string with trailing characters to xsd:decimal", call: 'xsd:decimal("2.5x")' },
                    { name: "a string with an exponent to xsd:decimal", call: 'xsd:decimal("1e3")' },
                    { name: "a string with trailing characters to xsd:double", call: 'xsd:double("2.5abc")' },
                    { name: "INF to xsd:decimal", call: 'xsd:decimal("INF"^^xsd:double)' },
                    { name: "a number above the range of xsd:byte", call: "xsd:byte(300)" },
                    { name: "a string below the range of xsd:byte", call: 'xsd:byte("-129")' },
                    { name: "a string above the range of xsd:int", call: 'xsd:int("2147483648")' },
                    { name: "a string above the range of xsd:long", call: 'xsd:long("9223372036854775808")' },
                    { name: "a negative number to xsd:unsignedInt", call: "xsd:unsignedInt(-1)" },
                    { name: "zero to xsd:positiveInteger", call: "xsd:positiveInteger(0)" },
                    { name: "zero to xsd:negativeInteger", call: "xsd:negativeInteger(0)" },
                    { name: "a positive number to xsd:nonPositiveInteger", call: "xsd:nonPositiveInteger(1)" },
                    { name: "a negative string to xsd:nonNegativeInteger", call: 'xsd:nonNegativeInteger("-1")' },
                    { name: "an invalid boolean to xsd:integer", call: 'xsd:integer("yes"^^xsd:boolean)' },
                    { name: "an invalid integer to xsd:boolean", call: 'xsd:boolean("abc"^^xsd:integer)' },
                    { name: "an invalid integer to xsd:string", call: 'xsd:string("abc"^^xsd:integer)' },
                    { name: "an impossible day to xsd:date", call: 'xsd:date("2021-02-29")' },
                    {
                        name: "a time zone beyond 14 hours to xsd:dateTime",
                        call: 'xsd:dateTime("2020-01-01T10:00:00+14:30")',
                    },
                    { name: "an xsd:date with a time to xsd:date", call: 'xsd:date("2020-01-01T10:00:00"^^xsd:date)' },
                    { name: "an impossible xsd:date to xsd:string", call: 'xsd:string("2021-02-29"^^xsd:date)' },
                    { name: "an invalid xsd:dateTime to xsd:string", call: 'xsd:string("abc"^^xsd:dateTime)' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await execute(
                            engine,
                            "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?v { BIND(" +
                                testCase.call +
                                " AS ?v) }",
                        );
                        expect(results.length).toBe(1);
                        expect(results[0].v).toBeNull();
                    });
                });
            });

            describe("should give an error for a cast of a language-tagged literal", () => {
                [
                    { name: "to xsd:string", call: 'xsd:string("y"@en)' },
                    { name: "to xsd:integer", call: 'xsd:integer("3"@en)' },
                    { name: "to xsd:double", call: 'xsd:double("2.5"@en)' },
                    { name: "to xsd:boolean", call: 'xsd:boolean("true"@en)' },
                    { name: "to xsd:dateTime", call: 'xsd:dateTime("2020-01-01T00:00:00Z"@en)' },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await execute(
                            engine,
                            "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT ?v { BIND(" +
                                testCase.call +
                                " AS ?v) }",
                        );
                        expect(results.length).toBe(1);
                        expect(results[0].v).toBeNull();
                    });
                });
            });
        });
    });
});
