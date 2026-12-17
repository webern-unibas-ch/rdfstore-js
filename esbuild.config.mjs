import * as esbuild from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const emptyStub = resolve(__dirname, "stubs/empty.js");

// src/rdf/rvn3_parser.js only needs N3.Parser, but a CommonJS `require('n3')` keeps all of n3
// (writer, store, streams) in the bundle. Routing it through a module that re-exports just
// `Parser` from n3's public entry lets esbuild drop the rest. If n3 ever stops exporting
// `Parser`, the build fails with "No matching export". Node (src/store.js) is not affected.
const n3ParserOnly = {
    name: "n3-parser-only",
    setup(build) {
        build.onResolve({ filter: /^n3$/ }, (args) => {
            if (args.namespace === "n3-parser-only" || !args.importer.endsWith("rvn3_parser.js")) {
                return undefined;
            }
            return { path: "n3", namespace: "n3-parser-only", pluginData: { resolveDir: args.resolveDir } };
        });
        build.onLoad({ filter: /.*/, namespace: "n3-parser-only" }, (args) => ({
            contents: 'export { Parser } from "n3";',
            loader: "js",
            resolveDir: args.pluginData.resolveDir,
        }));
    },
};

const common = {
    bundle: true,
    plugins: [n3ParserOnly],
    platform: "browser",
    target: "es2022",
    // Node built-ins are not available in the browser: each one src/ requires needs its node: name here,
    // or the build fails with "Could not resolve"; the plain names are kept for dependencies that require
    // them without the prefix
    alias: {
        "node:http": emptyStub,
        "node:https": emptyStub,
        "node:url": emptyStub,
        "node:fs": emptyStub,
        http: emptyStub,
        https: emptyStub,
        url: emptyStub,
        fs: emptyStub,
        path: emptyStub,
    },
};

// Script-tag build: defines the global `rdfstore`
await esbuild.build({
    ...common,
    entryPoints: ["src/store.js"],
    format: "iife",
    globalName: "rdfstore",
    outfile: "dist/rdfstore.js",
});

// ES module build for bundlers: named exports Store, create, connect (plus default)
await esbuild.build({
    ...common,
    entryPoints: ["src/index.mjs"],
    format: "esm",
    outfile: "dist/rdfstore.mjs",
});

console.log("✅ Bundles created successfully");
