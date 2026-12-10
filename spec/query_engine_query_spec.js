const QueryEngineQuery = require("../src/query_engine_query");
const { engineWith, queryRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

describe("QueryEngineQuery", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(QueryEngineQuery).sort();

        expect(names).toEqual(["executeQuery", "executeSelect"]);
    });

    describe("#executeQuery()", () => {
        describe("via a query", () => {
            describe("... should reject GROUP BY in CONSTRUCT (GroupByInvalidQueries)", () => {
                [
                    {
                        name: "for GROUP BY with HAVING",
                        query: "CONSTRUCT { ?class a ?class } WHERE { ?s a ?class } GROUP BY ?class HAVING (COUNT(?s) > 100)",
                    },
                    {
                        name: "for GROUP BY alone",
                        query: "CONSTRUCT { ?class a ?class } WHERE { ?s a ?class } GROUP BY ?class",
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":s1 a :C1 . :s2 a :C2 . :s3 a :C2");

                        const err = await rejection(queryRows(engine, testCase.query, []));
                        expect(err && err.name).toBe("NonSupportedSparqlFeatureError");
                        expect(err && err.message).toBe("GROUP BY and HAVING are not supported in CONSTRUCT queries");
                    });
                });
            });
        });
    });
});
