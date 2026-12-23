import { builtinModules } from "node:module";

import importX from "eslint-plugin-import-x";
import globals from "globals";

// Node built-ins load with the node: prefix (node:fs), so no package of the same name can stand in for them,
// and esbuild.config.mjs knows which names to stub in the browser bundles. The prefix-only modules
// (node:test, …) are left out: they can't be loaded without it anyway.
const unprefixedBuiltin = `/^(${builtinModules
    .filter((name) => !name.startsWith("node:"))
    .map((name) => name.replaceAll("/", String.raw`\/`))
    .join("|")})$/`;
const builtinWithoutPrefix = [
    `CallExpression[callee.name='require'][arguments.0.value=${unprefixedBuiltin}]`,
    `ImportDeclaration[source.value=${unprefixedBuiltin}]`,
    `ImportExpression[source.value=${unprefixedBuiltin}]`,
    `ExportNamedDeclaration[source.value=${unprefixedBuiltin}]`,
    `ExportAllDeclaration[source.value=${unprefixedBuiltin}]`,
].map((selector) => ({ selector, message: "Load Node built-ins with the node: prefix (node:fs)." }));

// no-undef: ES module builds run in strict mode, where an implicit global
// throws instead of silently landing on `window`. no-redeclare, no-var and
// prefer-const keep each name declared once, block-scoped, and const unless
// it is reassigned.
const rules = {
    "no-undef": "error",
    "no-redeclare": "error",
    "no-var": "error",
    "prefer-const": "error",
    // Unused parameters keep shared callback signatures readable; unused
    // catch bindings belong to the question of swallowed exceptions.
    "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
    // An intentionally empty block (a swallowed exception) says so in a comment.
    "no-empty": "error",
    // A nested callback's err or result gets its own name (loadErr), not the outer one.
    "no-shadow": "error",
    // An if that is the only statement of an else block becomes an else if.
    "no-lonely-if": "error",
    // NaN checks use Number.isNaN, not a comparison of a value with itself.
    "no-self-compare": "error",
    // Errors are Error objects, with a message and a stack.
    "no-throw-literal": "error",
    // Number.isNaN and Number.isFinite don't coerce their argument (a Date or a string is never NaN);
    // the global functions do. Number.parseInt and Number.parseFloat for consistency.
    "no-restricted-globals": [
        "error",
        ...["isNaN", "isFinite", "parseInt", "parseFloat", "NaN", "Infinity"].map((name) => ({
            name,
            message: `Use Number.${name === "Infinity" ? "POSITIVE_INFINITY" : name} instead.`,
        })),
    ],
    // A callback that needs the method's object is an arrow function, which takes `this` from the method.
    // Node built-ins load with the node: prefix (see builtinWithoutPrefix above).
    // A require of one export destructures it.
    "no-restricted-syntax": [
        "error",
        ...[
            "VariableDeclarator[id.type='Identifier'][init.type='ThisExpression']",
            "AssignmentExpression[left.type='Identifier'][right.type='ThisExpression']",
        ].map((selector) => ({ selector, message: "Use an arrow function instead of aliasing this." })),
        ...builtinWithoutPrefix,
        {
            selector: "VariableDeclarator > MemberExpression.init > CallExpression.object[callee.name='require']",
            message: 'Destructure the export (const { Name } = require("…")), so import-x/order can sort it.',
        },
    ],
    // Callbacks are arrow functions, with an expression body where they only return a value.
    // prefer-arrow-callback skips callbacks that read their own this or arguments.
    "prefer-arrow-callback": "error",
    "arrow-body-style": ["error", "as-needed"],
    // Imports and requires are sorted by module path, in groups by origin: Node built-ins, packages,
    // modules from a parent folder, the spec helpers, modules from the same folder; a blank line between the groups.
    "import-x/order": [
        "error",
        {
            groups: ["builtin", "external", "parent", ["sibling", "index"]],
            pathGroups: [{ pattern: "../helpers/**", group: "parent", position: "after" }],
            "newlines-between": "always",
            alphabetize: { order: "asc" },
        },
    ],
};

export default [
    {
        ignores: ["src/sparql/parser.js", "src/perftest/"],
    },
    {
        plugins: { "import-x": importX },
    },
    {
        files: ["src/**/*.js"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "commonjs",
            globals: {
                ...globals.node,
                ...globals.browser,
            },
        },
        rules,
    },
    {
        files: ["spec/**/*.js"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "commonjs",
            globals: {
                ...globals.node,
                ...globals.jasmine,
            },
        },
        rules,
    },
    {
        files: ["e2e/**/*.js", "grammar/**/*.js"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "commonjs",
            globals: globals.node,
        },
        rules,
    },
    {
        files: ["e2e/**/*.mjs"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "module",
            globals: globals.node,
        },
        rules,
    },
];
