# Test conventions

How the Jasmine specs in `spec/` are organized and written. Read this in full before writing or restructuring specs.

## Files and names

- One spec file per module of `src/`, `<module>_spec.js`, in the folder of the same name (`src/storage/lexicon.js` → `spec/storage/lexicon_spec.js`), with one outer describe naming the module as its code does (`QueryEngineModifiers`, `Lexicon`). Cross-cutting specs check behaviour across modules, through the `Store`, and use a topic (`Relative IRIs`, `Error contract`); they are in `spec/topics/`. A spec of the same case at engine level doesn't replace one of these: the `Store` has adapters of its own. Before dropping one as covered elsewhere, check with a mutation what exactly its `expect`s catch. No two files share an outer describe name: Jasmine 7 throws `Duplicate suite name`.
- A spec goes into the file of the function it checks, whether it calls it directly or reaches it through `execute`. A filter or expression goes into the spec file of its `QueryFilters` module: [query_filters_spec.js](query_filters/query_filters_spec.js) for the core, `query_filters_<mixin>_spec.js` for the others. A spec that only uses a query form as a tool stays with its topic. Each module's spec file covers the module on its own (`yarn specs:cov` with only that file).
- A module spec file is laid out like [query_engine_modifiers_spec.js](query_engine/query_engine_modifiers_spec.js):
  1. `it("... should provide its functions")` compares the names the module exports (or puts on its prototype) with a list: the functions in alphabetical order, then the internal ones (`_name`) in alphabetical order.
  2. One `describe("#name()")` per function, in the order of that list (not of the source), `#` for every kind of function. Local functions inside a function are tested through it.
  3. Inside it, the direct specs first: they call the function itself and cover its branches. Then `describe("via a query")` with the specs that reach it through a whole SPARQL query; upstream specs usually go here.

  A module that exports classes ([rdf_model_spec.js](rdf/rdf_model_spec.js)) has its functions first, then one `describe` per class with the `describe("#method()")` blocks inside.
- [query_engine_spec.js](query_engine/query_engine_spec.js), [query_filters_spec.js](query_filters/query_filters_spec.js) and [query_plan_spec.js](query_plan/query_plan_spec.js) also check the mixin modules of their object (`describe("mixin modules")`: unique names, none assigned to the object or prototype directly, all on it unchanged), through one `mixinSetup` call at the top of the file.
- Spec names read `... should <verb> …`, also the shared sentence of a table's `describe`. Upstream test names stay in parentheses, e.g. `(OrderBy2)`. Specs ported from a W3C manifest keep its name and title verbatim, e.g. `(pp01) Simple path`.

## Async style

