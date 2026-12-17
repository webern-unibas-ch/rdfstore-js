# Test conventions

How the Jasmine specs in `spec/` are organized and written. Read this in full before writing or restructuring specs.

## Files and names

- One spec file per module of `src/`, `<module>_spec.js`, with one outer describe naming the module as its code does (`QueryEngineModifiers`, `Lexicon`). Cross-cutting specs check behaviour across modules and use a topic (`Relative IRIs`, `Error contract`). No two files share an outer describe name: Jasmine 7 throws `Duplicate suite name`.
- A spec goes into the file of the function it checks, whether it calls it directly or reaches it through `execute`. A filter or expression goes into the spec file of its `QueryFilters` module: [query_filters_spec.js](query_filters_spec.js) for the core, `query_filters_<mixin>_spec.js` for the others.
- A module spec file is laid out like [query_engine_modifiers_spec.js](query_engine_modifiers_spec.js):
  1. `it("... should provide its functions")` compares the names the module exports (or puts on its prototype) with a list: the functions in alphabetical order, then the internal ones (`_name`) in alphabetical order.
  2. One `describe("#name()")` per function, in the order of that list (not of the source), `#` for every kind of function. Local functions inside a function are tested through it.
  3. Inside it, the direct specs first: they call the function itself and cover its branches. Then `describe("via a query")` with the specs that reach it through a whole SPARQL query; upstream specs usually go here.
- [query_engine_spec.js](query_engine_spec.js), [query_filters_spec.js](query_filters_spec.js) and [query_plan_spec.js](query_plan_spec.js) also check the mixin modules of their object (`describe("mixin modules")`: unique names, none assigned to the object or prototype directly, all on it unchanged), through one `mixinSetup` call at the top of the file.
- Spec names read `... should <verb> …`, also the shared sentence of a table's `describe`. Upstream test names stay in parentheses, e.g. `(OrderBy2)`. Specs ported from a W3C manifest keep its name and title verbatim, e.g. `(pp01) Simple path`.
- Files move to these rules one module at a time. Until then a file keeps its layout and its `should …` names, and a new spec in it follows them: per topic (outer describe `<Module> <topic>`). Such files also keep their own term objects.

## Async style

- Specs use `async`/`await`: over `store.promises` and `rdfstore.promises.create` for the store, over the engine helpers for a bare engine. Callback style stays where the callback itself is under test: error contract, events and observers, "… via the callback".
- A callback method under test gets a promise wrapper in the spec file, named after it with the suffix `Promise` (`applyOrderByPromise(engine, order, bindings)`), last before the outer describe, in the order of its function describes.
- One call per spec: a direct spec calls the function under test once, a `via a query` spec runs one query after its setup. A spec that compares two results of the function (the keys of two terms, two new identifiers) calls it once for each. Several cases run from a table, so each gets its own `it`. A case with its own steps (an update between queries that checks the changed state) stays one `it`, written out step by step.
- No call inside an `expect`: the result, and any value derived from it (`termRows(results, …)`, `Object.keys(result[0])`, a `map`), goes into a constant first. A result is awaited on its own line (`const results = await …;`), never `expect(await …)`.
- A spec's blocks are separated by blank lines: setup (the awaits without an `expect` of their own, like `createEngine` or an `INSERT DATA`, and the inputs of the call), the call with the values derived from it, and its `expect`s. A call without a result is followed by the read of the state it changed (a query, a lexicon lookup) as a block of its own. A case with its own steps repeats call and `expect`s per step.
- A query result is checked as rows, with one helper call per query and the `expect` in the `it`:
  ```js
  const engine = await engineWith(':s :v 2 , "y"');

  const rows = await queryRows(engine, "SELECT ?v { :s :v ?v } ORDER BY ?v", ["v"]);

  expect(rows).toEqual(["v=y", "v=2^^integer"]);
  ```
  For more prefixes, `const prefixed = withPrefixes("foaf");` above the specs gives the helpers with them (`prefixed.engineWith(data)`, `prefixed.queryRows(…)`), so the prefixes stand before the data, as in SPARQL. What rows don't show (language tags, whether two results share a blank node) is checked on the raw results of `queryResults`. The `expect`s stay in the `it`: in a helper, SonarCloud can't see them and reports the spec as having no assertion.
