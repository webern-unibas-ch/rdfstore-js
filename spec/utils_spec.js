const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const Utils = require("../src/utils");

const { moduleNames } = require("./helpers/module_helper");
const { rejection } = require("./helpers/promises_helper");
const { blank, errorTerm, iri, literal, NS, variable } = require("./helpers/term_helper");

const UTILS_FILE = require.resolve("../src/utils");

// Utils loaded in an environment of its own that has only these globals, as in a browser or worker; there is no
// require, which src/utils.js doesn't use
const utilsIn = (globals) => {
    const context = { ...globals, module: { exports: {} } };
    vm.runInNewContext(fs.readFileSync(UTILS_FILE, "utf8"), context, { filename: pathToFileURL(UTILS_FILE).href });
    return context.module.exports;
};

// resolves after the functions that nextTick has deferred
const deferred = () =>
    new Promise((resolve) => {
        setImmediate(resolve);
    });

const isEven = (x) => x % 2 === 0;

describe("Utils", () => {
    // nextTick counts its calls across the specs: start each one at 0, so it defers at a known call
    beforeEach(() => {
        Utils.yieldFrequency(1);
        Utils.nextTick(() => {});
        Utils.yieldFrequency(100);
    });

    afterEach(() => {
        Utils.yieldFrequency(100);
    });

    it("... should provide its functions", () => {
        const names = moduleNames(Utils);

        expect(names).toEqual({
            exported: [
                "copyTerm",
                "copyTree",
                "each",
                "eachSeries",
                "forEach",
                "guid",
                "hashTerm",
                "include",
                "isIri",
                "isLanguageTag",
                "isWorker",
                "keys",
                "lexicalFormBaseUri",
                "lexicalFormLiteral",
                "map",
                "nextTick",
                "normalizeUnicodeLiterals",
                "once",
                "originalLocation",
                "parseISO8601",
                "registerIndexedDB",
                "reject",
                "remove",
                "resolveIri",
                "resultTerm",
                "seq",
                "splitISO8601",
                "toError",
                "toPromise",
                "values",
                "whilst",
                "yieldFrequency",
            ],
        });
    });

    describe("#copyTerm()", () => {
        it("... should copy a term without sharing it", () => {
            const term = variable("g");

            const copy = Utils.copyTerm(term);

            expect(copy).toEqual(variable("g"));
            expect(copy).not.toBe(term);
        });

        it("... should copy a literal with its datatype IRI", () => {
            const copy = Utils.copyTerm(literal("1", NS.xsd + "integer"));

            expect(copy).toEqual(literal("1", NS.xsd + "integer"));
        });

        it("... should give a typed literal of the parser its own type object", () => {
            const term = {
                token: "literal",
                value: "1",
                lang: null,
                type: { token: "uri", prefix: "xsd", suffix: "integer", value: null },
            };

            const copy = Utils.copyTerm(term);

            expect(copy).toEqual(term);
            expect(copy.type).not.toBe(term.type);
        });
    });

    describe("#copyTree()", () => {
        it("... should copy nested objects and arrays without sharing them", () => {
            const tree = {
                token: "groupgraphpattern",
                patterns: [{ token: "basicgraphpattern", triplesContext: [{ subject: variable("s") }] }],
                filters: [],
                lang: null,
            };

            const copy = Utils.copyTree(tree);

            expect(copy).toEqual(tree);
            expect(copy.patterns).not.toBe(tree.patterns);
            expect(copy.patterns[0].triplesContext[0].subject).not.toBe(tree.patterns[0].triplesContext[0].subject);
            expect(copy.filters).not.toBe(tree.filters);
        });

        it("... should copy only own properties", () => {
            const node = Object.create({ inherited: true });
            node.token = "var";

            const copy = Utils.copyTree(node);

            expect(copy).toEqual({ token: "var" });
            expect(copy.inherited).toBe(undefined);
        });
    });

    describe("#each()", () => {
        [
            { name: "... should call the function with each element of an array", xs: ["a", "b"] },
            {
                name: "... should call the function with each element of an array-like object",
                xs: { 0: "a", 1: "b", length: 2 },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const f = jasmine.createSpy("f");

                Utils.each(testCase.xs, f);
                const elements = f.calls.allArgs().map((args) => args[0]);

                expect(elements).toEqual(["a", "b"]);
            });
        });
    });

    describe("#eachSeries()", () => {
        it("... should call the iterator for an element only after the callback of the one before", () => {
            const iterator = jasmine.createSpy("iterator");
            const callback = jasmine.createSpy("callback");

            Utils.eachSeries(["a", "b"], iterator, callback);

            expect(iterator).toHaveBeenCalledOnceWith("a", jasmine.any(Function));

            iterator.calls.argsFor(0)[1]();

            expect(iterator).toHaveBeenCalledTimes(2);
            expect(iterator.calls.argsFor(1)[0]).toBe("b");
            expect(callback).not.toHaveBeenCalled();

            iterator.calls.argsFor(1)[1]();

            expect(iterator).toHaveBeenCalledTimes(2);
            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should call back at once for an empty list", () => {
            const iterator = jasmine.createSpy("iterator");
            const callback = jasmine.createSpy("callback");

            Utils.eachSeries([], iterator, callback);

            expect(iterator).not.toHaveBeenCalled();
            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should run without a callback", () => {
            const iterator = jasmine.createSpy("iterator").and.callFake((x, k) => k());

            Utils.eachSeries(["a"], iterator);

            expect(iterator).toHaveBeenCalledOnceWith("a", jasmine.any(Function));
        });

        it("... should pass on the error of the iterator and stop", () => {
            const error = new Error("boom");
            const iterator = jasmine.createSpy("iterator").and.callFake((x, k) => k(error));
            const callback = jasmine.createSpy("callback");

            Utils.eachSeries(["a", "b"], iterator, callback);

            expect(iterator).toHaveBeenCalledOnceWith("a", jasmine.any(Function));
            expect(callback).toHaveBeenCalledOnceWith(error);
        });

        it("... should pass on only the first error of an iterator that calls back twice", () => {
            const error = new Error("first");
            const iterator = (x, k) => {
                k(error);
                k(new Error("second"));
            };
            const callback = jasmine.createSpy("callback");

            Utils.eachSeries(["a"], iterator, callback);

            expect(callback).toHaveBeenCalledOnceWith(error);
        });

        it("... should go through nextTick between the elements", async () => {
            const iterator = jasmine.createSpy("iterator").and.callFake((x, k) => k());
            const callback = jasmine.createSpy("callback");
            Utils.yieldFrequency(1);

            Utils.eachSeries(["a", "b"], iterator, callback);

            expect(iterator).toHaveBeenCalledOnceWith("a", jasmine.any(Function));
            expect(callback).not.toHaveBeenCalled();

            await deferred();

            expect(iterator).toHaveBeenCalledTimes(2);
            expect(callback).toHaveBeenCalledOnceWith();
        });
    });

    describe("#forEach()", () => {
        it("... should be the same function as each", () => {
            expect(Utils.forEach).toBe(Utils.each);
        });
    });

    describe("#guid()", () => {
        it("... should give a new identifier of hexadecimal groups each time", () => {
            const first = Utils.guid();

            expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

            const second = Utils.guid();

            expect(second).not.toBe(first);
        });
    });

    describe("#hashTerm()", () => {
        describe("... should give the same key", () => {
            [
                { name: "for equal IRIs", term: iri(NS.ex + "a"), other: iri(NS.ex + "a") },
                { name: "for equal blank nodes", term: blank("_:1"), other: blank("_:1") },
                {
                    name: "for equal literals with a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    other: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a literal with and without null fields",
                    term: literal("a"),
                    other: { token: "literal", value: "a", lang: null, type: null },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Utils.hashTerm(testCase.term);
                    const otherKey = Utils.hashTerm(testCase.other);

                    expect(key).not.toBe("");
                    expect(key).toBe(otherKey);
                });
            });
        });

        describe("... should give different keys", () => {
            [
                { name: "for different IRIs", term: iri(NS.ex + "a"), other: iri(NS.ex + "b") },
                { name: "for different blank nodes", term: blank("_:1"), other: blank("_:2") },
                { name: "for different literals", term: literal("a"), other: literal("b") },
                { name: "for an IRI and a blank node of the same value", term: iri("_:1"), other: blank("_:1") },
                { name: "for an IRI and a literal of the same value", term: iri("a"), other: literal("a") },
                { name: "for a blank node and a literal of the same value", term: blank("_:1"), other: literal("_:1") },
                {
                    name: "for a language tag and a value that ends with it",
                    term: literal("chat", null, "en"),
                    other: literal("chaten"),
                },
                {
                    name: "for a literal with and without a datatype",
                    term: literal("1", NS.xsd + "integer"),
                    other: literal("1"),
                },
                {
                    name: "for a literal with and without a language tag",
                    term: literal("a", null, "en"),
                    other: literal("a"),
                },
                {
                    name: "for a datatype and a language tag of the same text",
                    term: literal("a", "en"),
                    other: literal("a", null, "en"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Utils.hashTerm(testCase.term);
                    const otherKey = Utils.hashTerm(testCase.other);

                    expect(key).not.toBe(otherKey);
                });
            });
        });

        describe("... should give an empty key", () => {
            [
                { name: "for a variable", term: variable("a") },
                { name: "for null", term: null },
                { name: "for undefined", term: undefined },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const key = Utils.hashTerm(testCase.term);

                    expect(key).toBe("");
                });
            });
        });
    });

    describe("#include()", () => {
        it("... should give true for an element of the array", () => {
            const result = Utils.include(["a", "b"], "b");

            expect(result).toBe(true);
        });

        describe("... should give false", () => {
            [
                { name: "for a value that is not in the array", xs: ["a", "b"], value: "c" },
                { name: "for a value of another type", xs: [1], value: "1" },
                { name: "for an equal but different object", xs: [{ a: 1 }], value: { a: 1 } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.include(testCase.xs, testCase.value);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isIri()", () => {
        describe("... should accept an IRI", () => {
            [
                { name: "for an absolute IRI", iri: NS.ex + "a" },
                { name: "for a relative IRI", iri: "a#b" },
                { name: "for a space", iri: NS.ex + "a b" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.isIri(testCase.iri);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other values", () => {
            [
                { name: "for angle brackets", iri: NS.ex + "a> <b" },
                { name: "for a quote", iri: NS.ex + 'a"b' },
                { name: "for braces", iri: NS.ex + "{a}" },
                { name: "for a bar", iri: NS.ex + "a|b" },
                { name: "for a caret", iri: NS.ex + "a^b" },
                { name: "for a backtick", iri: NS.ex + "a`b" },
                { name: "for a backslash", iri: NS.ex + "a\\b" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.isIri(testCase.iri);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isLanguageTag()", () => {
        describe("... should accept a tag", () => {
            [
                { name: "for a language", tag: "en" },
                { name: "for subtags with digits", tag: "de-CH-1996" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.isLanguageTag(testCase.tag);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should reject other values", () => {
            [
                { name: "for an empty string", tag: "" },
                { name: "for a space", tag: "e n" },
                { name: "for a line break at the end", tag: "en\n" },
                { name: "for a digit in the language", tag: "e1" },
                { name: "for an empty subtag", tag: "en-" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.isLanguageTag(testCase.tag);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#isWorker()", () => {
        it("... should give false in Node", () => {
            const result = Utils.isWorker();

            expect(result).toBe(false);
        });

        // globals: those of the environment; some bundlers add a process with browser: true
        describe("... should give true", () => {
            [
                { name: "for neither a process nor a window", globals: {} },
                { name: "for a bundled process without a window", globals: { process: { browser: true } } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const utils = utilsIn(testCase.globals);

                    const result = utils.isWorker();

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false", () => {
            [
                { name: "for a window", globals: { window: {} } },
                { name: "for a bundled process with a window", globals: { process: { browser: true }, window: {} } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const utils = utilsIn(testCase.globals);

                    const result = utils.isWorker();

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#keys()", () => {
        it("... should give the names of the own and inherited properties", () => {
            const xs = Object.create({ inherited: 1 });
            xs.own = "c";

            const names = Utils.keys(xs);

            expect(names).toEqual(["own", "inherited"]);
        });
    });

    describe("#lexicalFormBaseUri()", () => {
        // env: the environment of the query with its prefixes and BASE
        [
            {
                name: "... should resolve a prefixed name",
                term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                env: { namespaces: { ex: NS.ex } },
                uri: "http://example/a",
            },
            {
                name: "... should resolve a prefixed name with an empty prefix IRI against the base",
                term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                env: { base: "http://example/dir/q", namespaces: { ex: "" } },
                uri: "http://example/dir/a",
            },
            {
                name: "... should resolve a prefixed name with a relative prefix IRI against the base",
                term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                env: { base: "http://example/dir/q", namespaces: { ex: "sub/" } },
                uri: "http://example/dir/sub/a",
            },
            {
                name: "... should give null for an undeclared prefix",
                term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                env: { base: "http://example/dir/q", namespaces: {} },
                uri: null,
            },
            {
                name: "... should give null for a prefix named like a property of every object",
                term: { token: "uri", prefix: "toString", suffix: "a", value: null },
                env: { namespaces: {} },
                uri: null,
            },
            {
                name: "... should give null for a prefixed name without an environment",
                term: { token: "uri", prefix: "ex", suffix: "a", value: null },
                env: undefined,
                uri: null,
            },
            {
                name: "... should resolve a relative IRI against the base",
                term: iri("a"),
                env: { base: "http://example/dir/q", namespaces: {} },
                uri: "http://example/dir/a",
            },
            {
                name: "... should keep a relative IRI without an environment",
                term: iri("a"),
                env: undefined,
                uri: "a",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const uri = Utils.lexicalFormBaseUri(testCase.term, testCase.env);

                expect(uri).toBe(testCase.uri);
            });
        });
    });

    describe("#lexicalFormLiteral()", () => {
        [
            { name: "... should quote a plain literal", term: literal("A"), form: '"A"' },
            {
                name: "... should add the language tag in lower case",
                term: literal("A", null, "EN-us"),
                form: '"A"@en-us',
            },
            {
                name: "... should add a datatype given as a string",
                term: literal("AB", NS.xsd + "string"),
                form: '"AB"^^<http://www.w3.org/2001/XMLSchema#string>',
            },
            {
                name: "... should add a datatype given as a term",
                term: literal("AB", iri(NS.xsd + "string")),
                form: '"AB"^^<http://www.w3.org/2001/XMLSchema#string>',
            },
            {
                name: "... should prefer the datatype to the language tag",
                term: literal("A", NS.xsd + "string", "en"),
                form: '"A"^^<http://www.w3.org/2001/XMLSchema#string>',
            },
            {
                name: "... should put a hexBinary value in lower case for a datatype given as a string",
                term: literal("AB", NS.xsd + "hexBinary"),
                form: '"ab"^^<http://www.w3.org/2001/XMLSchema#hexBinary>',
            },
            {
                name: "... should put a hexBinary value in lower case for a datatype given as a term",
                term: literal("AB", iri(NS.xsd + "hexBinary")),
                form: '"ab"^^<http://www.w3.org/2001/XMLSchema#hexBinary>',
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const form = Utils.lexicalFormLiteral(testCase.term, { namespaces: {} });

                expect(form).toBe(testCase.form);
            });
        });

        it("... should resolve a prefixed datatype", () => {
            const term = literal("1", { token: "uri", prefix: "xsd", suffix: "integer", value: null });

            const form = Utils.lexicalFormLiteral(term, { namespaces: { xsd: NS.xsd } });

            expect(form).toBe('"1"^^<http://www.w3.org/2001/XMLSchema#integer>');
        });
    });

    describe("#map()", () => {
        [
            { name: "... should give the results for the elements of an array", xs: ["a", "b"] },
            {
                name: "... should give the results for the elements of an array-like object",
                xs: { 0: "a", 1: "b", length: 2 },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const result = Utils.map(testCase.xs, (x) => x + x);

                expect(result).toEqual(["aa", "bb"]);
            });
        });
    });

    describe("#nextTick()", () => {
        it("... should run the function at once below the yield frequency", () => {
            const f = jasmine.createSpy("f");
            Utils.yieldFrequency(2);

            Utils.nextTick(f);

            expect(f).toHaveBeenCalledOnceWith();
        });

        it("... should defer the function at the yield frequency", async () => {
            const f = jasmine.createSpy("f");
            Utils.yieldFrequency(1);

            Utils.nextTick(f);

            expect(f).not.toHaveBeenCalled();

            await deferred();

            expect(f).toHaveBeenCalledOnceWith();
        });

        it("... should defer with the setImmediate of a window that has it", () => {
            const setImmediateSpy = jasmine.createSpy("setImmediate");
            const setTimeoutSpy = jasmine.createSpy("setTimeout");
            const utils = utilsIn({ setTimeout: setTimeoutSpy, window: { setImmediate: setImmediateSpy } });
            const f = jasmine.createSpy("f");
            utils.yieldFrequency(1);

            utils.nextTick(f);

            expect(setImmediateSpy).toHaveBeenCalledTimes(1);
            expect(setTimeoutSpy).not.toHaveBeenCalled();
            expect(f).not.toHaveBeenCalled();

            setImmediateSpy.calls.argsFor(0)[0]();

            expect(f).toHaveBeenCalledOnceWith();
        });

        // globals: those of the environment besides setTimeout
        describe("... should defer with setTimeout", () => {
            [
                { name: "for a window without setImmediate", globals: { window: {} } },
                { name: "for a worker", globals: {} },
                { name: "for a bundled process without nextTick", globals: { process: {} } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const setTimeoutSpy = jasmine.createSpy("setTimeout");
                    const utils = utilsIn({ ...testCase.globals, setTimeout: setTimeoutSpy });
                    const f = jasmine.createSpy("f");
                    utils.yieldFrequency(1);

                    utils.nextTick(f);

                    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
                    expect(f).not.toHaveBeenCalled();

                    setTimeoutSpy.calls.argsFor(0)[0]();

                    expect(f).toHaveBeenCalledOnceWith();
                });
            });
        });
    });

    describe("#normalizeUnicodeLiterals()", () => {
        [
            {
                name: "... should replace \\uXXXX escapes in any case with their characters",
                string: '"caf\\u00e9" "\\u00C9t\\u00e9"',
                normalized: '"café" "Été"',
            },
            {
                name: "... should replace escapes of quotes and backslashes",
                string: "a\\u0027b\\u0022c\\u005Cd",
                normalized: "a'b\"c\\d",
            },
            {
                name: "... should join the escapes of a surrogate pair into one character",
                string: "\\uD83D\\uDE00",
                normalized: "😀",
            },
            {
                name: "... should replace \\UXXXXXXXX escapes in any case with their characters",
                string: '"\\U0001F600" "\\U000000e9"',
                normalized: '"😀" "é"',
            },
            {
                name: "... should tell \\u and \\U escapes apart",
                string: "\\U0001F600\\u0041",
                normalized: "😀A",
            },
            {
                name: "... should not decode an escape that a decoded backslash starts",
                string: "\\u005cU00000031 \\U0000005cu0031",
                normalized: "\\U00000031 \\u0031",
            },
            {
                name: "... should leave incomplete escapes alone",
                string: "\\u12 \\uZZZZ \\U0001F60",
                normalized: "\\u12 \\uZZZZ \\U0001F60",
            },
            {
                name: "... should leave escapes of lone surrogates alone",
                string: "\\uD800 \\uDE00 \\uDE00\\uD83D \\U0000D800",
                normalized: "\\uD800 \\uDE00 \\uDE00\\uD83D \\U0000D800",
            },
            {
                name: "... should leave escapes above 10FFFF alone",
                string: "\\U00110000",
                normalized: "\\U00110000",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const normalized = Utils.normalizeUnicodeLiterals(testCase.string);

                expect(normalized).toBe(testCase.normalized);
            });
        });
    });

    describe("#once()", () => {
        it("... should run the callback only the first time", () => {
            const callback = jasmine.createSpy("callback").and.returnValue("result");
            const wrapped = Utils.once(callback);

            expect(wrapped.called).toBe(false);

            const first = wrapped(null, 1);

            expect(first).toBe("result");
            expect(wrapped.called).toBe(true);

            const second = wrapped(null, 2);

            expect(second).toBe(undefined);
            expect(callback).toHaveBeenCalledOnceWith(null, 1);
        });

        it("... should count a callback that throws as called", () => {
            const wrapped = Utils.once(() => {
                throw new Error("boom");
            });

            expect(wrapped).toThrowError("boom");
            expect(wrapped.called).toBe(true);
        });

        it("... should keep the this of the call", () => {
            const callback = jasmine.createSpy("callback");
            const object = { wrapped: Utils.once(callback) };

            object.wrapped();

            expect(callback.calls.first().object).toBe(object);
        });
    });

    describe("#originalLocation()", () => {
        // offset: the one in the normalized string
        [
            {
                name: "... should count the lines and columns from 1",
                string: "ab\ncd\nef",
                offset: 7,
                location: { offset: 7, line: 3, column: 2 },
            },
            {
                name: "... should add the length of the escapes before the offset",
                string: "a\\u0062\\u0063\nd",
                offset: 4,
                location: { offset: 14, line: 2, column: 1 },
            },
            {
                name: "... should not count an escape at the offset",
                string: "\\u0061\\u0062c",
                offset: 1,
                location: { offset: 6, line: 1, column: 7 },
            },
            {
                // the character of \U0001F600 is a surrogate pair: two code units
                name: "... should add the length of a \\U escape before the offset",
                string: "\\U0001F600ab",
                offset: 3,
                location: { offset: 11, line: 1, column: 12 },
            },
            {
                name: "... should add the length of the escapes of a surrogate pair before the offset",
                string: "\\uD83D\\uDE00a",
                offset: 2,
                location: { offset: 12, line: 1, column: 13 },
            },
            {
                name: "... should not add the length of an escape left in place",
                string: "\\uD800\\u0061b",
                offset: 7,
                location: { offset: 12, line: 1, column: 13 },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const location = Utils.originalLocation(testCase.string, testCase.offset);

                expect(location).toEqual(testCase.location);
            });
        });
    });

    describe("#parseISO8601()", () => {
        // utc: the same time as a JavaScript date writes it
        [
            {
                name: "... should read a date as its start in UTC",
                string: "2020-01-02",
                utc: "2020-01-02T00:00:00.000Z",
            },
            {
                name: "... should read a date in its time zone",
                string: "2020-01-02+02:00",
                utc: "2020-01-01T22:00:00.000Z",
            },
            {
                name: "... should read a dateTime without a time zone as UTC",
                string: "2020-01-02T10:00:00",
                utc: "2020-01-02T10:00:00.000Z",
            },
            {
                name: "... should read a dateTime in its time zone, with fractional seconds",
                string: "2020-01-02T10:00:00.5-01:30",
                utc: "2020-01-02T11:30:00.500Z",
            },
            {
                name: "... should read the largest offset of a time zone",
                string: "2020-01-02T10:00:00+14:00",
                utc: "2020-01-01T20:00:00.000Z",
            },
            {
                name: "... should read 24:00:00 as the start of the next day",
                string: "2020-01-02T24:00:00Z",
                utc: "2020-01-03T00:00:00.000Z",
            },
            { name: "... should read a leap day", string: "2020-02-29", utc: "2020-02-29T00:00:00.000Z" },
            { name: "... should read the year 0000", string: "0000-01-01", utc: "0000-01-01T00:00:00.000Z" },
            { name: "... should read a negative year", string: "-0044-03-15", utc: "-000044-03-15T00:00:00.000Z" },
            {
                name: "... should read a year of five digits",
                string: "12345-01-01",
                utc: "+012345-01-01T00:00:00.000Z",
            },
            {
                name: "... should read a year of six digits",
                string: "123456-01-01",
                utc: "+123456-01-01T00:00:00.000Z",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const time = Utils.parseISO8601(testCase.string);
                const utc = new Date(time).toISOString();

                expect(utc).toBe(testCase.utc);
            });
        });

        describe("... should give NaN", () => {
            [
                { name: "for a malformed string", string: "yesterday" },
                { name: "for month 13", string: "2020-13-01" },
                { name: "for an impossible day", string: "2021-02-29" },
                { name: "for hour 25", string: "2020-01-01T25:00:00Z" },
                { name: "for a time zone beyond 14 hours", string: "2020-01-01T10:00:00+14:01" },
                { name: "for a time zone with minute 60", string: "2020-01-01T10:00:00+01:60" },
                { name: "for a year of seven digits", string: "1234567-01-01" },
                { name: "for a date beyond the range of a JavaScript date", string: "275760-09-14" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const time = Utils.parseISO8601(testCase.string);

                    expect(time).toBeNaN();
                });
            });
        });
    });

    describe("#registerIndexedDB()", () => {
        // globals: the names under which the runtime has IndexedDB
        describe("... should set the IndexedDB of the runtime on the object", () => {
            [
                { name: "for the standard names", globals: { indexedDB: "db", IDBKeyRange: "range" } },
                { name: "for the webkit prefix", globals: { webkitIndexedDB: "db", webkitIDBKeyRange: "range" } },
                { name: "for the ms prefix", globals: { msIndexedDB: "db", msIDBKeyRange: "range" } },
                { name: "for the moz prefix", globals: { mozIndexedDB: "db", IDBKeyRange: "range" } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const utils = utilsIn(testCase.globals);
                    const backend = {};

                    utils.registerIndexedDB(backend);

                    expect(backend).toEqual({ indexedDB: "db", IDBKeyRange: "range" });
                });
            });
        });

        it("... should log a message and leave the object alone without IndexedDB", () => {
            const log = jasmine.createSpy("log");
            const utils = utilsIn({ console: { log: log } });
            const backend = {};

            utils.registerIndexedDB(backend);

            expect(backend).toEqual({});
            expect(log).toHaveBeenCalledOnceWith("The runtime does not support IndexedDB.");
        });
    });

    describe("#reject()", () => {
        it("... should give a new array without the matches", () => {
            const xs = [1, 2, 3, 4];

            const rest = Utils.reject(xs, isEven);

            expect(rest).toEqual([1, 3]);
            expect(xs).toEqual([1, 2, 3, 4]);
        });
    });

    describe("#remove()", () => {
        it("... should take the matches out of the array itself and return them", () => {
            const xs = [1, 2, 3, 4, 6];

            const removed = Utils.remove(xs, isEven);

            expect(removed).toEqual([2, 4, 6]);
            expect(xs).toEqual([1, 3]);
        });
    });

    describe("#resolveIri()", () => {
        // RFC 3986 section 5.4.1
        describe("... should resolve the normal examples of RFC 3986", () => {
            [
                { name: "for g:h", reference: "g:h", resolved: "g:h" },
                { name: "for g", reference: "g", resolved: "http://a/b/c/g" },
                { name: "for ./g", reference: "./g", resolved: "http://a/b/c/g" },
                { name: "for g/", reference: "g/", resolved: "http://a/b/c/g/" },
                { name: "for /g", reference: "/g", resolved: "http://a/g" },
                { name: "for //g", reference: "//g", resolved: "http://g" },
                { name: "for ?y", reference: "?y", resolved: "http://a/b/c/d;p?y" },
                { name: "for g?y", reference: "g?y", resolved: "http://a/b/c/g?y" },
                { name: "for #s", reference: "#s", resolved: "http://a/b/c/d;p?q#s" },
                { name: "for g#s", reference: "g#s", resolved: "http://a/b/c/g#s" },
                { name: "for g?y#s", reference: "g?y#s", resolved: "http://a/b/c/g?y#s" },
                { name: "for ;x", reference: ";x", resolved: "http://a/b/c/;x" },
                { name: "for g;x", reference: "g;x", resolved: "http://a/b/c/g;x" },
                { name: "for g;x?y#s", reference: "g;x?y#s", resolved: "http://a/b/c/g;x?y#s" },
                { name: "for an empty reference", reference: "", resolved: "http://a/b/c/d;p?q" },
                { name: "for .", reference: ".", resolved: "http://a/b/c/" },
                { name: "for ./", reference: "./", resolved: "http://a/b/c/" },
                { name: "for ..", reference: "..", resolved: "http://a/b/" },
                { name: "for ../", reference: "../", resolved: "http://a/b/" },
                { name: "for ../g", reference: "../g", resolved: "http://a/b/g" },
                { name: "for ../..", reference: "../..", resolved: "http://a/" },
                { name: "for ../../", reference: "../../", resolved: "http://a/" },
                { name: "for ../../g", reference: "../../g", resolved: "http://a/g" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const resolved = Utils.resolveIri("http://a/b/c/d;p?q", testCase.reference);

                    expect(resolved).toBe(testCase.resolved);
                });
            });
        });

        // RFC 3986 section 5.4.2
        describe("... should resolve the abnormal examples of RFC 3986", () => {
            [
                { name: "for ../../../g", reference: "../../../g", resolved: "http://a/g" },
                { name: "for ../../../../g", reference: "../../../../g", resolved: "http://a/g" },
                { name: "for /./g", reference: "/./g", resolved: "http://a/g" },
                { name: "for /../g", reference: "/../g", resolved: "http://a/g" },
                { name: "for g.", reference: "g.", resolved: "http://a/b/c/g." },
                { name: "for .g", reference: ".g", resolved: "http://a/b/c/.g" },
                { name: "for g..", reference: "g..", resolved: "http://a/b/c/g.." },
                { name: "for ..g", reference: "..g", resolved: "http://a/b/c/..g" },
                { name: "for ./../g", reference: "./../g", resolved: "http://a/b/g" },
                { name: "for ./g/.", reference: "./g/.", resolved: "http://a/b/c/g/" },
                { name: "for g/./h", reference: "g/./h", resolved: "http://a/b/c/g/h" },
                { name: "for g/../h", reference: "g/../h", resolved: "http://a/b/c/h" },
                { name: "for g;x=1/./y", reference: "g;x=1/./y", resolved: "http://a/b/c/g;x=1/y" },
                { name: "for g;x=1/../y", reference: "g;x=1/../y", resolved: "http://a/b/c/y" },
                { name: "for g?y/./x", reference: "g?y/./x", resolved: "http://a/b/c/g?y/./x" },
                { name: "for g?y/../x", reference: "g?y/../x", resolved: "http://a/b/c/g?y/../x" },
                { name: "for g#s/./x", reference: "g#s/./x", resolved: "http://a/b/c/g#s/./x" },
                { name: "for g#s/../x", reference: "g#s/../x", resolved: "http://a/b/c/g#s/../x" },
                { name: "for http:g", reference: "http:g", resolved: "http:g" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const resolved = Utils.resolveIri("http://a/b/c/d;p?q", testCase.reference);

                    expect(resolved).toBe(testCase.resolved);
                });
            });
        });

        [
            // an empty part differs from an absent one
            {
                name: "... should keep an empty query",
                base: "http://example/b?q",
                reference: "?",
                resolved: "http://example/b?",
            },
            {
                name: "... should keep an empty query after a path",
                base: "http://example/b?q",
                reference: "g?",
                resolved: "http://example/g?",
            },
            {
                name: "... should keep an empty fragment",
                base: "http://example/b?q",
                reference: "#",
                resolved: "http://example/b?q#",
            },
            {
                name: "... should keep an empty authority",
                base: "http://example/b?q",
                reference: "//",
                resolved: "http://",
            },
            {
                name: "... should keep an empty authority of the base",
                base: "file:///x/y",
                reference: "z",
                resolved: "file:///x/z",
            },
            {
                name: "... should neither encode characters nor change the case (unlike WHATWG URL)",
                base: "http://Example/dir/",
                reference: "ä b",
                resolved: "http://Example/dir/ä b",
            },
            {
                name: "... should keep an IRI with a scheme as written",
                base: "http://example/",
                reference: "HTTP://Example/../x",
                resolved: "HTTP://Example/../x",
            },
            {
                name: "... should keep an IRI with a colon in its first segment but no valid scheme",
                base: "http://example/dir/q",
                reference: "a_b:c",
                resolved: "a_b:c",
            },
            {
                name: "... should resolve a reference with a colon after its first segment",
                base: "http://example/dir/q",
                reference: "a/b:c",
                resolved: "http://example/dir/a/b:c",
            },
            {
                name: "... should remove the dot segments of a reference with an authority",
                base: "http://example/dir/q",
                reference: "//other/a/../b",
                resolved: "http://other/b",
            },
            {
                name: "... should put a slash between a base without a path and the reference",
                base: "http://example",
                reference: "x",
                resolved: "http://example/x",
            },
            {
                name: "... should drop the fragment of the base",
                base: "http://example/a#f",
                reference: "",
                resolved: "http://example/a",
            },
            {
                name: "... should resolve against a base without an authority",
                base: "urn:x",
                reference: "y",
                resolved: "urn:y",
            },
            {
                name: "... should resolve against a base of only a scheme",
                base: "urn:",
                reference: "y",
                resolved: "urn:y",
            },
            {
                name: "... should remove a first segment before ..",
                base: "urn:x",
                reference: "ab/../y",
                resolved: "urn:/y",
            },
            {
                name: "... should drop ./ at the start of a path",
                base: "urn:x",
                reference: "./y",
                resolved: "urn:y",
            },
            {
                name: "... should drop ../ at the start of a path",
                base: "urn:x",
                reference: "../y",
                resolved: "urn:y",
            },
            { name: "... should drop a path of one dot", base: "urn:x", reference: ".", resolved: "urn:" },
            { name: "... should drop a path of two dots", base: "urn:x", reference: "..", resolved: "urn:" },
            { name: "... should keep the reference without a base", base: null, reference: "./x", resolved: "./x" },
            { name: "... should keep the reference for an empty base", base: "", reference: "./x", resolved: "./x" },
            {
                name: "... should prepend a base without a scheme",
                base: "rel/",
                reference: "./x",
                resolved: "rel/./x",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const resolved = Utils.resolveIri(testCase.base, testCase.reference);

                expect(resolved).toBe(testCase.resolved);
            });
        });
    });

    describe("#resultTerm()", () => {
        // term: with null or undefined fields, as the parser and computed terms have them
        describe("... should copy a term without its null and undefined fields", () => {
            [
                {
                    name: "for a plain literal",
                    term: { token: "literal", value: "x", lang: null, type: null },
                    result: literal("x"),
                },
                {
                    name: "for a literal with a language",
                    term: { token: "literal", value: "x", lang: "de", type: null },
                    result: literal("x", null, "de"),
                },
                {
                    name: "for a literal with a datatype",
                    term: { token: "literal", value: "1", lang: null, type: NS.xsd + "integer" },
                    result: literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a literal with an undefined language",
                    term: { token: "literal", value: "x", lang: undefined },
                    result: literal("x"),
                },
                {
                    name: "for a literal with a null value, which stays",
                    term: { token: "literal", value: null, lang: null, type: NS.xsd + "integer" },
                    result: literal(null, NS.xsd + "integer"),
                },
                {
                    name: "for an IRI",
                    term: { token: "uri", value: NS.ex + "a", prefix: null, suffix: null },
                    result: iri(NS.ex + "a"),
                },
                {
                    name: "for a blank node",
                    term: { token: "blank", value: "_:b1", label: null },
                    result: blank("_:b1"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const before = { ...testCase.term };

                    const result = Utils.resultTerm(testCase.term);

                    expect(result).toEqual(testCase.result);
                    expect(testCase.term).toEqual(before);
                });
            });
        });

        describe("... should return the same value", () => {
            [
                { name: "for a plain literal", term: literal("x") },
                { name: "for the error literal with its null value", term: errorTerm() },
                { name: "for an IRI", term: iri(NS.ex + "a") },
                { name: "for a blank node", term: blank("_:b1") },
                { name: "for another token with a null field", term: { token: "var", value: "a", lang: null } },
                { name: "for null", term: null },
                { name: "for undefined", term: undefined },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = Utils.resultTerm(testCase.term);

                    expect(result).toBe(testCase.term);
                });
            });
        });
    });

    describe("#seq()", () => {
        it("... should pass the results of each function to the next and the last ones to the callback", () => {
            const add = jasmine.createSpy("add").and.callFake((a, b, k) => k(null, a + b, "c"));
            const join = jasmine.createSpy("join").and.callFake((sum, text, k) => k(null, sum + text, "d"));
            const callback = jasmine.createSpy("callback");

            Utils.seq(add, join)(1, 2, callback);

            expect(add).toHaveBeenCalledOnceWith(1, 2, jasmine.any(Function));
            expect(join).toHaveBeenCalledOnceWith(3, "c", jasmine.any(Function));
            expect(callback).toHaveBeenCalledOnceWith(undefined, "3c", "d");
        });

        it("... should keep the this of the call in the functions and the callback", () => {
            const f = jasmine.createSpy("f").and.callFake((k) => k());
            const callback = jasmine.createSpy("callback");
            const object = { run: Utils.seq(f) };

            object.run(callback);

            expect(f.calls.first().object).toBe(object);
            expect(callback.calls.first().object).toBe(object);
        });

        it("... should pass on the error of a function and skip the ones after it", () => {
            const error = new Error("boom");
            const next = jasmine.createSpy("next");
            const callback = jasmine.createSpy("callback");

            Utils.seq((k) => k(error), next)(callback);

            expect(next).not.toHaveBeenCalled();
            expect(callback).toHaveBeenCalledOnceWith(error);
        });

        it("... should pass the arguments to the callback without any function", () => {
            const callback = jasmine.createSpy("callback");

            Utils.seq()(1, 2, callback);

            expect(callback).toHaveBeenCalledOnceWith(undefined, 1, 2);
        });
    });

    describe("#splitISO8601()", () => {
        [
            {
                name: "... should split a date",
                string: "2020-01-02",
                parts: { date: "2020-01-02", sign: "", year: "2020", time: null, zone: null },
            },
            {
                name: "... should split a date with a time zone",
                string: "2020-01-02Z",
                parts: { date: "2020-01-02", sign: "", year: "2020", time: null, zone: "Z" },
            },
            {
                name: "... should split a dateTime",
                string: "2020-01-02T10:00:00",
                parts: { date: "2020-01-02", sign: "", year: "2020", time: "T10:00:00", zone: null },
            },
            {
                name: "... should split a dateTime with fractional seconds and a time zone",
                string: "2020-01-02T10:00:00.5+02:00",
                parts: { date: "2020-01-02", sign: "", year: "2020", time: "T10:00:00.5", zone: "+02:00" },
            },
            {
                name: "... should split the sign from a negative year",
                string: "-0044-03-15",
                parts: { date: "-0044-03-15", sign: "-", year: "0044", time: null, zone: null },
            },
            {
                name: "... should split a year of five digits",
                string: "12345-01-02",
                parts: { date: "12345-01-02", sign: "", year: "12345", time: null, zone: null },
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const parts = Utils.splitISO8601(testCase.string);

                expect(parts).toEqual(testCase.parts);
            });
        });

        describe("... should give null", () => {
            [
                { name: "for a leading zero before four digits", string: "02020-01-02" },
                { name: "for a year of three digits", string: "202-01-02" },
                { name: "for a month of one digit", string: "2020-1-02" },
                { name: "for a time without seconds", string: "2020-01-02T10:00" },
                { name: "for text before the date", string: "on 2020-01-02" },
                { name: "for text after the date", string: "2020-01-02 or so" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const parts = Utils.splitISO8601(testCase.string);

                    expect(parts).toBe(null);
                });
            });
        });
    });

    describe("#toError()", () => {
        it("... should return an Error as it is", () => {
            const error = new TypeError("boom");

            const result = Utils.toError(error);

            expect(result).toBe(error);
        });

        it("... should wrap another value in an Error", () => {
            const result = Utils.toError("boom");

            expect(result).toEqual(new Error("boom"));
        });
    });

    describe("#toPromise()", () => {
        it("... should resolve with the result of the callback", async () => {
            const result = await Utils.toPromise((cb) => {
                setTimeout(() => {
                    cb(null, 42);
                }, 0);
            });

            expect(result).toBe(42);
        });

        it("... should pass on the error of the callback", async () => {
            const error = new Error("boom");

            const err = await rejection(Utils.toPromise((cb) => cb(error)));

            expect(err).toBe(error);
        });

        it("... should pass on another error value of the callback as an Error", async () => {
            const err = await rejection(Utils.toPromise((cb) => cb("not an Error")));

            expect(err).toEqual(new Error("not an Error"));
        });

        it("... should pass on the error of a synchronous throw as an Error", async () => {
            const err = await rejection(
                Utils.toPromise(() => {
                    // eslint-disable-next-line no-throw-literal -- the non-Error throw is what this spec checks
                    throw "not an Error";
                }),
            );

            expect(err).toEqual(new Error("not an Error"));
        });

        it("... should throw what is thrown after the callback ran instead of swallowing it", () => {
            const call = () =>
                Utils.toPromise((cb) => {
                    cb(null, 1);
                    throw new Error("after callback");
                });

            expect(call).toThrowError("after callback");
        });

        it("... should ignore later calls of the callback", async () => {
            const result = await Utils.toPromise((cb) => {
                cb(null, 1);
                cb(new Error("late"));
            });

            expect(result).toBe(1);
        });
    });

    describe("#values()", () => {
        it("... should give the values of the own and inherited properties", () => {
            const xs = Object.create({ inherited: 1 });
            xs.own = "c";

            const values = Utils.values(xs);

            expect(values).toEqual(["c", 1]);
        });
    });

    describe("#whilst()", () => {
        it("... should run the iterator as long as the test holds", () => {
            const test = jasmine.createSpy("test").and.returnValues(true, true, false);
            const iterator = jasmine.createSpy("iterator").and.callFake((k) => k());
            const callback = jasmine.createSpy("callback");

            Utils.whilst(test, iterator, callback);

            expect(iterator).toHaveBeenCalledTimes(2);
            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should call back at once if the test does not hold", () => {
            const iterator = jasmine.createSpy("iterator");
            const callback = jasmine.createSpy("callback");

            Utils.whilst(() => false, iterator, callback);

            expect(iterator).not.toHaveBeenCalled();
            expect(callback).toHaveBeenCalledOnceWith();
        });

        it("... should pass on the error of the iterator and stop", () => {
            const error = new Error("boom");
            const test = jasmine.createSpy("test").and.returnValues(true, false);
            const iterator = jasmine.createSpy("iterator").and.callFake((k) => k(error));
            const callback = jasmine.createSpy("callback");

            Utils.whilst(test, iterator, callback);

            expect(test).toHaveBeenCalledTimes(1);
            expect(callback).toHaveBeenCalledOnceWith(error);
        });

        it("... should go through nextTick between the rounds", async () => {
            const test = jasmine.createSpy("test").and.returnValues(true, false);
            const callback = jasmine.createSpy("callback");
            Utils.yieldFrequency(1);

            Utils.whilst(test, (k) => k(), callback);

            expect(test).toHaveBeenCalledTimes(1);
            expect(callback).not.toHaveBeenCalled();

            await deferred();

            expect(test).toHaveBeenCalledTimes(2);
            expect(callback).toHaveBeenCalledOnceWith();
        });
    });

    describe("#yieldFrequency()", () => {
        it("... should set at which call nextTick defers, again and again", () => {
            const f = jasmine.createSpy("f");

            Utils.yieldFrequency(3);
            [1, 2, 3, 4, 5, 6, 7].forEach((call) => {
                Utils.nextTick(() => f(call));
            });
            const atOnce = f.calls.allArgs().flat();

            expect(atOnce).toEqual([1, 2, 4, 5, 7]);
        });
    });
});
