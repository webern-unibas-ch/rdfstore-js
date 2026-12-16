const http = require("node:http");

const NetworkTransport = require("../src/network_transport").NetworkTransport;

const { createEngine, execute, queryRows } = require("./helpers/engine_helper");
const { rejection } = require("./helpers/promises_helper");

// the answers of the server by path; any other path is not found
const ANSWERS = {
    "/dir/data.ttl?x=1": (req, res) => {
        res.writeHead(200, { "Content-Type": "text/turtle" });
        res.end("<http://example/s> <http://example/p> <http://example/o> .");
    },
    "/dir/moved": (req, res) => {
        res.writeHead(302, { Location: "data.ttl?x=1" });
        res.end();
    },
    // the bytes of "ü" arrive in two chunks
    "/split": (req, res) => {
        const body = Buffer.from('<http://example/s> <http://example/p> "Mü" .', "utf8");
        const cut = body.indexOf(0xc3) + 1;
        res.writeHead(200, { "Content-Type": "text/turtle" });
        res.write(body.subarray(0, cut));
        setTimeout(() => {
            res.end(body.subarray(cut));
        }, 20);
    },
    "/aborted": (req, res) => {
        res.writeHead(200, { "Content-Type": "text/turtle", "Content-Length": "1000" });
        res.write("<http://example/s> <http://example/p> ");
        setTimeout(() => {
            req.socket.destroy();
        }, 20);
    },
};

const notFound = (req, res) => {
    res.writeHead(404);
    res.end();
};

describe("NetworkTransport", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(NetworkTransport);

        expect(names).toEqual(["load"]);
    });

    describe("#load()", () => {
        describe("via a query", () => {
            let server, base, answer;

            beforeEach(async () => {
                answer = jasmine
                    .createSpy("answer")
                    .and.callFake((req, res) => (ANSWERS[req.url] ?? notFound)(req, res));
                server = http.createServer(answer);
                await new Promise((resolve) => {
                    server.listen(0, "127.0.0.1", resolve);
                });
                base = "http://127.0.0.1:" + server.address().port;
            });

            afterEach(async () => {
                server.closeAllConnections();
                await new Promise((resolve) => {
                    server.close(resolve);
                });
            });

            // path: the source of the LOAD; requested: the paths the server was asked for; rows: the loaded objects
            [
                {
                    name: "... should request the path with its query string",
                    path: "/dir/data.ttl?x=1",
                    requested: ["/dir/data.ttl?x=1"],
                    rows: ["o=o"],
                },
                {
                    name: "... should follow a relative redirect",
                    path: "/dir/moved",
                    requested: ["/dir/moved", "/dir/data.ttl?x=1"],
                    rows: ["o=o"],
                },
                {
                    name: "... should decode a character split across chunks",
                    path: "/split",
                    requested: ["/split"],
                    rows: ["o=Mü"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await createEngine();

                    await execute(engine, "LOAD <" + base + testCase.path + ">");
                    const requested = answer.calls.allArgs().map(([req]) => req.url);

                    const rows = await queryRows(engine, "SELECT ?o { ?s ?p ?o }", ["o"]);

                    expect(requested).toEqual(testCase.requested);
                    expect(rows).toEqual(testCase.rows);
                });
            });

            it("... should pass on the error of a connection closed during the response", async () => {
                const engine = await createEngine();

                const err = await rejection(execute(engine, "LOAD <" + base + "/aborted>"));

                expect(err).toEqual(jasmine.any(Error));
            });

            it("... should reject an HTTP error", async () => {
                const engine = await createEngine();

                const err = await rejection(execute(engine, "LOAD <" + base + "/missing>"));

                expect(err && err.message).toBe("HTTP error: 404");
            });

            it("... should reject an unsupported protocol", async () => {
                const engine = await createEngine();

                const err = await rejection(execute(engine, "LOAD <ftp://example/data.ttl>"));

                expect(err && err.message).toBe("Unsupported protocol ftp: in URI: ftp://example/data.ttl");
            });
        });
    });
});
