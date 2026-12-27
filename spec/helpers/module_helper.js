"use strict";

const fs = require("node:fs");
const path = require("node:path");

const srcDir = path.join(__dirname, "../../src");

// the path of each file in src/ and its folders by its file name, which is unique
const srcPaths = new Map(
    fs.readdirSync(srcDir, { recursive: true }).map((file) => [path.basename(file), path.join(srcDir, file)]),
);

/**
 * The names that the src/ module <file> (its file name without the folder) assigns to <owner> itself, from its lines
 * that start with `<owner>.<name> =` (e.g. owner "QueryEngine.prototype").
 */
function assignedNames(file, owner) {
    const source = fs.readFileSync(srcPaths.get(file), "utf8");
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
 * The checks of the mixin modules (`{ file, functions, names }`) that <coreFile> copies onto the target (`owner`: its
 * name in the source, e.g. "QueryEngine.prototype"): `core`, the names the core file assigns to the owner, and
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
 * The mixin modules <prefix>*.js but the excluded files, as `{ file, functions, names }`: the module's exports
 * and their names. Requires each module on its own: to call a function, require the module that assembles them first.
 */
function mixinModules(prefix, excluded) {
    return Array.from(srcPaths.keys())
        .filter((file) => file.startsWith(prefix) && file.endsWith(".js") && !excluded.includes(file))
        .map((file) => {
            const functions = require(srcPaths.get(file));
            return { file: file, functions: functions, names: Object.keys(functions) };
        });
}

/**
 * The `mixinChecks` of the modules <core>_*.js but the excluded ones (for "query_plan.js": query_plan_*.js), with
 * the modules themselves as `modules`.
 */
function mixinSetup(target, owner, coreFile, excluded) {
    const modules = mixinModules(coreFile.replace(/\.js$/, "_"), excluded);
    return { ...mixinChecks(target, owner, coreFile, modules), modules: modules };
}

/**
 * The names a module defines: its exports as `exported`, and under the name of each class the names it holds itself
 * (`statics`) and those of its prototype (`methods`). Any exported function with such names counts as a class; one
 * without them is listed only in `exported`. Each list is alphabetical, with the internal names (`_name`) last.
 */
function moduleNames(exports) {
    const names = { exported: sortedNames(exports) };
    for (const name of names.exported) {
        if (typeof exports[name] !== "function") continue;

        const statics = sortedNames(exports[name]);
        const methods = sortedNames(exports[name].prototype ?? {});
        if (statics.length > 0 || methods.length > 0) names[name] = { statics: statics, methods: methods };
    }
    return names;
}

/**
 * The names an object holds itself, in alphabetical order, the internal ones (`_name`) last.
 */
function sortedNames(object) {
    const names = Object.keys(object).sort((a, b) => a.localeCompare(b));
    const isInternal = (name) => name.startsWith("_");
    return [...names.filter((name) => !isInternal(name)), ...names.filter((name) => isInternal(name))];
}

module.exports = { mixinChecks, mixinSetup, moduleNames };
