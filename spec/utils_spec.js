const QueryFilters = require("../src/query_filters").QueryFilters;
const Utils = require("../src/utils");

describe("Utils", () => {
    const isEven = function (x) {
        return x % 2 === 0;
    };

    describe("#copyTerm()", () => {
        it("should copy a term without sharing it", () => {
            const term = { token: "var", value: "g" };
            const copy = Utils.copyTerm(term);
            copy.value = "h";
            expect(term).toEqual({ token: "var", value: "g" });
        });

        it("should give a typed literal its own type object", () => {
            const term = {
                token: "literal",
                value: "1",
                lang: null,
                type: { token: "uri", prefix: "xsd", suffix: "integer", value: null },
            };
            const copy = Utils.copyTerm(term);
            expect(copy).toEqual(term);
            expect(copy.type).not.toBe(term.type);
            copy.type.value = "http://www.w3.org/2001/XMLSchema#integer";
            expect(term.type.value).toBe(null);
        });
    });

    describe("#copyTree()", () => {
        it("should copy nested objects and arrays without sharing them", () => {
            const tree = {
                token: "groupgraphpattern",
                patterns: [{ token: "basicgraphpattern", triplesContext: [{ subject: { token: "var", value: "s" } }] }],
                filters: [],
                lang: null,
            };
            const copy = Utils.copyTree(tree);
            expect(copy).toEqual(tree);
            copy.patterns[0].triplesContext[0].subject.value = "t";
            copy.filters.push({});
            expect(tree.patterns[0].triplesContext[0].subject.value).toBe("s");
            expect(tree.filters).toEqual([]);
        });

        it("should copy only own properties", () => {
            const node = Object.create({ inherited: true });
            node.token = "var";
            const copy = Utils.copyTree(node);
            expect(Object.keys(copy)).toEqual(["token"]);
            expect(copy.inherited).toBe(undefined);
        });
    });

    describe("#normalizeUnicodeLiterals()", () => {
        it("should replace \\uXXXX escapes in any case with their characters", () => {
            expect(Utils.normalizeUnicodeLiterals('"caf\\u00e9" "\\u00C9t\\u00e9"')).toBe('"café" "Été"');
        });

        it("should replace escapes of quotes and backslashes", () => {
            expect(Utils.normalizeUnicodeLiterals("a\\u0027b\\u0022c\\u005Cd")).toBe("a'b\"c\\d");
        });

        it("should join the escapes of a surrogate pair into one character", () => {
            expect(Utils.normalizeUnicodeLiterals("\\uD83D\\uDE00")).toBe("😀");
        });

        it("should leave incomplete escapes alone", () => {
            expect(Utils.normalizeUnicodeLiterals("\\u12 \\uZZZZ")).toBe("\\u12 \\uZZZZ");
        });
    });

    describe("#reject()", () => {
        it("should return a new array without the matches (reject)", () => {
            const xs = [1, 2, 3, 4];
            expect(Utils.reject(xs, isEven)).toEqual([1, 3]);
            expect(xs).toEqual([1, 2, 3, 4]);
        });
    });

    describe("#remove()", () => {
        it("should take the matches out of the array itself and return them (remove)", () => {
            const xs = [1, 2, 3, 4, 6];
            expect(Utils.remove(xs, isEven)).toEqual([2, 4, 6]);
            expect(xs).toEqual([1, 3]);
        });
    });

    describe("#resolveIri()", () => {
        // RFC 3986 section 5.4
        const base = "http://a/b/c/d;p?q";
        const examples = {
            "g:h": "g:h",
            g: "http://a/b/c/g",
            "./g": "http://a/b/c/g",
            "g/": "http://a/b/c/g/",
            "/g": "http://a/g",
            "//g": "http://g",
            "?y": "http://a/b/c/d;p?y",
            "g?y": "http://a/b/c/g?y",
            "#s": "http://a/b/c/d;p?q#s",
            "g#s": "http://a/b/c/g#s",
            "g?y#s": "http://a/b/c/g?y#s",
            ";x": "http://a/b/c/;x",
            "g;x": "http://a/b/c/g;x",
            "g;x?y#s": "http://a/b/c/g;x?y#s",
            "": "http://a/b/c/d;p?q",
            ".": "http://a/b/c/",
            "./": "http://a/b/c/",
            "..": "http://a/b/",
            "../": "http://a/b/",
            "../g": "http://a/b/g",
            "../..": "http://a/",
            "../../": "http://a/",
            "../../g": "http://a/g",
            // abnormal
            "../../../g": "http://a/g",
            "../../../../g": "http://a/g",
            "/./g": "http://a/g",
            "/../g": "http://a/g",
            "g.": "http://a/b/c/g.",
            ".g": "http://a/b/c/.g",
            "g..": "http://a/b/c/g..",
            "..g": "http://a/b/c/..g",
            "./../g": "http://a/b/g",
            "./g/.": "http://a/b/c/g/",
            "g/./h": "http://a/b/c/g/h",
            "g/../h": "http://a/b/c/h",
            "g;x=1/./y": "http://a/b/c/g;x=1/y",
            "g;x=1/../y": "http://a/b/c/y",
            "g?y/./x": "http://a/b/c/g?y/./x",
            "g?y/../x": "http://a/b/c/g?y/../x",
            "g#s/./x": "http://a/b/c/g#s/./x",
            "g#s/../x": "http://a/b/c/g#s/../x",
            "http:g": "http:g",
        };

        it("should resolve the examples of RFC 3986", () => {
            Object.keys(examples).forEach((reference) => {
                expect(reference + " -> " + Utils.resolveIri(base, reference)).toBe(
                    reference + " -> " + examples[reference],
                );
            });
        });

        it("should keep an empty authority, query or fragment, unlike an absent one", () => {
            expect(Utils.resolveIri(base, "?")).toBe("http://a/b/c/d;p?");
            expect(Utils.resolveIri(base, "#")).toBe("http://a/b/c/d;p?q#");
            expect(Utils.resolveIri(base, "g?")).toBe("http://a/b/c/g?");
            expect(Utils.resolveIri(base, "//")).toBe("http://");
            expect(Utils.resolveIri("file:///x/y", "z")).toBe("file:///x/z");
        });

        it("should keep IRIs as written", () => {
            // no percent-encoding, no case change (unlike WHATWG URL)
            expect(Utils.resolveIri("http://Example.org/dir/", "ä b")).toBe("http://Example.org/dir/ä b");
            expect(Utils.resolveIri("http://example.org/", "HTTP://Example.org/../x")).toBe("HTTP://Example.org/../x");
            expect(Utils.resolveIri("http://example.org", "x")).toBe("http://example.org/x");
            // a colon in the first segment but no valid scheme: not a relative reference, kept
            expect(Utils.resolveIri("http://x/dir/q", "a_b:c")).toBe("a_b:c");
            // without a base, or with a base without a scheme
            expect(Utils.resolveIri(null, "x")).toBe("x");
            expect(Utils.resolveIri("rel/", "x")).toBe("rel/x");
        });
    });

    describe("#resultTerm()", () => {
        const xsdInteger = "http://www.w3.org/2001/XMLSchema#integer";

        it("should copy a literal without its null lang and type, keeping the set ones", () => {
            expect(Utils.resultTerm({ token: "literal", value: "x", lang: null, type: null })).toEqual({
                token: "literal",
                value: "x",
            });
            expect(Utils.resultTerm({ token: "literal", value: "x", lang: "de", type: null })).toEqual({
                token: "literal",
                value: "x",
                lang: "de",
            });
            expect(Utils.resultTerm({ token: "literal", value: "1", lang: null, type: xsdInteger })).toEqual({
                token: "literal",
                value: "1",
                type: xsdInteger,
            });
        });

        it("should copy a URI without its null prefix and suffix", () => {
            expect(Utils.resultTerm({ token: "uri", value: "http://example/a", prefix: null, suffix: null })).toEqual({
                token: "uri",
                value: "http://example/a",
            });
        });

        it("should copy a blank node without a null field", () => {
            expect(Utils.resultTerm({ token: "blank", value: "_:b1", label: null })).toEqual({
                token: "blank",
                value: "_:b1",
            });
        });

        it("should copy a term without an undefined field", () => {
            const result = Utils.resultTerm({ token: "literal", value: "ok", lang: undefined });

            expect(Object.keys(result)).toEqual(["token", "value"]);
        });

        it("should keep the null value of an error literal", () => {
            const error = QueryFilters.ebvError();

            expect(Utils.resultTerm(error)).toBe(error);
            expect(error.value).toBe(null);
        });

        it("should return a copy and leave the given term unchanged", () => {
            const term = { token: "literal", value: "x", lang: null, type: null };
            const before = { ...term };

            const result = Utils.resultTerm(term);

            expect(result).not.toBe(term);
            expect(term).toEqual(before);
        });

        it("should return terms without null fields as they are", () => {
            [
                { token: "literal", value: "x" },
                { token: "literal", value: "x", lang: "en" },
                { token: "uri", value: "http://example/a" },
                { token: "blank", value: "_:b1" },
            ].forEach((term) => {
                expect(Utils.resultTerm(term)).toBe(term);
            });
            expect(Utils.resultTerm(null)).toBe(null);
        });
    });

    describe("#toPromise()", () => {
        it("should resolve with the callback's result", async () => {
            const result = await Utils.toPromise((cb) => {
                setTimeout(() => {
                    cb(null, 42);
                }, 0);
            });
            expect(result).toBe(42);
        });

        it("should reject with the callback's error", async () => {
            const error = new Error("boom");
            await expectAsync(
                Utils.toPromise((cb) => {
                    cb(error);
                }),
            ).toBeRejectedWith(error);
        });

        it("should reject a synchronous throw as an Error", async () => {
            const promise = Utils.toPromise(() => {
                // eslint-disable-next-line no-throw-literal -- the non-Error throw is what this spec checks
                throw "not an Error";
            });
            await expectAsync(promise).toBeRejectedWithError(Error, "not an Error");
        });

        it("should rethrow a throw after the callback ran instead of swallowing it", () => {
            let promise;
            expect(() => {
                promise = Utils.toPromise((cb) => {
                    cb(null, 1);
                    throw new Error("after callback");
                });
            }).toThrowError("after callback");
            expect(promise).toBe(undefined);
        });

        it("should ignore later calls of the callback", async () => {
            const result = await Utils.toPromise((cb) => {
                cb(null, 1);
                cb(new Error("late"));
            });
            expect(result).toBe(1);
        });
    });

    describe("#values()", () => {
        it("should return the values of an object", () => {
            const values = Utils.values({ a: 1, b: "c" });
            expect(values[0]).toBe(1);
            expect(values[1]).toBe("c");
        });
    });
});
