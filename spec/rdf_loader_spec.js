const Store = require("../src/store");

const TURTLE = "<http://s> <http://p> <http://o> .";

const withStore = function () {
    return Store.promises.create();
};

// LOAD <uri> and store.load add to the default graph, LOAD <uri> INTO GRAPH <g> to the graph <g>
const countTriples = async function (store, graph) {
    const pattern = graph == null ? "?s ?p ?o" : "GRAPH <" + graph + "> { ?s ?p ?o }";
    const results = await store.promises.execute("SELECT * { " + pattern + " }");
    return results.length;
};

describe("RDFLoader", () => {
    describe("#load()", () => {
        describe("via a query", () => {
            it("should make LOAD fetch through the given transport", async () => {
                const store = await withStore();

                const requests = [];
                const transport = {
                    load: function (uri, accept, callback) {
                        requests.push(uri);
                        expect(accept).toContain("text/turtle");
                        callback(null, { headers: { "content-type": "text/turtle; charset=utf-8" }, data: TURTLE });
                    },
                };
                store.setNetworkTransport(transport);
                expect(store.getNetworkTransport()).toBe(transport);

                await store.promises.execute("LOAD <http://example.org/data>");
                expect(requests).toEqual(["http://example.org/data"]);

                const count = await countTriples(store, null);
                expect(count).toBe(1);
            });

            it("should resolve a prefixed or relative source IRI of LOAD", async () => {
                const store = await withStore();

                const requests = [];
                store.setNetworkTransport({
                    load: function (uri, accept, callback) {
                        requests.push(uri);
                        callback(null, { headers: { "content-type": "text/turtle" }, data: TURTLE });
                    },
                });
                await store.promises.execute("PREFIX ex: <http://example.org/> LOAD ex:data");

                await store.promises.execute("BASE <http://example.org/> LOAD <rel>");
                expect(requests).toEqual(["http://example.org/data", "http://example.org/rel"]);
            });

            it("should make LOAD add to the default graph, or to the graph INTO GRAPH names", async () => {
                const store = await withStore();

                store.setNetworkTransport({
                    load: function (uri, accept, callback) {
                        callback(null, { headers: { "content-type": "text/turtle" }, data: TURTLE });
                    },
                });
                await store.promises.execute("LOAD <http://example.org/data>");

                await store.promises.execute("LOAD <http://example.org/data> INTO GRAPH <http://example.org/g>");

                let count = await countTriples(store, null);
                expect(count).toBe(1);

                count = await countTriples(store, "http://example.org/g");
                expect(count).toBe(1);

                count = await countTriples(store, "http://example.org/data");
                expect(count).toBe(0);
            });

            it("should report a result without Content-Type via the callback", async () => {
                const store = await withStore();

                store.setNetworkTransport({
                    load: function (uri, accept, callback) {
                        callback(null, { data: TURTLE });
                    },
                });
                await new Promise((done) => {
                    store.execute("LOAD <http://example.org/data>", (err) => {
                        expect(err instanceof Error).toBe(true);
                        expect(err.message).toMatch(/no Content-Type/);
                        done();
                    });
                });
            });

            it("should report a missing transport via the callback", async () => {
                const store = await withStore();

                store.setNetworkTransport(null);
                await new Promise((done) => {
                    store.execute("LOAD <http://example.org/data>", (err) => {
                        expect(err instanceof Error).toBe(true);
                        expect(err.message).toMatch(/No network transport/);
                        done();
                    });
                });
            });
        });
    });

    describe("#tryToParse()", () => {
        // the parsers decode \u escapes inside their tokens; decoded beforehand, " would end the string

        const loadsQuotedLiteral = async function (mediaType, data) {
            const store = await withStore();
            await store.promises.load(mediaType, data);
            const results = await store.promises.execute("SELECT ?o { ?s ?p ?o }");
            expect(results[0].o.value).toBe('say "hi"');
        };

        it("should keep an escaped quote in Turtle a quote", async () => {
            await loadsQuotedLiteral("text/turtle", '<http://s> <http://p> "say \\u0022hi\\u0022" .');
        });

        it("should keep an escaped quote in JSON-LD a quote", async () => {
            await loadsQuotedLiteral("application/ld+json", '{"@id": "http://s", "http://p": "say \\u0022hi\\u0022"}');
        });
    });
});
