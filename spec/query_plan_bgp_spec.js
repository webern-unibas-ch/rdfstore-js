const QueryPlanBgp = require("../src/query_plan_bgp");

describe("QueryPlanBgp", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryPlanBgp).sort();

        expect(names).toEqual([
            "buildBindingsFromRange",
            "executeBGPDatasets",
            "executeEmptyJoinBGP",
            "variablesInBGP",
        ]);
    });
});
