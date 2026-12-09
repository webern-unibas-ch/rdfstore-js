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

const keysOf = function (nodes) {
    return nodes.map((node) => node.key);
};

const dataOf = function (nodes) {
    return nodes.map((node) => node.data);
};

describe("BTree", () => {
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

    it("should pass null once for a missing subtree to _getMinKeyPos and _getMaxKeyPos", async () => {
        const tree = await newTree(2);
        for (const getKeyPos of [tree._getMinKeyPos, tree._getMaxKeyPos]) {
            const results = [];
            getKeyPos.call(tree, tree, null, (pos) => results.push(pos));
            expect(results).toEqual([null]);
        }
    });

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
