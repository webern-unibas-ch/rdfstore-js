const QueryPlan = require("../src/query_plan").QueryPlan;
const { engineWith, patternInput, queryRows, solutionRows } = require("./helpers/engine_helper");
const { assignedNames, duplicateNames, missingNames, mixinModules } = require("./helpers/mixin_helper");
const { rejection, settle } = require("./helpers/promises_helper");
const { blank, iri, NS, quad, unknownTerm, variable } = require("./helpers/term_helper");

// the modules that query_plan.js copies onto QueryPlan; query_plan_base.js holds the object itself
const mixins = mixinModules("query_plan_", ["query_plan_base.js"]);
// the functions query_plan.js defines itself, after the Object.assign
const coreNames = assignedNames("query_plan.js", "QueryPlan");

// a chain :a :p :b :p :c :q :d, and :e :r :f, which no pattern of the chain reaches
const DATA = ":a :p :b . :b :p :c . :c :q :d . :e :r :f";

// the triple pattern <subject> :<predicate> <object> in the default graph, as the parser gives it (without a graph:
// the planner reads every component as a term)
const pattern = (subject, predicate, object) => ({ subject, predicate: iri(NS.ex + predicate), object });

// a pattern with a term the engine can't normalize: executeBGPDatasets calls back with null for it under a graph
// variable with FROM NAMED graphs (no query reaches this)
const nullPattern = () => quad(variable("s"), unknownTerm(), variable("o"), variable("g"));
const NULL_QUERY = "SELECT * FROM NAMED <http://example/g1> {}";

// a plan as the planner builds it: its id (the numbers of its patterns, as _0_1_), variables and cost
const plan = (i, vars, cost) => ({ i, vars, cost });

// the patterns of a plan tree's leaves and the join variables of its join nodes, as { joins, leaves }
const planNodes = (tree) => {
    if (tree.right == null) {
        return { joins: [], leaves: [tree.left] };
    }
    const left = planNodes(tree.left);
    const right = planNodes(tree.right);
    return { joins: [...left.joins, tree.join, ...right.joins], leaves: [...left.leaves, ...right.leaves] };
};

// the callback functions as promises
const executeAndBGPsDPSizePromise = (engine, bgps, input) =>
    new Promise((resolve, reject) => {
        QueryPlan.executeAndBGPsDPSize(bgps, input.dataset, engine, input.env, settle(resolve, reject));
    });
