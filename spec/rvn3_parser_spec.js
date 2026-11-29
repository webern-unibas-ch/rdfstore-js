const RVN3Parser = require("../src/rvn3_parser").RVN3Parser;
const Utils = require("../src/utils");
const fs = require("fs");
const path = require("path");

// Auxiliary functions
const compare = function (compa, compb) {
    if (compa == null) {
        expect(compb == null).toBe(true);
    } else if (compa.token && compa.token === "uri") {
        expect(compa.token).toBe(compb.token);
        expect(compa.value).toBe(compb.value);
    } else if (compa.literal) {
        expect(compa.literal).toBe(compb.literal);
    } else if (compa.blank) {
        expect(compa.blank).toBe(compb.blank);
    } else {
        fail("unexpected term " + JSON.stringify(compa));
    }
};

const compareTriple = function (ta, tb) {
    compare(ta.subject, tb.subject);
    compare(ta.predicate, tb.predicate);
    compare(ta.object, tb.object);
    compare(ta.graph, tb.graph);
};

// expected terms and triples in the shape the parser returns them
const uri = function (value) {
    return { token: "uri", value: value, prefix: null, suffix: null };
};

// a term in the rdf: namespace, e.g. rdf("first")
const rdf = function (name) {
    return uri("http://www.w3.org/1999/02/22-rdf-syntax-ns#" + name);
};

const blank = function (label) {
    return { blank: label };
};

const literal = function (lexical) {
    return { literal: lexical };
};

const triple = function (subject, predicate, object) {
    return { subject: subject, predicate: predicate, object: object, graph: null };
};

// promise form of RVN3Parser.parser.parse: takes its arguments without the callback
const parse = function (...args) {
    return Utils.toPromise(function (cb) {
        RVN3Parser.parser.parse(...args, cb);
    });
};

const shouldParse = async function (input, output, options) {
    options = options || {};
    RVN3Parser.parser.resetBlankNodeIds();
    const result = await parse(input, options);
    expect(result.constructor).toBe(output.constructor);
    expect(result.length).toBe(output.length);

    for (let i = 0; i < result.length; i++) {
        compareTriple(result[i], output[i]);
    }
};

