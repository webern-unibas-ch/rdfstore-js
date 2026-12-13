# Test conventions

How the Jasmine specs in `spec/` are organized and written. Read this in full before writing or restructuring specs.

## Files and names

- One spec file per module of `src/`, `<module>_spec.js`, with one outer describe naming the module as its code does (`QueryEngineModifiers`, `Lexicon`). Cross-cutting specs check behaviour across modules and use a topic (`Relative IRIs`, `Error contract`, `Union default graph`). No two files share an outer describe name: Jasmine 7 throws `Duplicate suite name`.
- A module spec file is laid out like [query_engine_modifiers_spec.js](query_engine_modifiers_spec.js):
  1. `it("... should provide its functions")` compares the names the module exports (or puts on its prototype) with a list: the functions in alphabetical order, then the internal ones (`_name`) in alphabetical order.
  2. One `describe("#name()")` per function, in the order of that list (not of the source), `#` for every kind of function (prototype method, internal method `_name`, module function). Private helpers (local functions inside a function) are tested through the function that uses them.
  3. Inside it, the direct specs first: they call the function itself and cover its branches. Then `describe("via a query")` with the specs that reach it through a whole SPARQL query (`execute` on an engine or the store); upstream specs usually go here.
- Spec names read `... should <verb> …`, also the shared sentence of a table's `describe`. Upstream test names stay in parentheses, e.g. `(OrderBy2)`. Specs ported from a W3C manifest keep its name and title verbatim, e.g. `(pp01) Simple path`.
- A new spec goes into the file of its topic.
  - The other files move to this layout one module at a time. Until a file has moved, it keeps its layout and its `should …` names, and a new spec in it follows them: files without a function layout are per topic (outer describe `<Module> <topic>`). A filter or expression, called directly or evaluated through `execute`, goes into the spec file of the `QueryFilters` function it checks: [query_filters_spec.js](query_filters_spec.js) for a function of `query_filters.js`, the spec file of its mixin for the others ([query_filters_aggregates_spec.js](query_filters_aggregates_spec.js), [query_filters_builtins_spec.js](query_filters_builtins_spec.js), [query_filters_functions_spec.js](query_filters_functions_spec.js), [query_filters_operators_spec.js](query_filters_operators_spec.js), [query_filters_values_spec.js](query_filters_values_spec.js)).
  - [query_engine_spec.js](query_engine_spec.js), [query_filters_spec.js](query_filters_spec.js) and [query_plan_spec.js](query_plan_spec.js) also check the mixin modules of `QueryEngine`, `QueryFilters` and `QueryPlan` (`describe("mixin modules")`: unique names, none assigned to the object or prototype directly, all on it unchanged), each through `mixinChecks`.

## Async style

- Specs use `async`/`await`: over `store.promises` and `rdfstore.promises.create` for the store, over the engine helpers for a bare engine.
- Callback methods under test are wrapped in small promise helpers in the spec file, named after the method with the suffix `Promise` (`applyOrderByPromise(engine, order, bindings)`). They stand last before the outer describe, in the order of its function describes. The low-level specs (btree, lexicon, quad index/backend) still use short names (`insert(tree, key, data)`) until they move to the function layout, and await each call inside plain `for` loops.
- Callback style stays where the callback itself is under test: error contract, events and observers, "… via the callback".
- One call per spec: a direct spec calls the function under test once, a `via a query` spec runs one query after its setup. Several cases run from a table (see below), so each gets its own `it`. A case with its own steps (an update between queries that checks the changed state) stays one `it`, see "Tables and fixtures".
- No call inside an `expect`: the result, and any value derived from it (`termRows(results, …)`, `Object.keys(result[0])`, a `map`), goes into a constant first, and the `expect` checks the constant or its properties.
- A spec's blocks are separated by blank lines: setup (the awaits without an `expect` of their own, like `createEngine` or an `INSERT DATA`, and the inputs of the call), the call (`const result = …`, `const rows = await …`, with the values derived from it), and its `expect`s. A call without a result is followed by the read of the state it changed (a query, a lexicon lookup) as a block of its own. A case with its own steps repeats call and `expect`s per step, a blank line between each. A result is awaited on its own line (`const results = await …;`, then `expect(results)…`), as a synchronous result is.
- A query result is checked as rows, with one helper call per query and the `expect` in the `it`:
  ```js
  const engine = await engineWith(':s :v 2 , "y"');

  const rows = await queryRows(engine, "SELECT ?v { :s :v ?v } ORDER BY ?v", ["v"]);

  expect(rows).toEqual(["v=y", "v=2^^integer"]);
  ```
  For more prefixes, `const prefixed = withPrefixes("foaf");` above the specs gives the helpers with them (`prefixed.engineWith(data)`, `prefixed.queryRows(engine, query, variables)`), so the prefixes stand before the data, as in SPARQL. What rows don't show (language tags, whether two results share a blank node) is checked on the raw results of `queryResults`. Don't use `checkQueries` in new specs: its `expect`s sit in the helper, where SonarCloud can't see them and reports the spec as having no assertion (Jasmine still checks it at runtime, see `failSpecWithNoExpectations`). Existing `checkQueries` specs move to `engineWith`/`queryRows` when their file is restructured.
