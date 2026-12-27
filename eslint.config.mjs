import importX from "eslint-plugin-import-x";
import sonarjs from "eslint-plugin-sonarjs";
import unicorn from "eslint-plugin-unicorn";
import globals from "globals";

// Rules behind SonarCloud's findings (Sonar way profile), so they show in `yarn lint` before a PR.
// Rules that need type information (sonarjs/function-return-type, sonarjs/no-alphabetical-sort, …) stay out:
// without it they report nothing. Left out on purpose: sonarjs/no-clear-text-protocols (http IRIs are data),
// sonarjs/constructor-for-side-effects (false positives), unicorn/prefer-structured-clone (Utils.copyTree is faster),
// and unicorn/no-await-in-loop, which reports far more than SonarCloud.
const sonarRules = {
    // Unused values and collections, redundant code.
    "sonarjs/no-dead-store": "error",
    "sonarjs/no-unused-collection": "error",
    "sonarjs/no-empty-collection": "error",
    "sonarjs/no-element-overwrite": "error",
    "sonarjs/no-use-of-empty-return-value": "error",
    "sonarjs/no-useless-catch": "error",
    "sonarjs/no-ignored-exceptions": "error",
    "sonarjs/no-redundant-jump": "error",
    "sonarjs/no-invariant-returns": "error",
    "sonarjs/no-identical-functions": "error",
    // Conditions and branches.
    "sonarjs/prefer-single-boolean-return": "error",
    "sonarjs/no-redundant-boolean": "error",
    "sonarjs/no-inverted-boolean-check": "error",
    "sonarjs/no-gratuitous-expressions": "error",
    "sonarjs/no-identical-expressions": "error",
    "sonarjs/no-duplicated-branches": "error",
    "sonarjs/no-all-duplicated-branches": "error",
    "sonarjs/no-same-line-conditional": "error",
    "sonarjs/non-existent-operator": "error",
    "sonarjs/updated-loop-counter": "error",
    "sonarjs/no-nested-assignment": "error",
    "no-nested-ternary": "error",
    // also a ternary inside an operand of another one (S3358), which no-nested-ternary doesn't see
    "sonarjs/no-nested-conditional": "error",
    "sonarjs/class-name": "error",
    "block-scoped-var": "error",
    // Built-ins of the current language level.
    "unicorn/prefer-code-point": "error",
    "unicorn/prefer-includes": "error",
    "unicorn/prefer-string-starts-ends-with": "error",
    "unicorn/prefer-string-replace-all": "error",
    "unicorn/prefer-at": "error",
    "unicorn/prefer-array-flat": "error",
    "unicorn/prefer-date-now": "error",
    "unicorn/error-message": "error",
    // A function passed by reference gets the index and the array too.
    // Not for Utils: in Utils.map(xs, f) the rule takes xs for the callback.
    "unicorn/no-array-callback-reference": ["error", { ignore: ["Utils"] }],
    "prefer-object-spread": "error",
    "prefer-object-has-own": "error",
    "prefer-spread": "error",
    "use-isnan": "error",
    // Regular expressions and strings.
    "prefer-regex-literals": "error",
    "no-regex-spaces": "error",
    "no-multi-str": "error",
    // Open on SonarCloud, so warnings until the code is refactored.
    "sonarjs/cognitive-complexity": ["warn", 15],
    "sonarjs/no-nested-functions": "warn",
    "sonarjs/regex-complexity": "warn",
};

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
    // the global functions do. Number.parseInt, Number.parseFloat, Number.NaN and Number.POSITIVE_INFINITY
    // for consistency.
    "unicorn/prefer-number-properties": ["error", { checkInfinity: true, checkNaN: true }],
    // prefer-number-properties lets parseInt without a radix or with 10 pass.
    "no-restricted-globals": ["error", { name: "parseInt", message: "Use Number.parseInt instead." }],
    // A callback that needs the method's object is an arrow function, which takes `this` from the method.
    "unicorn/no-this-assignment": "error",
    // Node built-ins load with the node: prefix (node:fs), so no package of the same name can stand in for them,
    // and esbuild.config.mjs knows which names to stub in the browser bundles.
    "unicorn/prefer-node-protocol": "error",
    // A require of one export destructures it.
    "no-restricted-syntax": [
        "error",
        {
            selector: "VariableDeclarator > MemberExpression.init > CallExpression.object[callee.name='require']",
            message: 'Destructure the export (const { Name } = require("…")), so import-x/order can sort it.',
        },
    ],
    // Index loops only where the index does more than access the element.
    "unicorn/no-for-loop": "error",
    ...sonarRules,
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
        plugins: { "import-x": importX, sonarjs, unicorn },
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
        // Only here: the specs keep their helper functions next to the specs that use them.
        rules: { ...rules, "unicorn/consistent-function-scoping": "warn" },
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
    // Not for the specs: they keep their escape tables written out.
    {
        files: ["src/**/*.js", "grammar/**/*.js", "e2e/**/*.{js,mjs}"],
        rules: { "unicorn/prefer-string-raw": "error" },
    },
];
