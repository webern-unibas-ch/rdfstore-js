const BTreeModule = require("../../src/storage/btree");

const { walkTree } = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");

const { Node, Tree } = BTreeModule;

// the position argument of _moveKey
const LEFT = -1;
const RIGHT = 1;

// The specs write nodes as nested arrays: a leaf as its keys ([1, 2]), an inner node as its children with the keys
// between them ([[1], 2, [3, 4]]). A tree of order 2 has one to three keys per node. null is a missing child, which
// breaks the B-tree invariant, as does a node with too few keys.

// an entry of a node as nodeOf builds it
const entry = (key) => ({ key: key, data: "data " + key });

// the node written as a nested array
const nodeOf = (shape) => {
    if (shape === null) return null;

    const node = new Node();
    node.isLeaf = shape.every((part) => typeof part === "number");
    if (node.isLeaf) {
        node.keys = shape.map((key) => entry(key));
    } else {
        node.keys = shape.filter((_, i) => i % 2 === 1).map((key) => entry(key));
        node.children = shape.filter((_, i) => i % 2 === 0).map((child) => nodeOf(child));
        node.level = Math.max(...node.children.map((child) => child?.level ?? 0)) + 1;
    }
    node.numberActives = node.keys.length;
    return node;
};

// the nested array of a node
const shapeOf = (node) => {
    const keys = node.keys.slice(0, node.numberActives).map((keyEntry) => keyEntry.key);
    if (node.isLeaf) return keys;

    const children = node.children.slice(0, node.numberActives + 1).map((child) => shapeOf(child));
    return children.flatMap((child, i) => (i < keys.length ? [child, keys[i]] : [child]));
};

// a tree with the nodes written as a nested array
const createTree = async (shape = [], order = 2) => {
    const tree = await constructorPromise(order);
    tree.root = nodeOf(shape);
    return tree;
};

const shuffle = (values) => {
    for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
};

// the tree defers its steps at most with process.nextTick, so all of them have run by the next setImmediate
const pendingSteps = () => new Promise((resolve) => setImmediate(resolve));

// the callback methods as promises
const constructorPromise = (order) =>
    new Promise((resolve) => {
        new Tree(order, resolve);
    });
const deletePromise = (tree, key) =>
    new Promise((resolve) => {
        tree.delete(key, resolve);
    });
const insertPromise = (tree, key, data) =>
    new Promise((resolve) => {
        tree.insert(key, data, resolve);
    });
const searchPromise = (tree, key, checkExists) =>
    new Promise((resolve) => {
        tree.search(key, resolve, checkExists);
    });
const deleteNodeFoundPromise = (tree, idx, key, node) =>
    new Promise((resolve) => {
        tree.__deleteNodeFound(tree, idx, key, node, resolve);
    });
const deleteSearchNodePromise = (tree, key, node) =>
    new Promise((resolve) => {
        tree.__deleteSearchNode(tree, key, node, resolve);
    });
const insertNonFullFromPromise = (tree, node, idx, key, data) =>
    new Promise((resolve) => {
        tree.__insertNonFull(tree, node, idx, key, data, resolve);
    });
const searchBelowPromise = (tree, key, node) =>
    new Promise((resolve) => {
        tree.__search(tree, key, node, resolve);
    });
const deleteKeyFromNodePromise = (tree, node, index) =>
    new Promise((resolve) => {
        tree._deleteKeyFromNode(node, index, resolve);
    });
const diskReadPromise = (tree, pointer) =>
    new Promise((resolve) => {
        tree._diskRead(pointer, resolve);
    });
const diskWritePromise = (tree, node) =>
    new Promise((resolve) => {
        tree._diskWrite(node, resolve);
    });
const getMaxKeyPosPromise = (tree, node) =>
    new Promise((resolve) => {
        tree._getMaxKeyPos(tree, node, resolve);
    });
const getMinKeyPosPromise = (tree, node) =>
    new Promise((resolve) => {
        tree._getMinKeyPos(tree, node, resolve);
    });
const insertNonFullPromise = (tree, node, key, data) =>
    new Promise((resolve) => {
        tree._insertNonFull(node, key, data, resolve);
    });
const mergeNodesPromise = (tree, n1, key, n2) =>
    new Promise((resolve) => {
        tree._mergeNodes(n1, key, n2, resolve);
    });
