const btree = require("../../src/storage/btree");

const { createEngine, engineWith, queryResults } = require("./engine_helper");
const LexiconHelper = require("./lexicon_helper");
const { iri, NS } = require("./term_helper");

// a B-tree to walk, filled through its callbacks as promises
const newTree = (order) =>
    new Promise((resolve) => {
        new btree.Tree(order, resolve);
    });
const insert = (tree, key, data) =>
    new Promise((resolve) => {
        tree.insert(key, data, resolve);
    });

describe("LexiconHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(LexiconHelper).sort();

        expect(names).toEqual([
            "blankOids",
            "lexiconTermCount",
            "registerBlank",
            "registerUri",
            "registeredGraphs",
            "resolveUri",
            "retrieve",
            "walkTree",
        ]);
    });

    describe("#blankOids()", () => {
        it("... should resolve with the OIDs of the blank nodes as strings", async () => {
            const engine = await createEngine();
            await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");
            const oid = await LexiconHelper.registerBlank(engine.lexicon);

            const blanks = await LexiconHelper.blankOids(engine.lexicon);

            expect(blanks).toEqual([String(oid)]);
        });

        it("... should resolve with no OIDs for a new lexicon", async () => {
            const engine = await createEngine();

            const blanks = await LexiconHelper.blankOids(engine.lexicon);

            expect(blanks).toEqual([]);
        });
    });

    describe("#lexiconTermCount()", () => {
        it("... should count 0 for a new lexicon", async () => {
            const engine = await createEngine();

            const count = await LexiconHelper.lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });

        it("... should count a registered URI in both directions", async () => {
            const engine = await createEngine();
            await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");

            const count = await LexiconHelper.lexiconTermCount(engine.lexicon);

            expect(count).toBe(2);
        });

        it("... should count the IRIs and the literal of a stored triple in both directions", async () => {
            const engine = await engineWith(':s :p "o"');

            const count = await LexiconHelper.lexiconTermCount(engine.lexicon);

            expect(count).toBe(6);
        });

        it("... should count 0 once the last triple is deleted", async () => {
            const engine = await engineWith(':s :p "o"');
            await queryResults(engine, 'DELETE DATA { :s :p "o" }');

            const count = await LexiconHelper.lexiconTermCount(engine.lexicon);

            expect(count).toBe(0);
        });
    });

    describe("#registerBlank()", () => {
        it("... should resolve with a new OID on each call", async () => {
            const engine = await createEngine();

            const first = await LexiconHelper.registerBlank(engine.lexicon);
            const second = await LexiconHelper.registerBlank(engine.lexicon);

            expect(first).toEqual(jasmine.any(Number));
            expect(second).toEqual(jasmine.any(Number));
            expect(second).not.toBe(first);
        });
    });

    describe("#registerUri()", () => {
        it("... should resolve with the OID of a new URI", async () => {
            const engine = await createEngine();

            const oid = await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");

            expect(oid).toEqual(jasmine.any(Number));
        });

        it("... should resolve with the same OID for a URI registered before", async () => {
            const engine = await createEngine();

            const first = await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");
            const second = await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");

            expect(second).toBe(first);
        });
    });

    describe("#registeredGraphs()", () => {
        it("... should resolve with the IRIs of the named graphs, without the default graph", async () => {
            const engine = await engineWith(":s :p :o . GRAPH :g { :s :p :o }");

            const graphs = await LexiconHelper.registeredGraphs(engine.lexicon);

            expect(graphs).toEqual([NS.ex + "g"]);
        });

        it("... should resolve with no graphs for a new lexicon", async () => {
            const engine = await createEngine();

            const graphs = await LexiconHelper.registeredGraphs(engine.lexicon);

            expect(graphs).toEqual([]);
        });
    });

    describe("#resolveUri()", () => {
        it("... should resolve with the OID of a registered URI", async () => {
            const engine = await createEngine();
            const registered = await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");

            const oid = await LexiconHelper.resolveUri(engine.lexicon, NS.ex + "a");

            expect(oid).toBe(registered);
        });

        it("... should resolve with -1 for an unknown URI", async () => {
            const engine = await createEngine();

            const oid = await LexiconHelper.resolveUri(engine.lexicon, NS.ex + "a");

            expect(oid).toBe(-1);
        });
    });

    describe("#retrieve()", () => {
        it("... should resolve with the term of an OID", async () => {
            const engine = await createEngine();
            const oid = await LexiconHelper.registerUri(engine.lexicon, NS.ex + "a");

            const term = await LexiconHelper.retrieve(engine.lexicon, oid);

            expect(term).toEqual(iri(NS.ex + "a"));
        });

        it("... should resolve with null for an unknown OID", async () => {
            const engine = await createEngine();

            const term = await LexiconHelper.retrieve(engine.lexicon, 9999);

            expect(term).toBe(null);
        });
    });

    describe("#walkTree()", () => {
        it("... should resolve with the nodes in key order", async () => {
            const tree = await newTree(2);
            for (const key of [5, 1, 4, 2, 3]) {
                await insert(tree, key, "d" + key);
            }

            const nodes = await LexiconHelper.walkTree(tree);

            expect(nodes).toEqual([
                { key: 1, data: "d1" },
                { key: 2, data: "d2" },
                { key: 3, data: "d3" },
                { key: 4, data: "d4" },
                { key: 5, data: "d5" },
            ]);
        });

        it("... should resolve with no nodes for an empty tree", async () => {
            const tree = await newTree(2);

            const nodes = await LexiconHelper.walkTree(tree);

            expect(nodes).toEqual([]);
        });
    });
});
