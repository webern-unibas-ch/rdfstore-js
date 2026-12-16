const QuadHelper = require("./quad_helper");

describe("QuadHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QuadHelper).sort();

        expect(names).toEqual(["components", "keyRow"]);
    });

    describe("#components()", () => {
        it("... should name the components", () => {
            const quad = QuadHelper.components(1, "p", 3, 0);

            expect(quad).toEqual({ subject: 1, predicate: "p", object: 3, graph: 0 });
        });
    });

    describe("#keyRow()", () => {
        it("... should join the components in the order subject, predicate, object, graph", () => {
            const row = QuadHelper.keyRow({ graph: 0, object: 3, predicate: 2, subject: 1 });

            expect(row).toBe("1 2 3 0");
        });
    });
});
