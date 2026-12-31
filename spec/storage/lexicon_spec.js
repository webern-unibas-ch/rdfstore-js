const LexiconModule = require("../../src/storage/lexicon");
const Terms = require("../../src/terms");

const { createEngine } = require("../helpers/engine_helper");
const {
    blankOids,
    lexiconTermCount,
    registerBlank,
    registeredGraphs,
    registerUri,
    resolveUri,
    retrieve,
} = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { blank, iri, literal, NS, quad } = require("../helpers/term_helper");
const { synchronously } = require("../helpers/utils_helper");

const Lexicon = LexiconModule.Lexicon;

const DEFAULT_GRAPH = "https://github.com/antoniogarrote/rdfstore-js#default_graph";
const DEFAULT_GRAPH_TERM = iri(DEFAULT_GRAPH);

// an OID that no term of the specs has
const UNKNOWN_OID = 9999;

const createLexicon = async () => (await createEngine()).lexicon;

// the quad GRAPH :g { :s :p "o" }; registerQuad adds a reference to each of its terms and its graph, and resolves with
// their OIDs, the key of the quad
const QUAD = quad(iri(NS.ex + "s"), iri(NS.ex + "p"), literal("o"), iri(NS.ex + "g"));
const registerQuad = async (lexicon) => {
    const key = {
        subject: await registerUri(lexicon, NS.ex + "s"),
        predicate: await registerUri(lexicon, NS.ex + "p"),
        object: await registerLiteralPromise(lexicon, literal("o")),
        graph: await registerUri(lexicon, NS.ex + "g"),
    };
    await registerGraphPromise(lexicon, key.graph, NS.ex + "g");
    return key;
};

// the callback methods as promises
const clearPromise = (lexicon) =>
    new Promise((resolve) => {
        lexicon.clear(resolve);
    });
const registeredGraphsPromise = (lexicon, returnUris) =>
    new Promise((resolve) => {
        lexicon.registeredGraphs(returnUris, resolve);
    });
const registeredGraphTermsPromise = (lexicon) =>
    new Promise((resolve) => {
        lexicon.registeredGraphTerms(resolve);
    });
const registerGraphPromise = (lexicon, oid, uri) =>
    new Promise((resolve) => {
        lexicon.registerGraph(oid, uri, resolve);
    });
// the literal methods take the lexicon key of a literal term, as the query engine gives it
const registerLiteralPromise = (lexicon, term) =>
    new Promise((resolve) => {
        lexicon.registerLiteral(Terms.canonicalLiteralKey(term), resolve);
    });
const releasePromise = (lexicon, released, key) =>
    new Promise((resolve) => {
        lexicon.release(released, key, resolve);
    });
const resolveLiteralPromise = (lexicon, term) =>
    new Promise((resolve) => {
        lexicon.resolveLiteral(Terms.canonicalLiteralKey(term), resolve);
    });
const unregisterPromise = (lexicon, unregistered, key) =>
    new Promise((resolve) => {
        lexicon.unregister(unregistered, key, resolve);
    });
const unregisterBlankPromise = (lexicon, oid) =>
    new Promise((resolve) => {
        lexicon.unregisterBlank(oid, resolve);
    });
const releaseTermPromise = (lexicon, ...args) =>
    new Promise((resolve) => {
        lexicon._releaseTerm(...args, resolve);
    });
const unregisterTermPromise = (lexicon, kind, oid) =>
    new Promise((resolve) => {
        lexicon._unregisterTerm(kind, oid, resolve);
    });

