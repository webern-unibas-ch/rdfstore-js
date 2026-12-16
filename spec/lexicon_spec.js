const Lexicon = require("../src/lexicon").Lexicon;

const newLexicon = function () {
    return new Promise((resolve) => {
        new Lexicon(resolve);
    });
};

const registerUri = function (lexicon, uri) {
    return new Promise((resolve) => {
        lexicon.registerUri(uri, resolve);
    });
};

const registerLiteral = function (lexicon, literal) {
    return new Promise((resolve) => {
        lexicon.registerLiteral(literal, resolve);
    });
};

const retrieve = function (lexicon, oid) {
    return new Promise((resolve) => {
        lexicon.retrieve(oid, resolve);
    });
};

describe("Lexicon", () => {
    describe("#parseLiteral()", () => {
        it("should parse literals", async () => {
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

        it("should parse stored literals whose tag has digits or several subtags", async () => {
            const lexicon = await new Promise((resolve) => {
                new Lexicon(resolve);
            });
            let parsed = lexicon.parseLiteral('"y"@es-419');
            expect(parsed.value).toBe("y");
            expect(parsed.lang).toBe("es-419");

            parsed = lexicon.parseLiteral('"y"@de-ch-1901');
            expect(parsed.value).toBe("y");
            expect(parsed.lang).toBe("de-ch-1901");

            parsed = lexicon.parseLiteral('"y"@EN-GB');
            expect(parsed.lang).toBe("en-gb");

            // not a language tag: '-' at the end
            parsed = lexicon.parseLiteral('"y"@en-');
            expect(parsed.lang).toBe(undefined);
        });
    });

    describe("#retrieve()", () => {
        it("should register tokens and retrieve them", async () => {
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
    });

    describe("#_unregisterTerm()", () => {
        it("should unregister tokens", async () => {
            const lexicon = await newLexicon();
            const uri = "http://test.com/1";
            const oid1 = await registerUri(lexicon, uri);
            let token = await retrieve(lexicon, oid1);
            expect(token.value).toBe(uri);

            await new Promise((resolve) => {
                lexicon._unregisterTerm("uri", oid1, resolve);
            });
            token = await retrieve(lexicon, oid1);
            expect(token).toBe(null);
        });
    });
});