describe("RVN3Parser", function () {
    describe("parse", function () {
        describe("documents and graphs", function () {
            it("should parse N3 data with a provided graph", async function () {
                let data = await fs.promises.readFile(path.resolve(__dirname, "data/sp2b_10k.n3"));
                data = data.toString("utf8");
                const result = await parse(data, "http://test.com/graph1", {});
                expect(result.length).toBe(43);

                for (let i = 0; i < result.length; i++) {
                    expect(result[i].graph["value"]).toBe("http://test.com/graph1");
                }
            });

            it("should parse N3 data with a null graph", async function () {
                let data = await fs.promises.readFile(path.resolve(__dirname, "data/sp2b_10k.n3"));
                data = data.toString("utf8");
                const result = await parse(data, {});
                expect(result.length).toBe(43);

                for (let i = 0; i < result.length; i++) {
                    expect(result[i].graph).toBe(null);
                }
            });

            it("should parse N3 data with comments", async function () {
                let data = await fs.promises.readFile(path.resolve(__dirname, "./data/with_comments.n3"));
                data = data.toString("utf8");
                const result = await parse(data, {});
                expect(result.length).toBe(9);
            });

            it("should parse an empty string", async function () {
                await shouldParse("", []);
            });

            it("should parse spaces", async function () {
                await shouldParse(" \t \n  ", []);
            });

            it("should parse a single triple", async function () {
                await shouldParse("<a> <b> <c>.", [triple(uri("a"), uri("b"), uri("c"))]);
            });

            it("should parse document triples", async function () {
                await shouldParse(
                    "<#a> <#b> <#c>.",
                    [
                        triple(
                            uri("http://test.com/something#a"),
                            uri("http://test.com/something#b"),
                            uri("http://test.com/something#c"),
                        ),
                    ],
                    { baseURI: "http://test.com/something" },
                );
            });

            it("should parse triples", async function () {
                await shouldParse("<a> <b> <c>.\n<d> <e> <f>.\n<g> <h> <i>.", [
                    triple(uri("a"), uri("b"), uri("c")),
                    triple(uri("d"), uri("e"), uri("f")),
                    triple(uri("g"), uri("h"), uri("i")),
                ]);
            });
        });

        describe("literals and prefixes", function () {
            it("should parse literals", async function () {
                await shouldParse('<a> <b> "string".', [triple(uri("a"), uri("b"), literal('"string"'))]);
            });

            it("should parse numeric literals", async function () {
                await shouldParse("<a> <b> 3.0.", [
                    triple(uri("a"), uri("b"), literal('"3.0"^^<http://www.w3.org/2001/XMLSchema#decimal>')),
                ]);
            });

            it("should parse literals with language tags", async function () {
                await shouldParse('<a> <b> "string"@en.', [triple(uri("a"), uri("b"), literal('"string"@en'))]);
            });

            it("should parse literals with normalised language tags", async function () {
                await shouldParse('<a> <b> "string"@EN.', [triple(uri("a"), uri("b"), literal('"string"@en'))]);
            });

            it("should parse a literal with a URI type", async function () {
                await shouldParse('<a> <b> "string"^^<type>.', [
                    triple(uri("a"), uri("b"), literal('"string"^^<type>')),
                ]);
            });

            it("should parse a literal with a QName type", async function () {
                await shouldParse('@prefix x: <y#>. <a> <b> "string"^^x:z.', [
                    triple(uri("a"), uri("b"), literal('"string"^^<y#z>')),
                ]);
            });

            it("should parse triples with SPARQL prefixes", async function () {
                await shouldParse("PREFIX : <#>\n" + "PrEfIX a: <a#> " + ":x a:a a:b.", [
                    triple(uri("#x"), uri("a#a"), uri("a#b")),
                ]);
            });
        });

        describe("shared subjects and predicates", function () {
            it("should parse statements with shared subjects", async function () {
                await shouldParse("<a> <b> <c>;\n<d> <e>.", [
                    triple(uri("a"), uri("b"), uri("c")),
                    triple(uri("a"), uri("d"), uri("e")),
                ]);
            });

            it("should parse statements with shared subjects and trailing statements", async function () {
                await shouldParse("<a> <b> <c>;\n<d> <e>;\n.", [
                    triple(uri("a"), uri("b"), uri("c")),
                    triple(uri("a"), uri("d"), uri("e")),
                ]);
            });

            it("should parse statements with shared subjects and multiple semicolons", async function () {
                await shouldParse("<a> <b> <c>;;\n<d> <e>.", [
                    triple(uri("a"), uri("b"), uri("c")),
                    triple(uri("a"), uri("d"), uri("e")),
                ]);
            });

            it("should parse statements with shared subjects and predicates", async function () {
                await shouldParse("<a> <b> <c>, <d>.", [
                    triple(uri("a"), uri("b"), uri("c")),
                    triple(uri("a"), uri("b"), uri("d")),
                ]);
            });
        });

        describe("blank nodes", function () {
            it("should parse statements with named blank nodes", async function () {
                await shouldParse("_:a <b> _:c.", [triple(blank("_:0_a"), uri("b"), blank("_:1_c"))]);
            });

            it("should parse statements with empty blank nodes", async function () {
                await shouldParse("[] <b> [].", [triple(blank("_:0"), uri("b"), blank("_:1"))]);
            });

            it("should parse statements with unnamed blank nodes in the subject", async function () {
                await shouldParse("[<a> <b>] <c> <d>.", [
                    triple(blank("_:0"), uri("a"), uri("b")),
                    triple(blank("_:0"), uri("c"), uri("d")),
                ]);
            });

            it("should parse statements with unnamed blank nodes in the object", async function () {
                await shouldParse("<a> <b> [<c> <d>].", [
                    triple(blank("_:0"), uri("c"), uri("d")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse statements with unnamed blank nodes with a string object", async function () {
                await shouldParse('<a> <b> [<c> "x"].', [
                    triple(blank("_:0"), uri("c"), literal('"x"')),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse a blank node with several statements", async function () {
                await shouldParse("<a> <b> [ <u> <v>; <w> <z> ].", [
                    triple(blank("_:0"), uri("u"), uri("v")),
                    triple(blank("_:0"), uri("w"), uri("z")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse a blank node with several statements and a trailing semicolon", async function () {
                await shouldParse("<a> <b> [ <u> <v>; <w> <z>; ].", [
                    triple(blank("_:0"), uri("u"), uri("v")),
                    triple(blank("_:0"), uri("w"), uri("z")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse a statement with nested blank nodes as subject", async function () {
                await shouldParse("[<a> [<x> <y>]] <c> <d>.", [
                    triple(blank("_:0"), uri("x"), uri("y")),
                    triple(blank("_:1"), uri("a"), blank("_:0")),
                    triple(blank("_:1"), uri("c"), uri("d")),
                ]);
            });

            it("should parse statements with nested blank nodes as object", async function () {
                await shouldParse("<a> <b> [<c> [<d> <e>]].", [
                    triple(blank("_:0"), uri("d"), uri("e")),
                    triple(blank("_:1"), uri("c"), blank("_:0")),
                    triple(uri("a"), uri("b"), blank("_:1")),
                ]);
            });
        });

        describe("lists", function () {
            it("should parse an empty list as subject", async function () {
                await shouldParse("() <a> <b>.", [triple(rdf("nil"), uri("a"), uri("b"))]);
            });

            it("should parse an empty list as object", async function () {
                await shouldParse("<a> <b> ().", [triple(uri("a"), uri("b"), rdf("nil"))]);
            });

            it("should parse a list with one element as object", async function () {
                await shouldParse("<a> <b> (<x>).", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), rdf("nil")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse a list with one element as subject", async function () {
                await shouldParse("(<x>) <a> <b>.", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), rdf("nil")),
                    triple(blank("_:0"), uri("a"), uri("b")),
                ]);
            });

            it("should parse statements with a list of several elements as subject", async function () {
                await shouldParse("(<x> <y>) <a> <b>.", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), blank("_:1")),
                    triple(blank("_:1"), rdf("first"), uri("y")),
                    triple(blank("_:1"), rdf("rest"), rdf("nil")),
                    triple(blank("_:0"), uri("a"), uri("b")),
                ]);
            });

            it("should parse statements with a list of several elements as object", async function () {
                await shouldParse("<a> <b> (<x> <y>).", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), blank("_:1")),
                    triple(blank("_:1"), rdf("first"), uri("y")),
                    triple(blank("_:1"), rdf("rest"), rdf("nil")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse blank node statements with a list of several elements as object", async function () {
                await shouldParse('("y") <a> <b>.', [
                    triple(blank("_:0"), rdf("first"), literal('"y"')),
                    triple(blank("_:0"), rdf("rest"), rdf("nil")),
                    triple(blank("_:0"), uri("a"), uri("b")),
                ]);
            });

            it("should parse statements with a nested empty list", async function () {
                await shouldParse("<a> <b> (<x> ()).", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), blank("_:1")),
                    triple(blank("_:1"), rdf("first"), rdf("nil")),
                    triple(blank("_:1"), rdf("rest"), rdf("nil")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse statements with a nested non-empty list", async function () {
                await shouldParse("<a> <b> (<x> (<y>)).", [
                    triple(blank("_:0"), rdf("first"), uri("x")),
                    triple(blank("_:0"), rdf("rest"), blank("_:1")),
                    triple(blank("_:2"), rdf("first"), uri("y")),
                    triple(blank("_:1"), rdf("first"), blank("_:2")),
                    triple(blank("_:2"), rdf("rest"), rdf("nil")),
                    triple(blank("_:1"), rdf("rest"), rdf("nil")),
                    triple(uri("a"), uri("b"), blank("_:0")),
                ]);
            });

            it("should parse a statement with a list containing an empty node", async function () {
                await shouldParse("([]) <a> <b>.", [
                    triple(blank("_:0"), rdf("first"), blank("_:1")),
                    triple(blank("_:0"), rdf("rest"), rdf("nil")),
                    triple(blank("_:0"), uri("a"), uri("b")),
                ]);
            });

            it("should parse statements with a list containing several empty nodes", async function () {
                await shouldParse("([] [<x> <y>]) <a> <b>.", [
                    triple(blank("_:0"), rdf("first"), blank("_:1")),
                    triple(blank("_:0"), rdf("rest"), blank("_:2")),
                    triple(blank("_:2"), rdf("first"), blank("_:3")),
                    triple(blank("_:3"), uri("x"), uri("y")),
                    triple(blank("_:2"), rdf("rest"), rdf("nil")),
                    triple(blank("_:0"), uri("a"), uri("b")),
                ]);
            });

            it("should parse statements with a list containing an empty node that contains a list", async function () {
                await shouldParse("[<a> (<b>)] <c> <d>.", [
                    triple(blank("_:0"), rdf("first"), uri("b")),
                    triple(blank("_:0"), rdf("rest"), rdf("nil")),
                    triple(blank("_:1"), uri("a"), blank("_:0")),
                    triple(blank("_:1"), uri("c"), uri("d")),
                ]);
            });
        });
    });
});
