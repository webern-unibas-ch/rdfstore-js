# CLAUDE.md

## Project

Fork of Antonio Garrote's `rdfstore-js` (maintained by musicEnfanthen): an RDF graph store in plain CommonJS JavaScript with SPARQL 1.0 and most of SPARQL 1.1 Update. Runs in Node (`^22.23.4 || >= 24.22.1`) and in the browser (esbuild bundle). Yarn 4 via corepack (`packageManager: yarn@4.16.0`).

## Commands

```bash
yarn install --immutable     # install (as CI does)
yarn unit                    # regenerate parser, then run all Jasmine specs
yarn specs                   # Jasmine specs only (no parser regeneration)
yarn unit:verbose            # unit, listing each spec with its duration as it runs (finds hangs; used by CI)
yarn specs:verbose           # the same without parser regeneration
yarn specs:cov               # Jasmine specs under c8: text summary + coverage/index.html (branches per function; not in CI)
yarn e2e                     # all e2e scripts in e2e/ (basic, comprehensive, readme, esm)
yarn test                    # parse-grammar + specs + e2e
yarn build                   # parse-grammar + esbuild -> dist/rdfstore{,_min}.js (IIFE) + dist/rdfstore{,_min}.mjs (ESM)
yarn parse-grammar           # regenerate src/parser.js from grammar/sparql_query.grammar
yarn lint                    # ESLint over src/ (without parser.js, perftest/), spec/, e2e/, grammar/
yarn format                  # Prettier --write (see .prettierignore); format:check is not run in CI
yarn husky:prepare           # once per clone: install the pre-commit hook (.husky/)
yarn types                   # tsc check of types/rdfstore.d.ts against types/test.{mts,cts}
yarn jasmine spec/store_spec.js [--filter="describe/it text"]   # one spec file
```

Single e2e scripts: `yarn e2e:basic`, `e2e:comprehensive`, `e2e:readme`, `e2e:esm` (imports the package as Node does, checks that the `browser` condition resolves to `dist/rdfstore.mjs`, and queries that bundle). Run `yarn build` before `yarn e2e` or `yarn test`, otherwise they fail (no bundle) or check a stale one.

CI ([.github/workflows/main.yml](.github/workflows/main.yml)) runs `yarn lint`, `types`, `unit:verbose`, `build`, `e2e` (job timeout 15 min) on Node 22.x, 24.x and 26.x (newest patch, `check-latest`).

## Generated / committed artifacts

