const QuadBackend = require("../src/quad_backend").QuadBackend;
const Pattern = require("../src/quad_index").Pattern;
const NodeKey = require("../src/quad_index").NodeKey;

const newBackend = function () {
    return new Promise(function (resolve) {
        new QuadBackend({ treeOrder: 2 }, resolve);
    });
};

describe("QuadBackend", function () {
    it("should choose the right index for the provided pattern", async function () {
        const backend = await newBackend();
        let comps = { subject: 1, predicate: "p", object: 3, graph: 4 };
        let pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("OGS");

        comps = { subject: 1, predicate: "p", object: 3, graph: "g" };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("OS");

        comps = { subject: "s", predicate: "p", object: 3, graph: 3 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("OGS");

        comps = { subject: 1, predicate: 3, object: 3, graph: 3 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("SPOG");

        comps = { subject: "s", predicate: 3, object: 3, graph: 3 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("POG");

        comps = { subject: "s", predicate: 3, object: "o", graph: 4 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("GP");

        comps = { subject: "s", predicate: "p", object: 5, graph: 6 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("OGS");

        comps = { subject: 0, predicate: "p", object: "o", graph: 6 };
        pattern = new Pattern(comps);
        expect(backend._indexForPattern(pattern)).toBe("GSP");
    });

    it("should index, retrieve and delete quads", async function () {
        const backend = await newBackend();
        const key = new NodeKey({ subject: 1, predicate: 2, object: 3, graph: 4 });
        await new Promise(function (resolve) {
            backend.index(key, resolve);
        });
        for (const indexKey of backend.indices) {
            const index = backend.indexMap[indexKey];

            expect(index.root.numberActives).toBe(1);
            expect(index.root.keys.length).toBe(1);

            expect(index.root.keys[0].key.subject).toBe(1);
            expect(index.root.keys[0].key.predicate).toBe(2);
            expect(index.root.keys[0].key.object).toBe(3);
            expect(index.root.keys[0].key.graph).toBe(4);
        }

        const pattern = new Pattern({ subject: "s", predicate: 2, object: 3, graph: 4 });
        const results = await new Promise(function (resolve) {
            backend.range(pattern, resolve);
        });
        expect(results.length).toBe(1);

        await new Promise(function (resolve) {
            backend.delete(results[0], resolve);
        });
        for (const indexKey of backend.indices) {
            const index = backend.indexMap[indexKey];

            expect(index.root.numberActives).toBe(0);
            expect(index.root.keys.length).toBe(0);
        }
    });
});