- Specs use `async`/`await`: over `store.promises` and `rdfstore.promises.create` for the store, over the engine helpers for a bare engine. Callback style stays where the callback itself is under test: error contract, events and observers, "… via the callback".
- A callback method under test gets a promise wrapper in the spec file, named after it with the suffix `Promise` (`applyOrderByPromise(engine, order, bindings)`), last before the outer describe, in the order of its function describes. Each is written out, without a factory that makes them. A spec file has other local wrappers only for functions that take the parts of a parsed expression (`addition`, `regex`). Patterns are written as `quad(...)` in a `const bgp` before the call.
- One call per spec: a direct spec calls the function under test once, a `via a query` spec runs one query after its setup. A spec that compares two results of the function (the keys of two terms, two new identifiers) calls it once for each. Several cases run from a table, so each gets its own `it`. A case with its own steps (an update between queries that checks the changed state) stays one `it`, written out step by step.
- No call inside an `expect`: the result, and any value derived from it (`termRows(results, …)`, `Object.keys(result[0])`, a `map`), goes into a constant first; so does a part reached by a longer path (`const filter = result.units[0].pattern.filters[0].value;`), the `expect` reading only its field. A result is awaited on its own line (`const results = await …;`), never `expect(await …)`.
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
- A dispatch is checked by its visible result, not with spies on internal calls, which break on a refactoring without catching more. A spy is for a contract between functions, such as the datasets passed on to `executeSelect`, or for a shortcut that gives the same result as the long way (the default graph has the OID 0 without `normalizeTerm`, and the lexicon gives its IRI the same OID).
- A direct spec reaches internal state through the module's methods, not by setting its fields; only internal functions (`_name`) get inputs built by hand.
- Wrong behaviour is not pinned, unless the spec names the issue that will change it, as `(#540)` in its name or a comment.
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
- Specs are written out: no helper that generates them, no constant for rows with their `name`s, even when two short tables are alike, and no alias for an expected value (`TRUE`, `ERROR`).
- A property spec, which runs many generated cases in one `it`, names the failing case via `withContext`.
- When the rows share one expectation and differ in a single point, the shared `... should …` sentence goes into a `describe` and each row names only its case, `for …`, so the full name reads as one sentence: `describe("... should return the solutions between OFFSET and LIMIT")` with rows `"for LIMIT 0"`, `"for an OFFSET alone"`, …. Operands used under several shared sentences (a pair compared in both orders) are constants above them; the rows take them by name (`op1: SMALLER.op1, op2: SMALLER.op2`), not by spread. Tables that differ only in the order of the operands swap them in the rows, not in the call. A longer shared check can go into a helper above the table; a short one stays inline.
- A function with a few distinct results gets one table per result instead of an `expected` column, a single case as an `it` of its own; the `it` writes the expectation out (`expect(result).toBe(true)`, `expect(result).toEqual(errorTerm())`), see [query_filters_values_spec.js](query_filters/query_filters_values_spec.js). Names: `... should give true` / `false` for a JavaScript boolean, `... should give the boolean literal true` for an `xsd:boolean` literal, `... should accept …` and `... should reject other terms` (or `other values`) for a test, `... should give an error` for the error value of an expression (`errorTerm()`); a native `Error` is `... should pass on the error …` (callback or rejection) or `... should throw …`.
- Data that doesn't fit on one line is a template literal with one triple per line (a subject with its object list counts as one); the line breaks are only whitespace to SPARQL. Short data stays a one-line string.
- Expected values are objects with named keys where they name something, arrays only for result order. Typed literals are written `literal("1", NS.xsd + "integer")`, without shortcuts per type, so the spec shows the term and whether its value is a string (as parsed) or a number (as computed). A raw term object stands only for the parser form with `lang: null` or `type: null`, or a term without `value`.
- Test IRIs start with `http://example/`: `NS.ex + "a"` for terms and arguments, written out inside Turtle, JSON-LD, queries and error messages. Exceptions: verbatim W3C data, and specs about the IRIs themselves ([base_iri_spec.js](topics/base_iri_spec.js) uses `http://base.example/`, since `termRows` removes `http://example/`). For the same reason a spec of a relative IRI resolved against a BASE, checked with `termRows` or `tripleRows`, takes another BASE than `http://example/`: there `<a>` and `<http://example/a>` give the same row, so it would also pass without the resolution.
- Primitive values, `null` and `undefined` included, are checked with `toBe(value)`, not `toBeNull()`, `toBeUndefined()` or `toBeTrue()`, so a single `it` checks as a table row does (`toBe(testCase.expected)`). Only `NaN` needs `toBeNaN()`, as `toBe` compares with `===`. Objects and arrays use `toEqual`; `toBe` on an object checks that it is the same object.
- All stores share the RDF environment `RDFModel.rdf`: a spec that sets prefixes gives it a new prefix map and restores the old one afterwards ([store_spec.js](store_spec.js)).
- Multi-line test data that three or more specs share and vary (different entities or graphs per spec) goes into a fixture helper in their `describe`, one entity per call with an optional graph (e.g. `insertPresident(engine, 25, ":addresses")`). Data they all use unchanged is one template-literal constant in their `describe`, passed to `engineWith`. Fixtures are not shared across spec files. W3C test data stays verbatim.

## Shared helpers

`spec/helpers/` holds one file per topic; each function is documented in its JSDoc. Jasmine loads the files before the specs, so they only export. Each helper has its spec next to it as `<helper>_spec.js`, its outer describe named after the helper (`ModuleHelper`), laid out as a module spec but without `describe("via a query")`; a new helper function gets its specs in the same PR. A local builder of a spec file moves here with its second user, builders of terms to `term_helper.js`. [support/jasmine.json](support/jasmine.json) keeps those files out of the helpers. Keep functions and exports in alphabetical order, imports sorted by module path, with one import line per helper file. Imports form blocks separated by a blank line: Node built-ins, packages, the `src/` modules, then the helpers (`yarn lint --fix` sorts them).