- [src/parser.js](src/parser.js) (~16k lines) is **generated** by [Peggy](https://peggyjs.org/) from [grammar/sparql_query.grammar](grammar/sparql_query.grammar) via [grammar/parse_grammar.js](grammar/parse_grammar.js). Never edit it by hand: change the grammar and run `yarn parse-grammar`. It is committed; `unit`, `test` and `build` regenerate it.
- `dist/rdfstore{,_min}.js` (IIFE, global `rdfstore`) and `dist/rdfstore{,_min}.mjs` (ESM, from [src/index.mjs](src/index.mjs)) are committed but **only rebuilt for a release**. After a verification build, run `git checkout -- dist` and delete untracked `dist/*.mjs` (checkout leaves them), or e2e may pass for the wrong reason.
- Package `exports`: the `browser` condition goes to `dist/rdfstore.mjs`, everything else (Node `require` and `import`) to `src/store.js`; Node's ESM gets the named exports via CommonJS export detection. Browser consumers see `src/` changes only after a rebuild. `./dist/*` is exported for script tags and CDNs.
- The `types` condition (first) and `types` field point to the hand-written [types/rdfstore.d.ts](types/rdfstore.d.ts): when a public `Store` method or its result changes, update it and the usage files in `types/`. `typescript` stays at `^6` (Yarn 4.16 cannot install TypeScript 7).
- [esbuild.config.mjs](esbuild.config.mjs): both builds alias Node built-ins (`http`, `https`, `url`, `fs`, `path`) to [stubs/empty.js](stubs/empty.js). The `n3ParserOnly` plugin narrows `require('n3')` in [src/rvn3_parser.js](src/rvn3_parser.js) to `export { Parser } from "n3"` (about 170 kB smaller). If `src/` needs more of n3 (Writer, Store, …), extend that re-export, otherwise it is `undefined` in the browser bundles only.

## Architecture

Everything is callback-based (`callback(err, result)`) and asynchronous; there are no Promises in the core.

Every error reaches the caller's callback exactly once, as `callback(err)` ([spec/error_contract_spec.js](spec/error_contract_spec.js)). Never `throw` inside async code: pass the error on. Internal select-unit callbacks (`executeSelectUnit`, `QueryFilters.checkFilters`) are node-style `(err, bindings)`. Public entry points guard the callback with `Utils.once`, and their catch rethrows if the callback already ran, so an exception from the user's callback isn't reported twice.

`store.promises` and `rdfstore.promises.create` ([src/store_promises.js](src/store_promises.js)) wrap the callback API with `Utils.toPromise`. Each wrapper passes the exact argument count of the intended form, because the methods dispatch on `arguments.length`.

**Every `src/` module is strict mode** (`"use strict";`), so the CommonJS entry behaves like the ES module bundle. Declare names with `const`, or `let` if reassigned (no `var`). [eslint.config.mjs](eslint.config.mjs) enables `no-undef`, `no-redeclare`, `no-var`, `prefer-const`, `no-unused-vars` (skips parameters and `catch` bindings), `no-shadow` (a nested callback's `err` or result gets a name of its own, e.g. `loadErr`), `no-empty` (an intentionally empty block gets a comment) and `no-restricted-globals` (`Number.isNaN`, `Number.parseInt`, `Number.NaN`, … instead of the globals, which coerce) and `no-restricted-syntax` (no `const that = this;`; Node built-ins only with the `node:` prefix, in `require`, `import` and re-exports), `prefer-arrow-callback` and `arrow-body-style` (`as-needed`), for src/, spec/ (plus Jasmine globals), e2e/ and grammar/. Callbacks are arrow functions and take `this` from the method (a plain `function` callback gets `undefined`). Methods and constructors stay `function`, as does a callback that reads its own `arguments` or `this`.

**Layering** (public API down to storage):

1. **[src/store.js](src/store.js)**: the public `Store` facade (`execute`, `load`, `insert`/`delete`, `graph`/`node`, events and subscriptions, `registerCustomFunction`, prefixes). It picks the in-memory backend (`Lexicon` + `QuadBackend`) or, with `persistent: true`, the IndexedDB one (`PersistentLexicon` + `PersistentQuadBackend`; native IndexedDB only, no Node backend, no specs), then builds a `QueryEngine`.
2. **[src/query_engine.js](src/query_engine.js)**: `execute()` normalizes and parses the query via `AbstractQueryTree`, then runs `executeQuery` (SELECT/CONSTRUCT/ASK) or `executeUpdate` (INSERT/DELETE/LOAD/CLEAR/…), the latter inside `callbacksBackend.start/end/cancelGraphModification` so events fire. The file holds only the constructor, `setCustomFunctions`, the prefix environment and `execute`; the other methods come from mixin modules copied onto `QueryEngine.prototype` with `Object.assign`:
   - [query_engine_query.js](src/query_engine_query.js): `executeQuery`, `executeSelect`.
   - [query_engine_patterns.js](src/query_engine_patterns.js): BGP, JOIN, LEFT_JOIN, UNION, BIND, `rangeQuery`, planner costs.
   - [query_engine_modifiers.js](src/query_engine_modifiers.js): ORDER BY, DISTINCT, LIMIT/OFFSET, projection, SELECT expressions.
   - [query_engine_grouping.js](src/query_engine_grouping.js): GROUP BY and per-group aggregates.
   - [query_engine_terms.js](src/query_engine_terms.js): terms, quads and datasets to OIDs and back.
   - [query_engine_update.js](src/query_engine_update.js): update operations and `batchLoad`.
   - [query_engine_group_plan.js](src/query_engine_group_plan.js) is not a mixin: plain functions that plan grouping on the syntax tree (`QueryEngineGroupPlan.planGroups`, `checkGroupSemantics`, …).

   A new engine method goes into the module of its concern (`QueryEngineModifiers.name = function …`). A mixin never requires `query_engine.js` (cycle). `Object.assign` silently overwrites duplicates: keep method names unique across modules.
3. **[src/abstract_query_tree.js](src/abstract_query_tree.js)**: wraps the PEG parser, rewrites the syntax tree into SPARQL algebra, and raises `NonSupportedSparqlFeatureError` for unsupported features.
4. **[src/query_plan.js](src/query_plan.js)**: the `QueryPlan` object, which plans and executes BGPs. The file holds the dynamic-programming join planner (`executeAndBGPsDPSize`, `executeAndBGPsGroups`, `executeBushyTree`, `createJoinTree`, `connected`, `intersectionSize`); the other functions come from modules copied onto `QueryPlan` with `Object.assign`, under the same rules as the `query_filters_*` modules below (`QueryPlan` from [query_plan_base.js](src/query_plan_base.js), static calls through it, names unique, require `query_plan.js`, never a module alone):
   - [query_plan_bgp.js](src/query_plan_bgp.js): one triple pattern over the dataset's graphs (`executeBGPDatasets`, `executeEmptyJoinBGP`) and its bindings (`buildBindingsFromRange`, `variablesInBGP`).
   - [query_plan_bindings.js](src/query_plan_bindings.js): operators on solution lists: joins (`hashJoinBindings`, `joinBindings`, `joinBindings2`, `leftOuterJoinBindings`, `crossProductBindings`), unions (`unionBindings`, `unionManyBindings`, `distinctUnionBindings`) and single solutions (`areCompatibleBindings`, `mergeBindings`, `augmentMissingBindings`).

   **[src/query_filters.js](src/query_filters.js)**: the `QueryFilters` object, which evaluates FILTER and other expressions. The file holds `checkFilters` and `preprocessExistentialFilters` (EXISTS), `run`, `collect`, `runFilter` and `runExpression`; the other functions come from mixin modules copied onto `QueryFilters` with `Object.assign`:
   - [query_filters_aggregates.js](src/query_filters_aggregates.js): `runAggregator`.
   - [query_filters_builtins.js](src/query_filters_builtins.js): `runBuiltInCall`, `runUnaryExpression`, `runRegex`.
   - [query_filters_functions.js](src/query_filters_functions.js): arguments, custom functions, XSD casts, `runIriRefOrFunction`.
   - [query_filters_operators.js](src/query_filters_operators.js): `||`, `&&`, comparisons (`comparisonKind`, `runCompare`, `isKnownLiteral`, ORDER BY's `runTotalGtFunction`), arithmetic.
   - [query_filters_values.js](src/query_filters_values.js): type tests (`is*` but `isKnownLiteral`, `RDFTermEquality`), effective boolean values (`ebv*`), value conversions (`effectiveTypeValue`, `numericValue`, `lexicalForm`, `resultTerm`).

   Custom functions get `QueryFilters` as their first argument, so all its names are public (each module's spec lists its names, and [spec/query_filters_spec.js](spec/query_filters_spec.js) checks that all are on `QueryFilters`). The functions call each other statically (`QueryFilters.name(…)`, no `this`): a mixin takes `QueryFilters` and the helpers several modules share (`xmlSchema`, `solutionKey`, …) from [query_filters_base.js](src/query_filters_base.js), and never requires `query_filters.js` (cycle). A mixin works only once `query_filters.js` has filled `QueryFilters`: callers and specs require `query_filters.js`, never a mixin alone. A new function goes into the module of its concern (`QueryFiltersOperators.name = function …`); names stay unique across modules.
5. **[src/lexicon.js](src/lexicon.js)**: maps URIs, literals and blank nodes to numeric OIDs; quads are stored as IDs.
6. **[src/quad_backend.js](src/quad_backend.js)**, **[src/quad_index.js](src/quad_index.js)**: six B-tree indices (SPOG, GP, OGS, POG, GSP, OS) over [src/btree.js](src/btree.js), chosen by which components are bound.

**Other modules:** [src/graph_callbacks.js](src/graph_callbacks.js) (events: node/query observers, subscriptions); [src/rdf_loader.js](src/rdf_loader.js), [src/network_transport.js](src/network_transport.js), [src/rvn3_parser.js](src/rvn3_parser.js) (N3.js), [src/jsonld_parser.js](src/jsonld_parser.js) (load by media type from a string, URL or local file); [src/rdf_model.js](src/rdf_model.js) (RDF Interfaces API, `store.rdf`).

**[src/utils.js](src/utils.js) is the core's own async/collection library**, imported once per module as `Utils`. `eachSeries` and `whilst` iterate through a throttled `nextTick` that yields every `yieldFrequency` calls (default 100); B-tree traversals depend on it to avoid stack overflows on large data ([spec/large_dataset_spec.js](spec/large_dataset_spec.js)). New loops over large data use these helpers, not synchronous recursion.

## Tests

Spec conventions are in [spec/test-conventions.md](spec/test-conventions.md): read it in full before writing or restructuring specs. The essentials:

- [spec/support/jasmine.json](spec/support/jasmine.json) sets its run options under `env` (Jasmine ignores them at the top level): specs run in file order (`random: false`; `--random=true` shuffles, `--seed=<n>` repeats an order), and a spec that runs no expectation fails (`failSpecWithNoExpectations`), also when its `expect`s sit in a helper such as `checkQueries`.
- One spec file per `src/` module, its outer describe naming the module; cross-cutting specs use a topic; no two files share one (Jasmine 7 throws `Duplicate suite name`). Layout (reference: [spec/query_engine_modifiers_spec.js](spec/query_engine_modifiers_spec.js)): `it("... should provide its functions")`, then one `describe("#name()")` per function (functions, then `_` methods, each alphabetically) with the direct specs first and `describe("via a query")` last. Spec names read `... should <verb> …`, upstream names in parentheses. Files not yet moved to this layout keep theirs until they are restructured.
- `async`/`await` over `store.promises` or the helpers in `spec/helpers/`; callback style only where the callback is under test. One call or query per spec (a case with its own steps, like an update between queries, stays one `it`), several cases from a table; no call inside an `expect` (result into a constant first); query results via `engineWith`/`queryRows`, no `checkQueries` in new specs. Expected errors via `rejection()`, checked so an unexpected success fails with a message.
- W3C syntax suites ([spec/w3c_spec.js](spec/w3c_spec.js)): failing tests are listed in `KNOWN_EXCEPTIONS` and run as pending; a listed test that passes fails.

## Repo conventions

- Day-to-day work on `develop`; PRs target `develop` (squash merge). Releases go through PRs, not `git flow release finish`: branch `release/vX.Y.Z-alpha.N` from `develop` (version in `package.json`, `Store.VERSION` in [src/store.js](src/store.js) and the README install lines, then `yarn build` and keep `dist/`), PR to `main`, tag `vX.Y.Z-alpha.N` on `main`, then PR `main` back to `develop`. Both release PRs use a merge commit, not squash, or `main` and `develop` diverge. CodeQL flags the rebuilt `dist/` bundles (XSD constants, the bundled N3.js lexer): dismiss them on GitHub, don't exclude `dist/` from scanning.
- SonarCloud runs as Automatic Analysis, scoped by [.sonarcloud.properties](.sonarcloud.properties) (sources, tests, exclusions); there is no CI scan. Mark its false positives in the SonarCloud UI, not with `// NOSONAR`.
- Conventional Commits (`build(deps): …`, `test(e2e): …`, `fix: …`).
- Open work lives in GitHub issues with an area prefix in the title (`[SPARQL] …`, `[FUNCTIONS] …`); check them before proposing work, and draft new ones for the maintainer.
- The maintainer reviews and commits each step personally. Do not commit; stop after each step and suggest a commit message.
- Prettier ([.prettierrc.json](.prettierrc.json): width 120, 4 spaces, double quotes) formats all JS/TS; the husky pre-commit hook runs it on staged files via lint-staged ([.lintstagedrc.json](.lintstagedrc.json)). CI doesn't check formatting: after a commit without the hook, run `yarn format`. Markdown, JSON and YAML are not formatted.
- LF line endings everywhere ([.gitattributes](.gitattributes), [.editorconfig](.editorconfig)).