- Where the order of the result isn't under test, string rows are sorted (`const sorted = [...rows].sort();`) and compared with a sorted list; OIDs and objects use `jasmine.arrayWithExactContents`, which doesn't count duplicates.
- Calls of a function the spec passes in or stubs are recorded with spies (`jasmine.createSpy`, `spyOn`), not with hand-written lists or counters, and checked with `toHaveBeenCalledOnceWith` or `not.toHaveBeenCalled`.
- A spec that expects an error gets it via `rejection()` and checks it so that an unexpected success fails with a message, not a `TypeError`: `expect(err).toEqual(jasmine.any(Error))`, or fields as `expect(err && err.message)`.

## Tables and fixtures

- Variants that differ only in their data run from a table, one `it` per row with its full literal name, so it stays greppable. Each row starts from a new engine (or store). A comment above the table names the fields that aren't obvious:
  ```js
  // data: the triples inserted before the query; rows: the expected results, in order
  [
      {
          name: "... should order unbound values before IRIs (OrderByUnbound)",
          data: ":s1 :v :iri . :s2 :p :x",
          query: "SELECT ?o { ?s ?p ?any OPTIONAL { ?s :v ?o } } ORDER BY ?o",
          variables: ["o"],
          rows: ["o=-", "o=iri"],
      },
  ].forEach((testCase) => {
      it(testCase.name, async () => {
          const engine = await engineWith(testCase.data);

          const rows = await queryRows(engine, testCase.query, testCase.variables);

          expect(rows).toEqual(testCase.rows);
      });
  });
  ```
- When the rows share one expectation and differ in a single point, the shared `... should …` sentence goes into a `describe` and each row names only its case, `for …`, so the full name reads as one sentence: `describe("... should return the solutions between OFFSET and LIMIT")` with rows `"for LIMIT 0"`, `"for an OFFSET alone"`, …. Operands used under several shared sentences (a pair compared in both orders) are constants above them; the rows with their names are written out in each table. A longer shared check can go into a helper above the table; a short one stays inline.
- A function with a few distinct results gets one table per result instead of an `expected` column, a single case as an `it` of its own; the `it` writes the expectation out (`expect(result).toBe(true)`, `expect(result).toEqual(errorTerm())`), see [query_filters_values_spec.js](query_filters_values_spec.js). Names: `... should give true` / `false` for a JavaScript boolean, `... should give the boolean literal true` for an `xsd:boolean` literal, `... should accept …` and `... should reject other terms` (or `other values`) for a test, `... should give an error` for the error value of an expression (`errorTerm()`); a native `Error` is `... should pass on the error …` (callback or rejection) or `... should throw …`.
- Data that doesn't fit on one line is a template literal with one triple per line (a subject with its object list counts as one); the line breaks are only whitespace to SPARQL. Short data stays a one-line string.
- Expected values are objects with named keys where they name something, arrays only for result order. Typed literals are written `literal("1", NS.xsd + "integer")`, without shortcuts per type, so the spec shows the term and whether its value is a string (as parsed) or a number (as computed).
- Primitive values, `null` and `undefined` included, are checked with `toBe(value)`, not `toBeNull()`, `toBeUndefined()` or `toBeTrue()`, so a single `it` checks as a table row does (`toBe(testCase.expected)`). Objects and arrays use `toEqual`; `toBe` on an object checks that it is the same object.
- Multi-line test data that three or more specs share and vary (different entities or graphs per spec) goes into a fixture helper in their `describe`, one entity per call with an optional graph (e.g. `insertPresident(engine, 25, ":addresses")`). Data they all use unchanged is one template-literal constant in their `describe`, passed to `engineWith`. Fixtures are not shared across spec files. W3C test data stays verbatim.

## Shared helpers

