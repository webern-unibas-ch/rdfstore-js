// src/index.mjs, the entry of the ES module bundle
describe("ES module entry", () => {
    it("... should provide its functions", async () => {
        const entry = await import("../src/index.mjs");
        const names = Object.keys(entry).sort();

        expect(names).toEqual(["Store", "connect", "create", "default", "promises"]);
    });

    it("... should export the functions of the default export by name", async () => {
        const { default: rdfstore, ...named } = await import("../src/index.mjs");

        expect(named).toEqual({ ...rdfstore });
    });
});
