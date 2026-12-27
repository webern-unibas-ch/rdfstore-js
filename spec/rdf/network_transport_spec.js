const http = require("node:http");
const https = require("node:https");

const { NetworkTransport } = require("../../src/rdf/network_transport");

const { createEngine, execute, queryRows } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");

// an answer that redirects to the location, or without one
const redirectTo = (location) => (req, res) => {
    res.writeHead(302, location == null ? {} : { Location: location });
    res.end();
};

// the answers of the server by path; any other path is not found
const ANSWERS = {
    "/dir/data.ttl?x=1": (req, res) => {
        res.writeHead(200, { "Content-Type": "text/turtle" });
        res.end("<http://example/s> <http://example/p> <http://example/o> .");
    },
    "/dir/relative.ttl": (req, res) => {
        res.writeHead(200, { "Content-Type": "text/turtle" });
        res.end("<item> <http://example/p> <http://example/o> .");
    },
    "/dir/moved": redirectTo("data.ttl?x=1"),
    "/relative-moved": redirectTo("/dir/relative.ttl"),
    "/moved/twice": redirectTo("/dir/moved"),
    "/moved/three-times": redirectTo("/moved/twice"),
    "/loop": redirectTo("/loop"),
    "/no-location": redirectTo(null),
    "/invalid-location": redirectTo("http://"),
    "/ftp-location": redirectTo("ftp://example/data.ttl"),
    "/https-location": redirectTo("https://example/data.ttl"),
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
        res.write("<http://example/s> <http://example/p> ", () => {
            req.socket.destroy();
        });
    },
};

const notFound = (req, res) => {
    res.writeHead(404);
    res.end();
};

// the callback method as a promise: redirect is the number of redirects left
const loadPromise = (uri, accept, redirect) =>
    new Promise((resolve, reject) => {
        NetworkTransport.load(uri, accept, settle(resolve, reject), redirect);
    });

