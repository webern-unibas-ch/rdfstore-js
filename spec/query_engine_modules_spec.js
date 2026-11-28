var fs = require("fs");
var path = require("path");
var QueryEngine = require("../src/query_engine").QueryEngine;

// query_engine.js copies the mixin modules onto its prototype with Object.assign, which silently
// overwrites a name defined twice; query_engine_aggregates.js holds plain functions, not methods
describe("QueryEngine modules", function () {
    var srcDir = path.join(__dirname, "../src");
    var mixins = fs
        .readdirSync(srcDir)
        .filter(function (file) {
            return /^query_engine_\w+\.js$/.test(file) && file !== "query_engine_aggregates.js";
        })
        .map(function (file) {
            return { file: file, methods: require(path.join(srcDir, file)) };
        });

    it("should define each method name in one module only", function () {
        var owners = {};
        var duplicates = [];
        mixins.forEach(function (mixin) {
            Object.keys(mixin.methods).forEach(function (name) {
                if (owners[name]) {
                    duplicates.push(name + " (" + owners[name] + ", " + mixin.file + ")");
                }
                owners[name] = mixin.file;
            });
        });

        expect(mixins.length).toBeGreaterThan(0);
        expect(duplicates).toEqual([]);
    });

    it("should put every module method on the prototype unchanged", function () {
        var missing = [];
        mixins.forEach(function (mixin) {
            Object.keys(mixin.methods).forEach(function (name) {
                if (QueryEngine.prototype[name] !== mixin.methods[name]) {
                    missing.push(name + " (" + mixin.file + ")");
                }
            });
        });

        expect(missing).toEqual([]);
    });
});
