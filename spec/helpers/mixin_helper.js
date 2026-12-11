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

module.exports = { assignedNames, duplicateNames, missingNames, mixinModules };
