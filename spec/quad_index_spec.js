const Tree = require("../src/btree").Tree;
const QuadIndexModule = require("../src/quad_index");

const { walkTree } = require("./helpers/lexicon_helper");

const { NodeKey, Pattern, QuadIndex } = QuadIndexModule;

const SPOG = ["subject", "predicate", "object", "graph"];

// the four components of a quad: OIDs (numbers), in a pattern also variables (strings)
const components = (subject, predicate, object, graph) => ({ subject, predicate, object, graph });

// "s p o g" per key, sorted: the order of a range isn't specified
const keyRows = (keys) => keys.map((key) => SPOG.map((component) => key[component]).join(" ")).sort();

// an index of order 2 (one to three keys per node) with the quads, each given as [s, p, o, g]
const indexWith = async (quads, componentOrder = SPOG) => {
    const index = await constructorPromise({ order: 2, componentOrder: componentOrder });
    for (const quad of quads) await insertPromise(index, new NodeKey(components(...quad)));
    return index;
};

// the callback methods as promises
const constructorPromise = (params) =>
    new Promise((resolve) => {
        new QuadIndex(params, resolve);
    });
const insertPromise = (index, quad) =>
    new Promise((resolve) => {
        index.insert(quad, resolve);
    });
const rangePromise = (index, pattern) =>
    new Promise((resolve) => {
        index.range(pattern, resolve);
    });
const searchPromise = (index, quad) =>
    new Promise((resolve) => {
        index.search(quad, resolve);
    });
const rangeTraversePromise = (index, startNode, pattern) =>
    new Promise((resolve) => {
        index._rangeTraverse(index, startNode, pattern, resolve);
    });

