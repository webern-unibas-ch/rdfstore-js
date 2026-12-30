const SparqlParser = require("../../src/sparql/parser");

const { moduleNames } = require("../helpers/module_helper");
const { thrown } = require("../helpers/promises_helper");
const { blank, NS, parsedIri, quad, variable, variableExpression } = require("../helpers/term_helper");

// an integer in an expression, as the parser gives it
const integerExpression = (value) => ({
    token: "expression",
    expressionType: "atomic",
    primaryexpression: "numericliteral",
    value: { token: "literal", value: value, lang: null, type: NS.xsd + "integer" },
});

describe("SparqlParser", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(SparqlParser);

        expect(names).toEqual({ exported: ["parse", "StartRules", "SyntaxError"] });
    });

    describe("#parse()", () => {
        // more lenient than SPARQL, whose IRIREF has no spaces
        it("... should parse URIs with unescaped blank spaces", () => {
            const query = "SELECT * { ?s :p <http://prauw.cs.vu.nl/foaf/Jan Top.rdf> }";

            const result = SparqlParser.parse(query).units[0];
            const object = result.pattern.patterns[0].triplesContext[0].object;

            expect(object).toEqual(parsedIri("http://prauw.cs.vu.nl/foaf/Jan Top.rdf"));
        });

        it("... should parse a custom function", () => {
            const query = "SELECT ?givenName WHERE { ?x foaf:givenName  ?givenName . filter(custom:hey(3,?date)) }";

            const result = SparqlParser.parse(query).units[0];

            expect(result.pattern.filters).toEqual([
                {
                    token: "filter",
                    value: {
                        token: "expression",
                        expressionType: "custom",
                        name: "hey",
                        args: [integerExpression("3"), variableExpression("date")],
                    },
                },
            ]);
        });

        it("... should parse several HAVING conditions before ORDER BY and LIMIT", () => {
            const query =
                "SELECT ?s (COUNT(?o) AS ?count) { ?s ?p ?o } GROUP BY ?s HAVING (COUNT(?o) > 1) (?count < 10) ORDER BY ?count LIMIT 5";

            const result = SparqlParser.parse(query).units[0];

            expect(result.having).toEqual([
                {
                    token: "expression",
                    expressionType: "relationalexpression",
                    operator: ">",
                    op1: {
                        token: "expression",
                        expressionType: "aggregate",
                        aggregateType: "count",
                        distinct: null,
                        expression: variableExpression("o"),
                    },
                    op2: integerExpression("1"),
                },
                {
                    token: "expression",
                    expressionType: "relationalexpression",
                    operator: "<",
                    op1: variableExpression("count"),
                    op2: integerExpression("10"),
                },
            ]);
            expect(result.order).toEqual([{ direction: "ASC", expression: variableExpression("count") }]);
            expect(result.limit).toBe(5);
        });

        it("... should parse HAVING without GROUP BY", () => {
            const query = "SELECT (COUNT(*) AS ?c) { ?s ?p ?o } having (COUNT(*) > 1)";

            const result = SparqlParser.parse(query).units[0];

            expect(result.group).toBe(undefined);
            expect(result.having).toEqual([
                {
                    token: "expression",
                    expressionType: "relationalexpression",
                    operator: ">",
                    op1: {
                        token: "expression",
                        expressionType: "aggregate",
                        aggregateType: "count",
                        distinct: null,
                        expression: "*",
                    },
                    op2: integerExpression("1"),
                },
            ]);
        });

        // SPARQL 1.1 [12]; AbstractQueryTree.parseSelect rejects ORDER BY, LIMIT and OFFSET (15.1)
        it("... should parse the solution modifiers of an ASK", () => {
            const query = "ASK { ?s ?p ?o } GROUP BY ?s HAVING (?s) ORDER BY ?s LIMIT 5 OFFSET 2";

            const result = SparqlParser.parse(query).units[0];

            expect(result.kind).toBe("ask");
            expect(result.group).toEqual([variable("s")]);
            expect(result.having).toEqual([variableExpression("s")]);
            expect(result.order).toEqual([{ direction: "ASC", expression: variableExpression("s") }]);
            expect(result.limit).toBe(5);
            expect(result.offset).toBe(2);
        });

        it("... should give an ASK without solution modifiers none of their fields", () => {
            const result = SparqlParser.parse("ASK { ?s ?p ?o }").units[0];
            const fields = Object.keys(result).sort();

            expect(fields).toEqual(["dataset", "kind", "pattern", "token"]);
        });

        it("... should parse a comparison in brackets as an operand of another", () => {
            const query = "SELECT * { ?s ?p ?o FILTER((?o < 5) = ?v) }";

            const result = SparqlParser.parse(query).units[0];

            expect(result.pattern.filters).toEqual([
                {
                    token: "filter",
                    value: {
                        token: "expression",
                        expressionType: "relationalexpression",
                        operator: "=",
                        op1: {
                            token: "expression",
                            expressionType: "relationalexpression",
                            operator: "<",
                            op1: variableExpression("o"),
                            op2: integerExpression("5"),
                        },
                        op2: variableExpression("v"),
                    },
                },
            ]);
        });

        // number: the literal in the query, kept as its value
        describe("... should parse a numeric literal", () => {
            [
                { name: "for a positive integer", number: "+1", type: NS.xsd + "integer" },
                { name: "for a negative integer", number: "-1", type: NS.xsd + "integer" },
                { name: "for a decimal", number: "1.5", type: NS.xsd + "decimal" },
                { name: "for a decimal without a digit before the point", number: ".5", type: NS.xsd + "decimal" },
                { name: "for a positive decimal", number: "+1.5", type: NS.xsd + "decimal" },
                { name: "for a negative decimal", number: "-1.5", type: NS.xsd + "decimal" },
                { name: "for a double with an exponent after an integer", number: "1e0", type: NS.xsd + "double" },
                { name: "for a double with an exponent after a decimal", number: "1.5E2", type: NS.xsd + "double" },
                {
                    name: "for a double with an exponent right after the point",
                    number: "1.e5",
                    type: NS.xsd + "double",
                },
                {
                    name: "for a double with a negative exponent and no digit before the point",
                    number: ".5e-3",
                    type: NS.xsd + "double",
                },
                { name: "for a double with a plus sign in the exponent", number: "2E+1", type: NS.xsd + "double" },
                { name: "for a positive double", number: "+1e0", type: NS.xsd + "double" },
                { name: "for a negative double", number: "-1e0", type: NS.xsd + "double" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { ?s ?p " + testCase.number + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({
                        token: "literal",
                        value: testCase.number,
                        lang: null,
                        type: testCase.type,
                    });
                });
            });
        });

        // a DECIMAL has a digit after the point (SPARQL 1.1 [147]); objects: the objects of the triples
        describe("... should read a point right after an integer as the end of a triple", () => {
            [
                {
                    name: "before another triple",
                    query: "SELECT * { ?s ?p 30. ?s ?q ?o }",
                    objects: [{ token: "literal", value: "30", lang: null, type: NS.xsd + "integer" }, variable("o")],
                },
                {
                    name: "at the end of the group",
                    query: "SELECT * { ?s ?p 1. }",
                    objects: [{ token: "literal", value: "1", lang: null, type: NS.xsd + "integer" }],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query).units[0];
                    const objects = result.pattern.patterns[0].triplesContext.map((triple) => triple.object);

                    expect(objects).toEqual(testCase.objects);
                });
            });
        });

        // string: the literal in the query
        describe("... should keep the line break of a long string", () => {
            [
                { name: "for double quotes", string: '"""a\nb"""' },
                { name: "for single quotes", string: "'''a\nb'''" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { ?s ?p " + testCase.string + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({ token: "literal", value: "a\nb", lang: null, type: null });
                });
            });
        });

        // string: the literal in the query; value: its value
        describe("... should keep the quotes inside a long string", () => {
            [
                { name: "for one double quote", string: '"""a"b"""', value: 'a"b' },
                { name: "for two double quotes in a row", string: '"""a""b"""', value: 'a""b' },
                { name: "for a double quote at the start", string: '""""a"""', value: '"a' },
                { name: "for single quotes between double ones", string: '"""a\'\'\'b"""', value: "a'''b" },
                { name: "for one single quote", string: "'''a'b'''", value: "a'b" },
                { name: "for two single quotes in a row", string: "'''a''b'''", value: "a''b" },
                { name: "for a single quote at the start", string: "''''a'''", value: "'a" },
                { name: "for double quotes between single ones", string: "'''a\"\"\"b'''", value: 'a"""b' },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { ?s ?p " + testCase.string + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({ token: "literal", value: testCase.value, lang: null, type: null });
                });
            });
        });

        // string: the literal in the query; value: its value
        describe("... should decode the escape sequences of a string", () => {
            [
                { name: "for a tab", string: '"a\\tb"', value: "a\tb" },
                { name: "for a backspace", string: '"a\\bb"', value: "a\bb" },
                { name: "for a line feed", string: '"a\\nb"', value: "a\nb" },
                { name: "for a carriage return", string: '"a\\rb"', value: "a\rb" },
                { name: "for a form feed", string: '"a\\fb"', value: "a\fb" },
                { name: "for a double quote", string: '"a\\"b"', value: 'a"b' },
                { name: "for a single quote", string: "'a\\'b'", value: "a'b" },
                { name: "for a backslash", string: '"a\\\\b"', value: "a\\b" },
                { name: "for a backslash before an n, which is no line feed", string: '"a\\\\nb"', value: "a\\nb" },
                { name: "for a backslash at the end", string: '"a\\\\"', value: "a\\" },
                {
                    name: "for a quote at the end of a long string of double quotes",
                    string: '"""a\\""""',
                    value: 'a"',
                },
                {
                    name: "for a quote at the end of a long string of single quotes",
                    string: "'''a\\''''",
                    value: "a'",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { ?s ?p " + testCase.string + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({ token: "literal", value: testCase.value, lang: null, type: null });
                });
            });
        });

        it("... should parse a variable with $ as one with ?", () => {
            const result = SparqlParser.parse("SELECT ?s { ?s ?p $o }").units[0];
            const object = result.pattern.patterns[0].triplesContext[0].object;

            expect(object).toEqual(variable("o"));
        });

        // prefix: that of the term in the syntax tree
        describe("... should parse a prefixed name without a local part", () => {
            [
                { name: "for a prefix", term: "ex:", prefix: "ex" },
                { name: "for the empty prefix", term: ":", prefix: "" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { ?s ?p " + testCase.term + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({ token: "uri", prefix: testCase.prefix, suffix: "", value: null });
                });
            });
        });

        // pattern: the pattern in the query; object: the object of its first triple in the syntax tree
        describe("... should parse the name of an IRI or blank node", () => {
            [
                {
                    name: "for a dot inside a local name",
                    pattern: "?s ?p ex:a.b",
                    object: { token: "uri", prefix: "ex", suffix: "a.b", value: null },
                },
                {
                    name: "for a dot after a local name, which ends the triple",
                    pattern: "?s ?p ex:a.",
                    object: { token: "uri", prefix: "ex", suffix: "a", value: null },
                },
                {
                    name: "for a dot after a local name, before another triple",
                    pattern: "?s ?p ex:a. ?s ?q ?o",
                    object: { token: "uri", prefix: "ex", suffix: "a", value: null },
                },
                {
                    name: "for an escaped character, without the backslash",
                    pattern: "?s ?p ex:a\\.b\\~c",
                    object: { token: "uri", prefix: "ex", suffix: "a.b~c", value: null },
                },
                {
                    name: "for a colon inside a local name",
                    pattern: "?s ?p ex:a:b",
                    object: { token: "uri", prefix: "ex", suffix: "a:b", value: null },
                },
                {
                    name: "for an escaped dot at the end of a local name",
                    pattern: "?s ?p ex:a\\.",
                    object: { token: "uri", prefix: "ex", suffix: "a.", value: null },
                },
                {
                    name: "for a percent escape, as written",
                    pattern: "?s ?p ex:a%20b",
                    object: { token: "uri", prefix: "ex", suffix: "a%20b", value: null },
                },
                {
                    name: "for a dot inside a prefix",
                    pattern: "?s ?p ex.a:b",
                    object: { token: "uri", prefix: "ex.a", suffix: "b", value: null },
                },
                {
                    name: "for a dot inside a blank node label",
                    pattern: "?s ?p _:a.b",
                    object: blank("a.b"),
                },
                {
                    name: "for a dot after a blank node label, before another triple",
                    pattern: "?s ?p _:b. ?s ?q ?o",
                    object: blank("b"),
                },
                {
                    name: "for characters beyond the Basic Multilingual Plane",
                    pattern: "?s ?p ex\u{10000}:a\u{EFFFF}",
                    object: { token: "uri", prefix: "ex\u{10000}", suffix: "a\u{EFFFF}", value: null },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT ?s { " + testCase.pattern + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual(testCase.object);
                });
            });
        });

        // condition: the condition in the query; node: the same in the syntax tree
        describe("... should parse a GROUP BY condition", () => {
            [
                { name: "for a variable", condition: "?o", node: variable("o") },
                {
                    name: "for a builtin",
                    condition: "STR(?o)",
                    node: {
                        token: "expression",
                        expressionType: "builtincall",
                        builtincall: "str",
                        args: [variableExpression("o")],
                    },
                },
                {
                    name: "for a function call",
                    condition: "<http://example/f>(?o)",
                    node: {
                        token: "expression",
                        expressionType: "irireforfunction",
                        iriref: parsedIri(NS.ex + "f"),
                        args: [variableExpression("o")],
                    },
                },
                { name: "for an expression in brackets", condition: "(?o)", node: variableExpression("o") },
                {
                    name: "for an expression with a variable",
                    condition: "(?o AS ?x)",
                    node: {
                        token: "aliased_expression",
                        expression: variableExpression("o"),
                        alias: variable("x"),
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT (COUNT(*) AS ?c) { ?s ?p ?o } GROUP BY " + testCase.condition;

                    const result = SparqlParser.parse(query).units[0];

                    expect(result.group).toEqual([testCase.node]);
                });
            });
        });

        it("... should parse a function call as a FILTER without brackets", () => {
            const query = "SELECT * { ?s ?p ?o FILTER <http://example/f>(?o) }";

            const result = SparqlParser.parse(query).units[0];

            expect(result.pattern.filters).toEqual([
                {
                    token: "filter",
                    value: {
                        token: "expression",
                        expressionType: "irireforfunction",
                        iriref: parsedIri(NS.ex + "f"),
                        args: [variableExpression("o")],
                    },
                },
            ]);
        });

        // tag: the language tag in the query; lang: the language of the parsed literal
        describe("... should keep every subtag of a language tag, in lower case", () => {
            [
                { name: "for a script and a region", tag: "sr-Latn-RS", lang: "sr-latn-rs" },
                { name: "for a region and a variant of digits", tag: "de-CH-1901", lang: "de-ch-1901" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = 'SELECT ?s { ?s ?p "y"@' + testCase.tag + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const object = result.pattern.patterns[0].triplesContext[0].object;

                    expect(object).toEqual({ token: "literal", value: "y", lang: testCase.lang, type: null });
                });
            });
        });

        // path: the property path with whitespace; compact: the same path without it
        describe("... should ignore whitespace in a property path", () => {
            [
                { name: "for a sequence", path: ":p / :q", compact: ":p/:q" },
                { name: "for an alternative", path: ":p | :q", compact: ":p|:q" },
                { name: "for a sequence in brackets", path: "( :p / :q )", compact: "(:p/:q)" },
                { name: "for an alternative in brackets", path: "( :p | :q )", compact: "(:p|:q)" },
                { name: "for an inverse path", path: "^ :p", compact: "^:p" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse("SELECT * { ?s " + testCase.path + " ?o }").units[0];
                    const expected = SparqlParser.parse("SELECT * { ?s " + testCase.compact + " ?o }").units[0];
                    const predicate = result.pattern.patterns[0].triplesContext[0].predicate;

                    expect(predicate.token).toBe("path");
                    expect(result.pattern).toEqual(expected.pattern);
                });
            });
        });

        // the parser keeps no form of the set, which the AQT rejects as unsupported
        describe("... should parse a negated property set with whitespace", () => {
            [
                { name: "after the '!'", path: "! :p" },
                { name: "inside its brackets", path: "!( :p | ^ :q )" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse("SELECT * { ?s " + testCase.path + " ?o }").units[0];
                    const predicate = result.pattern.patterns[0].triplesContext[0].predicate;

                    expect(predicate.kind).toBe("negatedPropertySet");
                });
            });
        });

        // query: the query with whitespace between the tokens; compact: the same query without it
        describe("... should ignore whitespace between the tokens of an expression or a literal", () => {
            [
                {
                    name: "after an argument of a function call",
                    query: "SELECT * { ?s ?p ?o FILTER(:f(?o, STR(?o) )) }",
                    compact: "SELECT * { ?s ?p ?o FILTER(:f(?o,STR(?o))) }",
                },
                {
                    name: "after an argument of CONCAT",
                    query: "SELECT (CONCAT('a' , 'b' ) AS ?c) { ?s ?p ?o }",
                    compact: "SELECT (CONCAT('a','b') AS ?c) { ?s ?p ?o }",
                },
                {
                    name: "after a value of IN",
                    query: "SELECT * { ?s ?p ?o FILTER(?o IN (1 , 2 )) }",
                    compact: "SELECT * { ?s ?p ?o FILTER(?o IN (1,2)) }",
                },
                {
                    name: "after an argument of a custom function",
                    query: "SELECT * { ?s ?p ?o FILTER(custom:f(STR(?o) , ?o)) }",
                    compact: "SELECT * { ?s ?p ?o FILTER(custom:f(STR(?o),?o)) }",
                },
                {
                    name: "after the expression of GROUP_CONCAT, before its separator",
                    query: "SELECT (GROUP_CONCAT(STR(?o) ; SEPARATOR = ',') AS ?c) { ?s ?p ?o }",
                    compact: "SELECT (GROUP_CONCAT(STR(?o);SEPARATOR=',') AS ?c) { ?s ?p ?o }",
                },
                {
                    name: "after the expression of GROUP_CONCAT, without a separator",
                    query: "SELECT (GROUP_CONCAT('a' ) AS ?c) { ?s ?p ?o }",
                    compact: "SELECT (GROUP_CONCAT('a') AS ?c) { ?s ?p ?o }",
                },
                {
                    name: "before a language tag",
                    query: "SELECT * { ?s ?p 'a' @en }",
                    compact: "SELECT * { ?s ?p 'a'@en }",
                },
                {
                    name: "around the ^^ of a datatype",
                    query: "SELECT * { ?s ?p '1' ^^ :t }",
                    compact: "SELECT * { ?s ?p '1'^^:t }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query);
                    const expected = SparqlParser.parse(testCase.compact);

                    expect(result).toEqual(expected);
                });
            });
        });

        it("... should parse a triple pattern before another one and a FILTER without taking them for a path", () => {
            const query = "SELECT * { ?s :p ?o . ?o :q ?x FILTER(?x = :c) }";

            const result = SparqlParser.parse(query).units[0];
            const predicates = result.pattern.patterns[0].triplesContext.map((triple) => triple.predicate.token);

            expect(predicates).toEqual(["uri", "uri"]);
            expect(result.pattern.filters.length).toBe(1);
        });

        // the longest match is chosen (SPARQL 1.1 19.8); modifier: the path modifier of the predicate, null for no path
        describe("... should read a '?' or '+' after a predicate as a path modifier unless a longer token starts there", () => {
            [
                { name: "for a variable", pattern: "?s :p?o", modifier: null, object: variable("o") },
                {
                    name: "for a positive integer",
                    pattern: "?s :p+1",
                    modifier: null,
                    object: { token: "literal", value: "+1", lang: null, type: NS.xsd + "integer" },
                },
                {
                    name: "for a positive decimal",
                    pattern: "?s :p+.5",
                    modifier: null,
                    object: { token: "literal", value: "+.5", lang: null, type: NS.xsd + "decimal" },
                },
                { name: "for '?' before whitespace", pattern: "?s :p? ?o", modifier: "?", object: variable("o") },
                {
                    name: "for '+' before whitespace",
                    pattern: "?s :p+ 1",
                    modifier: "+",
                    object: { token: "literal", value: "1", lang: null, type: NS.xsd + "integer" },
                },
                { name: "for '*' before a variable", pattern: "?s :p*?o", modifier: "*", object: variable("o") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse("SELECT * { " + testCase.pattern + " }").units[0];
                    const triple = result.pattern.patterns[0].triplesContext[0];
                    const modifier = triple.predicate.token === "path" ? triple.predicate.modifier : null;

                    expect(modifier).toBe(testCase.modifier);
                    expect(triple.object).toEqual(testCase.object);
                });
            });
        });

        // upper: the same query with its keywords in upper case
        describe("... should match keywords in any case", () => {
            [
                {
                    name: "for a SELECT query",
                    query: 'Select Distinct ?s Where { ?s ?p ?o Optional { ?s ?q ?x } Filter(Regex(Str(?o), "a") && Bound(?s)) } Group By ?s Having (Count(?o) > 0) Order By Desc(?s) Limit 1 Offset 0',
                    upper: 'SELECT DISTINCT ?s WHERE { ?s ?p ?o OPTIONAL { ?s ?q ?x } FILTER(REGEX(STR(?o), "a") && BOUND(?s)) } GROUP BY ?s HAVING (COUNT(?o) > 0) ORDER BY DESC(?s) LIMIT 1 OFFSET 0',
                },
                {
                    name: "for an INSERT DATA with a prefix",
                    query: "prefix ex: <http://example/> Insert Data { ex:s ex:p ex:o }",
                    upper: "PREFIX ex: <http://example/> INSERT DATA { ex:s ex:p ex:o }",
                },
                {
                    name: "for an ASK query",
                    query: "Ask { ?s ?p ?o Minus { ?s a ?c } }",
                    upper: "ASK { ?s ?p ?o MINUS { ?s a ?c } }",
                },
                {
                    name: "for a CONSTRUCT query",
                    query: "Construct { ?s ?p ?o } From Named <http://example/g> Where { Graph ?g { ?s ?p ?o } Bind(IsIri(?s) As ?i) }",
                    upper: "CONSTRUCT { ?s ?p ?o } FROM NAMED <http://example/g> WHERE { GRAPH ?g { ?s ?p ?o } BIND(ISIRI(?s) AS ?i) }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query);
                    const expected = SparqlParser.parse(testCase.upper);

                    expect(result).toEqual(expected);
                });
            });
        });

        // pattern: what follows the triple pattern; token: its kind in the syntax tree
        describe("... should parse a pattern after an OPTIONAL and a triple pattern with a dot", () => {
            [
                { name: "for a group", pattern: "{ ?s ex:r ?x }", token: "groupgraphpattern" },
                { name: "for a UNION", pattern: "{ ?s ex:r ?x } UNION { ?s ex:t ?x }", token: "graphunionpattern" },
                { name: "for MINUS", pattern: "MINUS { ?s ex:r ?x }", token: "minusgraphpattern" },
                { name: "for SERVICE", pattern: "SERVICE ex:g { ?s ex:r ?x }", token: "servicegraphpattern" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const query = "SELECT * { OPTIONAL { ?s ex:p ?o } ?s ex:q ?r . " + testCase.pattern + " }";

                    const result = SparqlParser.parse(query).units[0];
                    const tokens = result.pattern.patterns.map((pattern) => pattern.token);

                    expect(tokens).toEqual(["optionalgraphpattern", "basicgraphpattern", testCase.token]);
                });
            });
        });

        it("... should match the keyword a only in lower case", () => {
            const call = () => SparqlParser.parse("SELECT * { ?s A ?o }");

            expect(call).toThrowError(SparqlParser.SyntaxError);
        });

        describe("builtins", () => {
            // the variables ?a to ?d as arguments
            const A = variableExpression("a");
            const B = variableExpression("b");
            const C = variableExpression("c");
            const D = variableExpression("d");

            // the parser itself: parseQueryString rejects builtins the store does not implement
            // call: the call in the query; builtin and args: its name and arguments in the syntax tree
            describe("... should parse a builtin", () => {
                [
                    { name: "for RAND", call: "RAND()", builtin: "rand", args: [] },
                    { name: "for NOW", call: "NOW()", builtin: "now", args: [] },
                    { name: "for UUID", call: "UUID()", builtin: "uuid", args: [] },
                    { name: "for STRUUID", call: "STRUUID()", builtin: "struuid", args: [] },
                    { name: "for STRLEN", call: "STRLEN(?a)", builtin: "strlen", args: [A] },
                    { name: "for UCASE", call: "UCASE(?a)", builtin: "ucase", args: [A] },
                    { name: "for LCASE", call: "LCASE(?a)", builtin: "lcase", args: [A] },
                    { name: "for ENCODE_FOR_URI", call: "ENCODE_FOR_URI(?a)", builtin: "encode_for_uri", args: [A] },
                    { name: "for ABS", call: "ABS(?a)", builtin: "abs", args: [A] },
                    { name: "for CEIL", call: "CEIL(?a)", builtin: "ceil", args: [A] },
                    { name: "for FLOOR", call: "FLOOR(?a)", builtin: "floor", args: [A] },
                    { name: "for ROUND", call: "ROUND(?a)", builtin: "round", args: [A] },
                    { name: "for isNUMERIC", call: "isNUMERIC(?a)", builtin: "isnumeric", args: [A] },
                    { name: "for YEAR", call: "YEAR(?a)", builtin: "year", args: [A] },
                    { name: "for MONTH", call: "MONTH(?a)", builtin: "month", args: [A] },
                    { name: "for DAY", call: "DAY(?a)", builtin: "day", args: [A] },
                    { name: "for HOURS", call: "HOURS(?a)", builtin: "hours", args: [A] },
                    { name: "for MINUTES", call: "MINUTES(?a)", builtin: "minutes", args: [A] },
                    { name: "for SECONDS", call: "SECONDS(?a)", builtin: "seconds", args: [A] },
                    { name: "for TIMEZONE", call: "TIMEZONE(?a)", builtin: "timezone", args: [A] },
                    { name: "for TZ", call: "TZ(?a)", builtin: "tz", args: [A] },
                    { name: "for MD5", call: "MD5(?a)", builtin: "md5", args: [A] },
                    { name: "for SHA1", call: "SHA1(?a)", builtin: "sha1", args: [A] },
                    { name: "for SHA256", call: "SHA256(?a)", builtin: "sha256", args: [A] },
                    { name: "for SHA384", call: "SHA384(?a)", builtin: "sha384", args: [A] },
                    { name: "for SHA512", call: "SHA512(?a)", builtin: "sha512", args: [A] },
                    { name: "for STRSTARTS", call: "STRSTARTS(?a, ?b)", builtin: "strstarts", args: [A, B] },
                    { name: "for STRENDS", call: "STRENDS(?a, ?b)", builtin: "strends", args: [A, B] },
                    { name: "for CONTAINS", call: "CONTAINS(?a, ?b)", builtin: "contains", args: [A, B] },
                    { name: "for STRBEFORE", call: "STRBEFORE(?a, ?b)", builtin: "strbefore", args: [A, B] },
                    { name: "for STRAFTER", call: "STRAFTER(?a, ?b)", builtin: "strafter", args: [A, B] },
                    { name: "for STRLANG", call: "STRLANG(?a, ?b)", builtin: "strlang", args: [A, B] },
                    { name: "for STRDT", call: "STRDT(?a, ?b)", builtin: "strdt", args: [A, B] },
                    { name: "for CONCAT without arguments", call: "CONCAT()", builtin: "concat", args: [] },
                    { name: "for CONCAT with one argument", call: "CONCAT(?a)", builtin: "concat", args: [A] },
                    {
                        name: "for CONCAT with three arguments",
                        call: "CONCAT(?a, ?b, ?c)",
                        builtin: "concat",
                        args: [A, B, C],
                    },
                    { name: "for SUBSTR without a length", call: "SUBSTR(?a, ?b)", builtin: "substr", args: [A, B] },
                    {
                        name: "for SUBSTR with a length",
                        call: "SUBSTR(?a, ?b, ?c)",
                        builtin: "substr",
                        args: [A, B, C],
                    },
                    {
                        name: "for REPLACE without flags",
                        call: "REPLACE(?a, ?b, ?c)",
                        builtin: "replace",
                        args: [A, B, C],
                    },
                    {
                        name: "for REPLACE with flags",
                        call: "REPLACE(?a, ?b, ?c, ?d)",
                        builtin: "replace",
                        args: [A, B, C, D],
                    },
                    { name: "for isURI", call: "isURI(?a)", builtin: "isuri", args: [A] },
                    { name: "for isuri in lower case", call: "isuri(?a)", builtin: "isuri", args: [A] },
                    { name: "for ISURI in upper case", call: "ISURI(?a)", builtin: "isuri", args: [A] },
                    { name: "for strlen in lower case", call: "strlen(?a)", builtin: "strlen", args: [A] },
                    { name: "for isnumeric in lower case", call: "isnumeric(?a)", builtin: "isnumeric", args: [A] },
                    {
                        name: "for StrStarts in mixed case",
                        call: "StrStarts(?a, ?b)",
                        builtin: "strstarts",
                        args: [A, B],
                    },
                    {
                        name: "for Encode_For_Uri in mixed case",
                        call: "Encode_For_Uri(?a)",
                        builtin: "encode_for_uri",
                        args: [A],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const query = "SELECT (" + testCase.call + " AS ?v) {}";

                        const result = SparqlParser.parse(query).units[0].projection[0].expression;

                        expect(result).toEqual({
                            token: "expression",
                            expressionType: "builtincall",
                            builtincall: testCase.builtin,
                            args: testCase.args,
                        });
                    });
                });
            });

            // distinct: the modifier in the syntax tree
            describe("... should parse SAMPLE", () => {
                [
                    { name: "for a call without DISTINCT", call: "SAMPLE(?a)", distinct: null },
                    { name: "for a call with DISTINCT", call: "SAMPLE(DISTINCT ?a)", distinct: "DISTINCT" },
                    { name: "for a call in lower case", call: "sample(distinct ?a)", distinct: "DISTINCT" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const query = "SELECT (" + testCase.call + " AS ?v) {}";

                        const result = SparqlParser.parse(query).units[0].projection[0].expression;

                        expect(result).toEqual({
                            token: "expression",
                            expressionType: "aggregate",
                            aggregateType: "sample",
                            distinct: testCase.distinct,
                            expression: A,
                        });
                    });
                });
            });

            it("... should parse a prefixed name that starts like a builtin as a function call", () => {
                const query = "PREFIX strlen: <http://example/> SELECT (strlen:f(?a) AS ?v) {}";

                const result = SparqlParser.parse(query).units[0].projection[0].expression;

                expect(result).toEqual({
                    token: "expression",
                    expressionType: "irireforfunction",
                    iriref: { token: "uri", prefix: "strlen", suffix: "f", value: null },
                    args: [A],
                });
            });
        });

        describe("triples", () => {
            const S = parsedIri(NS.ex + "s");
            const P = parsedIri(NS.ex + "p");
            const O = parsedIri(NS.ex + "o");
            const Q = parsedIri(NS.ex + "q");
            const X = parsedIri(NS.ex + "x");
            const FIRST = parsedIri(NS.rdf + "first");
            const REST = parsedIri(NS.rdf + "rest");
            const NIL = parsedIri(NS.rdf + "nil");

            // a triple of a pattern or template, which has no graph key
            const triple = (subject, predicate, object) => ({ subject: subject, predicate: predicate, object: object });

            // data: the triples in the query; triples: the same in the syntax tree, in order. The labels of blank nodes
            // are numbered from _:1 in each query. WHERE has grammar rules of its own, with property paths.
            describe("... should parse a list of triples", () => {
                [
                    {
                        name: "for a single triple",
                        data: "<http://example/s> <http://example/p> <http://example/o>",
                        triples: [triple(S, P, O)],
                    },
                    {
                        name: "for a single triple with a final dot",
                        data: "<http://example/s> <http://example/p> <http://example/o> .",
                        triples: [triple(S, P, O)],
                    },
                    {
                        name: "for several triples",
                        data: `<http://example/s> <http://example/p> <http://example/o> .
                            <http://example/s> <http://example/q> <http://example/x> .
                            <http://example/x> <http://example/p> <http://example/o>`,
                        triples: [triple(S, P, O), triple(S, Q, X), triple(X, P, O)],
                    },
                    {
                        name: "for several triples with a final dot",
                        data: `<http://example/s> <http://example/p> <http://example/o> .
                            <http://example/s> <http://example/q> <http://example/x> .
                            <http://example/x> <http://example/p> <http://example/o> .`,
                        triples: [triple(S, P, O), triple(S, Q, X), triple(X, P, O)],
                    },
                    {
                        name: "for a predicate list",
                        data: `<http://example/s> <http://example/p> <http://example/o> ; <http://example/q> <http://example/x> .
                            <http://example/x> <http://example/p> <http://example/o>`,
                        triples: [triple(S, P, O), triple(S, Q, X), triple(X, P, O)],
                    },
                    {
                        name: "for an object list",
                        data: `<http://example/s> <http://example/p> <http://example/o> , <http://example/x> .
                            <http://example/x> <http://example/p> <http://example/o>`,
                        triples: [triple(S, P, O), triple(S, P, X), triple(X, P, O)],
                    },
                    {
                        name: "for a blank node property list as object, between two triples",
                        data: `<http://example/s> <http://example/p> <http://example/o> .
                            <http://example/s> <http://example/q> [ <http://example/p> <http://example/x> ] .
                            <http://example/x> <http://example/p> <http://example/o>`,
                        triples: [
                            triple(S, P, O),
                            triple(blank("_:1"), P, X),
                            triple(S, Q, blank("_:1")),
                            triple(X, P, O),
                        ],
                    },
                    {
                        name: "for a blank node property list as subject",
                        data: "[ <http://example/p> <http://example/o> ] <http://example/q> <http://example/x>",
                        triples: [triple(blank("_:1"), P, O), triple(blank("_:1"), Q, X)],
                    },
                    {
                        name: "for a collection as object, between two triples",
                        data: `<http://example/s> <http://example/p> <http://example/o> .
                            <http://example/s> <http://example/q> (<http://example/o> <http://example/x>) .
                            <http://example/x> <http://example/p> <http://example/o>`,
                        triples: [
                            triple(S, P, O),
                            triple(blank("_:1"), FIRST, O),
                            triple(blank("_:1"), REST, blank("_:2")),
                            triple(blank("_:2"), FIRST, X),
                            triple(blank("_:2"), REST, NIL),
                            triple(S, Q, blank("_:1")),
                            triple(X, P, O),
                        ],
                    },
                    {
                        name: "for a collection as subject",
                        data: "(<http://example/o>) <http://example/q> <http://example/x>",
                        triples: [
                            triple(blank("_:1"), FIRST, O),
                            triple(blank("_:1"), REST, NIL),
                            triple(blank("_:1"), Q, X),
                        ],
                    },
                    {
                        name: "for a collection as subject and object",
                        data: "(<http://example/o>) <http://example/q> (<http://example/x>)",
                        triples: [
                            triple(blank("_:1"), FIRST, O),
                            triple(blank("_:1"), REST, NIL),
                            triple(blank("_:2"), FIRST, X),
                            triple(blank("_:2"), REST, NIL),
                            triple(blank("_:1"), Q, blank("_:2")),
                        ],
                    },
                    {
                        name: "for a blank node property list as subject and object",
                        data: "[ <http://example/p> <http://example/o> ] <http://example/q> [ <http://example/p> <http://example/x> ]",
                        triples: [
                            triple(blank("_:1"), P, O),
                            triple(blank("_:2"), P, X),
                            triple(blank("_:1"), Q, blank("_:2")),
                        ],
                    },
                    {
                        name: "for a predicate list with a final semicolon",
                        data: "<http://example/s> <http://example/p> <http://example/o> ;",
                        triples: [triple(S, P, O)],
                    },
                    {
                        name: "for a predicate list with two semicolons in a row",
                        data: "<http://example/s> <http://example/p> <http://example/o> ; ; <http://example/q> <http://example/x>",
                        triples: [triple(S, P, O), triple(S, Q, X)],
                    },
                    {
                        name: "for a collection after a semicolon",
                        data: `<http://example/s> <http://example/p> <http://example/o> ;
                            <http://example/q> (<http://example/x>)`,
                        triples: [
                            triple(blank("_:1"), FIRST, X),
                            triple(blank("_:1"), REST, NIL),
                            triple(S, P, O),
                            triple(S, Q, blank("_:1")),
                        ],
                    },
                    {
                        name: "for a blank node property list alone",
                        data: "[ <http://example/p> <http://example/o> ]",
                        triples: [triple(blank("_:1"), P, O)],
                    },
                    {
                        name: "for a blank node property list with a final semicolon",
                        data: "[ <http://example/p> <http://example/o> ; ]",
                        triples: [triple(blank("_:1"), P, O)],
                    },
                    {
                        name: "for a collection alone, before another triple",
                        data: "(<http://example/o>) . <http://example/s> <http://example/p> <http://example/o>",
                        triples: [triple(blank("_:1"), FIRST, O), triple(blank("_:1"), REST, NIL), triple(S, P, O)],
                    },
                    {
                        name: "for a collection at the end of a collection",
                        data: "<http://example/s> <http://example/p> (<http://example/o> (<http://example/x>))",
                        triples: [
                            triple(blank("_:2"), FIRST, O),
                            triple(blank("_:2"), REST, blank("_:3")),
                            triple(blank("_:1"), FIRST, X),
                            triple(blank("_:1"), REST, NIL),
                            triple(blank("_:3"), FIRST, blank("_:1")),
                            triple(blank("_:3"), REST, NIL),
                            triple(S, P, blank("_:2")),
                        ],
                    },
                    {
                        name: "for a collection at the start of a collection",
                        data: "<http://example/s> <http://example/p> ((<http://example/x>) <http://example/o>)",
                        triples: [
                            triple(blank("_:1"), FIRST, X),
                            triple(blank("_:1"), REST, NIL),
                            triple(blank("_:2"), FIRST, blank("_:1")),
                            triple(blank("_:2"), REST, blank("_:3")),
                            triple(blank("_:3"), FIRST, O),
                            triple(blank("_:3"), REST, NIL),
                            triple(S, P, blank("_:2")),
                        ],
                    },
                    {
                        name: "for an empty collection in a collection",
                        data: "<http://example/s> <http://example/p> (())",
                        triples: [
                            triple(blank("_:1"), FIRST, NIL),
                            triple(blank("_:1"), REST, NIL),
                            triple(S, P, blank("_:1")),
                        ],
                    },
                    {
                        name: "for a blank node property list in a collection",
                        data: "<http://example/s> <http://example/p> ([ <http://example/q> <http://example/x> ])",
                        triples: [
                            triple(blank("_:1"), Q, X),
                            triple(blank("_:2"), FIRST, blank("_:1")),
                            triple(blank("_:2"), REST, NIL),
                            triple(S, P, blank("_:2")),
                        ],
                    },
                ].forEach((testCase) => {
                    describe(testCase.name, () => {
                        it("in WHERE", () => {
                            const result = SparqlParser.parse("SELECT * { " + testCase.data + " }").units[0];

                            expect(result.pattern.patterns).toEqual([
                                { token: "basicgraphpattern", triplesContext: testCase.triples },
                            ]);
                        });

                        it("in INSERT DATA", () => {
                            const expected = testCase.triples.map((data) => ({ ...data, graph: null }));

                            const result = SparqlParser.parse("INSERT DATA { " + testCase.data + " }").units[0];

                            expect(result.quads).toEqual(expected);
                        });

                        it("in a CONSTRUCT template", () => {
                            const result = SparqlParser.parse("CONSTRUCT { " + testCase.data + " } WHERE {}").units[0];

                            expect(result.template).toEqual({
                                token: "triplestemplate",
                                triplesContext: testCase.triples,
                            });
                        });
                    });
                });
            });

            // as the W3C erratum errata-query-3 allows
            it("... should parse a property path in a blank node property list after a semicolon", () => {
                const query = `SELECT * {
                    ?s <http://example/p> ?o ; <http://example/q> [ <http://example/p>/<http://example/q> ?x ]
                }`;

                const result = SparqlParser.parse(query).units[0].pattern.patterns[0].triplesContext;

                expect(result).toEqual([
                    triple(blank("_:1"), jasmine.objectContaining({ token: "path", kind: "sequence" }), variable("x")),
                    triple(variable("s"), P, variable("o")),
                    triple(variable("s"), Q, blank("_:1")),
                ]);
            });

            describe("... should parse 20000 triples without a stack overflow", () => {
                const data = Array.from(
                    { length: 20000 },
                    (_, i) => "<http://example/s" + i + "> <http://example/p> <http://example/o>",
                ).join(" . ");

                it("in WHERE", () => {
                    const result = SparqlParser.parse("SELECT * { " + data + " }").units[0];

                    expect(result.pattern.patterns[0].triplesContext.length).toBe(20000);
                });

                it("in INSERT DATA", () => {
                    const result = SparqlParser.parse("INSERT DATA { " + data + " }").units[0];

                    expect(result.quads.length).toBe(20000);
                });

                it("in a CONSTRUCT template", () => {
                    const result = SparqlParser.parse("CONSTRUCT { " + data + " } WHERE {}").units[0];

                    expect(result.template.triplesContext.length).toBe(20000);
                });
            });

            // quads: the quads in the syntax tree, in order
            describe("... should give the triples of INSERT DATA their graph", () => {
                [
                    {
                        name: "for triples before, in and after a GRAPH block",
                        query: `INSERT DATA {
                            <http://example/s> <http://example/p> <http://example/o> .
                            GRAPH <http://example/g> {
                                <http://example/s> <http://example/q> <http://example/x> .
                                <http://example/x> <http://example/p> <http://example/o>
                            }
                            <http://example/x> <http://example/q> <http://example/s> .
                            <http://example/o> <http://example/p> <http://example/s>
                        }`,
                        quads: [
                            quad(S, P, O),
                            quad(S, Q, X, parsedIri(NS.ex + "g")),
                            quad(X, P, O, parsedIri(NS.ex + "g")),
                            quad(X, Q, S),
                            quad(O, P, S),
                        ],
                    },
                    {
                        name: "for two GRAPH blocks with a dot between them",
                        query: `INSERT DATA {
                            GRAPH <http://example/g> { <http://example/s> <http://example/p> <http://example/o> } .
                            GRAPH <http://example/h> { <http://example/s> <http://example/p> <http://example/o> }
                        }`,
                        quads: [quad(S, P, O, parsedIri(NS.ex + "g")), quad(S, P, O, parsedIri(NS.ex + "h"))],
                    },
                    {
                        name: "for an empty GRAPH block",
                        query: `INSERT DATA {
                            <http://example/s> <http://example/p> <http://example/o> .
                            GRAPH <http://example/g> {}
                            <http://example/s> <http://example/q> <http://example/x>
                        }`,
                        quads: [quad(S, P, O), quad(S, Q, X)],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const result = SparqlParser.parse(testCase.query).units[0];

                        expect(result.quads).toEqual(testCase.quads);
                    });
                });
            });

            it("... should take the pattern of CONSTRUCT WHERE as its template", () => {
                const query = "CONSTRUCT WHERE { ?s <http://example/p> ?o . ?o <http://example/q> ?x }";
                const triples = [triple(variable("s"), P, variable("o")), triple(variable("o"), Q, variable("x"))];

                const result = SparqlParser.parse(query).units[0];

                expect(result.template).toEqual({ token: "triplestemplate", triplesContext: triples });
                expect(result.pattern).toEqual({ token: "basicgraphpattern", triplesContext: triples });
            });

            describe("... should give CONSTRUCT an empty template and pattern", () => {
                [
                    { name: "for an empty template and WHERE", query: "CONSTRUCT {} WHERE {}" },
                    { name: "for an empty CONSTRUCT WHERE", query: "CONSTRUCT WHERE { }" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const result = SparqlParser.parse(testCase.query).units[0];

                        expect(result.template).toEqual({ token: "triplestemplate", triplesContext: [] });
                        expect(result.pattern).toEqual({ token: "groupgraphpattern", patterns: [], filters: [] });
                    });
                });
            });

            it("... should join the triple patterns around a FILTER into one basic graph pattern", () => {
                const query = "SELECT * { ?s <http://example/p> ?o FILTER(?o) ?o <http://example/q> ?x }";

                const result = SparqlParser.parse(query).units[0];

                expect(result.pattern).toEqual({
                    token: "groupgraphpattern",
                    patterns: [
                        {
                            token: "basicgraphpattern",
                            triplesContext: [
                                triple(variable("s"), P, variable("o")),
                                triple(variable("o"), Q, variable("x")),
                            ],
                        },
                    ],
                    filters: [{ token: "filter", value: variableExpression("o") }],
                });
            });

            // between: the pattern between the triple patterns; node: the same in the syntax tree
            describe("... should split the basic graph pattern", () => {
                [
                    {
                        name: "at an OPTIONAL",
                        between: "OPTIONAL { ?s <http://example/q> ?y }",
                        node: {
                            token: "optionalgraphpattern",
                            value: {
                                token: "groupgraphpattern",
                                patterns: [
                                    {
                                        token: "basicgraphpattern",
                                        triplesContext: [triple(variable("s"), Q, variable("y"))],
                                    },
                                ],
                                filters: [],
                            },
                        },
                    },
                    {
                        name: "at a BIND",
                        between: "BIND(?o AS ?y)",
                        node: { token: "bind", expression: variableExpression("o"), as: variable("y") },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const query =
                            "SELECT * { ?s <http://example/p> ?o " + testCase.between + " ?o <http://example/q> ?x }";

                        const result = SparqlParser.parse(query).units[0];

                        expect(result.pattern.patterns).toEqual([
                            { token: "basicgraphpattern", triplesContext: [triple(variable("s"), P, variable("o"))] },
                            testCase.node,
                            { token: "basicgraphpattern", triplesContext: [triple(variable("o"), Q, variable("x"))] },
                        ]);
                    });
                });
            });
        });

        // DELETE WHERE takes a QuadPattern (SPARQL 1.1 [40]): triple patterns without paths, and GRAPH blocks of them
        describe("... should reject a DELETE WHERE with more than triple patterns and GRAPH blocks", () => {
            [
                { name: "for a FILTER", query: "DELETE WHERE { ?s <http://example/p> ?o FILTER(?o > 1) }" },
                {
                    name: "for an OPTIONAL",
                    query: "DELETE WHERE { ?s <http://example/p> ?o OPTIONAL { ?s <http://example/q> ?x } }",
                },
                { name: "for a nested group", query: "DELETE WHERE { { ?s <http://example/p> ?o } }" },
                {
                    name: "for GRAPH inside GRAPH",
                    query: "DELETE WHERE { GRAPH <http://example/g> { GRAPH <http://example/h> { ?s ?p ?o } } }",
                },
                {
                    name: "for a property path",
                    query: "DELETE WHERE { ?s <http://example/p>/<http://example/q> ?o }",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const error = thrown(() => SparqlParser.parse(testCase.query));

                    expect(error && error.name).toBe("SyntaxError");
                });
            });
        });

        // the default graph's triples in one basic graph pattern, the triples of each graph in one GRAPH block
        it("... should build the pattern of a DELETE WHERE from its quads", () => {
            const query =
                "BASE <http://example/> DELETE WHERE { ?s <p> ?o . GRAPH ?g { ?s <q> ?x } ?s <r> ?y GRAPH ?g { ?x <q> ?z } GRAPH <h> { ?z <p> ?s } }";
            const bgp = (...triples) => ({ token: "basicgraphpattern", triplesContext: triples });
            const graph = (term, ...triples) => ({
                token: "graphgraphpattern",
                graph: term,
                value: { token: "groupgraphpattern", patterns: [bgp(...triples)], filters: [] },
            });
            const triple = (s, p, o) => ({ subject: variable(s), predicate: parsedIri(p), object: variable(o) });

            const result = SparqlParser.parse(query).units[0];

            expect(result.pattern).toEqual({
                token: "groupgraphpattern",
                patterns: [
                    bgp(triple("s", "p", "o"), triple("s", "r", "y")),
                    graph(variable("g"), triple("s", "q", "x"), triple("x", "q", "z")),
                    graph(parsedIri("h"), triple("z", "p", "s")),
                ],
                filters: [],
            });
            expect(result.delete.length).toBe(5);
        });

        // silent: the mark of the unit, set only for SILENT; source: its source IRI
        describe("... should parse the SILENT of LOAD", () => {
            [
                {
                    name: "for SILENT",
                    query: "LOAD SILENT <http://example/src>",
                    silent: true,
                    source: parsedIri(NS.ex + "src"),
                },
                {
                    name: "for SILENT in lower case before INTO GRAPH, without whitespace before the IRI",
                    query: "load silent<http://example/src> INTO GRAPH <http://example/g>",
                    silent: true,
                    source: parsedIri(NS.ex + "src"),
                },
                {
                    name: "for no SILENT",
                    query: "LOAD <http://example/src>",
                    silent: undefined,
                    source: parsedIri(NS.ex + "src"),
                },
                {
                    name: "for a prefixed name with the prefix SILENT",
                    query: "LOAD SILENT:src",
                    silent: undefined,
                    source: { token: "uri", prefix: "SILENT", suffix: "src", value: null },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query).units[0];

                    expect(result.silent).toBe(testCase.silent);
                    expect(result.sourceGraph).toEqual(testCase.source);
                });
            });
        });

        // kinds: the kind of each operation
        describe("... should parse an update that ends in whitespace", () => {
            [
                {
                    name: "for INSERT DATA",
                    query: "INSERT DATA { <http://example/s> <http://example/p> <http://example/o> }\n",
                    kinds: ["insertdata"],
                },
                {
                    name: "for a semicolon and a comment after CREATE",
                    query: "CREATE SILENT GRAPH <http://example/g> ;\n# comment\n",
                    kinds: ["create"],
                },
                { name: "for DELETE WHERE", query: "DELETE WHERE { ?s ?p ?o }\n", kinds: ["modify"] },
                { name: "for CLEAR", query: "CLEAR DEFAULT\n", kinds: ["clear"] },
                { name: "for a tab after DROP", query: "DROP SILENT GRAPH <http://example/g>\t\n", kinds: ["drop"] },
                {
                    name: "for two operations",
                    query: "CREATE GRAPH <http://example/g> ;\nCLEAR SILENT GRAPH <http://example/g>\n\n",
                    kinds: ["create", "clear"],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query);
                    const kinds = result.units.map((unit) => unit.kind);

                    expect(kinds).toEqual(testCase.kinds);
                });
            });
        });

        // declarations: those of the prologue
        describe("... should parse an update without operations", () => {
            [
                { name: "for an empty text", query: "", declarations: [] },
                { name: "for whitespace", query: " \n", declarations: [] },
                { name: "for a comment", query: "# comment", declarations: [] },
                {
                    name: "for a BASE and a comment",
                    query: "BASE <http://example/>\n# comment\n",
                    declarations: [{ token: "base", value: NS.ex }],
                },
                {
                    name: "for a PREFIX",
                    query: "PREFIX ex: <http://example/>",
                    declarations: [{ token: "prefix", prefix: "ex", local: NS.ex }],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const prologue = { token: "prologue", declarations: testCase.declarations };

                    const result = SparqlParser.parse(testCase.query);

                    expect(result).toEqual({
                        token: "query",
                        kind: "update",
                        prologue: prologue,
                        units: [],
                        prologues: [prologue],
                    });
                });
            });
        });

        // kinds: the kind of each operation; prefixes: the prefixes declared before each operation
        describe("... should give each operation of an update its prologue", () => {
            [
                {
                    name: "for a prologue before the first and the last of three operations",
                    query: `PREFIX a: <http://example/a/>
                        CREATE GRAPH a:g ;
                        CLEAR DEFAULT ;
                        PREFIX b: <http://example/b/> PREFIX c: <http://example/c/>
                        DROP GRAPH b:g`,
                    kinds: ["create", "clear", "drop"],
                    prefixes: [["a"], [], ["b", "c"]],
                },
                {
                    name: "for a prologue after the last operation, which applies to none",
                    query: "CLEAR DEFAULT ; PREFIX a: <http://example/a/>",
                    kinds: ["clear"],
                    prefixes: [[]],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = SparqlParser.parse(testCase.query);
                    const kinds = result.units.map((unit) => unit.kind);
                    const prefixes = result.prologues.map((prologue) =>
                        prologue.declarations.map((declaration) => declaration.prefix),
                    );

                    expect(kinds).toEqual(testCase.kinds);
                    expect(prefixes).toEqual(testCase.prefixes);
                });
            });
        });

        // pattern: where the VALUES block is, inside the pattern or after the query; values: the parsed block
        describe("... should parse a VALUES block as variables and rows, UNDEF as null", () => {
            const one = { token: "literal", value: "1", lang: null, type: NS.xsd + "integer" };
            [
                {
                    name: "for one variable inside a pattern",
                    query: "SELECT * { VALUES ?x { 1 <http://example/a> UNDEF } }",
                    values: {
                        token: "inlineData",
                        variables: [variable("x")],
                        rows: [[one], [parsedIri(NS.ex + "a")], [null]],
                    },
                },
                {
                    name: "for one variable without values",
                    query: "SELECT * { VALUES ?x { } }",
                    values: { token: "inlineData", variables: [variable("x")], rows: [] },
                },
                {
                    name: "for a list of variables, undef in lower case",
                    query: "SELECT * { VALUES (?a ?b) { (1 UNDEF) (undef <http://example/b>) } }",
                    values: {
                        token: "inlineData",
                        variables: [variable("a"), variable("b")],
                        rows: [
                            [one, null],
                            [null, parsedIri(NS.ex + "b")],
                        ],
                    },
                },
                {
                    name: "for no variables after the query",
                    query: "SELECT * { } VALUES () { () ( ) }",
                    after: true,
                    values: { token: "inlineData", variables: [], rows: [[], []] },
                },
                {
                    name: "for one variable after the query",
                    query: "SELECT * { } VALUES ?x { 1 }",
                    after: true,
                    values: { token: "inlineData", variables: [variable("x")], rows: [[one]] },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const unit = SparqlParser.parse(testCase.query).units[0];
                    const values = testCase.after ? unit.values : unit.pattern.patterns[0];

                    expect(values).toEqual(testCase.values);
                });
            });
        });

        it("... should give a subquery the VALUES block after it", () => {
            const result = SparqlParser.parse("SELECT * { { SELECT * { } VALUES ?x { 1 } } }");
            const subquery = result.units[0].pattern.patterns[0];

            expect(subquery.token).toBe("subselect");
            expect(subquery.values).toEqual({
                token: "inlineData",
                variables: [variable("x")],
                rows: [[{ token: "literal", value: "1", lang: null, type: NS.xsd + "integer" }]],
            });
        });

        it("... should give a query without VALUES after it no values", () => {
            const result = SparqlParser.parse("SELECT * { }");
            const keys = Object.keys(result);

            expect(result.units[0].values).toBe(undefined);
            expect(keys).toEqual(["token", "kind", "prologue", "units"]);
        });

        it("... should parse 20000 update operations without a stack overflow", () => {
            const query = Array.from({ length: 20000 }, () => "CLEAR DEFAULT").join(" ; ");

            const result = SparqlParser.parse(query);

            expect(result.units.length).toBe(20000);
            expect(result.prologues.length).toBe(20000);
        });

        describe("syntax errors", () => {
            // start: the position the error reports
            describe("... should report the position of a syntax error", () => {
                [
                    {
                        name: "for an unknown keyword after the prologue, on its own line",
                        query: "PREFIX ex: <http://example/>\nSELEC ?s WHERE { ?s ?p ?o }",
                        start: { line: 2, column: 1 },
                    },
                    {
                        name: "for a missing closing brace, at the end of the input",
                        query: "SELECT ?s WHERE { ?s ?p ?o",
                        start: { line: 1, column: 27 },
                    },
                    {
                        name: "for a missing operand, at the closing parenthesis",
                        query: "SELECT ?s WHERE { ?s ?p ?o . FILTER(?o > ) }",
                        start: { line: 1, column: 42 },
                    },
                    {
                        name: "for a missing object, at the closing brace on a later line",
                        query: "SELECT ?s\nWHERE {\n  ?s ?p\n}",
                        start: { line: 4, column: 1 },
                    },
                    {
                        name: "for a missing object after a comment and an empty line",
                        query: "# comment\n\nSELECT ?s WHERE { ?s ?p }",
                        start: { offset: 35, line: 3, column: 25 },
                    },
                    {
                        // LENGTH is no SPARQL builtin
                        name: "for an unknown function, at its name",
                        query: "SELECT (LENGTH(?o) AS ?v) WHERE { ?s ?p ?o }",
                        start: { line: 1, column: 9 },
                    },
                    {
                        name: "for a builtin with too many arguments, at the extra comma",
                        query: "SELECT * WHERE { ?s ?p ?o FILTER(STRLEN(?o, 1)) }",
                        start: { line: 1, column: 43 },
                    },
                    {
                        name: "for a builtin without arguments called with one, at its parenthesis",
                        query: "SELECT * WHERE { ?s ?p ?o FILTER(RAND(?o)) }",
                        start: { line: 1, column: 38 },
                    },
                    {
                        name: "for an incomplete update, at the end of the input",
                        query: "INSERT DATA { <http://example/s> <http://example/p> ",
                        start: { line: 1, column: 53 },
                    },
                    {
                        name: "for a semicolon before the first operation, at its start",
                        query: "; CLEAR DEFAULT",
                        start: { line: 1, column: 1 },
                    },
                    {
                        name: "for a second semicolon after an operation, at its start",
                        query: "CLEAR DEFAULT ; ; CLEAR DEFAULT",
                        start: { line: 1, column: 17 },
                    },
                    {
                        name: "for an error in a later operation, at the wrong term",
                        query: "CLEAR DEFAULT ;\nCREATE GRAPH 1",
                        start: { line: 2, column: 14 },
                    },
                    {
                        name: "for a DESCRIBE without a term, at the end of the input",
                        query: "DESCRIBE ",
                        start: { line: 1, column: 10 },
                    },
                    {
                        name: "for a SERVICE without an endpoint, at the brace",
                        query: "SELECT * { SERVICE { ?s ?p ?o } }",
                        start: { line: 1, column: 20 },
                    },
                    {
                        // SPARQL 1.1 has VALUES instead
                        name: "for the draft keyword BINDINGS, at its start",
                        query: "SELECT * { ?s ?p ?o } BINDINGS ?o { (1) }",
                        start: { line: 1, column: 23 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            describe("... should reject a name that SPARQL doesn't allow", () => {
                [
                    { name: "for an escaped colon in a local name", query: "SELECT * { ?s ?p ex:a\\:b }" },
                    { name: "for a colon in a blank node label", query: "SELECT * { _:a:b ?p ?o }" },
                    { name: "for a percent escape in a blank node label", query: "SELECT * { _:a%20b ?p ?o }" },
                    { name: "for a prefix that ends in a dot", query: "PREFIX ex.: <http://example/> SELECT * {}" },
                    { name: "for an em space in a variable", query: "SELECT ?a\u2003b {}" },
                    { name: "for an ideographic space in a variable", query: "SELECT * { ?s ?p ?a\u3000b }" },
                    { name: "for a private use character in a variable", query: "SELECT ?a\uE000 {}" },
                    { name: "for a lone surrogate in a variable", query: "SELECT ?a\uD800 {}" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                    });
                });
            });

            it("... should reject a number with a point but no digit after it", () => {
                const error = thrown(() => SparqlParser.parse("SELECT * { ?s ?p ?o FILTER(?o = 1.) }"));

                expect(error && error.name).toBe("SyntaxError");
            });

            describe("... should reject a string that SPARQL doesn't allow", () => {
                [
                    {
                        name: "for a double quote right before the end of a long string",
                        query: 'SELECT * { ?s ?p """a"""" }',
                    },
                    {
                        name: "for a single quote right before the end of a long string",
                        query: "SELECT * { ?s ?p '''a'''' }",
                    },
                    { name: "for a long string closed by two quotes", query: 'SELECT * { ?s ?p """a"" }' },
                    { name: "for an unknown escape sequence", query: 'SELECT * { ?s ?p "a\\qb" }' },
                    { name: "for a line break in a short string", query: 'SELECT * { ?s ?p "a\nb" }' },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                    });
                });
            });

            // start: the position of the variable
            describe("... should reject a variable in a DATA block", () => {
                [
                    {
                        name: "for a subject in INSERT DATA",
                        query: "INSERT DATA { ?s ex:p 1 }",
                        message: "Variables are not allowed in INSERT DATA",
                        start: { line: 1, column: 15 },
                    },
                    {
                        name: "for a predicate in INSERT DATA",
                        query: "INSERT DATA { ex:s ?p 1 }",
                        message: "Variables are not allowed in INSERT DATA",
                        start: { line: 1, column: 20 },
                    },
                    {
                        name: "for an object with $ in a later triple of INSERT DATA",
                        query: "INSERT DATA {\n  ex:s ex:p 1 .\n  ex:s ex:p $o\n}",
                        message: "Variables are not allowed in INSERT DATA",
                        start: { line: 3, column: 13 },
                    },
                    {
                        name: "for an object inside [ … ] in INSERT DATA",
                        query: "INSERT DATA { ex:s ex:p [ ex:q ?o ] }",
                        message: "Variables are not allowed in INSERT DATA",
                        start: { line: 1, column: 32 },
                    },
                    {
                        name: "for a graph in INSERT DATA",
                        query: "INSERT DATA { GRAPH ?g { ex:s ex:p 1 } }",
                        message: "Variables are not allowed in INSERT DATA",
                        start: { line: 1, column: 21 },
                    },
                    {
                        name: "for a subject in DELETE DATA",
                        query: "DELETE DATA { ?s ex:p 1 }",
                        message: "Variables are not allowed in DELETE DATA",
                        start: { line: 1, column: 15 },
                    },
                    {
                        name: "for a graph in DELETE DATA after another operation",
                        query: "CLEAR DEFAULT ; DELETE DATA { GRAPH ?g { ex:s ex:p 1 } }",
                        message: "Variables are not allowed in DELETE DATA",
                        start: { line: 1, column: 37 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.message).toBe(testCase.message);
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            // start: the position of the blank node
            describe("... should reject a blank node in DELETE", () => {
                [
                    {
                        name: "for a label in DELETE DATA",
                        query: "DELETE DATA { _:b ex:p 1 }",
                        message: "Blank nodes are not allowed in DELETE DATA",
                        start: { line: 1, column: 15 },
                    },
                    {
                        name: "for [] in a GRAPH block of DELETE DATA",
                        query: "DELETE DATA { GRAPH ex:g { ex:s ex:p [] } }",
                        message: "Blank nodes are not allowed in DELETE DATA",
                        start: { line: 1, column: 38 },
                    },
                    {
                        name: "for [ … ] in DELETE DATA",
                        query: "DELETE DATA { [ ex:p 1 ] ex:q 2 }",
                        message: "Blank nodes are not allowed in DELETE DATA",
                        start: { line: 1, column: 15 },
                    },
                    {
                        name: "for a collection in DELETE DATA",
                        query: "DELETE DATA { ex:s ex:p (1 2) }",
                        message: "Blank nodes are not allowed in DELETE DATA",
                        start: { line: 1, column: 25 },
                    },
                    {
                        name: "for a label in DELETE WHERE",
                        query: "DELETE WHERE { ?s ex:p _:b }",
                        message: "Blank nodes are not allowed in DELETE WHERE",
                        start: { line: 1, column: 24 },
                    },
                    {
                        name: "for [ … ] in DELETE WHERE",
                        query: "DELETE WHERE { ?s ex:p [ ex:q ?o ] }",
                        message: "Blank nodes are not allowed in DELETE WHERE",
                        start: { line: 1, column: 24 },
                    },
                    {
                        name: "for a collection in a GRAPH block of DELETE WHERE",
                        query: "DELETE WHERE { GRAPH ?g { (?x) ex:p ?o } }",
                        message: "Blank nodes are not allowed in DELETE WHERE",
                        start: { line: 1, column: 27 },
                    },
                    {
                        name: "for a label in a DELETE template",
                        query: "DELETE { _:b ex:p ?o } WHERE { ?s ex:p ?o }",
                        message: "Blank nodes are not allowed in DELETE",
                        start: { line: 1, column: 10 },
                    },
                    {
                        name: "for [] in a DELETE template before an INSERT template",
                        query: "WITH ex:g DELETE { ?s ex:p [] } INSERT { ?s ex:p 1 } WHERE { ?s ex:p ?o }",
                        message: "Blank nodes are not allowed in DELETE",
                        start: { line: 1, column: 28 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.message).toBe(testCase.message);
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            describe("... should accept variables and blank nodes outside DATA blocks and DELETE", () => {
                [
                    {
                        name: "for blank nodes in INSERT DATA",
                        query: "INSERT DATA { _:b ex:p [], [ ex:q 1 ], (1 2) }",
                    },
                    {
                        name: "for blank nodes in the INSERT template and WHERE after a DELETE template",
                        query: "DELETE { ?s ex:p ?o } INSERT { ?s ex:p _:b, [], (1) } WHERE { ?s ex:p ?o . _:c ex:q [ ex:r (?o) ] }",
                    },
                    {
                        name: "for variables and blank nodes in the operation after DELETE DATA",
                        query: "DELETE DATA { ex:s ex:p 1 } ; INSERT { _:b ex:p ?o } WHERE { [] ex:p ?o }",
                    },
                    {
                        name: "for blank nodes in the operation after DELETE WHERE",
                        query: "DELETE WHERE { ?s ex:p ?o } ; INSERT DATA { _:b ex:p 1 }",
                    },
                    { name: "for the empty collection in DELETE DATA", query: "DELETE DATA { () ex:p ( ) }" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error).toBe(null);
                    });
                });
            });

            // start: the position of the second operator
            describe("... should reject a second comparison without brackets", () => {
                [
                    {
                        name: "for = after <",
                        query: "SELECT * { ?s ?p ?o FILTER(?o < 5 = false) }",
                        start: { line: 1, column: 35 },
                    },
                    {
                        name: "for = after IN",
                        query: "SELECT * { ?s ?p ?o FILTER(?o IN (1) = true) }",
                        start: { line: 1, column: 38 },
                    },
                    {
                        name: "for = after NOT IN",
                        query: "SELECT * { ?s ?p ?o FILTER(?o NOT IN (1) = true) }",
                        start: { line: 1, column: 42 },
                    },
                    {
                        name: "for IN after =",
                        query: "SELECT * { ?s ?p ?o FILTER(?o = 1 IN (1)) }",
                        start: { line: 1, column: 35 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            // start: the position of the row
            describe("... should reject a VALUES row without one value per variable", () => {
                [
                    {
                        name: "for too few values (W3C syn-bad-values-too-few)",
                        query: "SELECT * WHERE { VALUES (?a ?b) { (1) } }",
                        start: { line: 1, column: 35 },
                    },
                    {
                        name: "for too many values in a later row after the query",
                        query: "SELECT * { } VALUES (?a) {\n  (1)\n  (1 2)\n}",
                        start: { line: 3, column: 3 },
                    },
                    {
                        name: "for a value without variables",
                        query: "SELECT * { } VALUES () { (1) }",
                        start: { line: 1, column: 26 },
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const error = thrown(() => SparqlParser.parse(testCase.query));

                        expect(error && error.name).toBe("SyntaxError");
                        expect(error && error.message).toBe("VALUES needs one value per variable in each row");
                        expect(error && error.location && error.location.start).toEqual(
                            jasmine.objectContaining(testCase.start),
                        );
                    });
                });
            });

            it("... should name the expected tokens, not the enclosing rule", () => {
                const error = thrown(() => SparqlParser.parse("SELECT ?s WHERE { ?s ?p ?o"));

                expect(error && error.message).toContain('"}"');
                expect(error && error.message).not.toContain("QueryUnit");
            });

            it("... should name the expected terms for a missing object", () => {
                const error = thrown(() => SparqlParser.parse("SELECT ?s WHERE { ?s ?p }"));

                expect(error && error.message).toContain("[108] Var");
                expect(error && error.message).toContain("[136] iri");
            });
        });
    });
});
