const http = require("node:http");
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

describe("NetworkTransport", () => {
    describe("#load()", () => {
        describe("via a query", () => {
            let server, base, requested;

            beforeEach(async () => {
                requested = [];
                server = http.createServer((req, res) => {
                    requested.push(req.url);
                    if (req.url === "/dir/data.ttl?x=1") {
                        res.writeHead(200, { "Content-Type": "text/turtle" });
                        res.end(TURTLE);
                    } else if (req.url === "/dir/moved") {
                        res.writeHead(302, { Location: "data.ttl?x=1" });
                        res.end();
                    } else if (req.url === "/split") {
                        // the bytes of "ü" arrive in two chunks
                        const body = Buffer.from('<http://s> <http://p> "Mü" .', "utf8");
                        const cut = body.indexOf(0xc3) + 1;
                        res.writeHead(200, { "Content-Type": "text/turtle" });
                        res.write(body.subarray(0, cut));
                        setTimeout(() => {
                            res.end(body.subarray(cut));
                        }, 20);
                    } else if (req.url === "/aborted") {
                        res.writeHead(200, { "Content-Type": "text/turtle", "Content-Length": "1000" });
                        res.write("<http://s> <http://p> ");
                        setTimeout(() => {
                            req.socket.destroy();
                        }, 20);
                    } else {
                        res.writeHead(404);
                        res.end();
                    }
                });
                await new Promise((done) => {
                    server.listen(0, "127.0.0.1", () => {
                        base = "http://127.0.0.1:" + server.address().port;
                        done();
                    });
                });
            });

            afterEach(async () => {
                server.closeAllConnections();
                await new Promise((done) => {
                    server.close(done);
                });
            });

            it("should request the path with its query string", async () => {
                const store = await withStore();

                await store.promises.execute("LOAD <" + base + "/dir/data.ttl?x=1>");
                expect(requested).toEqual(["/dir/data.ttl?x=1"]);

                const count = await countTriples(store, null);
                expect(count).toBe(1);
            });

            it("should follow a relative redirect", async () => {
                const store = await withStore();

                await store.promises.execute("LOAD <" + base + "/dir/moved>");
                expect(requested).toEqual(["/dir/moved", "/dir/data.ttl?x=1"]);

                const count = await countTriples(store, null);
                expect(count).toBe(1);
            });

            it("should decode a character split across chunks", async () => {
                const store = await withStore();

                await store.promises.execute("LOAD <" + base + "/split>");

                const results = await store.promises.execute("SELECT ?o { ?s ?p ?o }");
                expect(results[0].o.value).toBe("Mü");
            });

            it("should report a connection closed during the response via the callback", async () => {
                const store = await withStore();

                await new Promise((done) => {
                    store.execute("LOAD <" + base + "/aborted>", (err) => {
                        expect(err instanceof Error).toBe(true);
                        done();
                    });
                });
            });

            it("should report an HTTP error via the callback", async () => {
                const store = await withStore();

                await new Promise((done) => {
                    store.execute("LOAD <" + base + "/missing>", (err) => {
                        expect(err instanceof Error).toBe(true);
                        expect(err.message).toMatch(/404/);
                        done();
                    });
                });
            });

            it("should report an unsupported protocol via the callback", async () => {
                const store = await withStore();

                await new Promise((done) => {
                    store.execute("LOAD <ftp://example.org/data.ttl>", (err) => {
                        expect(err instanceof Error).toBe(true);
                        expect(err.message).toMatch(/Unsupported protocol ftp:/);
                        done();
                    });
                });
            });
        });
    });
});
