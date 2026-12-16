const rdfstore = require("../src/store");

describe("Relative IRIs", () => {
    describe("in queries", () => {
        let store;

        beforeEach(async () => {
            store = await rdfstore.promises.create();
            await store.promises.execute(
                "INSERT DATA { <http://x/dir/s> <http://x/dir/p> <http://x/o> . " +
                    "GRAPH <http://x/dir/g.ttl> { <http://x/dir/s> <http://x/dir/p> <http://x/dir/sub/o#f> } }",
            );
        });

        const values = async function (query, variable) {
            const results = await store.promises.execute(query);
            return results.map((solution) => solution[variable].value).sort();
        };

        it("should resolve against a BASE that does not end with /", async () => {
            const base = "BASE <http://x/dir/q.rq> ";
            expect(await values(base + "SELECT ?o { <s> <p> ?o }", "o")).toEqual(["http://x/o"]);
            expect(await values(base + "SELECT ?o { GRAPH <g.ttl> { <s> <p> ?o } }", "o")).toEqual([
                "http://x/dir/sub/o#f",
            ]);
            expect(await values(base + "SELECT ?s { ?s <p> <../o> }", "s")).toEqual(["http://x/dir/s"]);
            expect(await values(base + "SELECT ?s { GRAPH <g.ttl> { ?s </dir/p> <sub/o#f> } }", "s")).toEqual([
                "http://x/dir/s",
            ]);
            expect(await values(base + "SELECT (<#frag> AS ?x) {}", "x")).toEqual(["http://x/dir/q.rq#frag"]);
        });

        it("should resolve each BASE and PREFIX against the BASE before it", async () => {
            expect(await values("BASE <http://x/> BASE <dir/> SELECT ?o { <s> <p> ?o }", "o")).toEqual(["http://x/o"]);
            expect(await values("BASE <http://x/> PREFIX : <dir/> SELECT ?o { :s :p ?o }", "o")).toEqual([
                "http://x/o",
            ]);
            // a PREFIX keeps the BASE in effect where it is declared
            expect(
                await values("BASE <http://x/dir/> PREFIX : <> BASE <http://other/> SELECT ?o { :s :p ?o }", "o"),
            ).toEqual(["http://x/o"]);
        });

        it("should resolve in updates", async () => {
            await store.promises.execute("BASE <http://x/dir/q.rq> INSERT DATA { <s> <q> <../new> }");
            expect(await values("SELECT ?o { <http://x/dir/s> <http://x/dir/q> ?o }", "o")).toEqual(["http://x/new"]);
            // the declarations of an operation also apply to the ones after it, not to those before
            await store.promises.execute(
                "INSERT DATA { <http://x/a> <http://x/b> <first> }; " +
                    "BASE <http://x/dir/> PREFIX ex: <http://ex/> INSERT DATA { <s> ex:p <o> }; INSERT DATA { <s> ex:p <o2> }",
            );
            expect(await values("SELECT ?o { <http://x/dir/s> <http://ex/p> ?o }", "o")).toEqual([
                "http://x/dir/o",
                "http://x/dir/o2",
            ]);
            expect(await values("SELECT ?o { <http://x/a> <http://x/b> ?o }", "o")).toEqual(["first"]);
        });

        it("should keep an undeclared prefixed name as written", async () => {
            await store.promises.execute("BASE <http://x/dir/> INSERT DATA { <s> my_ns:p <o> }");
            expect(await values("SELECT ?p { <http://x/dir/s> ?p <http://x/dir/o> }", "p")).toEqual(["my_ns:p"]);
        });

        it("should not be resolved again when a stored IRI is cast to xsd:string", async () => {
            await store.promises.execute("INSERT DATA { <http://x/dir/s> <http://x/dir/r> <a/../c> }");
            const results = await store.promises.execute(
                "BASE <http://other/> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> " +
                    "SELECT (xsd:string(?o) AS ?v) (xsd:string(<rel>) AS ?k) { <http://x/dir/s> <http://x/dir/r> ?o }",
            );
            expect(results[0].v.value).toBe("a/../c");
            expect(results[0].k.value).toBe("http://other/rel");
        });
    });
});
