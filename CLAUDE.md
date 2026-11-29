# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Fork of Antonio Garrote's `rdfstore-js` (maintained by musicEnfanthen): an RDF graph store in plain CommonJS JavaScript that supports SPARQL 1.0 and most of SPARQL 1.1 Update. It runs in Node (`^22.23.4 || >= 24.22.1`) and in the browser (esbuild bundle). The package manager is Yarn 4 via corepack (`packageManager: yarn@4.16.0`).

## Commands

```bash
yarn install --immutable     # install (as CI does)
yarn unit                    # regenerate parser, then run all Jasmine specs
yarn specs                   # run Jasmine specs only (skips parser regeneration)
yarn e2e                     # all e2e scripts in e2e/ (basic, comprehensive, readme, esm)
yarn test                    # parse-grammar + specs + e2e
yarn build                   # parse-grammar + esbuild bundles -> dist/rdfstore{,_min}.js (IIFE) + dist/rdfstore{,_min}.mjs (ESM)
yarn parse-grammar           # regenerate src/parser.js from grammar/sparql_query.grammar
yarn lint                    # ESLint (no-undef, no-redeclare, no-var, prefer-const, no-unused-vars, no-empty) over src/ (without parser.js and perftest/), spec/, e2e/ and grammar/
yarn format                  # Prettier --write over all JS/TS files (see .prettierignore)
yarn format:check            # Prettier --check (not run in CI; the pre-commit hook formats)
yarn husky:prepare           # once per clone: install the pre-commit hook (.husky/)
yarn types                   # tsc check of types/rdfstore.d.ts against types/test.{mts,cts}
```

Run a single spec file, or filter by spec name:

```bash
yarn jasmine spec/store_spec.js
yarn jasmine spec/query_engine_update_spec.js --filter="some describe/it text"
```

A single e2e script: `yarn e2e:basic`, `yarn e2e:comprehensive`, `yarn e2e:readme`, `yarn e2e:esm`. `e2e:esm` imports the package as Node does (`src/store.js`), checks that the `browser` condition resolves to `dist/rdfstore.mjs`, and runs queries against that bundle. Run `yarn build` before `yarn e2e` or `yarn test`: otherwise the test fails (no bundle) or checks a stale one.

CI ([.github/workflows/main.yml](.github/workflows/main.yml)) runs `yarn lint`, `yarn types`, `yarn unit`, `yarn build`, then `yarn e2e` on Node 22.x, 24.x and 26.x, each with the newest patch release (`check-latest`).

## Generated / committed artifacts

