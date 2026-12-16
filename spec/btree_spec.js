const btree = require("../src/btree");
const { walkTree } = require("./helpers/lexicon_helper");

const shuffle = function (values) {
    for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const x = values[i];
        values[i] = values[j];
        values[j] = x;
    }
    return values;
};

const newTree = function (order) {
    return new Promise((resolve) => {
        new btree.Tree(order, resolve);
    });
};

const insert = function (tree, key, data) {
    return new Promise((resolve) => {
        tree.insert(key, data, resolve);
    });
};

const search = function (tree, key) {
    return new Promise((resolve) => {
        tree.search(key, resolve);
    });
};

const remove = function (tree, key) {
    return new Promise((resolve) => {
        tree.delete(key, resolve);
    });
};

// a node built by hand, for trees that break the B-tree invariant; a leaf without children
const makeNode = function (tree, keys, children) {
    const node = tree._allocateNode();
    node.keys = keys.map((key) => ({ key: key, data: key }));
    node.numberActives = keys.length;
    node.isLeaf = children == null;
    node.children = children || [];
    return node;
};

const keysOf = function (nodes) {
    return nodes.map((node) => node.key);
};

const dataOf = function (nodes) {
    return nodes.map((node) => node.data);
};

describe("BTree", () => {
    describe("#delete()", () => {
        it("should delete inserted data", async () => {
            const tree = await newTree(2);
            for (const i of [9, 2, 10, 11, 1, 7, 5, 8, 14, 15, 4, 6, 3]) await insert(tree, i, i);
            const result = await search(tree, 9);
            expect(result).toBe(9);

            let found = await walkTree(tree);
            expect(keysOf(found)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15]);
            expect(dataOf(found)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15]);

            await remove(tree, 9);
            found = await walkTree(tree);
            expect(dataOf(found)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 14, 15]);

            await remove(tree, 3);
            found = await walkTree(tree);
            expect(dataOf(found)).toEqual([1, 2, 4, 5, 6, 7, 8, 10, 11, 14, 15]);

            for (const key of [1, 2, 4, 5, 6, 7, 8, 10, 11, 14, 15]) await remove(tree, key);
            found = await walkTree(tree);
            expect(found).toEqual([]);
        });

        it("should insert and delete large collections", async () => {
            const maxData = 10000;
            const data = [];
            for (let j = 0; j < maxData; j++) data.push(j);
            shuffle(data);

            const tree = await newTree(2);
            for (const key of data) await insert(tree, key, key);
            for (const key of data) await remove(tree, key);
            const found = await walkTree(tree);
            expect(found).toEqual([]);
        });

        describe("should call back false once and warn instead of hanging for a tree that breaks the B-tree invariant", () => {
            [
                {
                    name: "when a non-root leaf has too few keys",
                    order: 3,
                    root: (tree) => makeNode(tree, [5], [makeNode(tree, [1]), makeNode(tree, [7, 8, 9])]),
                    key: 1,
                },
                {
                    name: "when both children of an inner key have too few keys",
                    order: 3,
                    root: (tree) => makeNode(tree, [5], [makeNode(tree, [1]), makeNode(tree, [7])]),
                    key: 5,
                },
                {
                    name: "when no sibling of a minimal child can lend or merge",
                    order: 2,
                    root: (tree) => makeNode(tree, [5], [makeNode(tree, [1]), makeNode(tree, [])]),
                    key: 1,
                },
                {
                    name: "when the subtree of the predecessor misses a child",
                    order: 2,
                    root: (tree) =>
                        makeNode(
                            tree,
                            [5],
                            [
                                makeNode(tree, [2, 3], [makeNode(tree, [1]), makeNode(tree, [2.5]), null]),
                                makeNode(tree, [7, 8]),
                            ],
                        ),
                    key: 5,
                },
                {
                    name: "when the subtree of the predecessor ends in an empty leaf",
                    order: 2,
                    root: (tree) =>
                        makeNode(
                            tree,
                            [5],
                            [
                                makeNode(
                                    tree,
                                    [2, 3],
                                    [makeNode(tree, [1]), makeNode(tree, [2.5]), makeNode(tree, [])],
                                ),
                                makeNode(tree, [7, 8]),
                            ],
                        ),
                    key: 5,
                },
                {
                    name: "when the inner node holding the key misses a child",
                    order: 2,
                    root: (tree) => makeNode(tree, [5], [null, makeNode(tree, [7, 8])]),
                    key: 5,
                },
                {
                    name: "when an inner node on the search path misses a child",
                    order: 2,
                    root: (tree) => makeNode(tree, [5], [null, makeNode(tree, [7, 8])]),
                    key: 1,
                },
            ].forEach((testCase) => {
                it(
                    testCase.name,
                    async () => {
                        const tree = await newTree(testCase.order);
                        tree.root = testCase.root(tree);
                        spyOn(console, "warn");
                        const results = [];
                        await new Promise((resolve) => {
                            tree.delete(testCase.key, (deleted) => {
                                results.push(deleted);
                                resolve();
                            });
                        });
                        // a second callback would have arrived by now
                        await new Promise((resolve) => setTimeout(resolve, 20));
                        expect(results).toEqual([false]);
                        expect(console.warn).toHaveBeenCalledTimes(1);
                    },
                    1000,
                );
            });
        });
    });

    describe("#insert()", () => {
        it("should update a key", async () => {
            const tree = await newTree(2);
            await insert(tree, 1, 5);
            let val = await search(tree, 1);
            expect(val).toBe(5);

            await insert(tree, 1, 55);
            val = await search(tree, 1);
            expect(val).toBe(55);
        });

        [2, 3, 5].forEach((order) => {
            it(
                "should replace the data of an existing key instead of adding a duplicate (order " + order + ")",
                async () => {
                    const keys = [];
                    for (let i = 1; i <= 20; i++) keys.push(i);
                    const tree = await newTree(order);
                    for (const key of keys) await insert(tree, key, key);
                    // the keys sit in leaves and in inner nodes
                    for (const key of keys) await insert(tree, key, key * 10);
                    let found = await walkTree(tree);
                    expect(keysOf(found)).toEqual(keys);
                    expect(dataOf(found)).toEqual(keys.map((key) => key * 10));

                    for (const key of keys) await remove(tree, key);
                    found = await walkTree(tree);
                    expect(found).toEqual([]);
                },
            );
        });
    });

    describe("#walk()", () => {
        it("should find inserted data and walk through it", async () => {
            const tree = await newTree(2);
            for (const i of [11, 2, 14, 15, 1, 7, 5, 8, 4, 6, 3]) await insert(tree, i, i);
            const result = await search(tree, 6);
            expect(result).toBe(6);

            const mustFind = [1, 2, 3, 4, 5, 6, 7, 8, 11, 14, 15];
            const found = await walkTree(tree);
            expect(keysOf(found)).toEqual(mustFind);
            expect(dataOf(found)).toEqual(mustFind);
        });
    });

    describe("#_getMaxKeyPos()", () => {
        it("should pass null once for a missing or empty subtree to _getMinKeyPos and _getMaxKeyPos", async () => {
            const tree = await newTree(2);
            for (const getKeyPos of [tree._getMinKeyPos, tree._getMaxKeyPos]) {
                for (const subtree of [null, makeNode(tree, [])]) {
                    const results = [];
                    getKeyPos.call(tree, tree, subtree, (pos) => results.push(pos));
                    expect(results).toEqual([null]);
                }
            }
        });
    });
});
