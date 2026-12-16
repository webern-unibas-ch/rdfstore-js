const QuadBackend = require("../src/quad_backend").QuadBackend;
const Pattern = require("../src/quad_index").Pattern;
const NodeKey = require("../src/quad_index").NodeKey;

const newBackend = function () {
    return new Promise((resolve) => {
        new QuadBackend({ treeOrder: 2 }, resolve);
    });
};

describe("QuadBackend", () => {
    describe("#index()", () => {
        it("should index, retrieve and delete quads", async () => {
            const backend = await newBackend();
            const key = new NodeKey({ subject: 1, predicate: 2, object: 3, graph: 4 });
            await new Promise((resolve) => {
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
            const results = await new Promise((resolve) => {
                backend.range(pattern, resolve);
            });
            expect(results.length).toBe(1);

            await new Promise((resolve) => {
                backend.delete(results[0], resolve);
            });
            for (const indexKey of backend.indices) {
                const index = backend.indexMap[indexKey];

                expect(index.root.numberActives).toBe(0);
                expect(index.root.keys.length).toBe(0);
            }
        });
    });

    describe("#_indexForPattern()", () => {
        // numbers are bound components, strings are variables
        [
            {
                name: "should choose SPOG when all components are bound",
                pattern: { subject: 1, predicate: 3, object: 3, graph: 3 },
                index: "SPOG",
            },
            {
                name: "should choose OGS when subject, object and graph are bound",
                pattern: { subject: 1, predicate: "p", object: 3, graph: 4 },
                index: "OGS",
            },
            {
                name: "should choose OGS when object and graph are bound",
                pattern: { subject: "s", predicate: "p", object: 3, graph: 3 },
                index: "OGS",
            },
            {
                name: "should choose OS when subject and object are bound",
                pattern: { subject: 1, predicate: "p", object: 3, graph: "g" },
                index: "OS",
            },
            {
                name: "should choose POG when predicate, object and graph are bound",
                pattern: { subject: "s", predicate: 3, object: 3, graph: 3 },
                index: "POG",
            },
            {
                name: "should choose GP when predicate and graph are bound",
                pattern: { subject: "s", predicate: 3, object: "o", graph: 4 },
                index: "GP",
            },
            {
                name: "should choose GSP when subject and graph are bound",
                pattern: { subject: 0, predicate: "p", object: "o", graph: 6 },
                index: "GSP",
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const backend = await newBackend();
                expect(backend._indexForPattern(new Pattern(testCase.pattern))).toBe(testCase.index);
            });
        });
    });
});
