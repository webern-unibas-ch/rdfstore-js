let fs = require("fs");
let path = require("path");
let rdfstore = require("../src/store");

// types/rdfstore.d.ts is hand-written, and `yarn types` only checks it against itself.
// These specs compare its method names with the runtime, so a method added to or removed
// from the store without updating the declarations fails here.

let declarations = fs.readFileSync(path.join(__dirname, "..", "types", "rdfstore.d.ts"), "utf8");

// Method names declared in the body of `header { ... }` (members at four spaces indentation)
let declaredMethods = function (header) {
    let start = declarations.indexOf(header + " {");
    expect(start).not.toBe(-1);
    let body = declarations.slice(start, declarations.indexOf("\n}", start));
    let names = {};
    let re = /^    (?!static |constructor\()(\w+)\s*[<(]/gm;
    let match;
    while ((match = re.exec(body)) !== null) {
        names[match[1]] = true;
    }
    return Object.keys(names).sort();
};

describe("TypeScript declarations", function () {
    it("should declare every public Store method", function () {
        let runtime = Object.getOwnPropertyNames(rdfstore.Store.prototype)
            .filter(function (name) {
                let descriptor = Object.getOwnPropertyDescriptor(rdfstore.Store.prototype, name);
                return name !== "constructor" && name.charAt(0) !== "_" && typeof descriptor.value === "function";
            })
            .sort();
        expect(declaredMethods("export declare class Store")).toEqual(runtime);
    });

    it("should declare every store.promises method", async function () {
        let store = await rdfstore.promises.create();
        expect(declaredMethods("export interface StorePromises")).toEqual(Object.keys(store.promises).sort());
    });
});
