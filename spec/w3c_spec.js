const defineW3CSyntaxSpecs = require("./w3c_suite_helper").defineW3CSyntaxSpecs;

describe("W3C SPARQL 1.1 syntax tests", () => {
    describe("syntax-query", () => {
        defineW3CSyntaxSpecs("./spec/w3c/syntax-query/manifest.ttl");
    });

    describe("syntax-update-1", () => {
        defineW3CSyntaxSpecs("./spec/w3c/syntax-update-1/manifest.ttl");
    });

    describe("syntax-update-2", () => {
        defineW3CSyntaxSpecs("./spec/w3c/syntax-update-2/manifest.ttl");
    });
});