- [engine_helper.js](helpers/engine_helper.js): the query helpers put the prefixes `:` (`http://example/`) and `xsd:` before data and query, so specs don't add these themselves; only `execute` runs a query unchanged, as `engine.execute` does.
  - Engines and queries: `createEngine`, `engineWith(data)`, `queryRows` (the default: `termRows`, one `var=value^^type` string per result, `var=-` unbound, `var=_:` a blank node), `queryResults` (raw results: term objects, expected errors, ASK, CONSTRUCT), `withPrefixes`, `termRows`, `tripleRows` (one string per triple of a graph), `execute`.
  - Inputs of direct calls: `expression(text)` (for `QueryFilters` functions), `selectUnit`, `executableUnit`, `syntaxTree`, `patternInput` (pattern, dataset and env for `executeSelectUnit`), `queryEnv(overrides)` (`queryEnv({ base: NS.ex })`); `solutionRows` gives the rows of the solutions such a call passes on. All but `queryEnv` and `solutionRows` parse their text with the AQT, which rejects unsupported built-ins such as `COALESCE` (#476).
- [lexicon_helper.js](helpers/lexicon_helper.js): `blankOids`, `lexiconTermCount`, `walkTree`, and the lexicon's callback methods as promises (`registerBlank`, `registeredGraphs`, `registerUri`, `resolveUri`, `retrieve`).
- [module_helper.js](helpers/module_helper.js): `mixinSetup` for the mixin checks of a spec file; `mixinChecks` only for the helper's own spec; `moduleNames(exports)`, the sorted names for `... should provide its functions`: the exports, and `statics` and `methods` per class. An exported object that holds the functions gets a call of its own in the same `it` (`moduleNames(JSONLDParser.parser)`).
- [promises_helper.js](helpers/promises_helper.js): `rejection(promise)` resolves with the error, or `null`; `thrown(run)` returns what a synchronous call throws, or `null`; `settle(resolve, reject)` is the callback of a promise wrapper and rejects with the error as passed (`Utils.toPromise` would turn it into an `Error`).
- [quad_helper.js](helpers/quad_helper.js): quads as the indices hold them: `keyRow(key)` as `"s p o g"`, `quadComponents(s, p, o, g)` from OIDs (in a pattern also variables).
- [term_helper.js](helpers/term_helper.js): term objects as the engine passes them without the lexicon (`blank(value, oid)`, `errorTerm`, `iri`, `literal`, `quad`, `unknownTerm`, `variable`, `variableExpression`), blank nodes as the document parsers give them (`parsedBlank(label)`), literals in the string form of a custom parser (`parsedLiteral(lexical)`), full IRIs as the SPARQL parser gives them (`parsedIri(value)`), and `NS`, the namespace IRIs by their usual prefix (`ex` = `http://example/`, `foaf`, `rdf`, `xsd`, …), as in `iri(NS.ex + "a")`; `withPrefixes` takes the same names.
- [utils_helper.js](helpers/utils_helper.js): `synchronously(run)` runs a call with no step deferred (`Utils.yieldFrequency`), so that a call without a callback is done on return; `uncaughtExceptions(run)` gives the exceptions a call leaves uncaught, such as one thrown by its callback (`jasmine.spyOnGlobalErrorsAsync` doesn't tell them from unhandled rejections). To defer every step instead, a spec sets `Utils.yieldFrequency(1)` and resets it to 100 afterwards.
- [w3c_helper.js](helpers/w3c_helper.js): for the syntax suites, the tests of a manifest (`readSyntaxManifest(path)`), the error of a query before it is evaluated (`checkQuery(text)`), and whether a test passed, failed or failed as known (`syntaxOutcome(test, error, known)`); for the evaluation suites, the tests of a manifest (`readEvaluationManifest(path)`, with the syntax tests some of them have), the expected results (`readResults(test)`, from `.srx`, `.srj` or Turtle), a test run through a new store (`evaluate(test)`), and its outcome (`evaluationOutcome(actual, expected, known)`: every solution with the variables of the results as its keys, solutions in any order unless the query has ORDER BY, CONSTRUCT graphs triple by triple, blank nodes mapped one to one, numbers of the same datatype by value, as the W3C results don't keep to canonical forms).

[support/spec_names_reporter.js](support/spec_names_reporter.js) is no helper: it adds a reporter and loads only with `yarn specs:verbose` (or `--helper=support/spec_names_reporter.js`, not with `--parallel`).

## W3C suites

[w3c_syntax_spec.js](topics/w3c_syntax_spec.js) runs the W3C SPARQL 1.1 syntax suites in `spec/w3c/` (unmodified copies, origin and update in its [README](w3c/README.md)) via [w3c_helper.js](helpers/w3c_helper.js): one spec per test in a manifest's `mf:entries` list, each query checked with the parser and the AQT (what `execute` does before evaluating). Tests that don't pass yet are listed in its `KNOWN_FAILURES`, with the reason and the error they fail with, and run as pending; a listed test that passes or fails differently fails, so the list stays correct. Use them to check parser and grammar changes.

[w3c_evaluation_spec.js](topics/w3c_evaluation_spec.js) runs the evaluation suites the same way: one spec per `mf:QueryEvaluationTest`, which loads the test's data files into a new store (each graph data file into the graph named by the file's IRI, and the named graphs of a TriG data file into the graphs of their names, queried as the named graphs unless the query names its own dataset; each file resolves relative IRIs against its IRI at the W3C), runs its query and compares the results with the expected ones (in order if the query has ORDER BY); a syntax test in such a manifest is checked as in the syntax suites. Its `KNOWN_FAILURES` name the error a test fails with, or `null` for wrong results (or an accepted query). A new suite is copied into `spec/w3c/` unmodified and added to that list. What a suite needs beyond Turtle, N-Triples, TriG or RDF/XML data files and results in `.srx`, `.srj` or Turtle (an `rs:` result set or the graph of a CONSTRUCT query, compared up to blank node labels) is added to the helper with it (updates, other data formats).
