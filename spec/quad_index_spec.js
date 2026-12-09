const QuadIndex = require("../src/quad_index").QuadIndex;
const NodeKey = require("../src/quad_index").NodeKey;
const Pattern = require("../src/quad_index").Pattern;
const Tree = require("../src/btree").Tree;

describe("QuadIndex", function () {
    const quadBuilder = function (s, p, o) {
        return new NodeKey({ subject: s, predicate: p, object: o });
    };

    const patternBuilder = function (s, p, o) {
        return new Pattern({ subject: s, predicate: p, object: o });
    };

    const insert = function (index, quad) {
        return new Promise(function (resolve) {
            index.insert(quad, resolve);
        });
    };

    it("should keep its own constructor and inherit from the B-tree", async function () {
        const index = await new Promise(function (resolve) {
            new QuadIndex({ order: 2, componentOrder: ["subject", "predicate", "object"] }, resolve);
        });
        expect(index.constructor).toBe(QuadIndex);
        expect(index instanceof Tree).toBe(true);
    });

    it("should run range queries over the QuadIndex", async function () {
        const index = await new Promise(function (resolve) {
            new QuadIndex({ order: 2, componentOrder: ["subject", "predicate", "object"] }, resolve);
        });
        for (let i = 0; i < 10; i++) await insert(index, quadBuilder(i, 0, 0));
        for (let i = 0; i < 5; i++) await insert(index, quadBuilder(5, 5 + i, 0));
        const results = await new Promise(function (resolve) {
            index.range(patternBuilder(5, null, null), resolve);
        });
        expect(
            results.map(function (quad) {
                return quad.subject;
            }),
        ).toEqual([5, 5, 5, 5, 5, 5]);
    });

    describe("NodeKey", function () {
        it("should compare NodeKey objects", function () {
            const order = ["subject", "predicate", "object"];

            const comps1 = { subject: 1, predicate: 2, object: 3, graph: 4 };
            const comps2 = { subject: 1, predicate: 2, object: 5, graph: 4 };

            const quad1 = new NodeKey(comps1, order);
            const quad2 = new NodeKey(comps2, order);

            expect(quad1.comparator(quad2)).toBe(-1);

            quad1["object"] = 6;
            expect(quad1.comparator(quad2)).toBe(1);

            quad1["object"] = quad2["object"];
            expect(quad1.comparator(quad2)).toBe(0);

            quad2["object"] = null;
            expect(quad1.comparator(quad2)).toBe(0);

            quad1["predicate"] = 0;
            expect(quad1.comparator(quad2)).toBe(-1);

            quad1["predicate"] = 10;
            expect(quad1.comparator(quad2)).toBe(1);
        });
    });

    describe("Pattern", function () {
        it("should build patterns", function () {
            const comps1 = { subject: 1, predicate: "p", object: 3, graph: 4 };

            const pattern = new Pattern(comps1);

            expect(pattern.subject).toBe(1);
            expect(pattern.predicate).toBe("p");
            expect(pattern.object).toBe(3);
            expect(pattern.graph).toBe(4);

            expect(pattern.keyComponents.subject).toBe(1);
            expect(pattern.keyComponents.predicate).toBe(null);
            expect(pattern.keyComponents.object).toBe(3);
            expect(pattern.keyComponents.graph).toBe(4);

            expect(pattern.order).toEqual(["subject", "object", "graph", "predicate"]);
        });

        it("should build patterns with the right indexKey", function () {
            let pattern = new Pattern({ subject: 1, predicate: "p", object: 3, graph: 4 });
            expect(pattern.indexKey).toEqual(["subject", "object", "graph"]);

            pattern = new Pattern({ subject: 1, predicate: "p", object: 3, graph: "g" });
            expect(pattern.indexKey).toEqual(["subject", "object"]);

            pattern = new Pattern({ subject: 1, predicate: 4, object: 3, graph: 5 });
            expect(pattern.indexKey).toEqual(["subject", "predicate", "object", "graph"]);
        });
    });
});
