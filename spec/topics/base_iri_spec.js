const rdfstore = require("../../src/store");

const { termRows } = require("../helpers/engine_helper");
const { rejection } = require("../helpers/promises_helper");

// A relative IRI of a query or an update is resolved against the BASE in effect where it stands; an IRI read from the
// store is not resolved again. The specs check this through the store; the resolution itself (RFC 3986) is checked in
// utils_spec.js. The IRIs start with http://base.example/, as termRows would remove http://example/ from the rows.

const loadedStore = async () => {
    const store = await rdfstore.promises.create();
    await store.promises.execute(`
        INSERT DATA {
            <http://base.example/dir/s> <http://base.example/dir/p> <http://base.example/o> .
            GRAPH <http://base.example/dir/g.ttl> {
                <http://base.example/dir/s> <http://base.example/dir/p> <http://base.example/dir/sub/o#f>
            }
        }
    `);
    return store;
};

describe("Relative IRIs", () => {
    describe("... should resolve against a BASE that does not end with /", () => {
        [
            {
                name: "for a triple pattern",
                query: "SELECT ?x { <s> <p> ?x }",
                rows: ["x=http://base.example/o"],
            },
            {
                name: "for the IRI of GRAPH",
                query: "SELECT ?x { GRAPH <g.ttl> { <s> <p> ?x } }",
                rows: ["x=http://base.example/dir/sub/o#f"],
            },
            {
                name: "for an IRI with ../",
                query: "SELECT ?x { ?x <p> <../o> }",
                rows: ["x=http://base.example/dir/s"],
            },
            {
                name: "for an absolute path, and a path with a fragment",
                query: "SELECT ?x { GRAPH <g.ttl> { ?x </dir/p> <sub/o#f> } }",
                rows: ["x=http://base.example/dir/s"],
            },
            {
                name: "for a fragment alone, in a SELECT expression",
                query: "SELECT (<#frag> AS ?x) {}",
                rows: ["x=http://base.example/dir/q.rq#frag"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await loadedStore();

                const results = await store.promises.execute("BASE <http://base.example/dir/q.rq> " + testCase.query);
                const rows = termRows(results, ["x"]);

                expect(rows).toEqual(testCase.rows);
            });
        });
    });

    describe("... should resolve a declaration against the BASE before it", () => {
        [
            { name: "for a BASE", query: "BASE <http://base.example/> BASE <dir/> SELECT ?o { <s> <p> ?o }" },
            { name: "for a PREFIX", query: "BASE <http://base.example/> PREFIX : <dir/> SELECT ?o { :s :p ?o }" },
            {
                name: "for a PREFIX with another BASE after it",
                query: "BASE <http://base.example/dir/> PREFIX : <> BASE <http://other/> SELECT ?o { :s :p ?o }",
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await loadedStore();

                const results = await store.promises.execute(testCase.query);
                const rows = termRows(results, ["o"]);

                expect(rows).toEqual(["o=http://base.example/o"]);
            });
        });
    });

    it("... should resolve in an update", async () => {
        const store = await loadedStore();

        await store.promises.execute("BASE <http://base.example/dir/q.rq> INSERT DATA { <s> <q> <../new> }");

        const results = await store.promises.execute(
            "SELECT ?o { <http://base.example/dir/s> <http://base.example/dir/q> ?o }",
        );
        const rows = termRows(results, ["o"]);

        expect(rows).toEqual(["o=http://base.example/new"]);
    });

    // a BASE without a scheme is prepended (Utils.resolveIri), so a second resolution would show
    describe("... should resolve against a BASE without a scheme once", () => {
        // update: run on an empty store; query: run after it, its rows for ?s ?p ?o
        [
            {
                name: "for an update",
                update: "BASE <dir/> INSERT DATA { <s> <p> <o> }",
                query: "SELECT * { ?s ?p ?o }",
                rows: ["s=dir/s p=dir/p o=dir/o"],
            },
            {
                name: "for a pattern",
                update: "INSERT DATA { <dir/s> <dir/p> <dir/o> }",
                query: "BASE <dir/> SELECT * { <s> ?p ?o . BIND(<s> AS ?s) }",
                rows: ["s=dir/s p=dir/p o=dir/o"],
            },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await rdfstore.promises.create();
                await store.promises.execute(testCase.update);

                const results = await store.promises.execute(testCase.query);
                const rows = termRows(results, ["s", "p", "o"]);

                expect(rows).toEqual(testCase.rows);
            });
        });
    });

    it("... should resolve in the operations after a BASE, not in those before it", async () => {
        const store = await rdfstore.promises.create();

        await store.promises.execute(`
            INSERT DATA { <http://base.example/a> <http://base.example/p> <first> } ;
            BASE <http://base.example/dir/> PREFIX ex: <http://base.example/> INSERT DATA { <b> ex:p <second> } ;
            INSERT DATA { <c> ex:p <third> }
        `);

        const results = await store.promises.execute("SELECT ?s ?o { ?s <http://base.example/p> ?o }");
        const sorted = termRows(results, ["s", "o"]).sort();

        expect(sorted).toEqual([
            "s=http://base.example/a o=first",
            "s=http://base.example/dir/b o=http://base.example/dir/second",
            "s=http://base.example/dir/c o=http://base.example/dir/third",
        ]);
    });

    it("... should reject an update with an undeclared prefix and store none of its operations", async () => {
        const store = await rdfstore.promises.create();

        const err = await rejection(
            store.promises.execute(
                "BASE <http://base.example/dir/> INSERT DATA { <s> <p> <o> } ; INSERT DATA { <s> my_ns:p <o> }",
            ),
        );

        const results = await store.promises.execute("SELECT * { ?s ?p ?o }");

        expect(err).toEqual(jasmine.any(SyntaxError));
        expect(err && err.message).toBe('Undeclared prefix "my_ns:"');
        expect(results).toEqual([]);
    });

    it("... should resolve a relative datatype in data and pattern", async () => {
        const store = await rdfstore.promises.create();
        await store.promises.execute('BASE <http://base.example/> INSERT DATA { <s> <p> "1"^^<rel> }');

        const results = await store.promises.execute(
            'SELECT ?s { ?s <http://base.example/p> "1"^^<http://base.example/rel> }',
        );
        const rows = termRows(results, ["s"]);

        expect(rows).toEqual(["s=http://base.example/s"]);
    });

    // argument: of xsd:string(); ?o is bound to the stored relative IRI <a/../c>
    describe("... should give xsd:string() of an IRI", () => {
        [
            { name: "for a stored IRI, as stored", argument: "?o", rows: ["v=a/../c^^string"] },
            { name: "for an IRI of the query, resolved", argument: "<rel>", rows: ["v=http://other/rel^^string"] },
        ].forEach((testCase) => {
            it(testCase.name, async () => {
                const store = await rdfstore.promises.create();
                await store.promises.execute(
                    "INSERT DATA { <http://base.example/s> <http://base.example/p> <a/../c> }",
                );

                const results = await store.promises.execute(`
                    BASE <http://other/>
                    PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
                    SELECT (xsd:string(${testCase.argument}) AS ?v)
                    { <http://base.example/s> <http://base.example/p> ?o }
                `);
                const rows = termRows(results, ["v"]);

                expect(rows).toEqual(testCase.rows);
            });
        });
    });
});
