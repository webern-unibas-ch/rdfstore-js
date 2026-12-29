const { QueryPlan } = require("../../src/query_plan/query_plan");
const QueryPlanBindings = require("../../src/query_plan/query_plan_bindings");

const { engineWith, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { iri, literal, NS, variable: varTerm } = require("../helpers/term_helper");

describe("QueryPlanBindings", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(QueryPlanBindings);

        expect(names).toEqual({
            exported: [
                "areCompatibleBindings",
                "augmentMissingBindings",
                "crossProductBindings",
                "distinctUnionBindings",
                "hashJoinBindings",
                "joinBindings",
                "joinBindings2",
                "leftOuterJoinBindings",
                "mergeBindings",
                "minusBindings",
                "unionBindings",
                "unionManyBindings",
                "valuesBindings",
                "variablesOf",
            ],
        });
    });

    describe("#areCompatibleBindings()", () => {
        // numbers are OIDs, term objects values that are no OIDs (e.g. BIND results)
        describe("... should give true", () => {
            [
                { name: "for the same OID", left: { x: 1 }, right: { x: 1 } },
                { name: "for an unbound left value", left: { x: null }, right: { x: 1 } },
                { name: "for an unbound right value", left: { x: 1 }, right: { x: null } },
                { name: "for a variable absent on the right", left: { x: 1 }, right: { y: 2 } },
                {
                    name: "for two objects of the same IRI",
                    left: { x: iri(NS.ex + "a") },
                    right: { x: iri(NS.ex + "a") },
                },
                { name: "for two objects of the same literal", left: { x: literal("a") }, right: { x: literal("a") } },
                {
                    name: "for two objects of the same typed literal",
                    left: { x: literal("1", NS.xsd + "integer") },
                    right: { x: literal("1", NS.xsd + "integer") },
                },
                {
                    name: "for two objects of the same literal with a language tag",
                    left: { x: literal("a", null, "en") },
                    right: { x: literal("a", null, "en") },
                },
                {
                    name: "for a literal without type and language tag and its parser form with null for both",
                    left: { x: literal("a") },
                    right: { x: { token: "literal", value: "a", type: null, lang: null } },
                },
                {
                    name: "for the same value as a number and as a string",
                    left: { x: literal(1, NS.xsd + "integer") },
                    right: { x: literal("1", NS.xsd + "integer") },
                },
                {
                    name: "for a computed number and its stored form",
                    left: { x: literal(Number.POSITIVE_INFINITY, NS.xsd + "double") },
                    right: { x: literal("INF", NS.xsd + "double") },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.areCompatibleBindings(testCase.left, testCase.right);

                    expect(result).toBe(true);
                });
            });
        });

        describe("... should give false", () => {
            [
                { name: "for different OIDs", left: { x: 1 }, right: { x: 2 } },
                { name: "for an OID and a term", left: { x: 1 }, right: { x: literal("1") } },
                { name: "for a term and an OID", left: { x: literal("1") }, right: { x: 1 } },
                {
                    name: "for an IRI and a literal of the same value",
                    left: { x: iri(NS.ex + "a") },
                    right: { x: literal(NS.ex + "a") },
                },
                { name: "for literals of different values", left: { x: literal("a") }, right: { x: literal("b") } },
                {
                    name: "for literals of different types",
                    left: { x: literal("1", NS.xsd + "integer") },
                    right: { x: literal("1", NS.xsd + "decimal") },
                },
                {
                    name: "for literals of different language tags",
                    left: { x: literal("a", null, "en") },
                    right: { x: literal("a", null, "de") },
                },
                {
                    name: "for a literal with a language tag and one without",
                    left: { x: literal("a", null, "en") },
                    right: { x: literal("a") },
                },
                { name: "for one variable of several that differs", left: { x: 1, y: 2 }, right: { x: 1, y: 3 } },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.areCompatibleBindings(testCase.left, testCase.right);

                    expect(result).toBe(false);
                });
            });
        });
    });

    describe("#augmentMissingBindings()", () => {
        it("... should add the variables of the right solution as null", () => {
            const result = QueryPlan.augmentMissingBindings({ x: 1 }, { y: 2, z: 3 });

            expect(result).toEqual({ x: 1, y: null, z: null });
        });

        it("... should keep the bound values of the left solution", () => {
            const result = QueryPlan.augmentMissingBindings({ x: 1 }, { x: 2 });

            expect(result).toEqual({ x: 1 });
        });

        it("... should change the left solution and return it", () => {
            const left = { x: 1 };

            const result = QueryPlan.augmentMissingBindings(left, { y: 2 });

            expect(result).toBe(left);
            expect(left).toEqual({ x: 1, y: null });
        });
    });

    describe("#crossProductBindings()", () => {
        it("... should merge each left solution with each right solution, in the left order", () => {
            const result = QueryPlan.crossProductBindings([{ x: 1 }, { x: 2 }], [{ y: 3 }, { y: 4 }]);

            expect(result).toEqual([
                { x: 1, y: 3 },
                { x: 1, y: 4 },
                { x: 2, y: 3 },
                { x: 2, y: 4 },
            ]);
        });

        it("... should give no solutions for an empty side", () => {
            const result = QueryPlan.crossProductBindings([{ x: 1 }], []);

            expect(result).toEqual([]);
        });
    });

    describe("#distinctUnionBindings()", () => {
        it("... should give a solution of several lists once, in the order of first appearance", () => {
            const result = QueryPlan.distinctUnionBindings([
                [{ x: 1 }, { x: 2 }],
                [{ x: 2 }, { x: 3 }],
            ]);

            expect(result).toEqual([{ x: 1 }, { x: 2 }, { x: 3 }]);
        });

        it("... should take solutions with their variables in another order as the same", () => {
            const result = QueryPlan.distinctUnionBindings([[{ x: 1, y: 2 }], [{ y: 2, x: 1 }]]);

            expect(result).toEqual([{ x: 1, y: 2 }]);
        });

        it("... should keep solutions with the same values for different variables", () => {
            const result = QueryPlan.distinctUnionBindings([[{ x: 1 }], [{ y: 1 }]]);

            expect(result).toEqual([{ x: 1 }, { y: 1 }]);
        });
    });

    describe("#hashJoinBindings()", () => {
        // Reference implementations: nested loops over areCompatibleBindings. The hash join must return the
        // same rows in the same order. An unmatched left solution gets every variable of the right side as null.
        // Note: they keep the nested-loop join that hashJoinBindings replaced (7fe3894), which src/ no longer
        // has. When this spec/src file is refactored, the random comparison may give way to a table of the edge cases
        // (absent, null, 0, false, equal terms, shared and disjoint variables) or an exhaustive small domain.
        const nestedLoopJoin = function (bindingsA, bindingsB) {
            const result = [];
            for (const bindingA of bindingsA) {
                for (const bindingB of bindingsB) {
                    if (QueryPlan.areCompatibleBindings(bindingA, bindingB)) {
                        result.push(QueryPlan.mergeBindings(bindingA, bindingB));
                    }
                }
            }
            return result;
        };

        const nestedLoopLeftOuterJoin = function (bindingsA, bindingsB) {
            const result = [];
            for (const bindingA of bindingsA) {
                let matched = false;
                for (const bindingB of bindingsB) {
                    if (QueryPlan.areCompatibleBindings(bindingA, bindingB)) {
                        matched = true;
                        result.push(QueryPlan.mergeBindings(bindingA, bindingB));
                    }
                }
                if (matched === false) {
                    for (const bindingB of bindingsB) {
                        QueryPlan.augmentMissingBindings(bindingA, bindingB);
                    }
                    result.push(bindingA);
                }
            }
            return result;
        };

        // Deterministic PRNG (mulberry32), so a failing case can be reproduced.
        const makeRandom = function (seed) {
            return function () {
                seed = (seed + 0x6d2b79f5) | 0;
                let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        };

        // Two separate objects stand in for BIND results: the same RDF term.
        const oddValues = [null, literal("a"), literal("a"), false, "1"];

        const randomRows = function (random, vars, count) {
            const rows = [];
            for (let i = 0; i < count; i++) {
                const row = {};
                for (const variable of vars) {
                    const r = random();
                    if (r < 0.1) {
                        continue; // variable absent
                    } else if (r < 0.25) {
                        row[variable] = oddValues[Math.floor(random() * oddValues.length)];
                    } else {
                        row[variable] = Math.floor(random() * 4); // small OID range, includes 0
                    }
                }
                rows.push(row);
            }
            return rows;
        };

        // augmentMissingBindings mutates the left rows, so each implementation gets its own copies.
        const copyRows = (rows) => rows.map((row) => ({ ...row }));

        // pairs of random solution lists over variable sets that share all, some or no variables
        const randomPairs = function (seed, count) {
            const random = makeRandom(seed);
            const varSets = [["s", "x"], ["x", "y"], ["x", "y", "z"], ["s"], []];
            const pairs = [];
            for (let n = 0; n < count; n++) {
                const varsA = varSets[Math.floor(random() * varSets.length)];
                const varsB = varSets[Math.floor(random() * varSets.length)];
                const rowsA = randomRows(random, varsA, Math.floor(random() * 8));
                const rowsB = randomRows(random, varsB, Math.floor(random() * 8));
                pairs.push({ rowsA, rowsB });
            }
            return pairs;
        };

        const pairs = randomPairs(4711, 3000);

        // a property spec: one call per random pair, the failing pair named in the message
        [
            {
                name: "... should give the rows of a nested-loop join, in its order",
                leftOuter: false,
                reference: nestedLoopJoin,
            },
            {
                name: "... should give the rows of a nested-loop left outer join, in its order",
                leftOuter: true,
                reference: nestedLoopLeftOuterJoin,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                pairs.forEach((pair, index) => {
                    const result = QueryPlan.hashJoinBindings(
                        copyRows(pair.rowsA),
                        copyRows(pair.rowsB),
                        testCase.leftOuter,
                    );
                    const expected = testCase.reference(copyRows(pair.rowsA), copyRows(pair.rowsB));

                    expect(result)
                        .withContext("pair " + index)
                        .toEqual(expected);
                });
            });
        });

        it("... should compare bound rows only with the rows sharing their key", () => {
            const left = Array.from({ length: 2000 }, (_, i) => ({ s: i, o: 100000 + i }));
            const right = Array.from({ length: 1000 }, (_, i) => ({ s: i * 2, x: 200000 + i }));
            spyOn(QueryPlan, "areCompatibleBindings").and.callThrough();

            const result = QueryPlan.hashJoinBindings(left, right, true);
            const comparisons = QueryPlan.areCompatibleBindings.calls.count();

            expect(result.length).toBe(2000);
            expect(result[0]).toEqual({ s: 0, o: 100000, x: 200000 });
            expect(result[1]).toEqual({ s: 1, o: 100001, x: null });
            // one candidate per matched left row; a nested loop makes 2000 * 1000 comparisons
            expect(comparisons).toBe(1000);
        });

        it("... should join the right rows of the key and those without an OID key in the right order", () => {
            const right = [
                { x: null, y: 10 },
                { x: 1, y: 11 },
                { y: 12 },
                { x: 1, y: 13 },
                { x: 2, y: 14 },
                { x: literal("a"), y: 15 },
            ];

            const result = QueryPlan.hashJoinBindings([{ x: 1 }], right, false);

            expect(result).toEqual([
                { x: 1, y: 10 },
                { x: 1, y: 11 },
                { x: 1, y: 12 },
                { x: 1, y: 13 },
            ]);
        });

        it("... should compare a left row without an OID key with every right row", () => {
            const result = QueryPlan.hashJoinBindings(
                [{ x: null }],
                [
                    { x: 1, y: 10 },
                    { x: 2, y: 11 },
                ],
                false,
            );

            expect(result).toEqual([
                { x: 1, y: 10 },
                { x: 2, y: 11 },
            ]);
        });

        it("... should give the cross product for sides without shared variables", () => {
            const result = QueryPlan.hashJoinBindings([{ x: 1 }, { x: 2 }], [{ y: 3 }], false);

            expect(result).toEqual([
                { x: 1, y: 3 },
                { x: 2, y: 3 },
            ]);
        });

        it("... should map each merged solution to the left solution it came from", () => {
            const left = [{ x: 1 }, { x: 2 }];
            const leftSolutions = new Map();

            const result = QueryPlan.hashJoinBindings(left, [{ x: 2, y: 3 }], false, leftSolutions);
            const source = leftSolutions.get(result[0]);

            expect(result).toEqual([{ x: 2, y: 3 }]);
            expect(leftSolutions.size).toBe(1);
            expect(source).toBe(left[1]);
        });
    });

    describe("#joinBindings()", () => {
        it("... should leave out the unmatched left solutions", () => {
            const result = QueryPlan.joinBindings([{ x: 1 }, { x: 2 }], [{ x: 1, y: 3 }]);

            expect(result).toEqual([{ x: 1, y: 3 }]);
        });

        describe("... should treat an unbound variable as compatible", () => {
            [
                { name: "for an unbound left value", left: [{ x: null }], right: [{ x: 5 }], rows: [{ x: 5 }] },
                // a bound value is not overwritten by an unbound one
                {
                    name: "for an unbound right value",
                    left: [{ x: 5 }],
                    right: [{ x: null, y: 1 }],
                    rows: [{ x: 5, y: 1 }],
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.joinBindings(testCase.left, testCase.right);

                    expect(result).toEqual(testCase.rows);
                });
            });
        });

        it("... should join values that are no OIDs as the same RDF term", () => {
            const result = QueryPlan.joinBindings([{ k: literal("a") }], [{ k: literal("a"), s: 1 }]);

            expect(result).toEqual([{ k: literal("a"), s: 1 }]);
        });

        describe("... should not join a value that is no OID with a different one", () => {
            [
                { name: "for a literal with a language tag", left: literal("a"), right: literal("a", null, "en") },
                { name: "for an OID", left: literal("a"), right: 1 },
                // a key of value and language tag as one string would take them as the same
                {
                    name: "for a literal whose value is the other's value and language tag",
                    left: literal("chat", null, "fr"),
                    right: literal("chatfr"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.joinBindings([{ k: testCase.left }], [{ k: testCase.right }]);

                    expect(result).toEqual([]);
                });
            });
        });
    });

    describe("#joinBindings2()", () => {
        it("... should join on one variable", () => {
            const result = QueryPlan.joinBindings2(
                ["x"],
                [
                    { x: 1, a: 10 },
                    { x: 2, a: 11 },
                ],
                [{ x: 1, b: 12 }],
            );

            expect(result).toEqual([{ x: 1, a: 10, b: 12 }]);
        });

        it("... should join on two variables", () => {
            const result = QueryPlan.joinBindings2(
                ["x", "y"],
                [
                    { x: 1, y: 2, a: 10 },
                    { x: 1, y: 3, a: 11 },
                ],
                [{ x: 1, y: 3, b: 12 }],
            );

            expect(result).toEqual([{ x: 1, y: 3, a: 11, b: 12 }]);
        });

        it("... should join on three variables", () => {
            const result = QueryPlan.joinBindings2(
                ["x", "y", "z"],
                [
                    { x: 1, y: 2, z: 3, a: 10 },
                    { x: 1, y: 2, z: 4, a: 11 },
                ],
                [{ x: 1, y: 2, z: 4, b: 12 }],
            );

            expect(result).toEqual([{ x: 1, y: 2, z: 4, a: 11, b: 12 }]);
        });

        describe("... should give no solutions for an unmatched variable", () => {
            [
                { name: "for an unmatched first variable", left: [{ x: 1, y: 2 }], right: [{ x: 3, y: 2 }] },
                // the right solution's second value is the left solution's first one
                {
                    name: "for an unmatched first variable whose second value is a first value on the left",
                    left: [{ x: 1, y: 2 }],
                    right: [{ x: 3, y: 1 }],
                },
                { name: "for an unmatched last variable", left: [{ x: 1, y: 2 }], right: [{ x: 1, y: 3 }] },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.joinBindings2(["x", "y"], testCase.left, testCase.right);

                    expect(result).toEqual([]);
                });
            });
        });

        it("... should join a right solution with every left solution of its key, in the left order", () => {
            const result = QueryPlan.joinBindings2(
                ["x"],
                [
                    { x: 1, a: 10 },
                    { x: 1, a: 11 },
                ],
                [{ x: 1, b: 12 }],
            );

            expect(result).toEqual([
                { x: 1, a: 10, b: 12 },
                { x: 1, a: 11, b: 12 },
            ]);
        });

        it("... should give the solutions in the order of the right side", () => {
            const result = QueryPlan.joinBindings2(
                ["x"],
                [
                    { x: 1, a: 10 },
                    { x: 2, a: 11 },
                ],
                [
                    { x: 2, b: 12 },
                    { x: 1, b: 13 },
                ],
            );

            expect(result).toEqual([
                { x: 2, a: 11, b: 12 },
                { x: 1, a: 10, b: 13 },
            ]);
        });

        describe("via a query", () => {
            describe("... should join two patterns on both their variables", () => {
                // rows: the expected results
                [
                    {
                        name: "for a solution of each pattern on both variables",
                        data: ":a :p :b . :a :q :b . :c :q :a",
                        rows: ["x=a y=b"],
                    },
                    // the second pattern's ?y is a value of the first pattern's ?x
                    { name: "for no solution of the second pattern on ?x", data: ":a :p :b . :c :q :a", rows: [] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, "SELECT * { ?x :p ?y . ?x :q ?y }", ["x", "y"]);

                        expect(rows).toEqual(testCase.rows);
                    });
                });
            });
        });
    });

    describe("#leftOuterJoinBindings()", () => {
        it("... should add every variable of the right side to an unmatched left solution", () => {
            const result = QueryPlan.leftOuterJoinBindings(
                [{ s: 1 }],
                [
                    { s: 2, x: 5 },
                    { s: 2, y: 6 },
                ],
            );

            expect(result).toEqual([{ s: 1, x: null, y: null }]);
        });

        it("... should join a left solution with an unbound variable", () => {
            const result = QueryPlan.leftOuterJoinBindings([{ s: 1, x: null }], [{ s: 1, x: 7 }]);

            expect(result).toEqual([{ s: 1, x: 7 }]);
        });

        it("... should map each merged solution to the left solution it came from", () => {
            const left = [{ x: 1 }];
            const leftSolutions = new Map();

            const result = QueryPlan.leftOuterJoinBindings(left, [{ x: 1, y: 2 }], leftSolutions);
            const source = leftSolutions.get(result[0]);

            expect(source).toBe(left[0]);
        });
    });

    describe("#mergeBindings()", () => {
        it("... should take the right value of a variable bound on both sides", () => {
            const result = QueryPlan.mergeBindings({ x: 1 }, { x: 2 });

            expect(result).toEqual({ x: 2 });
        });

        it("... should keep a bound left value over an unbound right one", () => {
            const result = QueryPlan.mergeBindings({ x: 1 }, { x: null });

            expect(result).toEqual({ x: 1 });
        });

        it("... should add a variable unbound on the right only as null", () => {
            const result = QueryPlan.mergeBindings({ x: 1 }, { y: null });

            expect(result).toEqual({ x: 1, y: null });
        });

        it("... should leave the left solution unchanged", () => {
            const left = { x: 1 };

            QueryPlan.mergeBindings(left, { y: 2 });

            expect(left).toEqual({ x: 1 });
        });
    });

    describe("#minusBindings()", () => {
        // left: the one left solution; right: the right solutions (numbers are OIDs); notShared: the variable passed as
        // not shared, if any; shares: both sides share a variable of the outer solution of EXISTS, which neither
        // solution holds, as its value was put into the patterns (in SPARQL 1.1 MINUS loses it: rdfstore-js lets both
        // sides share it, as the SPARQL 1.2 draft; see AbstractQueryTree#bind)
        describe("... should remove a left solution", () => {
            [
                { name: "for a compatible right solution with a shared variable", left: { x: 1 }, right: [{ x: 1 }] },
                {
                    name: "for a compatible right solution among others",
                    left: { x: 1, y: 2 },
                    right: [{ x: 2 }, { y: 2, z: 3 }],
                },
                {
                    name: "for a shared variable besides the one not shared",
                    left: { g: 5, x: 1 },
                    right: [{ g: 5, x: 1 }],
                    notShared: "g",
                },
                {
                    name: "for a compatible right solution with a variable unbound",
                    left: { x: 1, y: 2 },
                    right: [{ x: 1, y: null }],
                },
                {
                    name: "for a left solution with a variable unbound and a compatible right one",
                    left: { x: 1, y: null },
                    right: [{ x: 1, y: 2 }],
                },
                {
                    name: "for the same term as values that are no OIDs",
                    left: { x: literal("a") },
                    right: [{ x: literal("a") }],
                },
                {
                    name: "for a right solution without variables in common of sides that share an outer variable",
                    left: { x: 1 },
                    right: [{ y: 1 }],
                    shares: true,
                },
                {
                    name: "for only the variable not shared in common of sides that share an outer variable",
                    left: { g: 5, a: 1 },
                    right: [{ g: 5, b: 1 }],
                    notShared: "g",
                    shares: true,
                },
                {
                    name: "for a right solution with the variable in common unbound, of sides that share an outer variable",
                    left: { x: 1 },
                    right: [{ x: null, y: 2 }],
                    shares: true,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.minusBindings(
                        [testCase.left],
                        testCase.right,
                        testCase.notShared,
                        testCase.shares,
                    );

                    expect(result).toEqual([]);
                });
            });
        });

        describe("... should keep a left solution", () => {
            [
                { name: "for an incompatible right solution", left: { x: 1, y: 2 }, right: [{ x: 1, y: 3 }] },
                {
                    name: "for an incompatible right solution with a value that is no OID",
                    left: { x: 1, y: 2 },
                    right: [{ x: 1, y: literal("2") }],
                },
                {
                    name: "for an incompatible right solution for a left one with a value that is no OID",
                    left: { x: literal("a") },
                    right: [{ x: literal("b") }],
                },
                { name: "for a shared variable unbound on the left", left: { x: 1, y: null }, right: [{ y: 2 }] },
                { name: "for a shared variable unbound on the right", left: { x: 1 }, right: [{ x: null, y: 2 }] },
                {
                    name: "for only the variable not shared bound in both",
                    left: { g: 5, x: 1 },
                    right: [{ g: 5, x: null }],
                    notShared: "g",
                },
                {
                    name: "for an incompatible value of the variable not shared",
                    left: { g: 5, x: 1 },
                    right: [{ g: 6, x: 1 }],
                    notShared: "g",
                },
                {
                    name: "for no right solution of sides that share an outer variable",
                    left: { x: 1 },
                    right: [],
                    shares: true,
                },
                {
                    name: "for an incompatible right solution of sides that share an outer variable",
                    left: { x: 1 },
                    right: [{ x: 2 }],
                    shares: true,
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.minusBindings(
                        [testCase.left],
                        testCase.right,
                        testCase.notShared,
                        testCase.shares,
                    );

                    expect(result).toEqual([testCase.left]);
                });
            });
        });

        it("... should keep the remaining left solutions in their order", () => {
            const result = QueryPlan.minusBindings([{ x: 3 }, { x: 1 }, { x: 2 }], [{ x: 1 }]);

            expect(result).toEqual([{ x: 3 }, { x: 2 }]);
        });

        it("... should keep the left solutions that no right solution with an OID key matches, among others", () => {
            const result = QueryPlan.minusBindings(
                [{ x: 1 }, { x: 2 }, { x: 3 }],
                [{ x: 2 }, { x: literal("a") }, { x: 3, y: 4 }],
            );

            expect(result).toEqual([{ x: 1 }]);
        });

        it("... should compare a left solution with an OID key only with the right solutions without one", () => {
            const wildcard = { x: literal("a") };
            const compatible = spyOn(QueryPlan, "areCompatibleBindings").and.callThrough();

            QueryPlan.minusBindings([{ x: 3 }], [{ x: 1 }, wildcard, { x: 2 }]);

            expect(compatible).toHaveBeenCalledOnceWith({ x: 3 }, wildcard);
        });

        // a MINUS without a shared variable removes nothing
        describe("... should give the left solutions themselves", () => {
            [
                { name: "for no right solutions", left: [{ x: 1 }], right: [] },
                { name: "for no variable in common", left: [{ x: 1 }], right: [{ y: 1 }] },
                { name: "for the empty solution", left: [{}], right: [{ x: 1 }] },
                {
                    name: "for only the variable not shared in common (graph-minus)",
                    left: [{ g: 5, a: 1 }],
                    right: [{ g: 5, b: 1 }],
                    notShared: "g",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const result = QueryPlan.minusBindings(testCase.left, testCase.right, testCase.notShared);

                    expect(result).toBe(testCase.left);
                });
            });
        });

        describe("via a query", () => {
            it("... should keep every solution for a MINUS without shared variables", async () => {
                const engine = await engineWith(":a :p 1 . :b :q 3");

                const rows = await queryRows(engine, "SELECT ?s { ?s :p ?o MINUS { ?x :q ?y } }", ["s"]);

                expect(rows).toEqual(["s=a"]);
            });
        });
    });

    describe("#unionBindings()", () => {
        it("... should append the right solutions to the left ones", () => {
            const result = QueryPlan.unionBindings([{ x: 1 }], [{ x: 1 }, { y: 2 }]);

            expect(result).toEqual([{ x: 1 }, { x: 1 }, { y: 2 }]);
        });
    });

    describe("#unionManyBindings()", () => {
        it("... should append the lists in their order", () => {
            const result = QueryPlan.unionManyBindings([[{ x: 1 }], [], [{ x: 2 }, { x: 1 }]]);

            expect(result).toEqual([{ x: 1 }, { x: 2 }, { x: 1 }]);
        });

        it("... should give no solutions for no lists", () => {
            const result = QueryPlan.unionManyBindings([]);

            expect(result).toEqual([]);
        });
    });

    describe("#valuesBindings()", () => {
        it("... should give one solution per row, in order, without the variables of UNDEF", () => {
            const values = {
                variables: [varTerm("x"), varTerm("y")],
                rows: [
                    [iri(NS.ex + "a"), null],
                    [null, literal("b")],
                    [null, null],
                ],
            };

            const result = QueryPlan.valuesBindings(values);

            expect(result).toEqual([{ x: iri(NS.ex + "a") }, { y: literal("b") }, {}]);
        });

        it("... should give no solutions for no rows", () => {
            const result = QueryPlan.valuesBindings({ variables: [varTerm("x")], rows: [] });

            expect(result).toEqual([]);
        });
    });

    describe("#variablesOf()", () => {
        it("... should give every variable of the solutions, also an unbound one", () => {
            const result = QueryPlan.variablesOf([{ x: 1 }, { x: 2, y: null }, { z: literal("a") }]);

            expect(result).toEqual({ x: true, y: true, z: true });
        });

        it("... should give no variables for no solutions", () => {
            const result = QueryPlan.variablesOf([]);

            expect(result).toEqual({});
        });
    });
});
