const btree = require("../src/btree");
const { walkTree } = require("./helpers/engine");

const shuffle = function (o) {
    for (let i = o.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const x = o[i];
        o[i] = o[j];
        o[j] = x;
    }
    return o;
};

const newTree = function (order) {
    return new Promise(function (resolve) {
        new btree.Tree(order, resolve);
    });
};

const insert = function (tree, key, data) {
    return new Promise(function (resolve) {
        tree.insert(key, data, resolve);
    });
};

const search = function (tree, key) {
    return new Promise(function (resolve) {
        tree.search(key, resolve);
    });
};

const remove = function (tree, key) {
    return new Promise(function (resolve) {
        tree.delete(key, resolve);
    });
};

describe("BTree", function () {
    it("should find inserted data and walk through it", async function () {
        const tree = await newTree(2);
        for (const i of [11, 2, 14, 15, 1, 7, 5, 8, 4, 6, 3]) await insert(tree, i, i);
        const result = await search(tree, 6);
        expect(result).toBe(6);

        const found = await walkTree(tree);
        const mustFind = [1, 2, 3, 4, 5, 6, 7, 8, 11, 14, 15];
        for (let i = 0; i < found.length; i++) {
            expect("" + found[i].key).toBe("" + mustFind[i]);
            expect(found[i].data).toBe(mustFind[i]);
        }
        expect(found.length).toBe(mustFind.length);
    });

    it("should delete inserted data", async function () {
        const tree = await newTree(2);
        for (const i of [9, 2, 10, 11, 1, 7, 5, 8, 14, 15, 4, 6, 3]) await insert(tree, i, i);
        const result = await search(tree, 9);
        expect(result).toBe(9);

        let mustFind = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15];
        let found = await walkTree(tree);
        for (let i = 0; i < mustFind.length; i++) {
            expect("" + found[i].key).toBe("" + mustFind[i]);
            expect(found[i].data).toBe(mustFind[i]);
        }
        expect(found.length).toBe(mustFind.length);

        await remove(tree, 9);
        mustFind = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 14, 15];
        found = await walkTree(tree);
        for (let i = 0; i < mustFind.length; i++) {
            expect(mustFind[i]).toBe(found[i].data);
        }

        await remove(tree, 3);
        mustFind = [1, 2, 4, 5, 6, 7, 8, 10, 11, 14, 15];
        found = await walkTree(tree);
        for (let i = 0; i < mustFind.length; i++) {
            expect(mustFind[i]).toBe(found[i].data);
        }

        for (const e of mustFind) await remove(tree, e);
        found = await walkTree(tree);
        expect(found.length).toBe(0);
    });

    it("should insert and delete large collections", async function () {
        const maxData = 10000;
        const data = [];
        for (let j = 0; j < maxData; j++) data.push(j);
        shuffle(data);

        const tree = await newTree(2);
        for (const key of data) await insert(tree, key, key);
        for (const key of data) await remove(tree, key);
        const found = await walkTree(tree);
        expect(found.length).toBe(0);
    });

    it("should update a key", async function () {
        const tree = await newTree(2);
        await insert(tree, 1, 5);
        let val = await search(tree, 1);
        expect(val).toBe(5);

        await insert(tree, 1, 55);
        val = await search(tree, 1);
        expect(val).toBe(55);
    });

    [2, 3, 5].forEach(function (order) {
        it(
            "should replace the data of an existing key instead of adding a duplicate (order " + order + ")",
            async function () {
                const keys = [];
                for (let i = 1; i <= 20; i++) keys.push(i);
                const tree = await newTree(order);
                for (const key of keys) await insert(tree, key, key);
                // the keys sit in leaves and in inner nodes
                for (const key of keys) await insert(tree, key, key * 10);
                const found = await walkTree(tree);
                expect(
                    found.map(function (node) {
                        return node.key;
                    }),
                ).toEqual(keys);
                found.forEach(function (node) {
                    expect(node.data).toBe(node.key * 10);
                });

                for (const key of keys) await remove(tree, key);
                const left = (await walkTree(tree)).length;
                expect(left).toBe(0);
            },
        );
    });
});