- A spec that expects an error gets it via `rejection()` and checks it so that an unexpected success fails with a message, not a `TypeError`: `expect(err).toEqual(jasmine.any(Error))`, or fields as `expect(err && err.message)`.

## Tables and fixtures

- Variants that differ only in their data run from a table, one `it` per row with its full literal name, so it stays greppable. A comment above the table names the fields that aren't obvious:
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
- Each row starts from a new engine (or store), so rows don't depend on each other.
- When the rows share one expectation and differ in a single point, the shared `... should …` sentence goes into a `describe` and each row names only its case, `for …`, so the full name still reads as one sentence: `describe("... should return the solutions between OFFSET and LIMIT")` with rows `"for LIMIT 0"`, `"for an OFFSET alone"`, … ([query_engine_modifiers_spec.js](query_engine_modifiers_spec.js)). Rows that run under several shared sentences (a pair compared in both orders) are defined once above them. A longer shared check can go into a helper above the table; a short one stays inline in the `it`.
- Where possible, a function with a few distinct results (`true`, `false`, an error) gets one table per result instead of an `expected` column: `describe("... should give true")`, `describe("... should give false")`, `describe("... should give an error")` (for a test: `... should accept …` and `... should reject other terms`, or `other values`; for a result that is an `xsd:boolean` literal, not a JavaScript boolean: `... should give the boolean literal true`), a single case as an `it` of its own. The `it` writes the expectation out (`expect(result).toBe(true)`, `expect(result).toEqual(errorTerm())`), so the spec name and the check show the result ([query_filters_values_spec.js](query_filters_values_spec.js)). "... should give an error" means the error value of an expression (`errorTerm()`); a native `Error` is "... should pass on the error …" (callback or rejection) or "... should throw …".
- Data that doesn't fit on one line is a template literal with one triple per line (a subject with its object list counts as one); the line breaks are only whitespace to SPARQL. Short data stays a one-line string.
- Expected values are objects with named keys where they name something, arrays only for result order.
- A case with its own steps or checks stays a separate `it`, e.g. an update between queries that checks the changed state, written out step by step.
- Multi-line test data that three or more specs share and vary (different entities or graphs per spec) goes into a fixture helper in their `describe`, one entity per call with an optional graph (e.g. `insertPresident(engine, 25, ":addresses")`). Data they all use unchanged is one template-literal constant in their `describe`, passed to `engineWith`. Fixtures are not shared across spec files. W3C test data stays verbatim.

## Shared helpers

`spec/helpers/` holds one file per topic. Jasmine loads it before the specs, so the files only export. A helper's spec sits next to it as `<helper>_spec.js`, its outer describe named after the helper (`MixinHelper`); [support/jasmine.json](support/jasmine.json) keeps those out of the helpers, and `yarn specs` runs every `*spec.js` under `spec/`. Keep functions, exports and imports in alphabetical order, with one import line per helper file.

