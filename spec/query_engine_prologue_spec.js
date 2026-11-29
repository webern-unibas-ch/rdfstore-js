const { checkQueries, createEngine, execute, termRows } = require("./helpers/engine_helper");

describe("QueryEngine parsing and prologue", function () {
    it("should resolve an empty prefix against BASE", async function () {
        const engine = await createEngine();

        await execute(
            engine,
            'PREFIX ns: <http://example.org/ns#>  PREFIX x:  <http://example.org/x/> PREFIX z:  <http://example.org/x/#> INSERT DATA { x:x ns:p  "d:x ns:p" . x:x x:p   "x:x x:p" . z:x z:p   "z:x z:p" . }',
        );

        const results = await execute(engine, "BASE <http://example.org/x/> PREFIX : <> SELECT * WHERE { :x ?p ?v }");
        expect(results.length).toBe(2);

        for (let i = 0; i < results.length; i++) {
            const result = results[i];
            if (result.p.value === "http://example.org/ns#p") {
                expect(result.v.value).toBe("d:x ns:p");
            } else if (result.p.value === "http://example.org/x/p") {
                expect(result.v.value).toBe("x:x x:p");
            } else {
                fail("unexpected predicate " + result.p.value);
            }
        }
    });

    it("should expand prefixed names in INSERT DATA (PrefixInsertion)", async function () {
        const engine = await createEngine();

        await execute(
            engine,
            'PREFIX ns: <http://example.org/ns#>  PREFIX x:  <http://example.org/x/> PREFIX z:  <http://example.org/x/#> INSERT DATA { x:x ns:p  "d:x ns:p" . x:x x:p   "x:x x:p" . z:x z:p   "z:x z:p" . }',
        );

        const results = await execute(engine, "SELECT * { ?s ?p ?o }");
        expect(results.length).toBe(3);

        for (let i = 0; i < results.length; i++) {
            if (results[i].s.value === "http://example.org/x/x") {
                if (results[i].p.value === "http://example.org/ns#p") {
                    expect(results[i].o.value).toBe("d:x ns:p");
                } else if (results[i].p.value === "http://example.org/x/p") {
                    expect(results[i].o.value).toBe("x:x x:p");
                } else {
                    fail("unexpected solution");
                }
            } else if (results[i].s.value === "http://example.org/x/#x") {
                expect(results[i].p.value).toBe("http://example.org/x/#p");
                expect(results[i].o.value).toBe("z:x z:p");
            } else {
                fail("unexpected solution");
            }
        }
    });

    it("should accept BASE and PREFIX in any order (PrologueOrder)", async function () {
        // BASE and PREFIX in any order (checkQueries puts PREFIX declarations first); the IRIs after the last BASE resolve against it
        await checkQueries(":a :p 1", [
            ["BASE <http://example/> SELECT ?o { <a> :p ?o }", ["o"], ["o=1^^integer"]],
            [
                "BASE <http://other/> PREFIX q: <http://example/> BASE <http://example/> SELECT ?o { <a> q:p ?o }",
                ["o"],
                ["o=1^^integer"],
            ],
        ]);
    });

    it("should match keywords in any case (MixedCaseKeywords)", async function () {
        const engine = await createEngine();

        await execute(engine, "prefix : <http://example/> insert data { :b :p 2 . :c :p 3 . :c :q 4 }");

        const results = await execute(
            engine,
            "Prefix : <http://example/> Select Distinct ?s (Count(?v) As ?n) Where { ?s :p ?v Optional { ?s :q ?w } Filter(?v > 1) } Group By ?s Having (Count(?v) > 0) Order By Desc(?s) Limit 5",
        );
        expect(termRows(results, ["s", "n"])).toEqual(["s=c n=1^^integer", "s=b n=1^^integer"]);
    });

    it("should read double literals and compute with them (DoubleLiterals)", async function () {
        const engine = await createEngine();

        await execute(engine, "PREFIX : <http://example/> INSERT DATA { :a :p 2e1 . :b :p 1.0e0 }");

        let results = await execute(
            engine,
            "PREFIX : <http://example/> SELECT ?s ?v (?v + 1e0 AS ?x) { ?s :p ?v } ORDER BY ?s",
        );
        expect(termRows(results, ["s", "v", "x"])).toEqual([
            "s=a v=2e1^^double x=21^^double",
            "s=b v=1.0e0^^double x=2^^double",
        ]);

        results = await execute(engine, "PREFIX : <http://example/> SELECT ?s { ?s :p 1.0e0 }");
        expect(termRows(results, ["s"])).toEqual(["s=b"]);
    });
});
