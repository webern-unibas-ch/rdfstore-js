"use strict";

const fs = require("node:fs");
const path = require("node:path");

const srcDir = path.join(__dirname, "../../src");

/**
 * The names that src/<file> assigns to <owner> itself, from its lines that start with `<owner>.<name> =`
 * (e.g. owner "QueryEngine.prototype").
 */
function assignedNames(file, owner) {
    const source = fs.readFileSync(path.join(srcDir, file), "utf8");
    const pattern = new RegExp("^" + owner.replaceAll(".", "\\.") + "\\.(\\w+) =", "gm");
    return Array.from(source.matchAll(pattern), (match) => match[1]);
}

/**
 * Each name that more than one of the modules (`{ file, names }`) defines, as "name (file, file)".
 */
function duplicateNames(modules) {
    const owners = new Map();
    const duplicates = [];
    modules.forEach((entry) => {
        entry.names.forEach((name) => {
            if (owners.has(name)) {
                duplicates.push(name + " (" + owners.get(name) + ", " + entry.file + ")");
            }
            owners.set(name, entry.file);
        });
    });
    return duplicates;
}

/**
 * The names an object (a module's exports, a prototype) holds itself, in the order of the spec files: alphabetical,
 * the internal ones (`_name`) last.
 */
function functionNames(object) {
    const names = Object.keys(object).sort((a, b) => a.localeCompare(b));
    const isInternal = (name) => name.startsWith("_");
    return [...names.filter((name) => !isInternal(name)), ...names.filter(isInternal)];
}

/**
 * Each function of the mixin modules that the target doesn't hold unchanged, as "name (file)".
 */
function missingNames(target, mixins) {
    return mixins.flatMap((mixin) =>
        mixin.names
            .filter((name) => target[name] !== mixin.functions[name])
            .map((name) => name + " (" + mixin.file + ")"),
    );
}

/**
 * The checks of the mixin modules (`{ file, functions, names }`) that src/<coreFile> copies onto the target (`owner`:
 * its name in the source, e.g. "QueryEngine.prototype"): `core`, the names the core file assigns to the owner, and
 * three lists, empty when their check passes: `assigned` (a module assigns to the owner itself), `duplicates` and
 * `missing`. Exported for the helper's spec; spec files use `mixinSetup`.
 */
function mixinChecks(target, owner, coreFile, mixins) {
    const core = assignedNames(coreFile, owner);
    return {
        assigned: mixins.flatMap((mixin) =>
            assignedNames(mixin.file, owner).map((name) => name + " (" + mixin.file + ")"),
        ),
        core: core,
        duplicates: duplicateNames([{ file: coreFile, names: core }, ...mixins]),
        missing: missingNames(target, mixins),
    };
}

/**
 * The mixin modules src/<prefix>*.js but the excluded files, as `{ file, functions, names }`: the module's exports
 * and their names. Requires each module on its own: to call a function, require the module that assembles them first.
 */
function mixinModules(prefix, excluded) {
    return fs
        .readdirSync(srcDir)
        .filter((file) => file.startsWith(prefix) && file.endsWith(".js") && !excluded.includes(file))
        .map((file) => {
            const functions = require(path.join(srcDir, file));
            return { file: file, functions: functions, names: Object.keys(functions) };
        });
}

/**
 * The `mixinChecks` of the modules src/<core>_*.js but the excluded ones (for "query_plan.js": query_plan_*.js), with
 * the modules themselves as `modules`.
 */
function mixinSetup(target, owner, coreFile, excluded) {
    const modules = mixinModules(coreFile.replace(/\.js$/, "_"), excluded);
    return { ...mixinChecks(target, owner, coreFile, modules), modules: modules };
}

/**
 * The names of a module that exports classes: its exports as `exported`, and under the name of each class (an exported
 * function with a capital first letter) the names of the class itself (`statics`) and of its prototype (`methods`),
 * all in the order of `functionNames`.
 */
function moduleNames(exports) {
    const exported = functionNames(exports);
    const classes = exported.filter((name) => typeof exports[name] === "function" && /^[A-Z]/.test(name));
    const classNames = classes.map((name) => [
        name,
        { statics: functionNames(exports[name]), methods: functionNames(exports[name].prototype) },
    ]);
    return { exported: exported, ...Object.fromEntries(classNames) };
}

module.exports = { functionNames, mixinChecks, mixinSetup, moduleNames };
