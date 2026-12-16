const QuadBackendModule = require("../src/quad_backend");
const { NodeKey, Pattern } = require("../src/quad_index");

const { walkTree } = require("./helpers/lexicon_helper");

const QuadBackend = QuadBackendModule.QuadBackend;

// the four components of a quad: OIDs (numbers), in a pattern also variables (strings)
const components = (subject, predicate, object, graph) => ({ subject, predicate, object, graph });

const keyRow = (key) => [key.subject, key.predicate, key.object, key.graph].join(" ");

// "s p o g" per quad for each index of the backend, in the order of the index
const indexRows = async (backend) => {
    const rows = {};
    for (const indexKey of Object.keys(backend.indexMap)) {
        const nodes = await walkTree(backend.indexMap[indexKey]);
        rows[indexKey] = nodes.map((node) => keyRow(node.key));
    }
    return rows;
};

// a backend with the quads, each given as [s, p, o, g]
const backendWith = async (quads) => {
    const backend = await constructorPromise({ treeOrder: 2 });
    for (const quad of quads) await indexPromise(backend, new NodeKey(components(...quad)));
    return backend;
};

// the callback methods as promises
const constructorPromise = (configuration) =>
    new Promise((resolve) => {
        new QuadBackend(configuration, resolve);
    });
const clearPromise = (backend) =>
    new Promise((resolve) => {
        backend.clear(resolve);
    });
const deletePromise = (backend, quad) =>
    new Promise((resolve) => {
        backend.delete(quad, resolve);
    });
const indexPromise = (backend, quad) =>
    new Promise((resolve) => {
        backend.index(quad, resolve);
    });
const rangePromise = (backend, pattern) =>
    new Promise((resolve) => {
        backend.range(pattern, resolve);
    });
const searchPromise = (backend, quad) =>
    new Promise((resolve) => {
        backend.search(quad, resolve);
    });