describe("NetworkTransport", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(NetworkTransport);

        expect(names).toEqual({ exported: ["load"] });
    });

    describe("#load()", () => {
        let server, base, answer;

        beforeEach(async () => {
            answer = jasmine.createSpy("answer").and.callFake((req, res) => (ANSWERS[req.url] ?? notFound)(req, res));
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

        it("... should send a GET request with the path, the query string and the Accept header", async () => {
            await loadPromise(base + "/dir/data.ttl?x=1#fragment", "text/turtle,text/n3");
            const [request] = answer.calls.mostRecent().args;

            expect(answer).toHaveBeenCalledTimes(1);
            expect(request.method).toBe("GET");
            expect(request.url).toBe("/dir/data.ttl?x=1");
            expect(request.headers.host).toBe(base.slice("http://".length));
            expect(request.headers.accept).toBe("text/turtle,text/n3");
        });

        it("... should give the headers and the body of the response and the URI loaded", async () => {
            const response = await loadPromise(base + "/dir/data.ttl?x=1", "text/turtle");

            expect(response).toEqual({
                headers: jasmine.objectContaining({ "content-type": "text/turtle" }),
                data: "<http://example/s> <http://example/p> <http://example/o> .",
                uri: base + "/dir/data.ttl?x=1",
            });
        });

        // host: the Host header
        describe("... should request the host and port", () => {
            [
                {
                    name: "for http without a port",
                    client: http,
                    uri: "http://example/data.ttl",
                    hostname: "example",
                    port: 80,
                    host: "example",
                },
                {
                    name: "for https without a port",
                    client: https,
                    uri: "https://example/data.ttl",
                    hostname: "example",
                    port: 443,
                    host: "example",
                },
                {
                    name: "for https with a port",
                    client: https,
                    uri: "https://example:8443/data.ttl",
                    hostname: "example",
                    port: 8443,
                    host: "example:8443",
                },
                {
                    name: "for an IPv6 address, without its brackets",
                    client: http,
                    uri: "http://[::1]:8080/data.ttl",
                    hostname: "::1",
                    port: 8080,
                    host: "[::1]:8080",
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const request = spyOn(testCase.client, "request").and.returnValue(
                        jasmine.createSpyObj("request", ["on", "end"]),
                    );

                    NetworkTransport.load(testCase.uri, "text/turtle", jasmine.createSpy("callback"));
                    const requested = request.calls.allArgs().map(([params]) => ({
                        hostname: params.hostname,
                        port: Number(params.port),
                        host: params.headers.host,
                    }));

                    expect(requested).toEqual([
                        { hostname: testCase.hostname, port: testCase.port, host: testCase.host },
                    ]);
                });
            });
        });

        it("... should follow three redirects, with the Accept header, and give the URI loaded last", async () => {
            const response = await loadPromise(base + "/moved/three-times", "text/turtle");
            const requested = answer.calls.allArgs().map(([req]) => [req.url, req.headers.accept]);

            expect(response.data).toBe("<http://example/s> <http://example/p> <http://example/o> .");
            expect(response.uri).toBe(base + "/dir/data.ttl?x=1");
            expect(requested).toEqual([
                ["/moved/three-times", "text/turtle"],
                ["/moved/twice", "text/turtle"],
                ["/dir/moved", "text/turtle"],
                ["/dir/data.ttl?x=1", "text/turtle"],
            ]);
        });

        // redirect: the number of redirects left; requests: how often the server is asked
        describe("... should reject too many redirects", () => {
            [
                { name: "for the default of three", redirect: undefined, requests: 4 },
                { name: "for one", redirect: 1, requests: 2 },
                { name: "for none", redirect: 0, requests: 1 },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const err = await rejection(loadPromise(base + "/loop", "text/turtle", testCase.redirect));

                    expect(err && err.message).toBe("Too many redirections");
                    expect(answer).toHaveBeenCalledTimes(testCase.requests);
                });
            });
        });

        describe("... should reject a redirect", () => {
            [
                {
                    name: "for a missing Location",
                    path: "/no-location",
                    message: "Redirection without location header",
                },
                {
                    name: "for an invalid Location",
                    path: "/invalid-location",
                    message: "Invalid URI: http://",
                },
                {
                    name: "for a Location with an unsupported protocol",
                    path: "/ftp-location",
                    message: "Unsupported protocol ftp: in URI: ftp://example/data.ttl",
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const err = await rejection(loadPromise(base + testCase.path, "text/turtle"));

                    expect(err && err.message).toBe(testCase.message);
                });
            });
        });

        it("... should reject a redirect from HTTPS to HTTP", async () => {
            const response = {
                statusCode: 302,
                headers: { location: base + "/dir/data.ttl?x=1" },
                resume: jasmine.createSpy("resume"),
            };
            spyOn(https, "request").and.callFake((params, onResponse) => {
                onResponse(response);
                return jasmine.createSpyObj("request", ["on", "end"]);
            });

            const err = await rejection(loadPromise("https://example/moved", "text/turtle"));

            expect(err && err.message).toBe("Redirection from HTTPS to HTTP refused: " + base + "/dir/data.ttl?x=1");
            expect(answer).not.toHaveBeenCalled();
        });

        it("... should follow a redirect from HTTP to HTTPS", async () => {
            // resolves with the options of the HTTPS request
            const requested = new Promise((resolve) => {
                spyOn(https, "request").and.callFake((params) => {
                    resolve(params);
                    return jasmine.createSpyObj("request", ["on", "end"]);
                });
            });

            NetworkTransport.load(base + "/https-location", "text/turtle", jasmine.createSpy("callback"));
            const params = await requested;

            expect(params.hostname).toBe("example");
            expect(params.path).toBe("/data.ttl");
        });

        it("... should reject an invalid URI", async () => {
            const err = await rejection(loadPromise("data.ttl", "text/turtle"));

            expect(err && err.message).toBe("Invalid URI: data.ttl");
        });

        it("... should reject any URI without an HTTP client, as in the browser bundles", async () => {
            const request = http.request;
            http.request = undefined;

            let err;
            try {
                err = await rejection(loadPromise("http://example/data.ttl", "text/turtle"));
            } finally {
                http.request = request;
            }

            expect(err && err.message).toBe(
                "No HTTP client to load http://example/data.ttl: set one with store.setNetworkTransport",
            );
        });

        it("... should pass on the error of a refused connection", async () => {
            await new Promise((resolve) => {
                server.close(resolve);
            });

            const err = await rejection(loadPromise(base + "/dir/data.ttl?x=1", "text/turtle"));

            expect(err && err.code).toBe("ECONNREFUSED");
        });

        it("... should call back once for a connection closed during the response", async () => {
            const callback = jasmine.createSpy("callback");

            // the response reports the closed connection as an error and as a close: wait for both
            await new Promise((resolve) => {
                callback.and.callFake(() => setImmediate(resolve));
                NetworkTransport.load(base + "/aborted", "text/turtle", callback);
            });

            expect(callback).toHaveBeenCalledOnceWith(jasmine.any(Error));
        });

        describe("via a query", () => {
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

            it("... should resolve relative IRIs against the redirect target", async () => {
                const engine = await createEngine();
                await execute(engine, "LOAD <" + base + "/relative-moved>");

                const rows = await queryRows(engine, "SELECT ?s { ?s ?p ?o }", ["s"]);

                expect(rows).toEqual(["s=" + base + "/dir/item"]);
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
