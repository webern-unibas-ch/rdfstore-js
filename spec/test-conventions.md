# Test conventions

How the Jasmine specs in `spec/` are organized and written. Read this in full before writing or restructuring specs.

## Files and names

- One outer describe per spec file, naming the module under test, not the entry point. Cross-cutting specs use a topic (`Relative IRIs`, `Error contract`). No two files share an outer describe name: Jasmine 7 throws `Duplicate suite name`.
- Spec names read `should <verb> …`. Upstream test names stay in parentheses, e.g. `(OrderBy2)`. Specs ported from a W3C manifest keep its name and title verbatim, e.g. `(pp01) Simple path`.
- A new spec goes into the file of its topic.
  - Query engine specs: one file per topic, outer describe `<Module> <topic>`: `query_engine_{prologue,patterns,modifiers,grouping,update}_spec.js`. Aggregate planning (`query_engine_aggregates.js`) is covered by grouping; `query_engine_query.js` and `query_engine_terms.js` run in all of them. [query_engine_modules_spec.js](query_engine_modules_spec.js) checks the mixin modules themselves (unique names, all on the prototype).
  - Filters and expressions evaluated through `execute` go into [query_filters_via_engine_spec.js](query_filters_via_engine_spec.js), direct `QueryFilters` calls into [query_filters_spec.js](query_filters_spec.js).

## Async style

- Specs use `async`/`await`: over `store.promises` and `rdfstore.promises.create` for the store, over the engine helpers for a bare engine.
- The low-level specs (btree, lexicon, quad index/backend) wrap the callback methods in small promise helpers in the spec file (`insert(tree, key, data)`) and await each call inside plain `for` loops.
- Callback style stays where the callback itself is under test: error contract, events and observers, "… via the callback".
- An `await` sits directly above the `expect`s that check its result (a value derived from it may stand in between), with one blank line between such blocks. Setup awaits without an `expect` of their own (`createEngine`, an `INSERT DATA`) form a block of their own, also followed by a blank line. A result is awaited on its own line (`const results = await …;`, then `expect(results)…`), never inside the `expect`.
- A spec that expects an error gets it via `rejection()` and checks it so that an unexpected success fails with a message, not a `TypeError`: `expect(err).toEqual(jasmine.any(Error))`, or fields as `expect(err && err.message)`.

## Tables and fixtures

- Variants that differ only in their data run from a table, one `it` per row with its full literal name, so it stays greppable:
  ```js
  [{ name: "should … (Upstream1)", … }, …].forEach((testCase) => {
      it(testCase.name, async () => { … });
  });
  ```
- When the rows share one expectation and differ in a single point, the shared `should …` sentence goes into a `describe` and each row names only its case, so the full name still reads as one sentence: `describe("should pass the error to the ready callback and register nothing")` with rows `"for a syntax error"`, `"for an update"`, … ([graph_callbacks_spec.js](graph_callbacks_spec.js)). A longer shared check can go into a helper above the table; a short one stays inline in the `it`.
- Expected values are objects with named keys where they name something, arrays only for result order.
- A case with its own steps or checks stays a separate `it`.
- Multi-line test data that three or more specs share goes into a fixture helper in their `describe`, one entity per call with an optional graph (e.g. `insertPresident(engine, 25, "http://example/addresses")`). Fixtures are not shared across spec files. W3C test data stays verbatim.

## Shared helpers

`spec/helpers/` holds one file per topic. Jasmine loads it before the specs, so the files only export. Keep functions, exports and imports in alphabetical order, with one import line per helper file.

- [engine_helper.js](helpers/engine_helper.js): `checkQueries(data, cases)` inserts the data into a new engine and checks each `[query, variables, expected termRows]`; `createEngine([options])` resolves with an in-memory `QueryEngine` (Lexicon + QuadBackend, `treeOrder` 2 by default); `execute(engine, query)`; `termRows(results, vars)` gives one `var=value^^type` string per result.
- [lexicon_helper.js](helpers/lexicon_helper.js): `lexiconTermCount(lexicon)`, `registeredGraphs(lexicon)`, `walkTree(tree)` (a B-tree's nodes in key order).
- [promises_helper.js](helpers/promises_helper.js): `rejection(promise)` resolves with the error, or `null`.

[support/spec_names_reporter.js](support/spec_names_reporter.js) is no helper: it adds a reporter and loads only with `yarn specs:verbose` (or `--helper=support/spec_names_reporter.js`, not with `--parallel`).

## W3C suites

[w3c_spec.js](w3c_spec.js) runs the W3C SPARQL 1.1 syntax suites in `spec/w3c/` via [w3c_suite_helper.js](w3c_suite_helper.js), which supports only syntax tests: one spec per approved test, each query checked with the parser and the AQT (what `execute` does before evaluating). Tests that don't pass yet are listed in `KNOWN_EXCEPTIONS` and run as pending; a listed test that passes fails, so it gets removed from the list. Use them to check parser and grammar changes. For evaluation cases, turn individual tests from [w3c/rdf-tests](https://github.com/w3c/rdf-tests) into regular specs.
