"use strict";

const Utils = require("../utils");
if (!Utils.isWorker()) {
    const http = require("node:http");
    const https = require("node:https");

    const NetworkTransport = {
        load: function (uri, accept, callback, redirect) {
            const redirection = redirect == null ? 3 : redirect;
            let parts;
            try {
                parts = new URL(uri);
            } catch (e) {
                return callback(new Error("Invalid URI: " + uri));
            }

            let client;
            if (parts.protocol === "http:") {
                client = http;
            } else if (parts.protocol === "https:") {
                client = https;
            } else {
                return callback(new Error("Unsupported protocol " + parts.protocol + " in URI: " + uri));
            }
            // the browser bundles replace http/https with an empty stub
            if (typeof client.request !== "function") {
                return callback(
                    new Error("No HTTP client to load " + uri + ": set one with store.setNetworkTransport"),
                );
            }

            // URL keeps the brackets of an IPv6 hostname, http.request expects it without them
            const hostname = parts.hostname.replace(/^\[(.*)\]$/, "$1");
            const params = {
                hostname: hostname,
                port: parts.port || (client === http ? 80 : 443),
                method: "GET",
                path: parts.pathname + parts.search,
                headers: { host: parts.host, Accept: accept },
            };

            // a dropped connection can report through the request, the response or both
            const done = Utils.once(callback);
            const request = client.request(params, (response) => {
                const headers = response.headers;
                let data = "";

                if (String(response.statusCode).startsWith("2")) {
                    // decodes characters split across chunks
                    response.setEncoding("utf8");
                    response.on("data", (chunk) => {
                        data = data + chunk;
                    });
                    response.on("end", () => {
                        done(null, { headers: headers, data: data });
                    });
                    response.on("error", done);
                    response.on("close", () => {
                        if (!response.complete) {
                            done(new Error("Connection closed before the response was complete: " + uri));
                        }
                    });
                } else if (String(response.statusCode).startsWith("3")) {
                    // discard the body so the socket is freed
                    response.resume();
                    if (redirection == 0) {
                        done(new Error("Too many redirections"));
                    } else {
                        let location = headers["Location"] || headers["location"];
                        if (location != null) {
                            // a relative Location is resolved against the requested URI;
                            // an unresolvable one is passed on as is and reported as invalid
                            try {
                                location = new URL(location, uri).href;
                            } catch (e) {
                                /* keep the raw Location; load() reports it as invalid */
                            }
                            NetworkTransport.load(location, accept, done, redirection - 1);
                        } else {
                            done(new Error("Redirection without location header"));
                        }
                    }
                } else {
                    response.resume();
                    done(new Error("HTTP error: " + response.statusCode));
                }
            });

            request.on("error", done);

            request.end();
        },
    };

    module.exports = {
        NetworkTransport: NetworkTransport,
    };
}
