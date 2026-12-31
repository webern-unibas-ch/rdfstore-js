# How the store keeps triples and answers a query

A guide for working on the code: how rdfstore-js stores triples, how a query finds them, and how it treats the graphs
of a dataset. The module-by-module layout (public API, query engine, planner, filters, storage) is summed up in the
"Architecture" section of [CLAUDE.md](../CLAUDE.md); this page explains the ideas underneath.

## Terms become numbers: the lexicon

The store never keeps an IRI or a literal inside a triple. The lexicon ([src/storage/lexicon.js](../src/storage/lexicon.js))
gives every term a number, its OID, the first time the term occurs, and the triples hold only these numbers.

```
 Lexicon
 ┌───────────────────────────────────────────────────┐
 │ IRIs          http://example/a        → 5         │
 │               http://example/p        → 6         │
 │               http://example/g1       → 12        │
 │ Literals      ["42", xsd:integer]     → 7         │   key: value, datatype, language tag
 │               ["Hallo", -, "de"]      → 8         │
 │ Blank nodes   (a number, no text)     → 9         │
 │ Default graph                         → 0 (fixed) │
 └───────────────────────────────────────────────────┘
```

- IRIs, literals and blank nodes share one counter, which starts at 1; the store's default graph always has the OID 0.
- Each direction is a B-tree of its own: term to OID (`uris`, `literals`) and OID to term (`oidUris`, `oidLiterals`,
  `oidBlanks`).
- A literal's key is its canonical RDF 1.1 form as a JSON array of value, datatype and tag (`Terms.canonicalLiteralKey`),
  so `"a"` and `"a"^^xsd:string` are one term.
- Every IRI and literal carries a counter of its further uses. Registering a term that is already known raises it;
  releasing a quad lowers it, and the term leaves the lexicon once no quad uses it (`release`, `_releaseTerm`).
- `knownGraphs` lists the named graphs: a graph is registered when its first quad is added, and stays until `CLEAR` or
  `DROP`. The default graph is never listed.

## Quads: four numbers

`GRAPH :g1 { :a :p 42 }` is stored as

```
 { subject: 5, predicate: 6, object: 7, graph: 12 }
```

A long IRI is kept once, however many triples use it, and comparing two terms is comparing two numbers. Joins and
`DISTINCT` run on OIDs; terms come back for the result (`denormalizeBindingsList`), for expressions that need a value
(`FILTER`, `BIND`) and for events.

## Six indices

The in-memory backend ([src/storage/quad_backend.js](../src/storage/quad_backend.js)) keeps every quad in six B-trees
(order 15 unless the store's `treeOrder` says otherwise), each sorted by another order of the four positions:

| Index | Sort order |
|---|---|
| SPOG | subject, predicate, object, graph |
| GP | graph, predicate, subject, object |
| OGS | object, graph, subject, predicate |
| POG | predicate, object, graph, subject |
| GSP | graph, subject, predicate, object |
| OS | object, subject, predicate, graph |

Six copies cost memory and six writes per insert. In return, every combination of known positions has an index in
which those positions come first, so the matching quads lie next to each other.

## Range queries: one reach into an index

A triple pattern becomes a range query (`QueryEngine.rangeQuery`): its constants are OIDs, its variables leave their
position open. `QuadBackend._indexForPattern` takes the first index whose order starts with exactly the bound
positions, and the B-tree reads the block of keys with that prefix (`QuadIndex.range`):

```
 :a :p ?o  in the default graph   bound: S, P, G   → GP   reads the block 0, 6, 5, …
 ?s :p ?o  in the default graph   bound: P, G      → GP   reads the block 0, 6, …
 ?s ?p :b  with the graph open    bound: O         → OGS  reads the block 13, …
 ?s ?p ?o  with the graph open    bound: nothing   → SPOG reads the whole store
```

With the graph bound there is always such an index, so a range query reads only quads that match. With the graph open
it reads the matching quads of every graph, the default graph included.

## A query from text to rows

```
 SELECT ?o { :a :p ?o }
   │
   ▼  AbstractQueryTree: parse, rewrite into SPARQL algebra       (src/sparql/)
   ▼  resolveTerms: prefixed names and relative IRIs become IRIs  (QueryEngine.executeTree)
   ▼  completeDataset: the default graph and the named graphs     (see "Datasets" below)
   ▼  executeSelectUnit: dispatch by pattern kind (BGP, JOIN, …)  (src/query_engine/)
   ▼  QueryPlan: order the triple patterns of a BGP, join them    (src/query_plan/)
   ▼  executeBGPDatasets → rangeQuery: :a → 5, :p → 6, graph 0
   │     index GP → [ {5,6,7,0}, {5,6,13,0} ]  →  solutions ?o=7, ?o=13
   ▼  filters, grouping, ORDER BY, DISTINCT, LIMIT
   ▼  denormalizeBindingsList: 7 → "42"^^xsd:integer, 13 → :b
 rows
```

Everything is asynchronous with callbacks. Loops over large data go through `Utils.eachSeries` and `Utils.whilst`,
which yield regularly, so that deep B-tree walks don't overflow the stack.

## Datasets: the default graph and the named graphs

A query reads an RDF dataset: a default graph, which triple patterns outside `GRAPH` read, and named graphs, which
`GRAPH ?g` and `GRAPH <iri>` may open. `QueryEngineQuery.completeDataset` builds it once per query and gives its graphs
their OIDs:

- **The query names its dataset** (`FROM`, `FROM NAMED`, `USING`, or graphs passed to `execute`): the default graph is
  the merge of the `FROM` graphs; the named graphs are those of the `FROM NAMED` IRIs that are graphs of the store
  (none for `FROM` alone).
- **The query names none:** the store's dataset. The named graphs are all graphs in `knownGraphs`, taken with their
  OIDs in one walk (`Lexicon.registeredGraphTerms`). The default graph is the store's default graph, the `WITH` graph
  of an update, or, with the store option `unionDefaultGraph`, every graph.

`QueryEngineQuery.defaultGraphTerms` decides the default graph, for the engine and for observed queries alike. The
union of all graphs is not a list but a variable graph: the range query leaves the graph open and reads all graphs
at once, and the solutions are deduplicated, as one triple may lie in several graphs (`QueryPlan.executeBGPDatasets`).

The named graphs stay a list (`QueryEngineTerms.activeGraphs`): `GRAPH ?g` matches its patterns graph by graph, one
range query per named graph. A single range query with the graph open would also read the default graph, whose quads
the indices keep between those of the named graphs; [#714](https://github.com/webern-unibas-ch/rdfstore-js/issues/714)
proposes indices of its own for the default graph.

## The persistent backend

With `persistent: true` the store uses IndexedDB ([src/storage/persistent_quad_backend.js](../src/storage/persistent_quad_backend.js),
[src/storage/persistent_lexicon.js](../src/storage/persistent_lexicon.js)). The ideas are the same, but IndexedDB does
the sorting: each quad gets string keys such as `"5.6.7.0"` in 15 indices, one for each combination of bound positions,
and a range query reads the keys between the pattern's lowest and highest key. This backend runs only in a browser and
has no specs yet ([#482](https://github.com/webern-unibas-ch/rdfstore-js/issues/482)).