`spec/helpers/` holds one file per topic; each function is documented in its JSDoc. Jasmine loads the files before the specs, so they only export. Each helper has its spec next to it as `<helper>_spec.js`, its outer describe named after the helper (`ModuleHelper`), laid out as a module spec but without `describe("via a query")`; a new helper function gets its specs in the same PR. [support/jasmine.json](support/jasmine.json) keeps those files out of the helpers. Keep functions, exports and imports in alphabetical order, with one import line per helper file. Imports form two blocks, separated by a blank line: the `src/` modules first, then the helpers.

- [engine_helper.js](helpers/engine_helper.js): the query helpers put the prefixes `:` (`http://example/`) and `xsd:` before data and query; only `execute` runs a query unchanged, as `engine.execute` does.
  - Engines and queries: `createEngine`, `engineWith(data)`, `queryRows` (the default: `termRows`, one `var=value^^type` string per result, `var=-` unbound, `var=_:` a blank node), `queryResults` (raw results: term objects, expected errors, ASK, CONSTRUCT), `withPrefixes`, `termRows`, `tripleRows` (one string per triple of a graph), `execute`.
  - Inputs of direct calls: `expression(text)` (for `QueryFilters` functions), `selectUnit`, `executableUnit`, `syntaxTree`, `patternInput` (pattern, dataset and env for `executeSelectUnit`), `queryEnv(overrides)` (`queryEnv({ base: NS.ex })`); `solutionRows` gives the rows of the solutions such a call passes on.
- [lexicon_helper.js](helpers/lexicon_helper.js): `blankOids`, `lexiconTermCount`, `walkTree`, and the lexicon's callback methods as promises (`registerBlank`, `registeredGraphs`, `registerUri`, `resolveUri`, `retrieve`).
- [module_helper.js](helpers/module_helper.js): `mixinSetup` for the mixin checks of a spec file; `mixinChecks` only for the helper's own spec; `moduleNames(exports)`, the sorted names for `... should provide its functions`: the exports, and `statics` and `methods` per class.
- [promises_helper.js](helpers/promises_helper.js): `rejection(promise)` resolves with the error, or `null`; `settle(resolve, reject)` is the callback of a promise wrapper and rejects with the error as passed (`Utils.toPromise` would turn it into an `Error`).
- [quad_helper.js](helpers/quad_helper.js): quads as the indices hold them: `keyRow(key)` as `"s p o g"`, `quadComponents(s, p, o, g)` from OIDs (in a pattern also variables).
- [term_helper.js](helpers/term_helper.js): term objects as the engine passes them without the lexicon (`blank(value, oid)`, `errorTerm`, `iri`, `literal`, `quad`, `unknownTerm`, `variable`), blank nodes and literals as the document parsers give them (`parsedBlank(label)`, `parsedLiteral(lexical)`), and `NS`, the namespace IRIs by their usual prefix (`ex` = `http://example/`, `foaf`, `rdf`, `xsd`, …), as in `iri(NS.ex + "a")`; `withPrefixes` takes the same names.
- [utils_helper.js](helpers/utils_helper.js): `synchronously(run)` runs a call with no step deferred (`Utils.yieldFrequency`), so that a call without a callback is done on return; `uncaughtExceptions(run)` gives the exceptions a call leaves uncaught, such as one thrown by its callback.

[support/spec_names_reporter.js](support/spec_names_reporter.js) is no helper: it adds a reporter and loads only with `yarn specs:verbose` (or `--helper=support/spec_names_reporter.js`, not with `--parallel`).

## W3C suites

[w3c_spec.js](w3c_spec.js) runs the W3C SPARQL 1.1 syntax suites in `spec/w3c/` via [w3c_suite_helper.js](w3c_suite_helper.js): one spec per approved syntax test, each query checked with the parser and the AQT (what `execute` does before evaluating). Tests that don't pass yet are listed in `KNOWN_EXCEPTIONS` and run as pending; a listed test that passes fails, so it gets removed from the list. Use them to check parser and grammar changes. For evaluation cases, turn individual tests from [w3c/rdf-tests](https://github.com/w3c/rdf-tests) into regular specs.
