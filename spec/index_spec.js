// src/index.mjs, the entry of the ES module bundle
describe("ES module entry", () => {
    it("should export promises by name", async () => {
        const mod = await import("../src/index.mjs");
        expect(typeof mod.promises.create).toBe("function");
        expect(mod.promises).toBe(mod.default.promises);
    });
});
