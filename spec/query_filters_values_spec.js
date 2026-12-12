const QueryFilters = require("../src/query_filters").QueryFilters;
const QueryFiltersValues = require("../src/query_filters_values");
const {
    createEngine,
    engineWith,
    execute,
    expression,
    queryEnv,
    queryResults,
    queryRows,
} = require("./helpers/engine_helper");
const { blank, errorTerm, iri, literal, NS, unknownTerm, variable } = require("./helpers/term_helper");

// the XSD integer types, which isInteger and isNumeric accept
const INTEGER_TYPES = [
    "integer",
    "nonPositiveInteger",
    "negativeInteger",
    "long",
    "int",
    "short",
    "byte",
    "nonNegativeInteger",
    "unsignedLong",
    "unsignedInt",
    "unsignedShort",
    "unsignedByte",
    "positiveInteger",
];

describe("QueryFiltersValues", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryFiltersValues).sort();

        expect(names).toEqual([
            "RDFTermEquality",
            "ebv",
            "ebvBoolean",
            "ebvError",
            "ebvFalse",
            "ebvTrue",
            "effectiveBooleanValue",
            "effectiveTypeValue",
            "isDecimal",
            "isDouble",
            "isEbvError",
            "isFloat",
            "isInteger",
            "isNumeric",
            "isRDFTerm",
            "isSimpleLiteral",
            "isXsdType",
            "lexicalForm",
            "numericValue",
            "resultTerm",
        ]);
    });

    describe("#RDFTermEquality()", () => {
        // env: the query environment, for IRIs of the query
        describe("... should give true for the same term", () => {
            [
                {
                    name: "for the same literal",
                    v1: literal("a", NS.ex + "custom"),
                    v2: literal("a", NS.ex + "custom"),
                },
                { name: "for the same IRI", v1: iri(NS.ex + "a"), v2: iri(NS.ex + "a") },
                {
                    name: "for a prefixed IRI and the IRI it stands for",
                    v1: expression("ex:a").iriref,
                    v2: iri(NS.ex + "a"),
                    env: { ...queryEnv(), namespaces: { ex: NS.ex } },
                },
                {
                    name: "for a relative IRI and the IRI it resolves to against the base",
                    v1: iri("a"),
                    v2: iri(NS.ex + "a"),
                    env: { ...queryEnv(), base: NS.ex },
                },
                { name: "for the same blank node", v1: blank("b1"), v2: blank("b1") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.RDFTermEquality(
                        testCase.v1,
                        testCase.v2,
                        null,
                        testCase.env ?? queryEnv(),
                    );

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false for different terms", () => {
            [
                {
                    name: "for two literals of known values",
                    v1: literal("a", null, "en"),
                    v2: literal("b", null, "en"),
                },
                { name: "for different IRIs", v1: iri(NS.ex + "a"), v2: iri(NS.ex + "b") },
                { name: "for different blank nodes", v1: blank("b1"), v2: blank("b2") },
                { name: "for an IRI and a literal", v1: iri(NS.ex + "a"), v2: literal(NS.ex + "a") },
                { name: "for a blank node and an IRI", v1: blank("a"), v2: iri("a") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.RDFTermEquality(testCase.v1, testCase.v2, null, queryEnv());

                    expect(result).toBe(false);
                });
            });
        });

        describe("... should give an error for different literals that are not both of a known value", () => {
            [
                {
                    name: "for two literals of an unknown type",
                    v1: literal("a", NS.ex + "custom"),
                    v2: literal("b", NS.ex + "custom"),
                },
                {
                    name: "for a literal of an unknown type and one of a known value",
                    v1: literal("a", NS.ex + "custom"),
                    v2: literal("a"),
                },
                {
                    name: "for a literal of a known value and one of an unknown type",
                    v1: literal("a"),
                    v2: literal("a", NS.ex + "custom"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.RDFTermEquality(testCase.v1, testCase.v2, null, queryEnv());

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            // filter: the condition on ?o; rows: the subjects kept
            describe("... should compare literals of an unknown type by their terms, with an error for different ones", () => {
                const data = ':g :v "z"^^:custom . :h :v "w"^^:custom';
                [
                    { name: "for =", filter: 'FILTER(?o = "z"^^:custom)', rows: ["s=g"] },
                    { name: "for !=", filter: 'FILTER(?o != "z"^^:custom)', rows: [] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, "SELECT ?s { ?s :v ?o " + testCase.filter + " }", ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#ebv()", () => {
        describe("... should give true", () => {
            [
                { name: "for a non-zero integer", term: literal("2", NS.xsd + "integer") },
                { name: "for a non-zero double", term: literal("-0.5", NS.xsd + "double") },
                { name: "for a non-zero long", term: literal("2", NS.xsd + "long") },
                { name: "for a true boolean", term: literal("true", NS.xsd + "boolean") },
                { name: "for a computed true boolean", term: literal(true, NS.xsd + "boolean") },
                { name: "for an xsd:string", term: literal("a", NS.xsd + "string") },
                { name: "for a simple literal", term: literal("a") },
                { name: "for a language-tagged literal", term: literal("a", null, "en") },
                { name: "for a term of no known kind with the value true", term: { ...unknownTerm(), value: true } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.ebv(testCase.term);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false", () => {
            [
                { name: "for a zero", term: literal("0", NS.xsd + "integer") },
                { name: "for a zero decimal", term: literal("0.0", NS.xsd + "decimal") },
                { name: "for a NaN double", term: literal("NaN", NS.xsd + "double") },
                // SPARQL 1.1 gives true for an infinity (#524)
                { name: "for INF", term: literal("INF", NS.xsd + "double") },
                { name: "for -INF", term: literal("-INF", NS.xsd + "double") },
                { name: "for an integer of an invalid lexical form", term: literal("abc", NS.xsd + "integer") },
                { name: "for a false boolean", term: literal("0", NS.xsd + "boolean") },
                { name: "for a boolean of an invalid lexical form", term: literal("maybe", NS.xsd + "boolean") },
                { name: "for an empty xsd:string", term: literal("", NS.xsd + "string") },
                { name: "for an empty simple literal", term: literal("") },
                { name: "for a term of no known kind", term: unknownTerm() },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.ebv(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });

        describe("... should give an error", () => {
            [
                // SPARQL 1.1 gives the numeric value, true here (#524)
                { name: "for a float", term: literal("1", NS.xsd + "float") },
                { name: "for a dateTime", term: literal("2020-01-01T00:00:00Z", NS.xsd + "dateTime") },
                { name: "for a literal of an unknown type", term: literal("a", NS.ex + "t") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for a blank node", term: blank("b1") },
                { name: "for the error", term: errorTerm() },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.ebv(testCase.term);

                    expect(result).toEqual(errorTerm());
                });
            });
        });

        describe("via a query", () => {
            // data: the triple of ?v
            describe("... should give an error for the effective boolean value of an IRI or a dateTime, which filters the solution out", () => {
                [
                    { name: "for an IRI", data: ":a :p :u", filter: "FILTER(?v)" },
                    { name: "for the negation of an IRI", data: ":a :p :u", filter: "FILTER(!?v)" },
                    {
                        name: "for a dateTime",
                        data: ':a :p "2020-01-01T00:00:00Z"^^xsd:dateTime',
                        filter: "FILTER(?v)",
                    },
                    {
                        name: "for the negation of a dateTime",
                        data: ':a :p "2020-01-01T00:00:00Z"^^xsd:dateTime',
                        filter: "FILTER(!?v)",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, "SELECT ?s { ?s :p ?v " + testCase.filter + " }", ["s"]);

                        expect(rows).toEqual([]);
                    });
                });
            });

            // rows: the subjects kept
            describe("... should give the value of a valid xsd:boolean as its effective boolean value, false for an invalid one", () => {
                const data = `
                    :a :b "true"^^xsd:boolean .
                    :c :b "1"^^xsd:boolean .
                    :d :b " true "^^xsd:boolean .
                    :e :b "0"^^xsd:boolean .
                    :f :b "True"^^xsd:boolean .
                    :g :b "maybe"^^xsd:boolean
                `;
                [
                    { name: "for the boolean", filter: "FILTER(?b)", rows: ["s=a", "s=c", "s=d"] },
                    { name: "for its negation", filter: "FILTER(!?b)", rows: ["s=e", "s=f", "s=g"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(
                            engine,
                            "SELECT ?s { ?s :b ?b " + testCase.filter + " } ORDER BY ?s",
                            ["s"],
                        );

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#ebvBoolean()", () => {
        it("... should give the boolean literal true for true", () => {
            const result = QueryFilters.ebvBoolean(true);

            expect(result).toEqual(literal(true, NS.xsd + "boolean"));
        });

        describe("... should give the boolean literal false", () => {
            [
                { name: "for false", value: false },
                { name: "for any other value", value: 1 },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.ebvBoolean(testCase.value);

                    expect(result).toEqual(literal(false, NS.xsd + "boolean"));
                });
            });
        });

        it("... should return the error itself", () => {
            const error = errorTerm();

            const result = QueryFilters.ebvBoolean(error);

            expect(result).toBe(error);
        });
    });

    describe("#ebvError()", () => {
        it("... should give the error term", () => {
            const result = QueryFilters.ebvError();

            expect(result).toEqual(errorTerm());
        });
    });

    describe("#ebvFalse()", () => {
        it("... should give the boolean literal false", () => {
            const result = QueryFilters.ebvFalse();

            expect(result).toEqual(literal(false, NS.xsd + "boolean"));
        });
    });

    describe("#ebvTrue()", () => {
        it("... should give the boolean literal true", () => {
            const result = QueryFilters.ebvTrue();

            expect(result).toEqual(literal(true, NS.xsd + "boolean"));
        });
    });

    describe("#effectiveBooleanValue()", () => {
        it("... should be ebv", () => {
            const fn = QueryFilters.effectiveBooleanValue;

            expect(fn).toBe(QueryFilters.ebv);
        });
    });

    describe("#effectiveTypeValue()", () => {
        describe("... should give the JavaScript value of a literal", () => {
            [
                { name: "for an integer, its number", term: literal("2", NS.xsd + "integer"), expected: 2 },
                { name: "for a computed decimal, its number", term: literal(2.5, NS.xsd + "decimal"), expected: 2.5 },
                {
                    name: "for INF, infinity",
                    term: literal("INF", NS.xsd + "double"),
                    expected: Number.POSITIVE_INFINITY,
                },
                {
                    name: "for a date, its milliseconds",
                    term: literal("2020-01-01Z", NS.xsd + "date"),
                    expected: Date.UTC(2020, 0, 1),
                },
                {
                    name: "for a dateTime, its milliseconds",
                    term: literal("2020-01-01T10:00:00+02:00", NS.xsd + "dateTime"),
                    expected: Date.UTC(2020, 0, 1, 8),
                },
                {
                    name: "for a date with a time, NaN",
                    term: literal("2020-01-01T10:00:00Z", NS.xsd + "date"),
                    expected: Number.NaN,
                },
                { name: "for a valid boolean, its value", term: literal("1", NS.xsd + "boolean"), expected: true },
                {
                    name: "for a boolean of an invalid lexical form, undefined",
                    term: literal("maybe", NS.xsd + "boolean"),
                    expected: undefined,
                },
                { name: "for an xsd:string, its string", term: literal("a", NS.xsd + "string"), expected: "a" },
                {
                    name: "for an xsd:string of a computed number, its string",
                    term: literal(2, NS.xsd + "string"),
                    expected: "2",
                },
                {
                    name: "for an xsd:string without a value, undefined",
                    term: literal(null, NS.xsd + "string"),
                    expected: undefined,
                },
                { name: "for a simple literal, its string", term: literal("a"), expected: "a" },
                { name: "for a language-tagged literal, its string", term: literal("a", null, "en"), expected: "a" },
                { name: "for a literal of an unknown type, its value", term: literal("a", NS.ex + "t"), expected: "a" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.effectiveTypeValue(testCase.term);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });

        // the callers pass literals only (runCompare, the arithmetic functions, rdf_model)
        it("... should throw for a term that is no literal", () => {
            const call = () => QueryFilters.effectiveTypeValue(iri(NS.ex + "a"));

            expect(call).toThrowError("value not supported in operations yet");
        });

        describe("via a query", () => {
            describe("... should read dates and dateTimes without a time zone as UTC, whatever the zone of the host", () => {
                const data = `
                    :a :t "2020-01-01T00:00:00"^^xsd:dateTime .
                    :b :t "2020-01-01T00:00:00Z"^^xsd:dateTime .
                    :c :d "2020-01-01Z"^^xsd:date .
                    :e :d "2020-01-01+02:00"^^xsd:date .
                    :g :d "2019-12-31"^^xsd:date
                `;
                let hostZone;

                beforeEach(() => {
                    hostZone = process.env.TZ;
                    process.env.TZ = "Europe/Zurich";
                });

                afterEach(() => {
                    if (hostZone === undefined) {
                        delete process.env.TZ;
                    } else {
                        process.env.TZ = hostZone;
                    }
                });

                [
                    {
                        name: "for a dateTime compared with one in UTC",
                        query: 'SELECT ?s { ?s :t ?t FILTER(?t = "2020-01-01T00:00:00Z"^^xsd:dateTime) } ORDER BY ?s',
                        rows: ["s=a", "s=b"],
                    },
                    {
                        // 2020-01-01+02:00 starts at 2019-12-31T22:00:00Z
                        name: "for a date with a time zone compared with one without",
                        query: 'SELECT ?s { ?s :d ?d FILTER(?d > "2019-12-31"^^xsd:date) } ORDER BY ?s',
                        rows: ["s=c", "s=e"],
                    },
                    {
                        name: "for dates in ORDER BY",
                        query: "SELECT ?s { ?s :d ?d } ORDER BY ?d",
                        rows: ["s=g", "s=e", "s=c"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            describe("... should read years before 1 and after 9999 in dates and dateTimes", () => {
                const data = `
                    :a :d "-0100-01-01"^^xsd:date .
                    :b :d "-0044-03-15"^^xsd:date ; :t "-0044-03-15T12:00:00Z"^^xsd:dateTime .
                    :c :d "0014-08-19"^^xsd:date .
                    :e :d "12345-01-01"^^xsd:date .
                    :f :d "2020-01-01"^^xsd:date
                `;
                [
                    {
                        name: "for dates before year 1000",
                        query: 'SELECT ?s { ?s :d ?d FILTER(?d < "1000-01-01"^^xsd:date) } ORDER BY ?s',
                        rows: ["s=a", "s=b", "s=c"],
                    },
                    {
                        name: "for a date after year 9999",
                        query: 'SELECT ?s { ?s :d ?d FILTER(?d > "9999-12-31"^^xsd:date) }',
                        rows: ["s=e"],
                    },
                    {
                        name: "for a dateTime before year 1",
                        query: 'SELECT ?s { ?s :t ?t FILTER(?t > "-0044-03-15T11:59:59Z"^^xsd:dateTime) }',
                        rows: ["s=b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, ["s"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should compare a date with whitespace", async () => {
                const engine = await engineWith(':a :d " 2020-01-01 "^^xsd:date');

                const rows = await queryRows(engine, 'SELECT ?s { ?s :d ?d FILTER(?d < "2021-01-01"^^xsd:date) }', [
                    "s",
                ]);

                expect(rows).toEqual(["s=a"]);
            });

            it("... should give an error for a dateTime of the wrong form", async () => {
                const engine = await engineWith(':b :t "2020-01-01"^^xsd:dateTime');

                const rows = await queryRows(
                    engine,
                    'SELECT (?t = "2020-01-01T00:00:00"^^xsd:dateTime AS ?eq) { :b :t ?t }',
                    ["eq"],
                );

                expect(rows).toEqual(["eq=-"]);
            });
        });
    });

    describe("#isDecimal()", () => {
        it("... should accept an xsd:decimal", () => {
            const result = QueryFilters.isDecimal(literal("1", NS.xsd + "decimal"));

            expect(result).toBe(true);
        });

        describe("... should reject other terms", () => {
            [
                { name: "for xsd:integer", term: literal("1", NS.xsd + "integer") },
                { name: "for xsd:double", term: literal("1", NS.xsd + "double") },
                { name: "for a simple literal", term: literal("1") },
                { name: "for an IRI", term: iri(NS.xsd + "integer") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isDecimal(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isDouble()", () => {
        it("... should accept an xsd:double", () => {
            const result = QueryFilters.isDouble(literal("1", NS.xsd + "double"));

            expect(result).toBe(true);
        });

        describe("... should reject other terms", () => {
            [
                { name: "for xsd:float", term: literal("1", NS.xsd + "float") },
                { name: "for xsd:decimal", term: literal("1", NS.xsd + "decimal") },
                { name: "for a simple literal", term: literal("1") },
                { name: "for an IRI", term: iri(NS.xsd + "integer") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isDouble(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isEbvError()", () => {
        it("... should accept the error", () => {
            const result = QueryFilters.isEbvError(errorTerm());

            expect(result).toBe(true);
        });

        describe("... should reject other values", () => {
            [
                { name: "for a literal", term: literal("a") },
                { name: "for null", term: null },
                { name: "for a value that is no object", term: "a" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isEbvError(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isFloat()", () => {
        it("... should accept an xsd:float", () => {
            const result = QueryFilters.isFloat(literal("1", NS.xsd + "float"));

            expect(result).toBe(true);
        });

        describe("... should reject other terms", () => {
            [
                { name: "for xsd:double", term: literal("1", NS.xsd + "double") },
                { name: "for xsd:integer", term: literal("1", NS.xsd + "integer") },
                { name: "for a simple literal", term: literal("1") },
                { name: "for an IRI", term: iri(NS.xsd + "integer") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isFloat(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isInteger()", () => {
        // also decimal and double, which are no integer types (#525): no caller in src/, but public for custom functions
        describe("... should accept a literal of an integer type", () => {
            [
                ...INTEGER_TYPES.map((type) => ({ name: "for xsd:" + type, term: literal("1", NS.xsd + type) })),
                { name: "for xsd:decimal", term: literal("1", NS.xsd + "decimal") },
                { name: "for xsd:double", term: literal("1", NS.xsd + "double") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isInteger(testCase.term);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other terms", () => {
            [
                { name: "for xsd:float", term: literal("1", NS.xsd + "float") },
                { name: "for xsd:string", term: literal("1", NS.xsd + "string") },
                { name: "for a simple literal", term: literal("1") },
                { name: "for an IRI", term: iri(NS.xsd + "integer") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isInteger(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isNumeric()", () => {
        describe("... should accept a literal of a numeric type", () => {
            [
                ...INTEGER_TYPES.map((type) => ({ name: "for xsd:" + type, term: literal("1", NS.xsd + type) })),
                { name: "for xsd:decimal", term: literal("1", NS.xsd + "decimal") },
                { name: "for xsd:float", term: literal("1", NS.xsd + "float") },
                { name: "for xsd:double", term: literal("1", NS.xsd + "double") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isNumeric(testCase.term);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other terms", () => {
            [
                { name: "for xsd:string", term: literal("1", NS.xsd + "string") },
                { name: "for xsd:boolean", term: literal("1", NS.xsd + "boolean") },
                { name: "for a simple literal", term: literal("1") },
                { name: "for an IRI", term: iri(NS.xsd + "integer") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isNumeric(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isRDFTerm()", () => {
        describe("... should accept an RDF term", () => {
            [
                { name: "for a literal", term: literal("a") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for a blank node", term: blank("b1") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isRDFTerm(testCase.term);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other values", () => {
            [
                { name: "for a variable", term: variable("x") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isRDFTerm(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isSimpleLiteral()", () => {
        it("... should accept a literal without type and language", () => {
            const result = QueryFilters.isSimpleLiteral(literal("a"));

            expect(result).toBe(true);
        });

        describe("... should reject other terms", () => {
            [
                { name: "for a language-tagged literal", term: literal("a", null, "en") },
                { name: "for an xsd:string", term: literal("a", NS.xsd + "string") },
                { name: "for an IRI", term: iri("a") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isSimpleLiteral(testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isXsdType()", () => {
        it("... should accept a literal of the type", () => {
            const result = QueryFilters.isXsdType("string", literal("a", NS.xsd + "string"));

            expect(result).toBe(true);
        });

        describe("... should reject other terms", () => {
            [
                { name: "for a literal of another type", term: literal("1", NS.xsd + "integer") },
                { name: "for a simple literal", term: literal("a") },
                { name: "for an IRI", term: iri(NS.xsd + "string") },
                { name: "for null", term: null },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.isXsdType("string", testCase.term);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#lexicalForm()", () => {
        // type: the XSD type of the computed value
        describe("... should give the lexical form of a computed value", () => {
            [
                { name: "for a number", value: 2.5, type: "decimal", expected: "2.5" },
                { name: "for infinity, INF", value: Number.POSITIVE_INFINITY, type: "double", expected: "INF" },
                { name: "for minus infinity, -INF", value: Number.NEGATIVE_INFINITY, type: "double", expected: "-INF" },
                { name: "for NaN, NaN", value: Number.NaN, type: "double", expected: "NaN" },
                {
                    name: "for an integer from 1e21, with all digits",
                    value: 1e21,
                    type: "integer",
                    expected: "1000000000000000000000",
                },
                {
                    name: "for a decimal below 1e-6, with all digits",
                    value: 1.5e-7,
                    type: "decimal",
                    expected: "0.00000015",
                },
                {
                    name: "for a negative decimal below 1e-6, with all digits",
                    value: -1.5e-7,
                    type: "decimal",
                    expected: "-0.00000015",
                },
                {
                    name: "for a double from 1e21, in exponent notation",
                    value: 1e21,
                    type: "double",
                    expected: "1e+21",
                },
                {
                    name: "for a float below 1e-6, in exponent notation",
                    value: 1.5e-7,
                    type: "float",
                    expected: "1.5e-7",
                },
                { name: "for a string, the string", value: "1e-7", type: "decimal", expected: "1e-7" },
                { name: "for a boolean", value: true, type: "boolean", expected: "true" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.lexicalForm(testCase.value, NS.xsd + testCase.type);

                    expect(result).toBe(testCase.expected);
                });
            });
        });

        describe("via a query", () => {
            // rows: the expected results, in order
            describe("... should read a computed number back (ComputedLiteralForms)", () => {
                const data = ":b :p 2 . :c :p 3";
                [
                    {
                        name: "for an infinity, as infinity",
                        query: 'SELECT ?s ?x ?y { ?s :p ?v BIND(?v / "0"^^xsd:double AS ?x) BIND(?x + 1 AS ?y) FILTER(?x > 1) } ORDER BY ?s',
                        variables: ["s", "x", "y"],
                        rows: ["s=b x=INF^^double y=INF^^double", "s=c x=INF^^double y=INF^^double"],
                    },
                    {
                        name: "for a large integer, with its digits",
                        query: "SELECT ?x ?y { :b :p ?v BIND(10000000000 * 10000000000 * 10 AS ?x) BIND(?x + ?v AS ?y) }",
                        variables: ["x", "y"],
                        rows: ["x=1000000000000000000000^^integer y=1000000000000000000000^^integer"],
                    },
                    {
                        name: "for a decimal below 1e-6, with all its digits",
                        query: "SELECT ?x ?y ?z { BIND(0.0000001 * 1 AS ?x) BIND(-0.00000015 * 1 AS ?y) BIND(0.000000000123456789 * 1 AS ?z) }",
                        variables: ["x", "y", "z"],
                        rows: ["x=0.0000001^^decimal y=-0.00000015^^decimal z=0.000000000123456789^^decimal"],
                    },
                    {
                        name: "for an infinity from an aggregate",
                        query: 'SELECT (SUM(?v) / "0"^^xsd:double AS ?a) { ?s :p ?v } HAVING (?a > 1)',
                        variables: ["a"],
                        rows: ["a=INF^^double"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#numericValue()", () => {
        describe("... should give the number of a numeric value", () => {
            [
                { name: "for a lexical form", value: "2.5", expected: 2.5 },
                { name: "for a computed number", value: 3, expected: 3 },
                { name: "for INF", value: "INF", expected: Number.POSITIVE_INFINITY },
                { name: "for +INF", value: "+INF", expected: Number.POSITIVE_INFINITY },
                { name: "for -INF", value: "-INF", expected: Number.NEGATIVE_INFINITY },
                { name: "for a string that is no number, NaN", value: "abc", expected: Number.NaN },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.numericValue(testCase.value);

                    expect(result).toEqual(testCase.expected);
                });
            });
        });
    });

    describe("#resultTerm()", () => {
        describe("... should return a term with a lexical form unchanged", () => {
            [
                { name: "for a stored literal", term: literal("2", NS.xsd + "integer") },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for the error", term: errorTerm() },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryFilters.resultTerm(testCase.term);

                    expect(result).toBe(testCase.term);
                });
            });
        });

        it("... should return null for null", () => {
            const result = QueryFilters.resultTerm(null);

            expect(result).toBeNull();
        });

        describe("... should give a copy of a computed literal with its lexical form", () => {
            [
                { name: "for a number", term: literal(1e21, NS.xsd + "integer"), value: "1000000000000000000000" },
                { name: "for a boolean", term: literal(true, NS.xsd + "boolean"), value: "true" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const computed = testCase.term.value;

                    const result = QueryFilters.resultTerm(testCase.term);

                    expect(result).toEqual(literal(testCase.value, testCase.term.type));
                    expect(testCase.term.value).toBe(computed);
                });
            });
        });

        describe("via a query", () => {
            it("... should bind a computed number with its lexical form", async () => {
                const engine = await engineWith(":a :p 2");

                const results = await queryResults(engine, "SELECT ?v { :a :p ?o BIND(?o * 2 AS ?v) }");

                expect(results[0].v).toEqual(literal("4", NS.xsd + "integer"));
            });

            describe("should return a computed term without null fields, like a stored one", () => {
                const xsdInteger = "http://www.w3.org/2001/XMLSchema#integer";
                [
                    {
                        name: "for a simple literal in BIND",
                        query: 'SELECT ?v { BIND("lit" AS ?v) }',
                        expected: { token: "literal", value: "lit" },
                    },
                    {
                        name: "for a language-tagged literal in BIND",
                        query: 'SELECT ?v { BIND("lit"@de AS ?v) }',
                        expected: { token: "literal", value: "lit", lang: "de" },
                    },
                    {
                        name: "for a number in BIND",
                        query: "SELECT ?v { BIND(1 AS ?v) }",
                        expected: { token: "literal", value: "1", type: xsdInteger },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await createEngine();

                        const results = await execute(engine, testCase.query);
                        expect(results.length).toBe(1);
                        expect(results[0].v).toEqual(testCase.expected);
                    });
                });
            });
        });
    });
});
