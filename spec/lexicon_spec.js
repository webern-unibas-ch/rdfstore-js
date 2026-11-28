const Lexicon = require("../src/lexicon").Lexicon;

const newLexicon = function () {
    return new Promise(function (resolve) {
        new Lexicon(resolve);
    });
};

const registerUri = function (lexicon, uri) {
    return new Promise(function (resolve) {
        lexicon.registerUri(uri, resolve);
    });
};

const registerLiteral = function (lexicon, literal) {
    return new Promise(function (resolve) {
        lexicon.registerLiteral(literal, resolve);
    });
};

const retrieve = function (lexicon, oid) {
    return new Promise(function (resolve) {
        lexicon.retrieve(oid, resolve);
    });
};

describe("Lexicon", function () {
    it("should parse literals", async function () {
        const lexicon = await newLexicon();
        const literal1 = '"this is a test"';
        let parsed = lexicon.parseLiteral(literal1);
        expect(parsed.value).toBe("this is a test");

        const literal2 = '"this is another test"@en';
        parsed = lexicon.parseLiteral(literal2);
        expect(parsed.value).toBe("this is another test");
        expect(parsed.lang).toBe("en");

        const literal3 = '"this is another test"^^<http://sometypehere.org>';
        parsed = lexicon.parseLiteral(literal3);
        expect(parsed.value).toBe("this is another test");
        expect(parsed.type).toBe("http://sometypehere.org");
    });

    it("should register tokens and retrieve them", async function () {
        const lexicon = await newLexicon();
        const uri = "http://test.com/1";
        const literal = '"this is a literal"';
        const oid1 = await registerUri(lexicon, uri);
        const oid2 = await registerLiteral(lexicon, literal);
        let token = await retrieve(lexicon, oid1);
        expect(token.value).toBe(uri);

        token = await retrieve(lexicon, oid2);
        expect('"' + token.value + '"').toBe(literal);

        token = await retrieve(lexicon, 34234234234);
        expect(token).toBe(null);
    });

    it("should unregister tokens", async function () {
        const lexicon = await newLexicon();
        const uri = "http://test.com/1";
        const oid1 = await registerUri(lexicon, uri);
        let token = await retrieve(lexicon, oid1);
        expect(token.value).toBe(uri);

        await new Promise(function (resolve) {
            lexicon._unregisterTerm("uri", oid1, resolve);
        });
        token = await retrieve(lexicon, oid1);
        expect(token).toBe(null);
    });
});
