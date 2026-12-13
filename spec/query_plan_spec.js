const QueryPlan = require("../src/query_plan").QueryPlan;
const { assignedNames, duplicateNames, missingNames, mixinModules } = require("./helpers/mixin_helper");
const { iri, NS, variable } = require("./helpers/term_helper");

// the modules that query_plan.js copies onto QueryPlan; query_plan_base.js holds the object itself
const mixins = mixinModules("query_plan_", ["query_plan_base.js"]);
// the functions query_plan.js defines itself, after the Object.assign
const coreNames = assignedNames("query_plan.js", "QueryPlan");

const pred = iri(NS.ex + "p");

describe("QueryPlan", () => {
    it("... should provide its functions", () => {
        const names = [...coreNames].sort();

        expect(names).toEqual([
            "connected",
            "createJoinTree",
            "executeAndBGPsDPSize",
            "executeAndBGPsGroups",
            "executeBushyTree",
            "intersectionSize",
        ]);
    });

    // Object.assign silently overwrites a name defined twice, and query_plan.js defines its own functions after it
    describe("mixin modules", () => {
        it("... should define each function name in one module only", () => {
            const duplicates = duplicateNames([{ file: "query_plan.js", names: coreNames }, ...mixins]);

            expect(coreNames.length).toBeGreaterThan(0);
            expect(mixins.length).toBeGreaterThan(0);
            expect(duplicates).toEqual([]);
        });

        // a module that assigns to QueryPlan itself bypasses the other checks
        it("... should assign no function to QueryPlan directly", () => {
            const assigned = mixins.flatMap((mixin) => assignedNames(mixin.file, "QueryPlan"));

            expect(assigned).toEqual([]);
        });

        it("... should put every module function on QueryPlan unchanged", () => {
            const missing = missingNames(QueryPlan, mixins);

            expect(missing).toEqual([]);
        });
    });

    describe("#executeAndBGPsGroups()", () => {
        it("should group BGPs sharing variables", () => {
            let dataIn = [
                { subject: variable("s"), predicate: pred, object: variable("o") },

                { subject: variable("s"), predicate: pred, object: variable("o2") },
            ];

            let solution = QueryPlan.executeAndBGPsGroups(dataIn);

            expect(solution.length).toBe(1);
            expect(solution[0].length).toBe(2);

            dataIn = [
                { subject: variable("s"), predicate: pred, object: variable("o") },

                { subject: variable("s"), predicate: pred, object: variable("o2") },

                { subject: variable("p"), predicate: pred, object: variable("p2") },
            ];

            solution = QueryPlan.executeAndBGPsGroups(dataIn);
            expect(solution.length).toBe(2);
            expect(solution[0].length).toBe(2);
            expect(solution[1].length).toBe(1);

            dataIn = [
                { subject: variable("s"), predicate: pred, object: variable("o") },

                { subject: variable("s"), predicate: pred, object: variable("o2") },

                { subject: variable("p"), predicate: pred, object: variable("p2") },

                { subject: variable("m"), predicate: pred, object: variable("n2") },
            ];

            solution = QueryPlan.executeAndBGPsGroups(dataIn);
            expect(solution.length).toBe(3);
            expect(solution[0].length).toBe(2);
            expect(solution[1].length).toBe(1);
            expect(solution[2].length).toBe(1);

            dataIn = [
                { subject: variable("s"), predicate: pred, object: variable("o") },

                { subject: variable("s"), predicate: pred, object: variable("o2") },

                { subject: variable("p"), predicate: pred, object: variable("p2") },

                { subject: variable("m"), predicate: pred, object: variable("n2") },

                { subject: variable("p"), predicate: pred, object: variable("n2") },
            ];

            solution = QueryPlan.executeAndBGPsGroups(dataIn);
            expect(solution.length).toBe(2);
            expect(solution[0].length).toBe(2);
            expect(solution[1].length).toBe(3);
        });
    });
});