describe("Lexicon", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(LexiconModule);

        expect(names).toEqual({
            exported: ["Lexicon"],
            Lexicon: {
                statics: [],
                methods: [
                    "clear",
                    "parseUri",
                    "registerBlank",
                    "registeredGraphs",
                    "registeredGraphTerms",
                    "registerGraph",
                    "registerLiteral",
                    "registerUri",
                    "release",
                    "resolveLiteral",
                    "resolveUri",
                    "retrieve",
                    "unregister",
                    "unregisterBlank",
                    "_releaseTerm",
                    "_unregisterTerm",
                ],
            },
        });
    });

    describe("#constructor()", () => {
        it("... should pass the new lexicon to the callback", () => {
            const callback = jasmine.createSpy("callback");

            const lexicon = synchronously(() => new Lexicon(callback));

            expect(callback).toHaveBeenCalledOnceWith(lexicon);
        });

        it("... should set the term of the default graph", async () => {
            const lexicon = await createLexicon();

            expect(lexicon.defaultGraphUriTerm).toEqual(DEFAULT_GRAPH_TERM);
        });

        it("... should create an empty lexicon without a callback", async () => {
            const lexicon = synchronously(() => new Lexicon());

            const count = await lexiconTermCount(lexicon);
            const graphs = await registeredGraphs(lexicon);
            const blanks = await blankOids(lexicon);

            expect(count).toBe(0);
            expect(graphs).toEqual([]);
            expect(blanks).toEqual([]);
        });
    });

    describe("#clear()", () => {
        it("... should remove every term and graph", async () => {
            const lexicon = await createLexicon();
            await registerQuad(lexicon);
            await registerBlank(lexicon);

            await clearPromise(lexicon);

            const count = await lexiconTermCount(lexicon);
            const graphs = await registeredGraphs(lexicon);
            const blanks = await blankOids(lexicon);

            expect(count).toBe(0);
            expect(graphs).toEqual([]);
            expect(blanks).toEqual([]);
        });

        it("... should restart the OIDs", async () => {
            const lexicon = await createLexicon();
            const oidBefore = await registerUri(lexicon, NS.ex + "a");

            await clearPromise(lexicon);

            const oid = await registerUri(lexicon, NS.ex + "b");

            expect(oid).toBe(oidBefore);
        });

        it("... should keep the default graph", async () => {
            const lexicon = await createLexicon();

            await clearPromise(lexicon);

            const oid = await resolveUri(lexicon, DEFAULT_GRAPH);

            expect(oid).toBe(0);
            expect(lexicon.defaultGraphUriTerm).toEqual(DEFAULT_GRAPH_TERM);
        });

        it("... should clear without a callback", async () => {
            const lexicon = await createLexicon();
            await registerUri(lexicon, NS.ex + "a");

            synchronously(() => lexicon.clear());

            const count = await lexiconTermCount(lexicon);

            expect(count).toBe(0);
        });
    });

    describe("#parseUri()", () => {
        it("... should give the term of the IRI", async () => {
            const lexicon = await createLexicon();

            const term = lexicon.parseUri(NS.ex + "a");

            expect(term).toEqual(iri(NS.ex + "a"));
        });
    });

    describe("#registerBlank()", () => {
        it("... should give every blank node an OID of its own", async () => {
            const lexicon = await createLexicon();

            const first = await registerBlank(lexicon);
            const second = await registerBlank(lexicon);

            const blanks = await blankOids(lexicon);

            expect(second).not.toBe(first);
            expect(blanks).toEqual([String(first), String(second)]);
        });
    });

    describe("#registeredGraphs()", () => {
        // returnUris: the argument; graphs: the result for the graph :g with its OID
        describe("... should give the named graphs", () => {
            [
                { name: "for returnUris true, as IRIs", returnUris: true, graphs: () => [NS.ex + "g"] },
                { name: "for returnUris false, as OIDs", returnUris: false, graphs: (oid) => [oid] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const lexicon = await createLexicon();
                    const oid = await registerUri(lexicon, NS.ex + "g");
                    await registerGraphPromise(lexicon, oid, NS.ex + "g");

                    const graphs = await registeredGraphsPromise(lexicon, testCase.returnUris);

                    expect(graphs).toEqual(testCase.graphs(oid));
                });
            });
        });
    });

    describe("#registeredGraphTerms()", () => {
        it("... should give the named graphs as IRI terms with their OIDs", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "g");
            await registerGraphPromise(lexicon, oid, NS.ex + "g");

            const graphs = await registeredGraphTermsPromise(lexicon);

            expect(graphs).toEqual([{ ...iri(NS.ex + "g"), oid: oid }]);
        });

        it("... should give no graphs for a lexicon without named graphs", async () => {
            const lexicon = await createLexicon();

            const graphs = await registeredGraphTermsPromise(lexicon);

            expect(graphs).toEqual([]);
        });
    });

    describe("#registerGraph()", () => {
        it("... should list a graph registered twice once", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "g");
            await registerGraphPromise(lexicon, oid, NS.ex + "g");

            await registerGraphPromise(lexicon, oid, NS.ex + "g");

            const graphs = await registeredGraphs(lexicon);

            expect(graphs).toEqual([NS.ex + "g"]);
        });

        it("... should not list the default graph", async () => {
            const lexicon = await createLexicon();

            await registerGraphPromise(lexicon, 0, DEFAULT_GRAPH);

            const graphs = await registeredGraphs(lexicon);

            expect(graphs).toEqual([]);
        });
    });

    describe("#registerLiteral()", () => {
        it("... should store a new literal under a new OID", async () => {
            const lexicon = await createLexicon();
            const other = await registerLiteralPromise(lexicon, literal("a"));

            const oid = await registerLiteralPromise(lexicon, literal("a", null, "en"));

            const term = await retrieve(lexicon, oid);

            expect(oid).not.toBe(other);
            expect(term).toEqual(literal("a", null, "en"));
        });

        it("... should give a stored literal its OID", async () => {
            const lexicon = await createLexicon();
            const stored = await registerLiteralPromise(lexicon, literal("a"));

            const oid = await registerLiteralPromise(lexicon, literal("a"));

            const count = await lexiconTermCount(lexicon);

            expect(oid).toBe(stored);
            expect(count).toBe(2);
        });

        // stored: the literal registered first; registered: the literal registered then
        describe("... should store different literals under different OIDs", () => {
            [
                {
                    name: "for a quote in the language tag and the value",
                    stored: literal("x", null, 'en y"'),
                    registered: literal('x"@en y'),
                },
                {
                    name: "for a quote in the datatype and the value",
                    stored: literal("v", 'http://example/a"^^<http://example/b'),
                    registered: literal('v"^^<http://example/a', NS.ex + "b"),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const lexicon = await createLexicon();
                    const stored = await registerLiteralPromise(lexicon, testCase.stored);

                    const oid = await registerLiteralPromise(lexicon, testCase.registered);

                    expect(oid).not.toBe(stored);
                });
            });
        });

        it("... should give a simple literal and its xsd:string form one OID", async () => {
            const lexicon = await createLexicon();
            const stored = await registerLiteralPromise(lexicon, literal("a"));

            const oid = await registerLiteralPromise(lexicon, literal("a", NS.xsd + "string"));

            expect(oid).toBe(stored);
        });
    });

    describe("#registerUri()", () => {
        it("... should store a new IRI under a new OID", async () => {
            const lexicon = await createLexicon();
            const other = await registerUri(lexicon, NS.ex + "a");

            const oid = await registerUri(lexicon, NS.ex + "b");

            const term = await retrieve(lexicon, oid);

            expect(oid).not.toBe(other);
            expect(term).toEqual(iri(NS.ex + "b"));
        });

        it("... should give a stored IRI its OID", async () => {
            const lexicon = await createLexicon();
            const stored = await registerUri(lexicon, NS.ex + "a");

            const oid = await registerUri(lexicon, NS.ex + "a");

            const count = await lexiconTermCount(lexicon);

            expect(oid).toBe(stored);
            expect(count).toBe(2);
        });

        it("... should give the default graph the OID 0 without storing it", async () => {
            const lexicon = await createLexicon();

            const oid = await registerUri(lexicon, DEFAULT_GRAPH);

            const count = await lexiconTermCount(lexicon);

            expect(oid).toBe(0);
            expect(count).toBe(0);
        });
    });

    describe("#release()", () => {
        it("... should drop one reference to each term of the quad", async () => {
            const lexicon = await createLexicon();
            const key = await registerQuad(lexicon);
            await registerQuad(lexicon);

            await releasePromise(lexicon, QUAD, key);

            const countAfterFirst = await lexiconTermCount(lexicon);

            expect(countAfterFirst).toBe(8);

            await releasePromise(lexicon, QUAD, key);

            const countAfterSecond = await lexiconTermCount(lexicon);

            expect(countAfterSecond).toBe(0);
        });
    });

    describe("#resolveLiteral()", () => {
        it("... should give the OID of a stored literal", async () => {
            const lexicon = await createLexicon();
            const stored = await registerLiteralPromise(lexicon, literal("a"));

            const oid = await resolveLiteralPromise(lexicon, literal("a"));

            expect(oid).toBe(stored);
        });

        it("... should give -1 for a literal the lexicon doesn't hold", async () => {
            const lexicon = await createLexicon();
            await registerLiteralPromise(lexicon, literal("a"));

            const oid = await resolveLiteralPromise(lexicon, literal("a", null, "en"));

            expect(oid).toBe(-1);
        });
    });

    describe("#resolveUri()", () => {
        it("... should give the OID of a stored IRI", async () => {
            const lexicon = await createLexicon();
            const stored = await registerUri(lexicon, NS.ex + "a");

            const oid = await resolveUri(lexicon, NS.ex + "a");

            expect(oid).toBe(stored);
        });

        it("... should give -1 for an IRI the lexicon doesn't hold", async () => {
            const lexicon = await createLexicon();

            const oid = await resolveUri(lexicon, NS.ex + "a");

            expect(oid).toBe(-1);
        });

        it("... should give 0 for the default graph", async () => {
            const lexicon = await createLexicon();

            const oid = await resolveUri(lexicon, DEFAULT_GRAPH);

            expect(oid).toBe(0);
        });
    });

    describe("#retrieve()", () => {
        // register: stores the term and resolves with its OID; term: the term of that OID
        describe("... should give the term of an OID", () => {
            [
                {
                    name: "for an IRI",
                    register: (lexicon) => registerUri(lexicon, NS.ex + "a"),
                    term: () => iri(NS.ex + "a"),
                },
                {
                    name: "for a literal",
                    register: (lexicon) => registerLiteralPromise(lexicon, literal("1", NS.xsd + "integer")),
                    term: () => literal("1", NS.xsd + "integer"),
                },
                {
                    name: "for a literal with a quote in its language tag",
                    register: (lexicon) => registerLiteralPromise(lexicon, literal("x", null, 'en y"')),
                    term: () => literal("x", null, 'en y"'),
                },
                {
                    name: "for a literal with a quote in its datatype",
                    register: (lexicon) =>
                        registerLiteralPromise(lexicon, literal("v", 'http://example/a"^^<http://example/b')),
                    term: () => literal("v", 'http://example/a"^^<http://example/b'),
                },
                {
                    name: "for an xsd:string literal, as a simple literal",
                    register: (lexicon) => registerLiteralPromise(lexicon, literal("a", NS.xsd + "string")),
                    term: () => literal("a"),
                },
                {
                    name: "for a blank node",
                    register: (lexicon) => registerBlank(lexicon),
                    term: (oid) => blank("_:" + oid),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const lexicon = await createLexicon();
                    const oid = await testCase.register(lexicon);

                    const term = await retrieve(lexicon, oid);

                    expect(term).toEqual(testCase.term(oid));
                });
            });
        });

        it("... should mark the term of the default graph", async () => {
            const lexicon = await createLexicon();

            const term = await retrieve(lexicon, 0);

            expect(term).toEqual({ ...DEFAULT_GRAPH_TERM, defaultGraph: true });
        });

        it("... should give null for an OID the lexicon doesn't hold", async () => {
            const lexicon = await createLexicon();

            const term = await retrieve(lexicon, UNKNOWN_OID);

            expect(term).toBe(null);
        });
    });

    describe("#unregister()", () => {
        it("... should remove the terms and the graph of a quad nothing else uses, and call back with true", async () => {
            const lexicon = await createLexicon();
            const key = await registerQuad(lexicon);

            const result = await unregisterPromise(lexicon, QUAD, key);

            const count = await lexiconTermCount(lexicon);
            const graphs = await registeredGraphs(lexicon);

            expect(result).toBe(true);
            expect(count).toBe(0);
            expect(graphs).toEqual([]);
        });

        it("... should leave a blank node, which other quads may use", async () => {
            const lexicon = await createLexicon();
            const key = await registerQuad(lexicon);
            key.subject = await registerBlank(lexicon);
            const withBlank = quad(blank("_:b"), QUAD.predicate, QUAD.object, QUAD.graph);

            await unregisterPromise(lexicon, withBlank, key);

            const term = await retrieve(lexicon, key.subject);

            expect(term).toEqual(blank("_:" + key.subject));
        });

        it("... should skip a component without a term", async () => {
            const lexicon = await createLexicon();
            const key = await registerQuad(lexicon);
            const withoutGraph = quad(QUAD.subject, QUAD.predicate, QUAD.object);

            await unregisterPromise(lexicon, withoutGraph, key);

            const count = await lexiconTermCount(lexicon);
            const graphs = await registeredGraphs(lexicon);

            // the graph IRI in both directions
            expect(count).toBe(2);
            expect(graphs).toEqual([NS.ex + "g"]);
        });
    });

    describe("#unregisterBlank()", () => {
        it("... should remove only the blank node of the OID", async () => {
            const lexicon = await createLexicon();
            const removed = await registerBlank(lexicon);
            const kept = await registerBlank(lexicon);

            await unregisterBlankPromise(lexicon, removed);

            const blanks = await blankOids(lexicon);

            expect(blanks).toEqual([String(kept)]);
        });
    });

    describe("#_releaseTerm()", () => {
        it("... should drop one reference, and remove the term with its last one", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "a");
            await registerUri(lexicon, NS.ex + "a");

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, null);

            const countWithReference = await lexiconTermCount(lexicon);

            expect(countWithReference).toBe(2);

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, null);

            const count = await lexiconTermCount(lexicon);

            expect(count).toBe(0);
        });

        it("... should run removeMore once the term is removed", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "a");
            const countsAtCall = [];
            const removeMore = jasmine.createSpy("removeMore").and.callFake(async (callback) => {
                countsAtCall.push(await lexiconTermCount(lexicon));
                callback();
            });

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, removeMore);

            expect(countsAtCall).toEqual([0]);
        });

        it("... should not run removeMore for a term that is still used", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "a");
            await registerUri(lexicon, NS.ex + "a");
            const removeMore = jasmine.createSpy("removeMore").and.callFake((callback) => callback());

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, removeMore);

            expect(removeMore).not.toHaveBeenCalled();
        });

        it("... should change nothing for an OID the lexicon doesn't hold", async () => {
            const lexicon = await createLexicon();
            await registerUri(lexicon, NS.ex + "a");

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + UNKNOWN_OID, UNKNOWN_OID, null);

            const count = await lexiconTermCount(lexicon);

            expect(count).toBe(2);
        });

        // the lexicon keeps both directions in step, so the specs change the tree of the values by hand
        it("... should change nothing for an OID whose value is not stored", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "a");
            await new Promise((resolve) => {
                lexicon.uris.delete(NS.ex + "a", resolve);
            });

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, null);

            const term = await retrieve(lexicon, oid);

            expect(term).toEqual(iri(NS.ex + "a"));
        });

        it("... should change nothing for an OID whose value is stored under another OID", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "a");
            await new Promise((resolve) => {
                lexicon.uris.insert(NS.ex + "a", [UNKNOWN_OID, 0], resolve);
            });

            await releaseTermPromise(lexicon, lexicon.uris, lexicon.oidUris, "u" + oid, oid, null);

            const count = await lexiconTermCount(lexicon);

            expect(count).toBe(2);
        });
    });

    describe("#_unregisterTerm()", () => {
        // register: stores the term, or counts one more reference to it, and resolves with its OID
        describe("... should remove a term with its last reference", () => {
            [
                { name: "for an IRI", kind: "uri", register: (lexicon) => registerUri(lexicon, NS.ex + "a") },
                {
                    name: "for a literal",
                    kind: "literal",
                    register: (lexicon) => registerLiteralPromise(lexicon, literal("a")),
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const lexicon = await createLexicon();
                    // three references, so that the count goes down by one twice before the last one
                    const oid = await testCase.register(lexicon);
                    await testCase.register(lexicon);
                    await testCase.register(lexicon);

                    await unregisterTermPromise(lexicon, testCase.kind, oid);
                    await unregisterTermPromise(lexicon, testCase.kind, oid);

                    const countWithReference = await lexiconTermCount(lexicon);

                    expect(countWithReference).toBe(2);

                    await unregisterTermPromise(lexicon, testCase.kind, oid);

                    const count = await lexiconTermCount(lexicon);

                    expect(count).toBe(0);
                });
            });
        });

        it("... should remove a blank node", async () => {
            const lexicon = await createLexicon();
            const oid = await registerBlank(lexicon);

            await unregisterTermPromise(lexicon, "blank", oid);

            const term = await retrieve(lexicon, oid);

            expect(term).toBe(null);
        });

        it("... should keep a graph listed until its IRI loses its last reference", async () => {
            const lexicon = await createLexicon();
            const oid = await registerUri(lexicon, NS.ex + "g");
            await registerUri(lexicon, NS.ex + "g");
            await registerGraphPromise(lexicon, oid, NS.ex + "g");

            await unregisterTermPromise(lexicon, "uri", oid);

            const graphsWithReference = await registeredGraphs(lexicon);

            expect(graphsWithReference).toEqual([NS.ex + "g"]);

            await unregisterTermPromise(lexicon, "uri", oid);

            const graphs = await registeredGraphs(lexicon);

            expect(graphs).toEqual([]);
        });

        it("... should not release the default graph, which the lexicon doesn't store", async () => {
            const lexicon = await createLexicon();
            const releaseTermSpy = spyOn(lexicon, "_releaseTerm").and.callThrough();

            await unregisterTermPromise(lexicon, "uri", 0);

            expect(releaseTermSpy).not.toHaveBeenCalled();
        });

        // kind: the argument; oid: gives the OID from those of the stored IRI, literal and blank node
        describe("... should change nothing", () => {
            [
                { name: "for a literal with the OID of an IRI", kind: "literal", oid: (oids) => oids.uri },
                { name: "for an unknown kind with the OID of an IRI", kind: "unknown", oid: (oids) => oids.uri },
                { name: "for an unknown kind with the OID of a literal", kind: "unknown", oid: (oids) => oids.literal },
                {
                    name: "for an unknown kind with the OID of a blank node",
                    kind: "unknown",
                    oid: (oids) => oids.blank,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const lexicon = await createLexicon();
                    const oids = {
                        uri: await registerUri(lexicon, NS.ex + "a"),
                        literal: await registerLiteralPromise(lexicon, literal("a")),
                        blank: await registerBlank(lexicon),
                    };

                    await unregisterTermPromise(lexicon, testCase.kind, testCase.oid(oids));

                    const count = await lexiconTermCount(lexicon);
                    const blanks = await blankOids(lexicon);

                    expect(count).toBe(4);
                    expect(blanks).toEqual([String(oids.blank)]);
                });
            });
        });
    });
});