- [src/parser.js](src/parser.js) (~16k lines) is **generated** by [Peggy](https://peggyjs.org/) from [grammar/sparql_query.grammar](grammar/sparql_query.grammar) via [grammar/parse_grammar.js](grammar/parse_grammar.js). Never edit it by hand: change the grammar and run `yarn parse-grammar`. It is committed. `yarn unit`, `yarn test` and `yarn build` regenerate it on every run.
- `dist/rdfstore.js`, `dist/rdfstore_min.js` (IIFE, global `rdfstore`) and `dist/rdfstore.mjs`, `dist/rdfstore_min.mjs` (ES module, from [src/index.mjs](src/index.mjs)) are build outputs and are also committed, but **only rebuilt when cutting a release**. If you run `yarn build` to verify a change, discard the output with `git checkout -- dist`, and delete any `dist/*.mjs` that `git status` lists as untracked (`git checkout` does not remove them). Leftovers can make e2e pass for the wrong reason.
- The package `exports` map sends the `browser` condition (browser bundlers) to `dist/rdfstore.mjs` and everything else, so Node's `require` and `import`, to `src/store.js`. Node's ESM gets the named exports from the CommonJS source via its export detection. Browser consumers only see `src/` changes after a rebuild. `./dist/*` is exported for script-tag and CDN paths.
- The `types` condition (first) and the `types` field point to [types/rdfstore.d.ts](types/rdfstore.d.ts). It is hand-written: when a public `Store` method or its result changes, update it and the usage files in `types/`. `typescript` is held at `^6`, because Yarn 4.16 cannot install TypeScript 7.
- [esbuild.config.mjs](esbuild.config.mjs) bundles `src/store.js` as an IIFE with global `rdfstore` and [src/index.mjs](src/index.mjs) as an ES module. Both builds alias Node built-ins (`http`, `https`, `url`, `fs`, `path`) to [stubs/empty.js](stubs/empty.js), and the `n3ParserOnly` plugin narrows `require('n3')` in [src/rvn3_parser.js](src/rvn3_parser.js) to `export { Parser } from "n3"`, so the bundles carry only the N3.js parser (about 170 kB smaller). If `src/` needs more of n3 (Writer, Store, …), extend that re-export, otherwise it is `undefined` in the browser bundles only. Node uses the full `n3` package.

## Architecture

Everything is callback-based (`callback(err, result)`) and asynchronous. There are no Promises in the core.

Every error reaches the caller's callback exactly once, as `callback(err)` ([spec/error_contract_spec.js](spec/error_contract_spec.js)). Never `throw` inside async code: pass the error on. Internal select-unit callbacks (`executeSelectUnit`, `QueryFilters.checkFilters`) are node-style `(err, bindings)`. Public entry points guard the callback with `Utils.once`. In their catch they rethrow if the callback already ran, so an exception from the user's own callback isn't reported a second time.

`store.promises` and `rdfstore.promises.create` ([src/store_promises.js](src/store_promises.js)) wrap the callback API with `Utils.toPromise`. Each wrapper calls the store method with the exact argument count of the intended form, because the methods dispatch on `arguments.length`. The core stays callback-based.

**Every `src/` module is strict mode** (`"use strict";` at the top), so the CommonJS entry behaves like the ES module bundle. Declare every name with `const`, or `let` if it is reassigned (`var` is not allowed): an implicit global throws in strict mode. [eslint.config.mjs](eslint.config.mjs) enables `no-undef` to catch this statically, including on paths the specs never run, plus `no-redeclare`, `no-var`, `prefer-const`, `no-unused-vars` (skips parameters and `catch` bindings) and `no-empty` (an intentionally empty block gets a comment). The specs, `e2e/` and `grammar/` are linted with the same rules; the specs also get the Jasmine globals. ESLint cannot see `this` inside plain callbacks, which is `undefined` in strict mode: capture `const that = this;` in the method instead.

**Layering** (from the public API down to storage):

1. **[src/store.js](src/store.js)**: the public `Store` facade (`execute`, `load`, `insert`/`delete`, `graph`/`node`, events and subscriptions, `registerCustomFunction`, prefixes). The constructor picks either the in-memory backend (`Lexicon` + `QuadBackend`) or the IndexedDB backend (`PersistentLexicon` + `PersistentQuadBackend`) when `persistent: true` is set. It then builds a `QueryEngine`. Persistence works only where a native IndexedDB exists (browser window or worker). There is no Node.js backend, and persistence is not covered by specs.
2. **[src/query_engine.js](src/query_engine.js)**: the main executor. `execute()` normalizes the query string, parses it via `AbstractQueryTree`, then sends it to `executeQuery` (SELECT/CONSTRUCT/ASK) or `executeUpdate` (INSERT/DELETE/LOAD/CLEAR/...). Update queries are wrapped in `callbacksBackend.start/end/cancelGraphModification` so that events fire. The file holds only the constructor, `setCustomFunctions`, the prefix environment and `execute`. The other methods live in mixin modules, which it copies onto `QueryEngine.prototype` with `Object.assign`:
   - [src/query_engine_query.js](src/query_engine_query.js): `executeQuery`, `executeSelect`.
   - [src/query_engine_patterns.js](src/query_engine_patterns.js): graph pattern evaluation (BGP, JOIN, LEFT_JOIN, UNION, BIND), plus `rangeQuery` and the costs for the planner.
   - [src/query_engine_modifiers.js](src/query_engine_modifiers.js): ORDER BY, DISTINCT, LIMIT/OFFSET, projection and SELECT expressions.
   - [src/query_engine_grouping.js](src/query_engine_grouping.js): GROUP BY and the aggregates of each group.
   - [src/query_engine_terms.js](src/query_engine_terms.js): normalizing terms, quads and datasets to OIDs and back.
   - [src/query_engine_update.js](src/query_engine_update.js): the update operations and `batchLoad`.
   - [src/query_engine_aggregates.js](src/query_engine_aggregates.js) is not a mixin: it holds plain functions for aggregate planning (`QueryEngineAggregates.planGroups`, …).

   A new engine method goes into the module of its concern (`QueryEngineModifiers.name = function …`). A mixin module never requires `query_engine.js`, because that would be a cycle. `Object.assign` silently overwrites a name defined twice, so keep method names unique across the modules.
3. **[src/abstract_query_tree.js](src/abstract_query_tree.js)**: wraps the PEG parser and rewrites the syntax tree into SPARQL algebra (BGP, JOIN, LEFT_JOIN, UNION, FILTER, ...). It raises `NonSupportedSparqlFeatureError` for unsupported features.
4. **[src/query_plan.js](src/query_plan.js)**: BGP join planning and execution against the backend. **[src/query_filters.js](src/query_filters.js)**: FILTER expressions, built-in functions, aggregates and custom functions.
5. **[src/lexicon.js](src/lexicon.js)**: maps URIs, literals and blank nodes to numeric OIDs, so that quads are stored as IDs. `QueryEngine.normalizeQuad`/`denormalizeBindings` translate between terms and OIDs.
6. **[src/quad_backend.js](src/quad_backend.js)** and **[src/quad_index.js](src/quad_index.js)**: six B-tree indices (SPOG, GP, OGS, POG, GSP, OS) over [src/btree.js](src/btree.js). The planner chooses an index by which components are bound.

**Other modules:**
- [src/graph_callbacks.js](src/graph_callbacks.js): the events API (node/query observers and subscriptions).
- [src/rdf_loader.js](src/rdf_loader.js), [src/network_transport.js](src/network_transport.js), [src/rvn3_parser.js](src/rvn3_parser.js) (N3.js) and [src/jsonld_parser.js](src/jsonld_parser.js) (jsonld): load data by media type, either from a string, a remote URL or a local file.
- [src/rdf_model.js](src/rdf_model.js): the RDF Interfaces API (`store.rdf`, graphs, nodes).

**[src/utils.js](src/utils.js) is the core's own async/collection library.** Every module that uses it imports it once as `Utils` (`const Utils = require('./utils')`). `eachSeries` and `whilst` iterate through a throttled `nextTick` that yields only every `yieldFrequency` calls (default 100), to avoid stack overflows. B-tree traversals in [src/quad_index.js](src/quad_index.js) and [src/btree.js](src/btree.js) depend on this. Without it, a full scan over ~100k triples threw `RangeError: Maximum call stack size exceeded` ([spec/large_dataset_spec.js](spec/large_dataset_spec.js) guards against that). New loops over large data should use these helpers, not direct synchronous recursion.

## Tests

- Jasmine config: [spec/support/jasmine.json](spec/support/jasmine.json). It sets `random: false`, but Jasmine 7 still runs the specs in random order (the output prints the seed). Pass `--random=false` or `--seed=<n>` to reproduce an order-dependent failure.
- [spec/w3c_spec.js](spec/w3c_spec.js) runs the W3C SPARQL 1.1 syntax suites (`syntax-query`, `syntax-update-1`, `syntax-update-2` in `spec/w3c/`) via [spec/w3c_suite_helper.js](spec/w3c_suite_helper.js). The helper supports only syntax tests. It defines one spec per approved test and checks each query with the parser and the AQT (what `execute` does before evaluating). Tests that don't pass yet are listed in its `KNOWN_EXCEPTIONS` and run as pending. A listed test that passes fails, so that it gets removed from the list. Use them to check parser and grammar changes. For SPARQL evaluation cases, take individual tests from [w3c/rdf-tests](https://github.com/w3c/rdf-tests) and turn them into regular specs.
- Every spec file has one outer describe naming the module under test, not the entry point (cross-cutting specs use a topic: `Relative IRIs`, `Error contract`). Two files must not share an outer describe name (Jasmine 7 throws `Duplicate suite name`). Spec names read `should <verb> …`; upstream test names stay in parentheses, e.g. `(OrderBy2)`. Specs ported from a W3C manifest keep its name and title verbatim, e.g. `(pp01) Simple path`.
- Specs use `async`/`await`: over `store.promises` and `rdfstore.promises.create` for the store, and over the helpers below for a bare engine. The low-level specs (btree, lexicon, quad index/backend) wrap the callback methods in promises, mostly via small helpers in the spec file (`insert(tree, key, data)`), and await each call inside plain `for` loops. Callback style stays where the callback itself is under test (error contract, events and observers, `Utils.eachParallel`, "… via the callback"). An `await` sits directly above the `expect`s that check its result (a value derived from it may stand in between), with one blank line between such blocks. A spec that expects an error gets it via `rejection()` and reads its fields as `expect(err && err.message)`, so an unexpected success fails with a message instead of a `TypeError`.
- Variants that differ only in their data run from a table: `[{ name: "should … (Upstream1)", … }, …].forEach(function (testCase) { it(testCase.name, …) })`, one `it` per row with its full literal name, so it stays greppable. Expected values are objects with named keys where they name something, arrays only for result order. A case with its own steps or checks stays a separate `it`. Multi-line test data that three or more specs share goes into a fixture helper in their `describe`, one entity per call with an optional graph (e.g. `insertPresident(engine, 25, "http://example/addresses")`); fixtures are not shared across spec files, and W3C test data stays verbatim.
- The query engine specs are split by topic, one file each, with the outer describe `<Module> <topic>`: `spec/query_engine_{prologue,patterns,modifiers,grouping,update}_spec.js`. Aggregate planning (`query_engine_aggregates.js`) is covered by grouping; `query_engine_query.js` and `query_engine_terms.js` run in all of them. [spec/query_engine_modules_spec.js](spec/query_engine_modules_spec.js) checks the mixin modules themselves (unique names, all on the prototype). Expressions and filters evaluated through `execute` are in [spec/query_filters_via_engine_spec.js](spec/query_filters_via_engine_spec.js), next to [spec/query_filters_spec.js](spec/query_filters_spec.js), which calls `QueryFilters` directly. A new spec goes into the file of its topic.
- Shared spec helpers live in `spec/helpers/`, one file per topic:
  - [engine_helper.js](spec/helpers/engine_helper.js): `checkQueries(data, cases)`, which inserts the data into a new engine and checks each `[query, variables, expected termRows]`; `createEngine([options])`, which resolves with an in-memory `QueryEngine` (Lexicon + QuadBackend, `treeOrder` 2 by default); `execute(engine, query)`; and `termRows(results, vars)`, one `var=value^^type` string per result.
  - [lexicon_helper.js](spec/helpers/lexicon_helper.js): `lexiconTermCount(lexicon)`; `registeredGraphs(lexicon)`; and `walkTree(tree)`, which resolves with a B-tree's nodes in key order.
  - [promises_helper.js](spec/helpers/promises_helper.js): `rejection(promise)`, which resolves with the error (or `null`) for specs that expect one.

  Keep the functions, the exports and the imports in alphabetical order; a spec imports from each helper file on its own line. Jasmine loads `spec/helpers/` before the specs, so the files only export.

## Repo conventions

- Git-flow branching: day-to-day work goes on `develop`, releases go through `release/vX.Y.Z-alpha.N` branches merged to `main` and tagged. PRs target `develop`.
- Commit messages follow Conventional Commits (`build(deps): ...`, `test(e2e): ...`, `fix: ...`).
- The maintainer reviews and commits each step personally. Do not commit; stop after each step and suggest a commit message.
- Prettier ([.prettierrc.json](.prettierrc.json): width 120, 4 spaces, double quotes) decides the layout of all JS/TS files. The husky pre-commit hook runs it on staged files via lint-staged ([.lintstagedrc.json](.lintstagedrc.json)). CI does not check formatting, so a commit made without the hook can drift: run `yarn format` then. Markdown, JSON and YAML are not formatted.
- Line endings are LF everywhere ([.gitattributes](.gitattributes) `* text=auto eol=lf`, [.editorconfig](.editorconfig)).
