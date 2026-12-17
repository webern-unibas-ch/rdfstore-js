const fs = require("node:fs");
const path = require("node:path");

const rdfstore = require("../../src/store");

// types/rdfstore.d.ts is hand-written, and `yarn types` only checks it against itself.
// These specs compare its method names with the runtime, so a method added to or removed
// from the store without updating the declarations fails here.

const declarations = fs.readFileSync(path.join(__dirname, "..", "..", "types", "rdfstore.d.ts"), "utf8");

// The sorted method names declared in the body of `header { ... }` (members at four spaces indentation), each overloaded
// method once
const declaredMethods = (header) => {
    const start = declarations.indexOf(header + " {");
    if (start === -1) {
        throw new Error('no "' + header + '" in types/rdfstore.d.ts');
    }
    const body = declarations.slice(start, declarations.indexOf("\n}", start));
    const matches = body.matchAll(/^ {4}(?!static |constructor\()(\w+)\s*[<(]/gm);
    return [...new Set(Array.from(matches, (match) => match[1]))].sort();
};

describe("TypeScript declarations", () => {
    it("... should declare every public Store method", () => {
        const runtime = Object.entries(Object.getOwnPropertyDescriptors(rdfstore.Store.prototype))
            .filter(
                ([name, { value }]) => name !== "constructor" && !name.startsWith("_") && typeof value === "function",
            )
            .map(([name]) => name)
            .sort();

        const declared = declaredMethods("export declare class Store");

        expect(declared).toEqual(runtime);
    });

    it("... should declare every store.promises method", async () => {
        const store = await rdfstore.promises.create();
        const runtime = Object.keys(store.promises).sort();

        const declared = declaredMethods("export interface StorePromises");

        expect(declared).toEqual(runtime);
    });
});
