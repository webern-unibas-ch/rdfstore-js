const Store = require("../../src/store");

const { termRows } = require("../helpers/engine_helper");

// one string per number from 0 to count - 1
const generate = (count, line) => Array.from({ length: count }, (_, i) => line(i));

// The first expected rows that are missing. With the same number of rows and no expected row twice, none missing means
// the same rows. A toEqual of the whole lists takes over a minute to report a difference in 100000 rows.
const missingRows = (rows, expected) => {
    const found = new Set(rows);
    return expected.filter((row) => !found.has(row)).slice(0, 5);
};

// a Turtle document with one generated line of triples per number
const turtle = (count, line) => "@prefix : <http://example/> .\n" + generate(count, line).join("\n");

describe("Large datasets", () => {
    // Guards the traversal of large BTree ranges (e.g. a full scan) against an overflow of the call stack
    // (RangeError: Maximum call stack size exceeded), see Utils.whilst.
    describe("with 100000 triples", () => {
        let store;
        let loaded;

        // one store for all specs, as they only read it and each load takes about 3 s
        beforeAll(async () => {
            const data = turtle(100000, (i) => `:s${i} :p${i % 10} "v${i}" .`);
            store = await Store.promises.create();
            loaded = await store.promises.load("text/turtle", data);
        }, 60000);

        afterAll(async () => {
            // no store if beforeAll failed
            await store?.promises.close();
        });

        it("... should load all triples", () => {
            expect(loaded).toBe(100000);
        });

        // count: the number of expected rows; row: the expected row for each number from 0, in any order
        [
            {
                name: "... should match a pattern with a bound predicate",
                query: "SELECT ?s ?o { ?s :p3 ?o }",
                variables: ["s", "o"],
                count: 10000,
                row: (i) => `s=s${10 * i + 3} o=v${10 * i + 3}`,
            },
            {
                name: "... should match a pattern without bound terms",
                query: "SELECT ?s ?p ?o { ?s ?p ?o }",
                variables: ["s", "p", "o"],
                count: 100000,
                row: (i) => `s=s${i} p=p${i % 10} o=v${i}`,
            },
            {
                name: "... should join two patterns",
                query: "SELECT ?s ?o2 { ?s :p3 ?o . ?s ?p ?o2 }",
                variables: ["s", "o2"],
                count: 10000,
                row: (i) => `s=s${10 * i + 3} o2=v${10 * i + 3}`,
            },
        ].forEach((testCase) => {
            it(
                testCase.name,
                async () => {
                    const results = await store.promises.execute("PREFIX : <http://example/> " + testCase.query);
                    const rows = termRows(results, testCase.variables);
                    const missing = missingRows(rows, generate(testCase.count, testCase.row));

                    expect(rows.length).toBe(testCase.count);
                    expect(missing).toEqual([]);
                },
                60000,
            );
        });
    });

    // Guards the hash lookup in leftOuterJoinBindings: a nested loop takes about 11 s here.
    it("... should evaluate OPTIONAL over 32000 solutions", async () => {
        const data = turtle(32000, (i) => `:s${i} :p "v${i}" .` + (i % 2 === 0 ? ` :s${i} :q "w${i}" .` : ""));
        const store = await Store.promises.create();
        await store.promises.load("text/turtle", data);

        const results = await store.promises.execute(
            "PREFIX : <http://example/> SELECT ?s ?o ?x { ?s :p ?o OPTIONAL { ?s :q ?x } }",
        );
        const rows = termRows(results, ["s", "o", "x"]);
        const missing = missingRows(
            rows,
            generate(32000, (i) => `s=s${i} o=v${i} x=${i % 2 === 0 ? "w" + i : "-"}`),
        );

        expect(rows.length).toBe(32000);
        expect(missing).toEqual([]);

        await store.promises.close();
    }, 60000);
});