// _mergeSiblings doesn't read its third argument, the position
const mergeSiblingsPromise = (tree, parent, index) =>
    new Promise((resolve) => {
        tree._mergeSiblings(parent, index, RIGHT, resolve);
    });
const moveKeyPromise = (tree, parent, i, position) =>
    new Promise((resolve) => {
        tree._moveKey(parent, i, position, resolve);
    });
const splitChildPromise = (tree, parent, index, child) =>
    new Promise((resolve) => {
        tree._splitChild(parent, index, child, resolve);
    });
const updateRootNodePromise = (tree, node) =>
    new Promise((resolve) => {
        tree._updateRootNode(node, resolve);
    });

describe("BTree", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(BTreeModule);

        expect(names).toEqual({
            exported: ["Node", "Tree"],
            Tree: {
                statics: [],
                methods: [
                    "delete",
                    "insert",
                    "search",
                    "walk",
                    "__deleteNodeFound",
                    "__deleteSearchNode",
                    "__insertNonFull",
                    "__search",
                    "__walk",
                    "_allocateNode",
                    "_deleteKeyFromNode",
                    "_diskDelete",
                    "_diskRead",
                    "_diskWrite",
                    "_getMaxKeyPos",
                    "_getMinKeyPos",
                    "_insertNonFull",
                    "_mergeNodes",
                    "_mergeSiblings",
                    "_moveKey",
                    "_splitChild",
                    "_updateRootNode",
                ],
            },
        });
    });

    describe("#constructor()", () => {
        it("... should call back the tree with an empty leaf as its root", async () => {
            const tree = await constructorPromise(3);

            expect(tree).toEqual(jasmine.any(Tree));
            expect(tree.order).toBe(3);
            expect({ ...tree.root }).toEqual({ numberActives: 0, isLeaf: true, keys: [], children: [], level: 0 });
        });

        it("... should build a tree without a callback", async () => {
            const tree = new Tree(2);
            await pendingSteps();

            expect(tree.comparator).toEqual(jasmine.any(Function));
        });

        describe("... should compare keys", () => {
            [
                { name: "for a smaller key", a: 1, b: 2, expected: -1 },
                { name: "for an equal key", a: 2, b: 2, expected: 0 },
                { name: "for a greater key", a: 2, b: 1, expected: 1 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree();

                    const result = tree.comparator(testCase.a, testCase.b);

                    expect(result).toBe(testCase.expected);
                });
            });
        });
    });

    describe("#delete()", () => {
        it("... should delete a key and call back true", async () => {
            const tree = await createTree([1, 2, 3]);

            const deleted = await deletePromise(tree, 2);

            const shape = shapeOf(tree.root);
            expect(deleted).toBe(true);
            expect(shape).toEqual([1, 3]);
        });

        it("... should call back false and keep the entries for a key the tree does not hold", async () => {
            const tree = await createTree([[1], 2, [3]]);

            const deleted = await deletePromise(tree, 4);

            const nodes = await walkTree(tree);
            expect(deleted).toBe(false);
            expect(nodes).toEqual([1, 2, 3].map((key) => entry(key)));
        });

        it("... should keep the other entries when keys are deleted one after the other", async () => {
            const tree = await createTree();
            const remaining = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15];
            for (const key of [9, 2, 10, 11, 1, 7, 5, 8, 14, 15, 4, 6, 3])
                await insertPromise(tree, key, "data " + key);

            for (const key of [9, 3, 1, 2, 4, 5, 6, 7, 8, 10, 11, 14, 15]) {
                await deletePromise(tree, key);

                remaining.splice(remaining.indexOf(key), 1);
                const nodes = await walkTree(tree);
                expect(nodes).toEqual(remaining.map((remainingKey) => entry(remainingKey)));
            }
        });

        describe("... should find and delete every key", () => {
            [
                { name: "for a tree of order 2", order: 2 },
                { name: "for a tree of order 3", order: 3 },
                { name: "for a tree of order 15, the default of the store", order: 15 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    // 1 to 100, scattered: 37, 74, 10, …
                    const keys = Array.from({ length: 100 }, (_, i) => ((i + 1) * 37) % 101);
                    const tree = await createTree([], testCase.order);
                    for (const key of keys) await insertPromise(tree, key, "data " + key);

                    const missed = [];
                    for (const key of keys) {
                        const deleted = await deletePromise(tree, key);
                        if (!deleted) missed.push(key);
                    }

                    const nodes = await walkTree(tree);
                    expect(missed).toEqual([]);
                    expect(nodes).toEqual([]);
                });
            });
        });

        it("... should empty a large tree", async () => {
            const keys = shuffle(Array.from({ length: 10000 }, (_, i) => i));
            const tree = await createTree();
            for (const key of keys) await insertPromise(tree, key, key);

            for (const key of keys) await deletePromise(tree, key);

            const nodes = await walkTree(tree);
            expect(nodes).toEqual([]);
        });
    });

    describe("#insert()", () => {
        describe("... should insert a key", () => {
            [
                { name: "for an empty tree", shape: [], key: 1, expected: [1] },
                { name: "for a full root, which it splits", shape: [1, 2, 3], key: 4, expected: [[1], 2, [3, 4]] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    await insertPromise(tree, testCase.key, "new");

                    const shape = shapeOf(tree.root);
                    const data = await searchPromise(tree, testCase.key);
                    expect(shape).toEqual(testCase.expected);
                    expect(data).toBe("new");
                });
            });
        });

        it("... should raise the level of the tree when it splits the root", async () => {
            const tree = await createTree([[1], 2, [3], 4, [5], 6, [7]]);

            await insertPromise(tree, 8, "new");

            const shape = shapeOf(tree.root);
            expect(shape).toEqual([[[1], 2, [3]], 4, [[5], 6, [7, 8]]]);
            expect(tree.root.level).toBe(2);
        });

        it("... should replace the data of a key that the split of the root moves up", async () => {
            const tree = await createTree([1, 2, 3]);

            await insertPromise(tree, 2, "new");

            const shape = shapeOf(tree.root);
            const nodes = await walkTree(tree);
            expect(shape).toEqual([[1], 2, [3]]);
            expect(nodes).toEqual([entry(1), { key: 2, data: "new" }, entry(3)]);
        });

        describe("... should replace the data of every key without adding a duplicate", () => {
            [
                { name: "for a tree of order 2", order: 2 },
                { name: "for a tree of order 3", order: 3 },
                { name: "for a tree of order 5", order: 5 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const keys = Array.from({ length: 20 }, (_, i) => i + 1);
                    const tree = await createTree([], testCase.order);
                    for (const key of keys) await insertPromise(tree, key, "old");

                    for (const key of keys) await insertPromise(tree, key, "data " + key);

                    const nodes = await walkTree(tree);
                    expect(nodes).toEqual(keys.map((key) => entry(key)));
                });
            });
        });
    });

    describe("#search()", () => {
        describe("... should give the data of a key", () => {
            [
                { name: "for a key in the root", key: 4 },
                { name: "for a key in an inner node", key: 6 },
                { name: "for the first key", key: 1 },
                { name: "for the last key", key: 7 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree([[[1], 2, [3]], 4, [[5], 6, [7]]]);

                    const data = await searchPromise(tree, testCase.key);

                    expect(data).toBe("data " + testCase.key);
                });
            });
        });

        describe("... should give null", () => {
            [
                { name: "for an empty tree", shape: [], key: 1 },
                { name: "for a key smaller than all others", shape: [[2], 4, [6]], key: 1 },
                { name: "for a key between two others", shape: [[2], 4, [6]], key: 5 },
                { name: "for a key greater than all others", shape: [[2], 4, [6]], key: 7 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const data = await searchPromise(tree, testCase.key);

                    expect(data).toBe(null);
                });
            });
        });

        it("... should give true for a key when it only checks whether the key exists", async () => {
            const tree = await createTree([[1], 2, [3]]);

            const exists = await searchPromise(tree, 3, true);

            expect(exists).toBe(true);
        });
    });

    describe("#walk()", () => {
        describe("... should pass on the entries in key order", () => {
            [
                { name: "for an empty tree", shape: [], keys: [] },
                { name: "for a single leaf", shape: [1, 2, 3], keys: [1, 2, 3] },
                { name: "for two levels", shape: [[1], 2, [3], 4, [5, 6]], keys: [1, 2, 3, 4, 5, 6] },
                {
                    name: "for three levels",
                    shape: [[[1], 2, [3]], 4, [[5], 6, [7]]],
                    keys: [1, 2, 3, 4, 5, 6, 7],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const nodes = await walkTree(tree);

                    expect(nodes).toEqual(testCase.keys.map((key) => entry(key)));
                });
            });
        });

        it("... should pass on the entries in key order after inserts in another order", async () => {
            const tree = await createTree();
            for (const key of [11, 2, 14, 15, 1, 7, 5, 8, 4, 6, 3]) await insertPromise(tree, key, "data " + key);

            const nodes = await walkTree(tree);

            expect(nodes).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11, 14, 15].map((key) => entry(key)));
        });
    });

    // order 2: a node with one key is minimal, only the root may have none
    describe("#__deleteNodeFound()", () => {
        it("... should delete a key from a leaf with keys to spare", async () => {
            const tree = await createTree([[1], 2, [3, 4]]);

            const deleted = await deleteNodeFoundPromise(tree, 0, 3, tree.root.children[1]);

            const shape = shapeOf(tree.root);
            expect(deleted).toBe(true);
            expect(shape).toEqual([[1], 2, [4]]);
        });

        // idx: the key of the root to delete
        [
            {
                name: "... should delete the last key of a root without children",
                shape: [1],
                idx: 0,
                expected: [],
            },
            {
                name: "... should put the predecessor in the place of a key in an inner node",
                shape: [[1, 2], 3, [4]],
                idx: 0,
                expected: [[1], 2, [4]],
            },
            {
                name: "... should take the predecessor from the deepest level",
                shape: [[[1], 2, [3], 4, [5]], 6, [[7], 8, [9]]],
                idx: 0,
                expected: [[[1], 2, [3, 4]], 5, [[7], 8, [9]]],
            },
            {
                name: "... should put the successor in the place of a key whose left child is minimal",
                shape: [[1], 2, [3, 4]],
                idx: 0,
                expected: [[1], 3, [4]],
            },
            {
                name: "... should merge two minimal children around the key",
                shape: [[1], 2, [3], 4, [5]],
                idx: 0,
                expected: [[1, 3], 4, [5]],
            },
            {
                name: "... should merge two minimal children around the last key",
                shape: [[1], 2, [3], 4, [5]],
                idx: 1,
                expected: [[1], 2, [3, 5]],
            },
            {
                name: "... should make the merged children the root in place of an empty one",
                shape: [[1], 2, [3]],
                idx: 0,
                expected: [1, 3],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const tree = await createTree(testCase.shape);
                const key = tree.root.keys[testCase.idx].key;

                const deleted = await deleteNodeFoundPromise(tree, testCase.idx, key, tree.root);

                const shape = shapeOf(tree.root);
                expect(deleted).toBe(true);
                expect(shape).toEqual(testCase.expected);
            });
        });

        it("... should call back false once and warn when a non-root leaf has too few keys", async () => {
            const tree = await createTree([[1], 5, [7, 8, 9]], 3);
            spyOn(console, "warn");
            const callback = jasmine.createSpy("callback");

            tree.__deleteNodeFound(tree, 0, 1, tree.root.children[0], callback);
            await pendingSteps();

            expect(callback).toHaveBeenCalledOnceWith(false);
            expect(console.warn).toHaveBeenCalledTimes(1);
        });

        // the key to delete is 5, in the root
        describe("... should call back false once and warn when the children of the key break the invariant", () => {
            [
                { name: "for too few keys in both children", order: 3, shape: [[1], 5, [7]] },
                { name: "for a missing left child", order: 2, shape: [null, 5, [7, 8]] },
                { name: "for a missing right child", order: 2, shape: [[1], 5, null] },
                {
                    name: "for a left subtree without its last child",
                    order: 2,
                    shape: [[[1], 2, [3], 4, null], 5, [7, 8]],
                },
                {
                    name: "for a right subtree without its first child",
                    order: 2,
                    shape: [[1], 5, [null, 7, [8], 9, [10]]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape, testCase.order);
                    spyOn(console, "warn");
                    const callback = jasmine.createSpy("callback");

                    tree.__deleteNodeFound(tree, 0, 5, tree.root, callback);
                    await pendingSteps();

                    expect(callback).toHaveBeenCalledOnceWith(false);
                    expect(console.warn).toHaveBeenCalledTimes(1);
                });
            });
        });
    });

    describe("#__deleteSearchNode()", () => {
        [
            {
                name: "... should delete from a child with keys to spare",
                shape: [[1, 2], 3, [4]],
                key: 1,
                expected: [[2], 3, [4]],
            },
            {
                name: "... should let a minimal child borrow from its right sibling",
                shape: [[1], 2, [3, 4]],
                key: 1,
                expected: [[2], 3, [4]],
            },
            {
                name: "... should let a minimal child borrow from its left sibling",
                shape: [[1, 2], 3, [4]],
                key: 4,
                expected: [[1], 2, [3]],
            },
            {
                name: "... should merge a minimal first child with its right sibling",
                shape: [[1], 2, [3], 4, [5]],
                key: 1,
                expected: [[2, 3], 4, [5]],
            },
            {
                name: "... should merge a minimal child in the middle with its right sibling",
                shape: [[1], 2, [3], 4, [5]],
                key: 3,
                expected: [[1], 2, [4, 5]],
            },
            {
                name: "... should merge a minimal last child with its left sibling",
                shape: [[1], 2, [3], 4, [5]],
                key: 5,
                expected: [[1], 2, [3, 4]],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const tree = await createTree(testCase.shape);

                const deleted = await deleteSearchNodePromise(tree, testCase.key, tree.root);

                const shape = shapeOf(tree.root);
                expect(deleted).toBe(true);
                expect(shape).toEqual(testCase.expected);
            });
        });

        describe("... should call back false", () => {
            [
                { name: "for a node without keys", shape: [] },
                { name: "for a leaf without the key", shape: [1, 3] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const deleted = await deleteSearchNodePromise(tree, 2, tree.root);

                    const shape = shapeOf(tree.root);
                    expect(deleted).toBe(false);
                    expect(shape).toEqual(testCase.shape);
                });
            });
        });

        // the key to delete is 1, below the first child of the root
        describe("... should call back false once and warn when the search path breaks the invariant", () => {
            [
                { name: "for a missing child", shape: [null, 5, [7, 8]] },
                { name: "for a minimal child whose sibling can neither lend nor merge", shape: [[1], 5, []] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);
                    spyOn(console, "warn");
                    const callback = jasmine.createSpy("callback");

                    tree.__deleteSearchNode(tree, 1, tree.root, callback);
                    await pendingSteps();

                    expect(callback).toHaveBeenCalledOnceWith(false);
                    expect(console.warn).toHaveBeenCalledTimes(1);
                });
            });
        });
    });

    describe("#__insertNonFull()", () => {
        describe("... should insert a key in key order", () => {
            [
                { name: "for the smallest key of a leaf", shape: [20, 30], key: 10, expected: [10, 20, 30] },
                { name: "for a key in the middle of a leaf", shape: [10, 30], key: 20, expected: [10, 20, 30] },
                { name: "for the greatest key of a leaf", shape: [10, 20], key: 30, expected: [10, 20, 30] },
                {
                    name: "for a child with room",
                    shape: [[10], 20, [30], 40, [50]],
                    key: 25,
                    expected: [[10], 20, [25, 30], 40, [50]],
                },
                {
                    name: "for the left half of a full child",
                    shape: [[10], 20, [30, 40, 50]],
                    key: 35,
                    expected: [[10], 20, [30, 35], 40, [50]],
                },
                {
                    name: "for the right half of a full child",
                    shape: [[10], 20, [30, 40, 50]],
                    key: 45,
                    expected: [[10], 20, [30], 40, [45, 50]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);
                    const lastIdx = tree.root.numberActives - 1;

                    await insertNonFullFromPromise(tree, tree.root, lastIdx, testCase.key, "new");

                    const shape = shapeOf(tree.root);
                    const data = await searchPromise(tree, testCase.key);
                    expect(shape).toEqual(testCase.expected);
                    expect(data).toBe("new");
                });
            });
        });

        describe("... should replace the data of an existing key", () => {
            [
                { name: "for a key in a leaf", shape: [1, 2], key: 1, expected: [1, 2] },
                { name: "for a key in an inner node", shape: [[1], 2, [3]], key: 2, expected: [[1], 2, [3]] },
                {
                    name: "for a key that the split of a child moves up",
                    shape: [[1], 2, [3, 4, 5]],
                    key: 4,
                    expected: [[1], 2, [3], 4, [5]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);
                    const lastIdx = tree.root.numberActives - 1;

                    await insertNonFullFromPromise(tree, tree.root, lastIdx, testCase.key, "new");

                    const shape = shapeOf(tree.root);
                    const nodes = await walkTree(tree);
                    const replaced = nodes.filter((node) => node.data === "new").map((node) => node.key);
                    expect(shape).toEqual(testCase.expected);
                    expect(replaced).toEqual([testCase.key]);
                });
            });
        });
    });

    describe("#__search()", () => {
        it("... should give the data of a key below the node", async () => {
            const tree = await createTree([[[1], 2, [3]], 4, [[5], 6, [7]]]);

            const data = await searchBelowPromise(tree, 7, tree.root.children[1]);

            expect(data).toBe("data 7");
        });

        it("... should give null for a key outside the subtree of the node", async () => {
            const tree = await createTree([[[1], 2, [3]], 4, [[5], 6, [7]]]);

            const data = await searchBelowPromise(tree, 3, tree.root.children[1]);

            expect(data).toBe(null);
        });
    });

    describe("#__walk()", () => {
        it("... should pass on only the entries of the subtree and then call back once", async () => {
            const tree = await createTree([[[1], 2, [3]], 4, [[5], 6, [7]]]);
            const visit = jasmine.createSpy("visit");
            const callback = jasmine.createSpy("callback");

            tree.__walk(tree, tree.root.children[1], visit, callback);
            await pendingSteps();

            expect(visit.calls.allArgs()).toEqual([[entry(5)], [entry(6)], [entry(7)]]);
            expect(callback).toHaveBeenCalledOnceWith();
        });
    });

    describe("#_allocateNode()", () => {
        it("... should give a new node", async () => {
            const tree = await createTree();

            const node = tree._allocateNode();

            expect(node).toEqual(new Node());
        });
    });

    describe("#_deleteKeyFromNode()", () => {
        describe("... should delete the key at the index and call back the leaf", () => {
            [
                { name: "for the first key of a full leaf", shape: [1, 2, 3], index: 0, expected: [2, 3] },
                { name: "for a key in the middle of a full leaf", shape: [1, 2, 3], index: 1, expected: [1, 3] },
                { name: "for the last key of a full leaf", shape: [1, 2, 3], index: 2, expected: [1, 2] },
                { name: "for a leaf that is not full", shape: [1, 2], index: 0, expected: [2] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const node = await deleteKeyFromNodePromise(tree, tree.root, testCase.index);

                    const shape = shapeOf(tree.root);
                    expect(node).toBe(tree.root);
                    expect(shape).toEqual(testCase.expected);
                    // no entry is left behind the active ones
                    expect(node.keys.length).toBe(testCase.expected.length);
                });
            });
        });
    });

    describe("#_diskDelete()", () => {
        it("... should call back without a value", async () => {
            const tree = await createTree();

            const args = await new Promise((resolve) => {
                tree._diskDelete(tree.root, (...values) => resolve(values));
            });

            expect(args).toEqual([]);
        });
    });

    describe("#_diskRead()", () => {
        it("... should call back the node it is given", async () => {
            const tree = await createTree([[1], 2, [3]]);
            const child = tree.root.children[0];

            const node = await diskReadPromise(tree, child);

            expect(node).toBe(child);
        });
    });

    describe("#_diskWrite()", () => {
        it("... should call back the node it is given", async () => {
            const tree = await createTree([[1], 2, [3]]);
            const child = tree.root.children[0];

            const node = await diskWritePromise(tree, child);

            expect(node).toBe(child);
        });
    });

    describe("#_getMaxKeyPos()", () => {
        describe("... should give the node and index of the greatest key", () => {
            [
                { name: "for a leaf", shape: [1, 2, 3], index: 2, key: 3 },
                { name: "for three levels", shape: [[[1], 2, [3]], 4, [[5], 6, [7, 8]]], index: 1, key: 8 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const position = await getMaxKeyPosPromise(tree, tree.root);

                    expect(position.index).toBe(testCase.index);
                    expect(position.node.keys[position.index]).toEqual(entry(testCase.key));
                });
            });
        });

        describe("... should give null", () => {
            [
                { name: "for a missing subtree", shape: null },
                { name: "for an empty subtree", shape: [] },
                { name: "for a subtree that misses its last child", shape: [[1], 2, null] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree();

                    const position = await getMaxKeyPosPromise(tree, nodeOf(testCase.shape));

                    expect(position).toBe(null);
                });
            });
        });
    });

    describe("#_getMinKeyPos()", () => {
        describe("... should give the node and index of the smallest key", () => {
            [
                { name: "for a leaf", shape: [1, 2, 3] },
                { name: "for three levels", shape: [[[1, 2], 3, [4]], 5, [[6], 7, [8]]] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const position = await getMinKeyPosPromise(tree, tree.root);

                    expect(position.index).toBe(0);
                    expect(position.node.keys[0]).toEqual(entry(1));
                });
            });
        });

        describe("... should give null", () => {
            [
                { name: "for a missing subtree", shape: null },
                { name: "for an empty subtree", shape: [] },
                { name: "for a subtree that misses its first child", shape: [null, 2, [3]] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree();

                    const position = await getMinKeyPosPromise(tree, nodeOf(testCase.shape));

                    expect(position).toBe(null);
                });
            });
        });
    });

    describe("#_insertNonFull()", () => {
        it("... should insert the key below the node", async () => {
            const tree = await createTree([[[1], 2, [3]], 4, [[5], 6, [7]]]);

            await insertNonFullPromise(tree, tree.root.children[1], 8, "new");

            const shape = shapeOf(tree.root);
            expect(shape).toEqual([[[1], 2, [3]], 4, [[5], 6, [7, 8]]]);
        });
    });

    describe("#_mergeNodes()", () => {
        describe("... should call back a node with the keys and children of both nodes around the key", () => {
            [
                { name: "for leaves", order: 2, left: [1], key: 2, right: [3], expected: [1, 2, 3], level: 0 },
                {
                    name: "for inner nodes",
                    order: 2,
                    left: [[1], 2, [3]],
                    key: 4,
                    right: [[5], 6, [7]],
                    expected: [[1], 2, [3], 4, [5], 6, [7]],
                    level: 1,
                },
                {
                    name: "for inner nodes of a tree of order 3",
                    order: 3,
                    left: [[1], 2, [3], 4, [5]],
                    key: 6,
                    right: [[7], 8, [9], 10, [11]],
                    expected: [[1], 2, [3], 4, [5], 6, [7], 8, [9], 10, [11]],
                    level: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree([], testCase.order);
                    const left = nodeOf(testCase.left);
                    const right = nodeOf(testCase.right);

                    const merged = await mergeNodesPromise(tree, left, entry(testCase.key), right);

                    const shape = shapeOf(merged);
                    expect(shape).toEqual(testCase.expected);
                    expect(merged.level).toBe(testCase.level);
                });
            });
        });
    });

    describe("#_mergeSiblings()", () => {
        // index: the child to merge; merged: the node called back; expected: the tree afterwards
        describe("... should merge a child with the next one, the last child with the one before", () => {
            [
                {
                    name: "for the first child",
                    shape: [[1], 2, [3], 4, [5]],
                    index: 0,
                    merged: [1, 2, 3],
                    expected: [[1, 2, 3], 4, [5]],
                },
                {
                    name: "for a child in the middle",
                    shape: [[1], 2, [3], 4, [5]],
                    index: 1,
                    merged: [3, 4, 5],
                    expected: [[1], 2, [3, 4, 5]],
                },
                {
                    name: "for the last child",
                    shape: [[1], 2, [3], 4, [5]],
                    index: 2,
                    merged: [3, 4, 5],
                    expected: [[1], 2, [3, 4, 5]],
                },
                {
                    name: "for inner nodes",
                    shape: [[[1], 2, [3]], 4, [[5], 6, [7]], 8, [[9], 10, [11]]],
                    index: 0,
                    merged: [[1], 2, [3], 4, [5], 6, [7]],
                    expected: [[[1], 2, [3], 4, [5], 6, [7]], 8, [[9], 10, [11]]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const node = await mergeSiblingsPromise(tree, tree.root, testCase.index);

                    const merged = shapeOf(node);
                    const shape = shapeOf(tree.root);
                    expect(merged).toEqual(testCase.merged);
                    expect(shape).toEqual(testCase.expected);
                });
            });
        });

        describe("... should make the merged node the root in place of an empty one", () => {
            [
                { name: "for leaves", order: 2, shape: [[1], 2, [3]], expected: [1, 2, 3], level: 0 },
                {
                    name: "for inner nodes",
                    order: 2,
                    shape: [[[1], 2, [3]], 4, [[5], 6, [7]]],
                    expected: [[1], 2, [3], 4, [5], 6, [7]],
                    level: 1,
                },
                {
                    name: "for inner nodes of a tree of order 3",
                    order: 3,
                    shape: [[[1], 2, [3], 4, [5]], 6, [[7], 8, [9], 10, [11]]],
                    expected: [[1], 2, [3], 4, [5], 6, [7], 8, [9], 10, [11]],
                    level: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape, testCase.order);

                    const node = await mergeSiblingsPromise(tree, tree.root, 0);

                    const shape = shapeOf(tree.root);
                    expect(tree.root).toBe(node);
                    expect(shape).toEqual(testCase.expected);
                    expect(tree.root.level).toBe(testCase.level);
                });
            });
        });
    });

    describe("#_moveKey()", () => {
        // i: the child that gets the key
        describe("... should move a key to the left child and the first key of the right one up", () => {
            [
                { name: "for leaves", shape: [[1], 2, [3, 4]], i: 0, expected: [[1, 2], 3, [4]] },
                {
                    name: "for children in the middle",
                    shape: [[1], 2, [3], 4, [5, 6, 7]],
                    i: 1,
                    expected: [[1], 2, [3, 4], 5, [6, 7]],
                },
                {
                    name: "for inner nodes",
                    shape: [[[1], 2, [3]], 4, [[5], 6, [7], 8, [9]]],
                    i: 0,
                    expected: [[[1], 2, [3], 4, [5]], 6, [[7], 8, [9]]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const parent = await moveKeyPromise(tree, tree.root, testCase.i, LEFT);

                    const shape = shapeOf(tree.root);
                    expect(parent).toBe(tree.root);
                    expect(shape).toEqual(testCase.expected);
                });
            });
        });

        describe("... should move a key to the right child and the last key of the left one up", () => {
            [
                { name: "for leaves", shape: [[1, 2], 3, [4]], i: 1, expected: [[1], 2, [3, 4]] },
                {
                    name: "for children in the middle",
                    shape: [[1], 2, [3, 4, 5], 6, [7]],
                    i: 2,
                    expected: [[1], 2, [3, 4], 5, [6, 7]],
                },
                {
                    name: "for inner nodes",
                    shape: [[[1], 2, [3], 4, [5]], 6, [[7], 8, [9]]],
                    i: 1,
                    expected: [[[1], 2, [3]], 4, [[5], 6, [7], 8, [9]]],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape);

                    const parent = await moveKeyPromise(tree, tree.root, testCase.i, RIGHT);

                    const shape = shapeOf(tree.root);
                    expect(parent).toBe(tree.root);
                    expect(shape).toEqual(testCase.expected);
                });
            });
        });
    });

    describe("#_splitChild()", () => {
        // level: the level of the two halves
        describe("... should split a full child around its middle key, which moves up", () => {
            [
                {
                    name: "for the first child",
                    order: 2,
                    shape: [[1, 2, 3], 4, [5]],
                    index: 0,
                    expected: [[1], 2, [3], 4, [5]],
                    level: 0,
                },
                {
                    name: "for the last child",
                    order: 2,
                    shape: [[1], 2, [3, 4, 5]],
                    index: 1,
                    expected: [[1], 2, [3], 4, [5]],
                    level: 0,
                },
                {
                    name: "for a tree of order 3",
                    order: 3,
                    shape: [[1, 2, 3, 4, 5], 6, [7, 8]],
                    index: 0,
                    expected: [[1, 2], 3, [4, 5], 6, [7, 8]],
                    level: 0,
                },
                {
                    name: "for an inner node",
                    order: 2,
                    shape: [[[1], 2, [3], 4, [5], 6, [7]], 8, [[9], 10, [11]]],
                    index: 0,
                    expected: [[[1], 2, [3]], 4, [[5], 6, [7]], 8, [[9], 10, [11]]],
                    level: 1,
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const tree = await createTree(testCase.shape, testCase.order);
                    const child = tree.root.children[testCase.index];

                    const parent = await splitChildPromise(tree, tree.root, testCase.index, child);

                    const shape = shapeOf(tree.root);
                    const newChild = tree.root.children[testCase.index + 1];
                    expect(parent).toBe(tree.root);
                    expect(shape).toEqual(testCase.expected);
                    expect(newChild.level).toBe(testCase.level);
                });
            });
        });
    });

    describe("#_updateRootNode()", () => {
        it("... should call back the node it is given", async () => {
            const tree = await createTree([1]);

            const node = await updateRootNodePromise(tree, tree.root);

            expect(node).toBe(tree.root);
        });
    });

    describe("Node", () => {
        describe("#constructor()", () => {
            it("... should build a node without keys and children", () => {
                const node = new Node();

                expect({ ...node }).toEqual({ numberActives: 0, isLeaf: null, keys: [], children: [], level: 0 });
            });
        });
    });
});