- [engine_helper.js](helpers/engine_helper.js): `execute(engine, query[, defaultDataset, namedDataset])` runs a query as `engine.execute` does, unchanged; the other query helpers (`checkQueries`, `engineWith`, `queryResults`, `queryRows`) put the prefixes `:` (`http://example/`) and `xsd:` before the data and the query. `checkQueries(data, cases)` inserts the data into a new engine and checks each `[query, variables, expected termRows]` (not for new specs, see "Async style"); `createEngine([options])` resolves with an in-memory `QueryEngine` (Lexicon + QuadBackend, `treeOrder` 2 by default); `engineWith(data[, options])` resolves with a new engine holding the data (default graph); `executableUnit(query)` gives the first unit of the parsed query as the engine executes it (after `parseExecutableUnit`, as `executeSelect` or `_executeUpdateUnit` take it); `expression(text)` gives the expression of the projection `SELECT (<text> AS ?v) {}` as the parser gives it, the input of direct calls of `QueryFilters` functions (`expression("?x && true")`); `patternInput(engine, query)` resolves with `{ pattern, dataset, env }` of the query's first unit, as `executeSelect` passes them to `executeSelectUnit` (the dataset's graphs with their OIDs, the default graph without FROM), the input of direct calls that evaluate a pattern or its filters; `queryEnv()` gives the environment that direct calls of engine methods take (terms as objects, without the lexicon); `queryResults(engine, query)` runs the query and resolves with its raw results (for term objects, expected errors and results that are no rows, such as ASK); `queryRows(engine, query, vars)` runs the query and resolves with its `termRows`; `selectUnit(query)` gives the first unit of the parsed query (projection, `group`, `having`, `order`, …); `solutionRows(engine, solutions, vars)` resolves with the `termRows` of solutions as the engine passes them on (OIDs or terms), the results of direct calls that evaluate a pattern; `syntaxTree(query)` gives the parsed query (`units`, `prologue`, for an update also `prologues`, one per operation), as `executeQuery` and `executeUpdate` take it; `termRows(results, vars)` gives one `var=value^^type` string per result (`var=-` unbound, `var=_:` a blank node). `withPrefixes(...prefixes)` gives `engineWith`, `queryResults` and `queryRows` that declare more prefixes after `:` and `xsd:`: each argument is a prefix name, whose IRI comes from `NS`, or `{ name: iri }` only for IRIs that are themselves under test (prefix resolution); a name without an IRI throws.
- [lexicon_helper.js](helpers/lexicon_helper.js): `lexiconTermCount(lexicon)`, `walkTree(tree)` (a B-tree's nodes in key order), and the lexicon's callback methods as promises: `registerBlank(lexicon)`, `registeredGraphs(lexicon)`, `registerUri(lexicon, uri)`, `resolveUri(lexicon, uri)` (`-1` for an unknown URI), `retrieve(lexicon, oid)` (`null` for an unknown OID).
- [mixin_helper.js](helpers/mixin_helper.js), for the checks of mixin modules: `assignedNames(file, owner)` (the names `src/<file>` assigns itself, from its lines `<owner>.<name> =`), `duplicateNames(modules)` (each name that more than one `{ file, names }` defines), `missingNames(target, mixins)` (each mixin function the target doesn't hold unchanged), `mixinChecks(target, owner, coreFile, mixins)` (the results of the three checks of the mixin modules that `src/<coreFile>` copies onto the target, as `{ assigned, duplicates, missing }`, each empty when its check passes; `owner` is the target's name in the source, e.g. `"QueryEngine.prototype"`), `mixinModules(prefix, excluded)` (the modules `src/<prefix>*.js` but the excluded files, as `{ file, functions, names }`).
- [promises_helper.js](helpers/promises_helper.js): `rejection(promise)` resolves with the error, or `null`; `settle(resolve, reject)` gives a callback `(err, result)` for a promise wrapper, which rejects with the error as passed (`Utils.toPromise` would turn it into an `Error`).
- [term_helper.js](helpers/term_helper.js): term objects as the engine passes them without the lexicon, `blank(value)`, `errorTerm()` (the error value of an expression, as `ebvError` gives it), `iri(value)`, `literal(value[, type[, lang]])` (also for typed literals, `literal("1", NS.xsd + "integer")`, without shortcuts per type: the spec shows the term as it is, like `iri`, and whether its value is a string as parsed or a number as computed), `quad(subject, predicate, object[, graph])` (default graph without one), `unknownTerm()` (a term of no kind the engine knows, which it normalizes to null), `variable(name)`, and `NS`, the namespace IRIs by their usual prefix (`dc10`, `dc11`, `ex` = `http://example/`, the `:` of the engine helpers, `foaf`, `neg`, `ns` = `http://example.org/ns#`, `rdf`, `xsd`), as in `iri(NS.ex + "a")`; `withPrefixes("foaf")` takes the same names. Prefix declarations for queries come from engine_helper.js. Files not yet moved to the function layout keep their own term objects until they move.

[support/spec_names_reporter.js](support/spec_names_reporter.js) is no helper: it adds a reporter and loads only with `yarn specs:verbose` (or `--helper=support/spec_names_reporter.js`, not with `--parallel`).

## W3C suites

[w3c_spec.js](w3c_spec.js) runs the W3C SPARQL 1.1 syntax suites in `spec/w3c/` via [w3c_suite_helper.js](w3c_suite_helper.js), which supports only syntax tests: one spec per approved test, each query checked with the parser and the AQT (what `execute` does before evaluating). Tests that don't pass yet are listed in `KNOWN_EXCEPTIONS` and run as pending; a listed test that passes fails, so it gets removed from the list. Use them to check parser and grammar changes. For evaluation cases, turn individual tests from [w3c/rdf-tests](https://github.com/w3c/rdf-tests) into regular specs.
