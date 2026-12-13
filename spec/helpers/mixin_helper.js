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
 * The results of the checks of the mixin modules that src/<coreFile> copies onto the target (`owner` is its name in
 * the source, e.g. "QueryEngine.prototype"), each a list that is empty when the check passes: `assigned`, each name a
 * module assigns to the owner itself, which bypasses the other checks; `duplicates`, each name that more than one
 * module or the core file defines (Object.assign silently overwrites it, and the core file defines its own after it);
 * `missing`, each module function the target doesn't hold unchanged; all as "name (file)" or "name (file, file)".
 */
function mixinChecks(target, owner, coreFile, mixins) {
    return {
        assigned: mixins.flatMap((mixin) =>
            assignedNames(mixin.file, owner).map((name) => name + " (" + mixin.file + ")"),
        ),
        duplicates: duplicateNames([{ file: coreFile, names: assignedNames(coreFile, owner) }, ...mixins]),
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

module.exports = { assignedNames, duplicateNames, missingNames, mixinChecks, mixinModules };
