const QueryFilters = require("../src/query_filters").QueryFilters;
const Store = require("../src/store");
const { checkQueries, createEngine, execute } = require("./helpers/engine_helper");
const { assignedNames, duplicateNames, missingNames, mixinModules } = require("./helpers/mixin_helper");

// the mixin modules that query_filters.js copies onto QueryFilters; query_filters_base.js holds the object itself
// and the helpers they share
const mixins = mixinModules("query_filters_", ["query_filters_base.js"]);
// the functions query_filters.js defines itself, after the Object.assign
const coreNames = assignedNames("query_filters.js", "QueryFilters");

describe("QueryFilters", () => {
    // custom functions get QueryFilters as their first argument, so all its names are public: each mixin spec lists
    // its own, and the mixin modules check below makes sure they are all on QueryFilters
    it("... should provide its functions", () => {
        const names = [...coreNames].sort();

        expect(names).toEqual([
            "checkFilters",
            "collect",
            "preprocessExistentialFilters",
            "run",
            "runExpression",
            "runFilter",
        ]);
    });

    // Object.assign silently overwrites a name defined twice, and query_filters.js defines its own functions after it
    describe("mixin modules", () => {
        it("... should define each function name in one module only", () => {
            const duplicates = duplicateNames([{ file: "query_filters.js", names: coreNames }, ...mixins]);

            expect(coreNames.length).toBeGreaterThan(0);
            expect(mixins.length).toBeGreaterThan(0);
            expect(duplicates).toEqual([]);
        });

        // a module that assigns to QueryFilters itself bypasses the other checks
        it("... should assign no function to QueryFilters directly", () => {
            const assigned = mixins.flatMap((mixin) => assignedNames(mixin.file, "QueryFilters"));

            expect(assigned).toEqual([]);
        });

        it("... should put every module function on QueryFilters unchanged", () => {
            const missing = missingNames(QueryFilters, mixins);

            expect(missing).toEqual([]);
        });
    });

    describe("#preprocessExistentialFilters()", () => {
        describe("via a query", () => {
            it("should keep the internal path variables inside EXISTS apart from the outer ones (PathsInExists)", async () => {
                // the internal variables of a path sequence inside EXISTS don't take the values of the outer ones
                await checkQueries(":a :p :m . :m :q :b . :c :r :n . :n :s :d", [
                    ["SELECT ?a { ?a :p/:q ?b FILTER EXISTS { :c :r/:s :d } }", ["a"], ["a=a"]],
                    ["SELECT ?a ?c { ?a :p/:q ?b FILTER EXISTS { ?c :r/:s ?d } }", ["a", "c"], ["a=a c=-"]],
                ]);
            });

            it("should filter with EXISTS (FILTER EXISTS)", async () => {
                const engine = await createEngine({ treeOrder: 15 });

                let query =
                    'BASE <http://example.org/book/>\
                             PREFIX dc:  <http://purl.org/dc/elements/1.1/> \
                             PREFIX ns:  <http://example.org/ns#>\
                             INSERT DATA {\
                               <book1>  dc:title     "SPARQL Tutorial" .\
                               <book1>  ns:price     42 .\
                               <book1>  ns:discount  0.2 .\
                               <book1>  ns:relatedTo <book2> .\
                               <book2>  dc:title     "The Semantic Web" .\
                               <book2>  ns:price     23 .\
                               <book2>  ns:discount  0.25 .\
                             }';
                await execute(engine, query);

                query =
                    "PREFIX  dc:  <http://purl.org/dc/elements/1.1/>\
                                 PREFIX  ns:  <http://example.org/ns#>\
                                 SELECT  * \
                                 { ?x ns:discount ?discount .\
                                   ?x dc:title ?title .\
                                    FILTER EXISTS { ?x ns:price ?p FILTER (?p = 23) } .\
                                 }";
                const result = await execute(engine, query);
                expect(result.length).toEqual(1);
                expect(result[0].title.value).toEqual("The Semantic Web");
            });

            it("should keep the EXISTS results of solutions with swapped values apart", async () => {
                await checkQueries(":x :p :y . :x :q :y . :y :q :x", [
                    ["SELECT ?a ?b { ?a :q ?b FILTER EXISTS { ?a :p ?b } }", ["a", "b"], ["a=x b=y"]],
                    ["SELECT ?a ?b { ?a :q ?b FILTER NOT EXISTS { ?a :p ?b } }", ["a", "b"], ["a=y b=x"]],
                ]);
            });

            it("should combine EXISTS with other conditions (FILTER EXISTS composition)", async () => {
                const engine = await createEngine({ treeOrder: 15 });

                let query =
                    'BASE <http://example.org/book/>\
                          PREFIX dc:  <http://purl.org/dc/elements/1.1/> \
                          PREFIX ns:  <http://example.org/ns#>\
                          INSERT DATA {\
                            <book1>  dc:title     "SPARQL Tutorial" .\
                            <book1>  ns:price     42 .\
                            <book1>  ns:discount  0.2 .\
                            <book1>  ns:relatedTo <book2> .\
                            <book2>  dc:title     "The Semantic Web" .\
                            <book2>  ns:price     23 .\
                            <book2>  ns:discount  0.25 .\
                          }';
                await execute(engine, query);

                query =
                    "PREFIX  dc:  <http://purl.org/dc/elements/1.1/>\
                              PREFIX  ns:  <http://example.org/ns#>\
                              SELECT  * \
                              {  ?x ns:price ?p .\
                                 FILTER (?p = 23 || EXISTS { ?x ns:price 42 })  .\
                              }";
                const result = await execute(engine, query);
                expect(result.length).toEqual(2);
            });

            it("should evaluate EXISTS and NOT EXISTS filters", async () => {
                const query =
                    "SELECT ?s WHERE { \
                     FILTER NOT EXISTS {\
                       ?s <c> ?c\
                     }\
                     { ?s <b> ?a }\
                     UNION\
                     {\
                      ?s <d> ?a\
                     }\
                   }";

                const store = await Store.promises.create({ name: "test", overwrite: true });

                await store.promises.execute(
                    "INSERT DATA {  <a> <b> <b1> . \
                                          <a> <c> <c1> . \
                                          <a2> <b> <b2> . \
                                          <a3> <d> <d1> . \
                                          <a4> <d> <d3> . \
                                          <a4> <b> <b> . \
                                          <a4> <c> <c1> }",
                );

                const results = await store.promises.execute(query);
                expect(results.length).toBe(2);

                const vars = {};
                for (let i = 0; i < results.length; i++) {
                    vars[results[i]["s"].value] = true;
                }
                expect(vars["a2"]).toBe(true);
                expect(vars["a3"]).toBe(true);
            });
        });
    });
});
