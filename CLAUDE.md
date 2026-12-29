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
yarn parse-grammar           # regenerate src/sparql/parser.js from grammar/sparql_query.grammar
yarn lint                    # ESLint over src/ (without parser.js, perftest/), spec/, e2e/, grammar/
yarn format                  # Prettier --write (see .prettierignore); format:check is not run in CI
yarn husky:prepare           # once per clone: install the pre-commit hook (.husky/)
yarn types                   # tsc check of types/rdfstore.d.ts against types/test.{mts,cts}
yarn jasmine spec/store_spec.js [--filter="describe/it text"]   # one spec file
```

Single e2e scripts: `yarn e2e:basic`, `e2e:comprehensive`, `e2e:readme`, `e2e:esm` (imports the package as Node does, checks that the `browser` condition resolves to `dist/rdfstore.mjs`, and queries that bundle). Run `yarn build` before `yarn e2e` or `yarn test`, otherwise they fail (no bundle) or check a stale one.

CI ([.github/workflows/main.yml](.github/workflows/main.yml)) runs `yarn lint`, `types`, `unit:verbose`, `build`, `e2e` (job timeout 15 min) on Node 22.x, 24.x and 26.x (newest patch, `check-latest`).

## Generated / committed artifacts

- [src/sparql/parser.js](src/sparql/parser.js) (~16k lines) is **generated** by [Peggy](https://peggyjs.org/) from [grammar/sparql_query.grammar](grammar/sparql_query.grammar) via [grammar/parse_grammar.js](grammar/parse_grammar.js). Never edit it by hand: change the grammar and run `yarn parse-grammar`. It is committed; `unit`, `test` and `build` regenerate it.
- `dist/rdfstore{,_min}.js` (IIFE, global `rdfstore`) and `dist/rdfstore{,_min}.mjs` (ESM, from [src/index.mjs](src/index.mjs)) are committed (all four) but **only rebuilt for a release**: consumers install from a tag or commit, where the `browser` condition needs them. After a verification build, run `git checkout -- dist`, or e2e may pass for the wrong reason; never delete them.
- Package `exports`: the `browser` condition goes to `dist/rdfstore.mjs`, everything else (Node `require` and `import`) to `src/store.js`; Node's ESM gets the named exports via CommonJS export detection. Browser consumers see `src/` changes only after a rebuild. `./dist/*` is exported for script tags and CDNs.
- The `types` condition (first) and `types` field point to the hand-written [types/rdfstore.d.ts](types/rdfstore.d.ts): when a public `Store` method or its result changes, update it and the usage files in `types/`. `typescript` stays at `^6` (Yarn 4.16 cannot install TypeScript 7).
- [esbuild.config.mjs](esbuild.config.mjs): both builds alias Node built-ins (`http`, `https`, `url`, `fs`, `path`) to [stubs/empty.js](stubs/empty.js). The `n3ParserOnly` plugin narrows `require('n3')` in [src/rdf/n3_parser.js](src/rdf/n3_parser.js) to `export { Parser } from "n3"` (about 170 kB smaller). If `src/` needs more of n3 (Writer, Store, …), extend that re-export, otherwise it is `undefined` in the browser bundles only.

## Architecture

Everything is callback-based (`callback(err, result)`) and asynchronous; there are no Promises in the core.

Every error reaches the caller's callback exactly once, as `callback(err)` ([spec/topics/error_contract_spec.js](spec/topics/error_contract_spec.js)). Never `throw` inside async code: pass the error on. Internal select-unit callbacks (`executeSelectUnit`, `QueryFilters.checkFilters`) are node-style `(err, bindings)`. Public entry points guard the callback with `Utils.once`, and their catch rethrows if the callback already ran, so an exception from the user's callback isn't reported twice.

`store.promises` and `rdfstore.promises.create` ([src/store_promises.js](src/store_promises.js)) wrap the callback API with `Utils.toPromise`. Each wrapper passes the exact argument count of the intended form, because the methods dispatch on `arguments.length`.

**Every `src/` module is strict mode** (`"use strict";`), so the CommonJS entry behaves like the ES module bundle. [eslint.config.mjs](eslint.config.mjs) checks src/, spec/, e2e/ and grammar/; besides the usual rules (`no-undef`, `no-var`, `prefer-const`, `no-unused-vars`, …) it asks for: a name of its own for a nested callback's `err` or result (`no-shadow`, e.g. `loadErr`); a comment in an intentionally empty block; `Number.isNaN`, `Number.parseInt`, `Number.NaN`, … instead of the globals, which coerce; no `const that = this;`; Node built-ins only with the `node:` prefix (`require`, `import`, re-exports); requires and imports sorted by module path in groups with a blank line between them (Node built-ins, packages, `../` modules, the spec helpers, `./` modules; `import-x/order`, `yarn lint --fix` sorts them), a require of one export destructured (`const { Lexicon: InMemoryLexicon } = require(…)`, not `require(…).Lexicon`, which the fixer can't move); arrow callbacks with `arrow-body-style: as-needed`; `for…of` instead of an index loop that reads `array[i]` (`unicorn/no-for-loop`; with `.entries()` where the index is needed too); array methods with an inline arrow, `.map((x) => f(x))`, not `.map(f)`, which passes the index and the array too (`unicorn/no-array-callback-reference`). It also runs the `sonarjs` and `unicorn` rules behind SonarCloud's findings (list and the ones left out in the config); the rules with findings still open on SonarCloud (cognitive complexity over 15, functions nested deeper than 5, regex complexity, `consistent-function-scoping` in src/) are warnings, so `yarn lint` lists them without failing. Callbacks take `this` from the method (a plain `function` callback gets `undefined`). Methods and constructors stay `function`, as does a callback that reads its own `arguments` or `this`.

**Folders:** `src/` holds the public API (`store.js`, `store_promises.js`, `index.mjs`) and the modules used across the layers (`graph_callbacks.js`, `terms.js`, `utils.js`); the others are grouped in `sparql/` (parser, algebra), `query_engine/` (with `property_paths.js`), `query_plan/`, `query_filters/`, `storage/` (lexicon, indices, both backends) and `rdf/` (RDF model, loading, document parsers). `spec/` mirrors these folders, with the cross-cutting specs in `spec/topics/`. File names stay unique across the folders: `spec/helpers/module_helper.js` finds modules by name.

**Layering** (public API down to storage):

1. **[src/store.js](src/store.js)**: the public `Store` facade (`execute`, `load`, `insert`/`delete`, `graph`/`node`, events and subscriptions, `registerCustomFunction`, prefixes). It picks the in-memory backend (`Lexicon` + `QuadBackend`) or, with `persistent: true`, the IndexedDB one (`PersistentLexicon` + `PersistentQuadBackend`; native IndexedDB only, no Node backend, no specs), then builds a `QueryEngine`.
2. **[src/query_engine/query_engine.js](src/query_engine/query_engine.js)**: `execute()` parses the query via `AbstractQueryTree`, then runs `executeQuery` (SELECT/CONSTRUCT/ASK) or `executeUpdate` (INSERT/DELETE/LOAD/CLEAR/…), the latter inside `callbacksBackend.start/end/cancelGraphModification` so events fire. The file holds only the constructor, `setCustomFunctions`, the prefix environment, `execute` and `executeTree` (runs a parsed tree; to run a query with terms from outside, put them into a tree, never into a query text). `executeTree` (and `observeQuery`) first resolve the tree's IRIs with `resolveTerms`, which rebuilds its IRIs and literals with `Terms.iri`/`literal` in their parent nodes (blank nodes, variables and nodes the parser shares stay one object): prefixed names and relative IRIs become absolute, literal datatypes IRI strings, an undeclared prefix fails the request with a `SyntaxError`, an invalid term of INSERT DATA (`Terms.termProblem`; DELETE DATA, CLEAR, DROP and LOAD stay unchecked) with an `Error`; later stages see only resolved terms without null fields; the other methods come from mixins (see below) on `QueryEngine.prototype`:
   - [query_engine_query.js](src/query_engine/query_engine_query.js): `executeQuery`, `executeSelect`.
   - [query_engine_patterns.js](src/query_engine/query_engine_patterns.js): the dispatch by pattern kind (`executeSelectUnit`), BGP, JOIN, LEFT_JOIN, MINUS, UNION, FILTER, BIND, GRAPH, VALUES, the empty group, `rangeQuery`, planner costs.
   - [query_engine_modifiers.js](src/query_engine/query_engine_modifiers.js): ORDER BY, DISTINCT, LIMIT/OFFSET, projection, SELECT expressions.
   - [query_engine_grouping.js](src/query_engine/query_engine_grouping.js): GROUP BY and per-group aggregates.
   - [query_engine_terms.js](src/query_engine/query_engine_terms.js): `resolveTerms`; terms, quads and datasets to OIDs and back.
   - [query_engine_update.js](src/query_engine/query_engine_update.js): update operations and `batchLoad`.
   - [query_engine_group_plan.js](src/query_engine/query_engine_group_plan.js) is not a mixin: plain functions that plan the evaluation of the groups (`QueryEngineGroupPlan.planGroups`, `extractAggregates`).
3. **[src/sparql/abstract_query_tree.js](src/sparql/abstract_query_tree.js)**: wraps the PEG parser (decodes the `\u`/`\U` escapes first and gives a syntax error's position in the caller's text), rewrites the syntax tree into SPARQL algebra, and raises `NonSupportedSparqlFeatureError` for unsupported features. [src/sparql/group_check.js](src/sparql/group_check.js) holds the SPARQL rules of grouping on the syntax tree (`GroupCheck.implicitGroup`, `groupProblem`, which `parseSelect` raises as a `SparqlParserError`, …).
4. **[src/query_plan/query_plan.js](src/query_plan/query_plan.js)**: the `QueryPlan` object, which plans and executes BGPs. The file holds the dynamic-programming join planner (`executeAndBGPsDPSize`, `executeAndBGPsGroups`, `executeBushyTree`, `createJoinTree`, `connected`, `intersectionSize`); the other functions come from mixins:
   - [query_plan_bgp.js](src/query_plan/query_plan_bgp.js): one triple pattern over the dataset's graphs (`executeBGPDatasets`, `executeEmptyJoinBGP`) and its bindings (`buildBindingsFromRange`, `variablesInBGP`).
   - [query_plan_bindings.js](src/query_plan/query_plan_bindings.js): operators on solution lists: joins (`hashJoinBindings`, `joinBindings`, `joinBindings2`, `leftOuterJoinBindings`, `crossProductBindings`), unions (`unionBindings`, `unionManyBindings`, `distinctUnionBindings`), the solutions of VALUES (`valuesBindings`), the variables of a list (`variablesOf`) and single solutions (`areCompatibleBindings`, `mergeBindings`, `augmentMissingBindings`).

   **[src/query_filters/query_filters.js](src/query_filters/query_filters.js)**: the `QueryFilters` object, which evaluates FILTER and other expressions. The file holds `checkFilters` and `preprocessExistentialFilters` (EXISTS: the results per solution in a fresh Map `env.existsResults` by the call's id, which `runExpression` reads; every stage that evaluates an expression computes them first, most through `runFilterEach`), `run`, `collect`, `runFilter`, `runFilterEach` and `runExpression`; the other functions come from mixins:
   - [query_filters_aggregates.js](src/query_filters/query_filters_aggregates.js): `runAggregator`.
   - [query_filters_builtins.js](src/query_filters/query_filters_builtins.js): `runBuiltInCall`, `runUnaryExpression`, `runRegex`.
   - [query_filters_functions.js](src/query_filters/query_filters_functions.js): arguments, custom functions, XSD casts, `runIriRefOrFunction`.
   - [query_filters_operators.js](src/query_filters/query_filters_operators.js): `||`, `&&`, comparisons (`comparisonKind`, `runCompare`, `isKnownLiteral`, ORDER BY's `runTotalGtFunction`), arithmetic.
   - [query_filters_strings.js](src/query_filters/query_filters_strings.js): the string functions (`runStrlen`, `runSubstr`, `runConcat`, `runReplace`, …), which `runBuiltInCall` calls by name.
   - [query_filters_values.js](src/query_filters/query_filters_values.js): type tests (`is*` but `isKnownLiteral`, `RDFTermEquality`), effective boolean values (`ebv*`), value conversions (`effectiveTypeValue`, `numericValue`; `lexicalForm` and `resultTerm` from `terms.js`).

   Custom functions get `QueryFilters` as their first argument, so all its names are public.
5. **[src/storage/lexicon.js](src/storage/lexicon.js)**: maps URIs, literals and blank nodes to numeric OIDs; quads are stored as IDs.
6. **[src/storage/quad_backend.js](src/storage/quad_backend.js)**, **[src/storage/quad_index.js](src/storage/quad_index.js)**: six B-tree indices (SPOG, GP, OGS, POG, GSP, OS) over [src/storage/btree.js](src/storage/btree.js), chosen by which components are bound.

**Mixins:** `query_engine.js`, `query_plan.js` and `query_filters.js` fill `QueryEngine.prototype`, `QueryPlan` and `QueryFilters` with `Object.assign` from their modules `<core>_*.js` (not the `_base` files and `query_engine_group_plan.js`). A new function goes into the module of its concern (`QueryFiltersOperators.name = function …`). Names stay unique across the modules and the core file, as `Object.assign` overwrites silently (the core's spec checks it in `describe("mixin modules")`). A mixin never requires its core file (cycle), and works only once the core has filled the object: callers and specs require the core file, never a mixin alone. `QueryPlan` and `QueryFilters` functions call each other statically (`QueryFilters.name(…)`, no `this`) and take the object from its `_base` file ([query_plan_base.js](src/query_plan/query_plan_base.js), [query_filters_base.js](src/query_filters/query_filters_base.js)), `QueryFilters` also the helpers several modules share (`xmlSchema`, `isStringLiteral`, …).

**Other modules:** [src/terms.js](src/terms.js) (term objects in one form, without null fields: `iri`, `literal(value, type, lang)`, `blank`, `variable`; src builds no term or variable by hand; the grammar's form with null fields reaches no stage after `resolveTerms`, and `compactTerm` drops them from terms that come from outside (custom function results); what makes a term invalid in a query, `termProblem` (the engine's check of INSERT DATA, the store's of a graph name); a term as results, CONSTRUCT graphs and custom function arguments give it, `outputTerm` (compact, an `xsd:string` literal as a simple one; inside the query a literal keeps `xsd:string`); a literal in the one form of its RDF 1.1 term, `canonicalLiteral` (no `xsd:string`, tag in lower case), as the lexicon gives it back; the key of that form, `canonicalLiteralKey`, the lexicon's key of a literal (value, datatype and tag as a JSON array), and the form read back from it, `canonicalLiteralFromKey`; a literal from the string form of a custom parser, `literalFromString`; one key per term and per solution, `termKey`/`solutionKey`, for DISTINCT, GROUP BY, the DISTINCT aggregates, joins, property paths and EXISTS; the OID of a blank node of the store that a solution holds as a term, by its label in `outCache`, `storeBlankOid`; the lexical form of computed values, `resultTerm`; imported as a module, `const Terms = require("../terms")`, like `Utils`, never destructured); [src/graph_callbacks.js](src/graph_callbacks.js) (events: node/query observers, subscriptions); [src/rdf/rdf_loader.js](src/rdf/rdf_loader.js), [src/rdf/network_transport.js](src/rdf/network_transport.js), [src/rdf/n3_parser.js](src/rdf/n3_parser.js) (N3.js, one parser per media type: Turtle, TriG, N-Quads, N-Triples, N3), [src/rdf/jsonld_parser.js](src/rdf/jsonld_parser.js) (load by media type from a string, URL or local file), [src/rdf/rdfjs_terms.js](src/rdf/rdfjs_terms.js) (RDF/JS terms and quads of the parsers as terms of this library: a quad of the default graph into the graph of the load, an error for a term the store has no form for); [src/rdf/rdf_model.js](src/rdf/rdf_model.js) (RDF Interfaces API, `store.rdf`).

**[src/utils.js](src/utils.js) is the core's own async/collection library**, imported once per module as `Utils`. `eachSeries` and `whilst` iterate through a throttled `nextTick` that yields every `yieldFrequency` calls (default 100); B-tree traversals depend on it to avoid stack overflows on large data ([spec/topics/large_dataset_spec.js](spec/topics/large_dataset_spec.js)). New loops over large data use these helpers, not synchronous recursion.

## Tests

Spec conventions are in [spec/test-conventions.md](spec/test-conventions.md): read it in full before writing or restructuring specs. The essentials:

- [spec/support/jasmine.json](spec/support/jasmine.json) sets its run options under `env` (Jasmine ignores them at the top level): specs run in file order (`random: false`; `--random=true` shuffles, `--seed=<n>` repeats an order), and a spec that runs no expectation fails (`failSpecWithNoExpectations`), also when its `expect`s sit in a helper.
- One spec file per `src/` module, in the folder of the same name, cross-cutting specs in `spec/topics/` (outer describe = module name, unique across files), laid out as `it("... should provide its functions")`, then `describe("#name()")` per function with direct specs first and `describe("via a query")` last.
- Each helper in `spec/helpers/` has its own `<helper>_spec.js` next to it, in the same layout; a new helper function gets its specs in the same PR.
- `async`/`await` (callback style only where the callback is under test), one call or query per spec, several cases from a table, no call inside an `expect`; query results via `engineWith`/`queryRows`, the `expect`s in the `it`; expected errors via `rejection()`.
- W3C syntax and evaluation suites ([spec/topics/w3c_syntax_spec.js](spec/topics/w3c_syntax_spec.js), [spec/topics/w3c_evaluation_spec.js](spec/topics/w3c_evaluation_spec.js)): every test in a manifest's `mf:entries` list runs (the others are obsolete); failing tests are listed in `KNOWN_FAILURES` and run as pending; a listed test that passes fails.

## Repo conventions

- Day-to-day work on `develop`; PRs target `develop` (squash merge). Releases go through PRs, not `git flow release finish`: branch `release/vX.Y.Z-alpha.N` from `develop` (version in `package.json`, `Store.VERSION` in [src/store.js](src/store.js) and the README install lines, then `yarn build` and keep `dist/`), PR to `main`, tag `vX.Y.Z-alpha.N` on `main`, then PR `main` back to `develop`. Both release PRs use a merge commit, not squash, or `main` and `develop` diverge. CodeQL flags the rebuilt `dist/` bundles (XSD constants, the bundled N3.js lexer): dismiss them on GitHub, don't exclude `dist/` from scanning.
- SonarCloud runs as Automatic Analysis, scoped by [.sonarcloud.properties](.sonarcloud.properties) (sources, tests, exclusions); there is no CI scan. Mark its false positives in the SonarCloud UI, not with `// NOSONAR`.
- Conventional Commits (`build(deps): …`, `test(e2e): …`, `fix: …`).
- Open work lives in GitHub issues with an area prefix in the title (`[SPARQL] …`, `[FUNCTIONS] …`); check them before proposing work, and draft new ones for the maintainer.
- The maintainer reviews and commits each step personally. Do not commit; stop after each step and suggest a commit message.
- Prettier ([.prettierrc.json](.prettierrc.json): width 120, 4 spaces, double quotes) formats all JS/TS; the husky pre-commit hook runs it on staged files via lint-staged ([.lintstagedrc.json](.lintstagedrc.json)). CI doesn't check formatting: after a commit without the hook, run `yarn format`. Markdown, JSON and YAML are not formatted.
- LF line endings everywhere ([.gitattributes](.gitattributes), [.editorconfig](.editorconfig)).