describe("QuadIndex", () => {
    it("... should provide its functions", () => {
        const exported = Object.keys(QuadIndexModule).sort();
        const nodeKeyMethods = Object.keys(NodeKey.prototype);
        const patternMethods = Object.keys(Pattern.prototype);
        // the methods first, then the internal one ("_"), in alphabetical order
        const quadIndexMethods = Object.keys(QuadIndex.prototype).sort(
            (a, b) => Number(a.startsWith("_")) - Number(b.startsWith("_")) || a.localeCompare(b),
        );

        expect(exported).toEqual(["NodeKey", "Pattern", "QuadIndex"]);
        expect(nodeKeyMethods).toEqual(["comparator"]);
        expect(patternMethods).toEqual([]);
        expect(quadIndexMethods).toEqual(["insert", "range", "search", "_rangeTraverse"]);
    });

    describe("NodeKey", () => {
        describe("#constructor()", () => {
            it("... should hold the components and their order", () => {
                const key = new NodeKey(components(1, 2, 3, 4), SPOG);

                expect({ ...key }).toEqual({ subject: 1, predicate: 2, object: 3, graph: 4, order: SPOG });
            });
        });

        // the key 5 5 5 5, compared by subject, predicate and object with the key of each row
        describe("#comparator()", () => {
            const ORDER = ["subject", "predicate", "object"];

            describe("... should give -1", () => {
                [
                    { name: "for a smaller first component", other: components(6, 5, 5, 5) },
                    { name: "for a smaller last component", other: components(5, 5, 6, 5) },
                    { name: "for a smaller component before a greater one", other: components(5, 6, 4, 5) },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const key = new NodeKey(components(5, 5, 5, 5), ORDER);

                        const result = key.comparator(new NodeKey(testCase.other, ORDER));

                        expect(result).toBe(-1);
                    });
                });
            });

            describe("... should give 0", () => {
                [
                    { name: "for equal components", other: components(5, 5, 5, 5) },
                    { name: "for a component outside the order", other: components(5, 5, 5, 6) },
                    { name: "for an unbound component, whatever follows it", other: components(5, null, 6, 5) },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const key = new NodeKey(components(5, 5, 5, 5), ORDER);

                        const result = key.comparator(new NodeKey(testCase.other, ORDER));

                        expect(result).toBe(0);
                    });
                });
            });

            describe("... should give 1", () => {
                [
                    { name: "for a greater first component", other: components(4, 5, 5, 5) },
                    { name: "for a greater last component", other: components(5, 5, 4, 5) },
                    { name: "for a greater component before a smaller one", other: components(5, 4, 6, 5) },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const key = new NodeKey(components(5, 5, 5, 5), ORDER);

                        const result = key.comparator(new NodeKey(testCase.other, ORDER));

                        expect(result).toBe(1);
                    });
                });
            });
        });
    });

    describe("Pattern", () => {
        describe("#constructor()", () => {
            it("... should hold the components as given", () => {
                const pattern = new Pattern(components(1, "p", 3, "g"));

                expect(pattern.subject).toBe(1);
                expect(pattern.predicate).toBe("p");
                expect(pattern.object).toBe(3);
                expect(pattern.graph).toBe("g");
            });

            // indexKey: the bound components; order: the bound components, then the variables; key: null for a variable
            describe("... should tell the bound components from the variables", () => {
                [
                    {
                        name: "for bound components only",
                        pattern: components(1, 2, 3, 4),
                        indexKey: ["subject", "predicate", "object", "graph"],
                        order: ["subject", "predicate", "object", "graph"],
                        key: components(1, 2, 3, 4),
                    },
                    {
                        name: "for a variable between bound components",
                        pattern: components(1, "p", 3, 4),
                        indexKey: ["subject", "object", "graph"],
                        order: ["subject", "object", "graph", "predicate"],
                        key: components(1, null, 3, 4),
                    },
                    {
                        name: "for two variables",
                        pattern: components("s", 2, "o", 4),
                        indexKey: ["predicate", "graph"],
                        order: ["predicate", "graph", "subject", "object"],
                        key: components(null, 2, null, 4),
                    },
                    {
                        name: "for variables only",
                        pattern: components("s", "p", "o", "g"),
                        indexKey: [],
                        order: ["subject", "predicate", "object", "graph"],
                        key: components(null, null, null, null),
                    },
                    {
                        name: "for the default graph, whose OID is 0",
                        pattern: components("s", "p", "o", 0),
                        indexKey: ["graph"],
                        order: ["graph", "subject", "predicate", "object"],
                        key: components(null, null, null, 0),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const pattern = new Pattern(testCase.pattern);

                        expect(pattern.indexKey).toEqual(testCase.indexKey);
                        expect(pattern.order).toEqual(testCase.order);
                        expect(pattern.keyComponents).toEqual(testCase.key);
                        expect(pattern.key).toEqual(new NodeKey(testCase.key, testCase.order));
                    });
                });
            });
        });
    });

    describe("QuadIndex", () => {
        describe("#constructor()", () => {
            it("... should keep its own constructor and inherit from the B-tree", async () => {
                const index = await constructorPromise({ order: 3, componentOrder: SPOG });

                expect(index.constructor).toBe(QuadIndex);
                expect(index).toEqual(jasmine.any(Tree));
                expect(index.order).toBe(3);
            });

            // a and b are compared by graph, then by subject
            describe("... should compare two quads by the component order", () => {
                [
                    { name: "for a smaller first component", a: [9, 0, 0, 1], b: [1, 0, 0, 2], expected: -1 },
                    { name: "for a smaller second component", a: [1, 0, 0, 1], b: [2, 0, 0, 1], expected: -1 },
                    { name: "for equal components", a: [1, 0, 0, 1], b: [1, 0, 0, 1], expected: 0 },
                    { name: "for a component outside the order", a: [1, 5, 0, 1], b: [1, 6, 0, 1], expected: 0 },
                    { name: "for a greater first component", a: [1, 0, 0, 2], b: [9, 0, 0, 1], expected: 1 },
                    { name: "for a greater second component", a: [2, 0, 0, 1], b: [1, 0, 0, 1], expected: 1 },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const index = await constructorPromise({ order: 2, componentOrder: ["graph", "subject"] });

                        const result = index.comparator(components(...testCase.a), components(...testCase.b));

                        expect(result).toBe(testCase.expected);
                    });
                });
            });

            // as above; null is a variable of the pattern
            describe("... should compare a quad with a range by the component order", () => {
                [
                    { name: "for a smaller first component", a: [9, 0, 0, 1], b: [1, 0, 0, 2], expected: -1 },
                    { name: "for a smaller second component", a: [1, 0, 0, 1], b: [2, 0, 0, 1], expected: -1 },
                    { name: "for equal components", a: [1, 0, 0, 1], b: [1, 0, 0, 1], expected: 0 },
                    { name: "for a variable in the range", a: [5, 0, 0, 1], b: [null, 0, 0, 1], expected: 0 },
                    {
                        name: "for a variable before a bound component",
                        a: [5, 0, 0, 1],
                        b: [6, 0, 0, null],
                        expected: 0,
                    },
                    { name: "for a missing component of the quad", a: [5, 0, 0, null], b: [6, 0, 0, 1], expected: 0 },
                    { name: "for a greater first component", a: [1, 0, 0, 2], b: [9, 0, 0, 1], expected: 1 },
                    { name: "for a greater second component", a: [2, 0, 0, 1], b: [1, 0, 0, 1], expected: 1 },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const index = await constructorPromise({ order: 2, componentOrder: ["graph", "subject"] });

                        const result = index.rangeComparator(components(...testCase.a), components(...testCase.b));

                        expect(result).toBe(testCase.expected);
                    });
                });
            });
        });

        describe("#insert()", () => {
            it("... should insert the quads in the component order", async () => {
                const index = await constructorPromise({ order: 2, componentOrder: ["object", "subject"] });

                for (const quad of [
                    [1, 0, 3, 0],
                    [2, 0, 1, 0],
                    [1, 0, 1, 0],
                    [4, 0, 2, 0],
                ]) {
                    await insertPromise(index, new NodeKey(components(...quad)));
                }

                const nodes = await walkTree(index);
                const keys = nodes.map((node) => [node.key.object, node.key.subject]);
                expect(keys).toEqual([
                    [1, 1],
                    [1, 2],
                    [2, 4],
                    [3, 1],
                ]);
            });

            it("... should keep one entry for a quad inserted twice", async () => {
                const index = await indexWith([[1, 2, 3, 4]]);

                await insertPromise(index, new NodeKey(components(1, 2, 3, 4)));

                const nodes = await walkTree(index);
                const rows = keyRows(nodes.map((node) => node.key));
                expect(rows).toEqual(["1 2 3 4"]);
            });
        });

        describe("#range()", () => {
            // three levels; subject 5 has matches in leaves and in inner nodes
            const QUADS = [
                [1, 0, 0, 0],
                [2, 0, 0, 0],
                [3, 0, 0, 0],
                [4, 0, 0, 0],
                [5, 1, 1, 0],
                [5, 1, 2, 0],
                [5, 2, 1, 0],
                [5, 2, 2, 0],
                [5, 3, 1, 0],
                [6, 0, 0, 0],
                [7, 0, 0, 0],
            ];

            describe("... should give the quads that match the pattern", () => {
                [
                    { name: "for no match", pattern: components(8, "p", "o", "g"), rows: [] },
                    { name: "for the first quad", pattern: components(1, "p", "o", "g"), rows: ["1 0 0 0"] },
                    { name: "for the last quad", pattern: components(7, "p", "o", "g"), rows: ["7 0 0 0"] },
                    {
                        name: "for matches in several nodes",
                        pattern: components(5, "p", "o", "g"),
                        rows: ["5 1 1 0", "5 1 2 0", "5 2 1 0", "5 2 2 0", "5 3 1 0"],
                    },
                    {
                        name: "for two bound components",
                        pattern: components(5, 2, "o", "g"),
                        rows: ["5 2 1 0", "5 2 2 0"],
                    },
                    { name: "for bound components only", pattern: components(5, 2, 2, 0), rows: ["5 2 2 0"] },
                    {
                        name: "for variables only",
                        pattern: components("s", "p", "o", "g"),
                        rows: [
                            "1 0 0 0",
                            "2 0 0 0",
                            "3 0 0 0",
                            "4 0 0 0",
                            "5 1 1 0",
                            "5 1 2 0",
                            "5 2 1 0",
                            "5 2 2 0",
                            "5 3 1 0",
                            "6 0 0 0",
                            "7 0 0 0",
                        ],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const index = await indexWith(QUADS);

                        const keys = await rangePromise(index, new Pattern(testCase.pattern));

                        const rows = keyRows(keys);
                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });

            it("... should give nothing for an empty index", async () => {
                const index = await indexWith([]);

                const keys = await rangePromise(index, new Pattern(components("s", "p", "o", "g")));

                expect(keys).toEqual([]);
            });

            it("... should use the component order of the index", async () => {
                const index = await indexWith(QUADS, ["object", "subject", "predicate", "graph"]);

                const keys = await rangePromise(index, new Pattern(components("s", "p", 2, "g")));

                const rows = keyRows(keys);
                expect(rows).toEqual(["5 1 2 0", "5 2 2 0"]);
            });
        });

        describe("#search()", () => {
            it("... should give true for a quad of the index", async () => {
                const index = await indexWith([
                    [1, 2, 3, 4],
                    [1, 2, 3, 5],
                ]);

                const found = await searchPromise(index, new NodeKey(components(1, 2, 3, 5)));

                expect(found).toBe(true);
            });

            it("... should give null for a quad that differs in one component", async () => {
                const index = await indexWith([
                    [1, 2, 3, 4],
                    [1, 2, 3, 5],
                ]);

                const found = await searchPromise(index, new NodeKey(components(1, 2, 3, 6)));

                expect(found).toBe(null);
            });
        });

        describe("#_rangeTraverse()", () => {
            it("... should give only the matches below the start node", async () => {
                // the root holds 2 0 0 0, its children 1 0 0 0 and the last two quads
                const index = await indexWith([
                    [1, 0, 0, 0],
                    [2, 0, 0, 0],
                    [3, 0, 0, 0],
                    [4, 0, 0, 0],
                ]);
                const pattern = new Pattern(components("s", "p", "o", "g"));

                const keys = await rangeTraversePromise(index, index.root.children[1], pattern);

                const rows = keyRows(keys);
                expect(rows).toEqual(["3 0 0 0", "4 0 0 0"]);
            });
        });
    });
});