describe("QuadBackend", () => {
    it("... should provide its functions", () => {
        const exported = Object.keys(QuadBackendModule);
        // the methods first, then the internal one ("_"), in alphabetical order
        const methods = Object.keys(QuadBackend.prototype).sort(
            (a, b) => Number(a.startsWith("_")) - Number(b.startsWith("_")) || a.localeCompare(b),
        );

        expect(exported).toEqual(["QuadBackend"]);
        expect(methods).toEqual(["clear", "delete", "index", "range", "search", "_indexForPattern"]);
    });

    describe("#constructor()", () => {
        it("... should create an empty index per component order", async () => {
            const backend = await constructorPromise({ treeOrder: 3 });

            const rows = await indexRows(backend);
            const orders = Object.values(backend.indexMap).map((index) => index.order);
            const componentOrders = Object.values(backend.indexMap).map((index) => index.componentOrder);
            expect(rows).toEqual({ SPOG: [], GP: [], OGS: [], POG: [], GSP: [], OS: [] });
            expect(orders).toEqual([3, 3, 3, 3, 3, 3]);
            expect(componentOrders).toEqual([
                ["subject", "predicate", "object", "graph"],
                ["graph", "predicate", "subject", "object"],
                ["object", "graph", "subject", "predicate"],
                ["predicate", "object", "graph", "subject"],
                ["graph", "subject", "predicate", "object"],
                ["object", "subject", "predicate", "graph"],
            ]);
        });

        it("... should create only the indices of the configuration", async () => {
            const backend = await constructorPromise({ treeOrder: 2, index: ["SPOG", "OS"] });

            const rows = await indexRows(backend);
            expect(rows).toEqual({ SPOG: [], OS: [] });
        });
    });

    describe("#clear()", () => {
        it("... should empty every index and keep its orders", async () => {
            const backend = await backendWith([[1, 2, 3, 4]]);
            const componentOrders = Object.values(backend.indexMap).map((index) => index.componentOrder);

            const result = await clearPromise(backend);

            const rows = await indexRows(backend);
            const orders = Object.values(backend.indexMap).map((index) => index.order);
            const clearedOrders = Object.values(backend.indexMap).map((index) => index.componentOrder);
            expect(result).toBe(true);
            expect(rows).toEqual({ SPOG: [], GP: [], OGS: [], POG: [], GSP: [], OS: [] });
            expect(orders).toEqual([2, 2, 2, 2, 2, 2]);
            expect(clearedOrders).toEqual(componentOrders);
        });
    });

    describe("#delete()", () => {
        it("... should delete the quad from every index", async () => {
            const backend = await backendWith([
                [1, 2, 3, 4],
                [5, 6, 7, 8],
            ]);

            const result = await deletePromise(backend, new NodeKey(components(1, 2, 3, 4)));

            const rows = await indexRows(backend);
            expect(result).toBe(true);
            expect(rows).toEqual({
                SPOG: ["5 6 7 8"],
                GP: ["5 6 7 8"],
                OGS: ["5 6 7 8"],
                POG: ["5 6 7 8"],
                GSP: ["5 6 7 8"],
                OS: ["5 6 7 8"],
            });
        });

        it("... should call back true for a quad the backend does not hold", async () => {
            const backend = await backendWith([[1, 2, 3, 4]]);

            const result = await deletePromise(backend, new NodeKey(components(1, 2, 3, 5)));

            const rows = await indexRows(backend);
            expect(result).toBe(true);
            expect(rows.SPOG).toEqual(["1 2 3 4"]);
        });
    });

    describe("#index()", () => {
        it("... should insert the quad into every index, sorted by its component order", async () => {
            const backend = await backendWith([
                [1, 3, 2, 2],
                [2, 2, 3, 1],
            ]);

            const result = await indexPromise(backend, new NodeKey(components(3, 1, 1, 3)));

            const rows = await indexRows(backend);
            expect(result).toBe(true);
            expect(rows).toEqual({
                SPOG: ["1 3 2 2", "2 2 3 1", "3 1 1 3"],
                GP: ["2 2 3 1", "1 3 2 2", "3 1 1 3"],
                OGS: ["3 1 1 3", "1 3 2 2", "2 2 3 1"],
                POG: ["3 1 1 3", "2 2 3 1", "1 3 2 2"],
                GSP: ["2 2 3 1", "1 3 2 2", "3 1 1 3"],
                OS: ["3 1 1 3", "1 3 2 2", "2 2 3 1"],
            });
        });
    });

    describe("#range()", () => {
        // one pattern per index; the quads that don't match differ in one bound component each
        describe("... should give the quads that match the pattern", () => {
            [
                {
                    name: "for a bound subject",
                    pattern: components(1, "p", "o", "g"),
                    rows: ["1 1 1 1", "1 1 1 2", "1 1 2 1", "1 2 1 1"],
                },
                {
                    name: "for a bound predicate and graph",
                    pattern: components("s", 1, "o", 1),
                    rows: ["1 1 1 1", "1 1 2 1", "2 1 1 1"],
                },
                {
                    name: "for a bound object and graph",
                    pattern: components("s", "p", 1, 1),
                    rows: ["1 1 1 1", "1 2 1 1", "2 1 1 1"],
                },
                {
                    name: "for a bound predicate and object",
                    pattern: components("s", 1, 1, "g"),
                    rows: ["1 1 1 1", "1 1 1 2", "2 1 1 1"],
                },
                {
                    name: "for a bound subject and graph",
                    pattern: components(1, "p", "o", 1),
                    rows: ["1 1 1 1", "1 1 2 1", "1 2 1 1"],
                },
                {
                    name: "for a bound subject and object",
                    pattern: components(1, "p", 1, "g"),
                    rows: ["1 1 1 1", "1 1 1 2", "1 2 1 1"],
                },
                { name: "for no match", pattern: components(3, "p", "o", "g"), rows: [] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = await backendWith([
                        [1, 1, 1, 1],
                        [2, 1, 1, 1],
                        [1, 2, 1, 1],
                        [1, 1, 2, 1],
                        [1, 1, 1, 2],
                    ]);

                    const keys = await rangePromise(backend, new Pattern(testCase.pattern));

                    const rows = keys.map(keyRow).sort();
                    expect(rows).toEqual(testCase.rows);
                });
            });
        });
    });

    describe("#search()", () => {
        it("... should give true for a quad of the backend", async () => {
            const backend = await backendWith([[1, 2, 3, 4]]);

            const found = await searchPromise(backend, new NodeKey(components(1, 2, 3, 4)));

            expect(found).toBe(true);
        });

        it("... should give false for a quad the backend does not hold", async () => {
            const backend = await backendWith([[1, 2, 3, 4]]);

            const found = await searchPromise(backend, new NodeKey(components(1, 2, 3, 5)));

            expect(found).toBe(false);
        });
    });

    describe("#_indexForPattern()", () => {
        describe("... should choose an index that starts with the bound components", () => {
            [
                { name: "for variables only", pattern: components("s", "p", "o", "g"), index: "SPOG" },
                { name: "for subject", pattern: components(1, "p", "o", "g"), index: "SPOG" },
                { name: "for subject and predicate", pattern: components(1, 2, "o", "g"), index: "SPOG" },
                { name: "for subject, predicate and object", pattern: components(1, 2, 3, "g"), index: "SPOG" },
                { name: "for all components", pattern: components(1, 2, 3, 4), index: "SPOG" },
                { name: "for graph", pattern: components("s", "p", "o", 4), index: "GP" },
                { name: "for predicate and graph", pattern: components("s", 2, "o", 4), index: "GP" },
                { name: "for subject, predicate and graph", pattern: components(1, 2, "o", 4), index: "GP" },
                { name: "for object", pattern: components("s", "p", 3, "g"), index: "OGS" },
                { name: "for object and graph", pattern: components("s", "p", 3, 4), index: "OGS" },
                { name: "for subject, object and graph", pattern: components(1, "p", 3, 4), index: "OGS" },
                { name: "for predicate", pattern: components("s", 2, "o", "g"), index: "POG" },
                { name: "for predicate and object", pattern: components("s", 2, 3, "g"), index: "POG" },
                { name: "for predicate, object and graph", pattern: components("s", 2, 3, 4), index: "POG" },
                { name: "for subject and graph", pattern: components(1, "p", "o", 4), index: "GSP" },
                { name: "for subject and object", pattern: components(1, "p", 3, "g"), index: "OS" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const backend = await constructorPromise({ treeOrder: 2 });

                    const index = backend._indexForPattern(new Pattern(testCase.pattern));

                    expect(index).toBe(testCase.index);
                });
            });
        });
    });
});
