"use strict";

const Utils = require("../utils");
if (!Utils.isWorker()) {
    const http = require("node:http");
    const https = require("node:https");

    const CLIENTS = { "http:": http, "https:": https };

    // the HTTP client for the protocol of parts, or the error why there is none
    const clientFor = (parts, uri) => {
        const client = CLIENTS[parts.protocol];
        if (client == null) {
            return new Error("Unsupported protocol " + parts.protocol + " in URI: " + uri);
        }
        // the browser bundles replace http/https with an empty stub
        if (typeof client.request !== "function") {
            return new Error("No HTTP client to load " + uri + ": set one with store.setNetworkTransport");
        }
        return client;
    };

    // the options of a GET request for parts, accepting the media types in accept
    const requestParams = (parts, accept) => ({
        // URL keeps the brackets of an IPv6 hostname, http.request expects it without them
        hostname: parts.hostname.replace(/^\[(.*)\]$/, "$1"),
        port: parts.port || (parts.protocol === "http:" ? 80 : 443),
        method: "GET",
        path: parts.pathname + parts.search,
        headers: { host: parts.host, Accept: accept },
    });

    // collects the body of the successful response to the request for uri, and gives it with uri as the URI loaded
    const readBody = (response, uri, done) => {
        let data = "";
        // decodes characters split across chunks
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
            data = data + chunk;
        });
        response.on("end", () => {
            done(null, { headers: response.headers, data: data, uri: uri });
        });
        response.on("error", done);
        response.on("close", () => {
            if (!response.complete) {
                done(new Error("Connection closed before the response was complete: " + uri));
            }
        });
    };

    // loads the location the request for parts redirects to, with redirection redirects left; a relative location is
    // resolved against parts; HTTPS is never left for plain HTTP
    const followRedirect = (location, parts, accept, redirection, done) => {
        if (redirection == 0) {
            return done(new Error("Too many redirections"));
        }
        if (location == null) {
            return done(new Error("Redirection without location header"));
        }
        if (!URL.canParse(location, parts.href)) {
            return done(new Error("Invalid URI: " + location));
        }
        const target = new URL(location, parts.href);
        if (parts.protocol === "https:" && target.protocol === "http:") {
            return done(new Error("Redirection from HTTPS to HTTP refused: " + target.href));
        }
        NetworkTransport.load(target.href, accept, done, redirection - 1);
    };

    const NetworkTransport = {
        load: function (uri, accept, callback, redirect) {
            const redirection = redirect == null ? 3 : redirect;
            let parts;
            try {
                parts = new URL(uri);
            } catch (e) {
                return callback(new Error("Invalid URI: " + uri));
            }
            const client = clientFor(parts, uri);
            if (client instanceof Error) {
                return callback(client);
            }

            // a dropped connection can report through the request, the response or both
            const done = Utils.once(callback);
            const request = client.request(requestParams(parts, accept), (response) => {
                const status = Math.floor(response.statusCode / 100);
                if (status === 2) {
                    return readBody(response, uri, done);
                }
                // discard the body so the socket is freed
                response.resume();
                if (status === 3) {
                    followRedirect(response.headers.location, parts, accept, redirection, done);
                } else {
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