// calls back with the result only
const executeBushyTreePromise = (engine, tree, input) =>
    new Promise((resolve) => {
        QueryPlan.executeBushyTree(tree, input.dataset, engine, input.env, resolve);
    });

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

    describe("#connected()", () => {
        describe("... should give true", () => {
            [
                { name: "for a shared variable", left: ["s", "o"], right: ["o", "x"] },
                { name: "for a shared blank node", left: ["blank:x", "o"], right: ["y", "blank:x"] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.connected({ vars: testCase.left }, { vars: testCase.right });

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false", () => {
            [
                { name: "for no shared variable", left: ["s", "o"], right: ["x", "y"] },
                { name: "for a variable whose name is the start of the other's", left: ["s", "o2"], right: ["o"] },
                { name: "for a plan without variables", left: ["s", "o"], right: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.connected({ vars: testCase.left }, { vars: testCase.right });

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#createJoinTree()", () => {
        it("... should join two plans on their shared variables", () => {
            const left = plan("_0_", ["s", "o"], 1);
            const right = plan("_1_", ["o", "x"], 2);

            const tree = QueryPlan.createJoinTree(left, right);

            expect(tree).toEqual({ left, right, cost: 3, i: "_0_1_", vars: ["s", "o", "x"], join: ["o"] });
        });

        it("... should name each pattern once in the id, sorted as strings", () => {
            const left = plan("_2_10_", ["s"], 1);
            const right = plan("_10_3_", ["s"], 1);

            const tree = QueryPlan.createJoinTree(left, right);

            expect(tree.i).toBe("_10_2_3_");
        });

        it("... should join on no variable for a variable whose name is the start of the other's", () => {
            const left = plan("_0_", ["s", "o2"], 1);
            const right = plan("_1_", ["o"], 1);

            const tree = QueryPlan.createJoinTree(left, right);

            expect(tree.join).toEqual([]);
            expect(tree.vars).toEqual(["s", "o2", "o"]);
        });
    });

    describe("#executeAndBGPsDPSize()", () => {
        // patterns: the triple patterns of the BGP; vars: the variables of the expected rows
        describe("... should give the solutions of all patterns", () => {
            [
                {
                    name: "for two patterns sharing a variable",
                    patterns: [pattern(variable("s"), "p", variable("o")), pattern(variable("o"), "p", variable("x"))],
                    vars: ["s", "o", "x"],
                    rows: ["s=a o=b x=c"],
                },
                {
                    name: "for a chain of three patterns",
                    patterns: [
                        pattern(variable("x"), "q", variable("y")),
                        pattern(variable("s"), "p", variable("o")),
                        pattern(variable("o"), "p", variable("x")),
                    ],
                    vars: ["s", "o", "x", "y"],
                    rows: ["s=a o=b x=c y=d"],
                },
                {
                    name: "for two patterns sharing a blank node",
                    patterns: [pattern(variable("s"), "p", blank("x")), pattern(blank("x"), "q", variable("y"))],
                    vars: ["s", "y"],
                    rows: ["s=b y=d"],
                },
                {
                    name: "for patterns without shared variables, as their cross product",
                    patterns: [pattern(variable("s"), "p", variable("o")), pattern(variable("x"), "r", variable("y"))],
                    vars: ["s", "o", "x", "y"],
                    rows: ["s=a o=b x=e y=f", "s=b o=c x=e y=f"],
                },
                {
                    name: "for a group without solutions, as an empty cross product",
                    patterns: [pattern(variable("s"), "p", variable("o")), pattern(variable("x"), "z", variable("y"))],
                    vars: ["s", "o", "x", "y"],
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, "SELECT * {}");

                    const solutions = await executeAndBGPsDPSizePromise(engine, testCase.patterns, input);
                    const rows = await solutionRows(engine, solutions, testCase.vars);

                    expect(rows).toEqual(jasmine.arrayWithExactContents(testCase.rows));
                });
            });
        });

        // the plan is the contract between the planner and executeBushyTree: the results don't show a plan that joins a
        // pattern twice or joins unconnected plans of a group by their cross product
        it("... should execute a plan that joins each pattern once, on shared variables", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");
            const bgps = [
                pattern(variable("x"), "q", variable("y")),
                pattern(variable("s"), "p", variable("o")),
                pattern(variable("o"), "p", variable("x")),
                pattern(variable("y"), "r", variable("z")),
            ];
            spyOn(QueryPlan, "executeBushyTree").and.callThrough();

            await executeAndBGPsDPSizePromise(engine, bgps, input);
            const { joins, leaves } = planNodes(QueryPlan.executeBushyTree.calls.first().args[0]);

            expect(leaves).toEqual(jasmine.arrayWithExactContents(bgps));
            expect(joins.length).toBe(3);
            expect(joins).not.toContain([]);
        });

        it("... should give null for no patterns", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");

            const solutions = await executeAndBGPsDPSizePromise(engine, [], input);

            expect(solutions).toBeNull();
        });

        it("... should pass on an error for a group whose patterns give null", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, NULL_QUERY);

            const err = await rejection(executeAndBGPsDPSizePromise(engine, [nullPattern()], input));

            expect(err && err.message).toBe("Error executing bushy tree");
        });

        describe("via a query", () => {
            it("... should give the cross product of patterns without shared variables", async () => {
                const engine = await engineWith(DATA);

                const rows = await queryRows(engine, "SELECT * { ?s :q ?o . ?x :r ?y }", ["s", "o", "x", "y"]);

                expect(rows).toEqual(["s=c o=d x=e y=f"]);
            });
        });
    });

    describe("#executeAndBGPsGroups()", () => {
        // the patterns the rows pick from by their number
        const PATTERNS = [
            pattern(variable("s"), "p", variable("o")),
            pattern(variable("s"), "p", variable("o2")),
            pattern(variable("p"), "p", variable("p2")),
            pattern(variable("m"), "p", variable("n2")),
            pattern(variable("p"), "p", variable("n2")),
            pattern(variable("m"), "p", variable("x")),
            pattern(blank("b"), "p", variable("y")),
            pattern(blank("b"), "q", variable("z")),
            pattern(iri(NS.ex + "a"), "p", iri(NS.ex + "b")),
        ];

        // patterns: the numbers of the input patterns in PATTERNS; groups: the positions of the input patterns in each
        // group, in order
        describe("... should group the patterns that share variables", () => {
            [
                { name: "for two patterns sharing a variable", patterns: [0, 1], groups: [[0, 1]] },
                { name: "for a pattern sharing no variable", patterns: [0, 1, 2], groups: [[0, 1], [2]] },
                { name: "for two patterns sharing no variable", patterns: [0, 1, 2, 3], groups: [[0, 1], [2], [3]] },
                {
                    name: "for a pattern that joins two groups, after the other groups",
                    patterns: [2, 3, 0, 4],
                    groups: [[2], [0, 1, 3]],
                },
                {
                    name: "for a pattern that shares a variable with a joined group",
                    patterns: [2, 3, 4, 5],
                    groups: [[0, 1, 2, 3]],
                },
                { name: "for two patterns sharing a blank node", patterns: [6, 7], groups: [[0, 1]] },
                { name: "for patterns without variables", patterns: [8, 8], groups: [[0], [1]] },
                { name: "for no patterns", patterns: [], groups: [] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const bgps = testCase.patterns.map((n) => ({ ...PATTERNS[n] }));

                    const groups = QueryPlan.executeAndBGPsGroups(bgps);

                    const expected = testCase.groups.map((group) => group.map((position) => bgps[position]));

                    expect(groups).toEqual(expected);
                });
            });
        });

        it("... should not group patterns by a variable whose name is the start of the other's", () => {
            const bgps = [pattern(variable("x"), "p", variable("o2")), pattern(variable("s"), "p", variable("o"))];

            const groups = QueryPlan.executeAndBGPsGroups(bgps);

            expect(groups).toEqual([[bgps[0]], [bgps[1]]]);
        });
    });

    describe("#executeBushyTree()", () => {
        it("... should match the pattern of a leaf", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");
            const tree = { left: pattern(variable("s"), "q", variable("o")), right: null };

            const solutions = await executeBushyTreePromise(engine, tree, input);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=c o=d"]);
        });

        it("... should match the pattern of a leaf on its right side (a form no caller builds)", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");
            const tree = { left: null, right: pattern(variable("s"), "q", variable("o")) };

            const solutions = await executeBushyTreePromise(engine, tree, input);
            const rows = await solutionRows(engine, solutions, ["s", "o"]);

            expect(rows).toEqual(["s=c o=d"]);
        });

        it("... should join the solutions of its subtrees on the join variables", async () => {
            const engine = await engineWith(DATA);
            const input = await patternInput(engine, "SELECT * {}");
            const tree = {
                left: { left: pattern(variable("s"), "p", variable("o")), right: null },
                right: { left: pattern(variable("o"), "q", variable("x")), right: null },
                join: ["o"],
            };

            const solutions = await executeBushyTreePromise(engine, tree, input);
            const rows = await solutionRows(engine, solutions, ["s", "o", "x"]);

            expect(rows).toEqual(["s=b o=c x=d"]);
        });

        // no query reaches these: see nullPattern
        describe("... should call back with null for a subtree that gives null", () => {
            // side: the subtree whose pattern gives null
            [
                { name: "on the left", side: "left" },
                { name: "on the right", side: "right" },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(DATA);
                    const input = await patternInput(engine, NULL_QUERY);
                    const tree = {
                        left: { left: pattern(variable("s"), "p", variable("o")), right: null },
                        right: { left: pattern(variable("s"), "p", variable("o")), right: null },
                        join: ["s", "o"],
                    };
                    tree[testCase.side] = { left: nullPattern(), right: null };

                    const solutions = await executeBushyTreePromise(engine, tree, input);

                    expect(solutions).toBeNull();
                });
            });
        });
    });

    describe("#intersectionSize()", () => {
        it("... should give 1 for plans sharing a pattern", () => {
            const result = QueryPlan.intersectionSize(plan("_0_1_"), plan("_1_2_"));

            expect(result).toBe(1);
        });

        describe("... should give 0", () => {
            [
                { name: "for plans without a shared pattern", left: "_0_1_", right: "_2_3_" },
                { name: "for a pattern number that starts with the other's", left: "_11_", right: "_1_" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.intersectionSize(plan(testCase.left), plan(testCase.right));

                    expect(result).toBe(0);
                });
            });
        });
    });
});
