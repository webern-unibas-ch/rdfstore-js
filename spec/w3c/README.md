# W3C SPARQL 1.1 test suites

Unmodified copies from [w3c/rdf-tests](https://github.com/w3c/rdf-tests), folder `sparql/sparql11/`:

- Syntax suites: `syntax-query`, `syntax-update-1`, `syntax-update-2`
- Evaluation suites: `aggregates`, `bind`, `bindings`, `cast`, `construct`, `exists`, `functions`, `grouping`, `json-res`, `negation`, `project-expression`, `property-path`, `subquery`
- Commit: [`ab6f47a1c81b1259d579233ec8be4afd35842e33`](https://github.com/w3c/rdf-tests/tree/ab6f47a1c81b1259d579233ec8be4afd35842e33/sparql/sparql11) (2026-12-17)
- License: [LICENSE.md](https://github.com/w3c/rdf-tests/blob/ab6f47a1c81b1259d579233ec8be4afd35842e33/LICENSE.md) of rdf-tests

Don't edit the files. [w3c_syntax_spec.js](../topics/w3c_syntax_spec.js) runs the syntax suites, [w3c_evaluation_spec.js](../topics/w3c_evaluation_spec.js) the evaluation suites; each lists the tests that don't pass yet.

## Update

1. Replace the suite folders with those of a newer commit, byte for byte, and delete files that are gone there. `git hash-object --no-filters <file>` gives the blob hash to compare with rdf-tests.
2. Change the commit and date above.
3. Run `yarn jasmine spec/topics/w3c_syntax_spec.js spec/topics/w3c_evaluation_spec.js` and adapt `KNOWN_FAILURES`.
