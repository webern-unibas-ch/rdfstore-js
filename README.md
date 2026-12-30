# rdfstore-js 

[![CI Workflow](https://github.com/webern-unibas-ch/rdfstore-js/actions/workflows/main.yml/badge.svg)](https://github.com/webern-unibas-ch/rdfstore-js/actions/workflows/main.yml)
[![Node Version](https://img.shields.io/badge/node-%5E22.23.4%20%7C%7C%20%3E%3D24.22.1-brightgreen)](https://nodejs.org/)

## About this fork

This is a maintained fork of [antoniogarrote/rdfstore-js](https://github.com/antoniogarrote/rdfstore-js), which is no longer developed. It keeps the core of the library (in-memory store, SPARQL engine, N3/Turtle and JSON-LD loading, browser bundle) working with current Node.js versions and up-to-date dependencies. Features that could no longer be maintained were removed, for example the Bower package, the Electron frontend and the Node.js persistence backend. Most of this README is still the original documentation. Where it differs from the code, the code wins.

**Versioning:** The fork branches off from the last original release, `v0.9.17` (September 2016). All fork releases are pre-releases of the next version, tagged as `v0.9.18-alpha.N` (since `v0.9.18-alpha.0`, June 2022).

This fork is not published to npm. `npm install rdfstore` installs the original package (see [Installation](#installation)).

## Important Note

Many features present in versions 0.8.X have been removed in the 0.9.X. Some of them, will be added in the next versions, other like the MongoDB backend will be discarded.
Please read this README file carefully to find the current set of features.

## Table of Contents

- [About this fork](#about-this-fork)
- [Introduction](#introduction)
- [Documentation](#documentation)
- [SPARQL support](#sparql-support)
- [Installation](#installation)
- [Building](#building)
- [Tests](#tests)
- [API](#api)
	- [Store creation](#store-creation)
	- [Query execution](#query-execution)
	- [Union default graph](#union-default-graph)
	- [Error handling](#error-handling)
	- [Promise API](#promise-api)
	- [Construct queries RDF Interfaces API](#construct-queries-rdf-interfaces-api)
	- [Loading remote graphs](#loading-remote-graphs)
	- [High level interface](#high-level-interface)
	- [RDF Interface API](#rdf-interface-api)
	- [Default Prefixes](#default-prefixes)
	- [JSON-LD Support](#json-ld-support)
	- [Events API](#events-api)
	- [Custom Filter Functions](#custom-filter-functions)
	- [Persistence](#persistence)
- [Dependencies](#dependencies)
- [Frontend](#frontend)
- [Contributing](#contributing)
- [Authors](#authors)
- [License](#license)


## Introduction

rdfstore-js is a pure Javascript implementation of a RDF graph store with support for the SPARQL query and data manipulation language.
```javascript
var rdfstore = require('rdfstore');

rdfstore.create(function(err, store) {
  store.execute('LOAD <http://dbpedia.org/resource/Tim_Berners-Lee> INTO GRAPH <http://example.org/people>', function() {

	store.setPrefix('dbp', 'http://dbpedia.org/resource/');

	store.node(store.rdf.resolve('dbp:Tim_Berners-Lee'),  "http://example.org/people", function(err, graph) {

	  var peopleGraph = graph.filter(store.rdf.filters.type(store.rdf.resolve("foaf:Person")));

	  store.execute('PREFIX rdf:  <http://www.w3.org/1999/02/22-rdf-syntax-ns#>\
					 PREFIX foaf: <http://xmlns.com/foaf/0.1/>\
					 PREFIX : <http://example.org/>\
					 SELECT ?s FROM NAMED :people { GRAPH ?g { ?s rdf:type foaf:Person } }',
					 function(err, results) {

					   console.log(peopleGraph.toArray()[0].subject.valueOf() === results[0].s.value);

					 });
	});

  });
});
```

rdfstore-js can be executed in a web browser or can be included as a library in a node.js application. It can also be executed as a stand-alone SPARQL end-point accepting SPARQL RDF Protocol HTTP requests. Go to the bottom of this page to find some application examples using the library.

The current implementation is far from complete but it already passes all the test cases for the SPARQL 1.0 query language and supports data manipulation operations from the SPARQL 1.1/Update version of the language.

Some other features included in the library are the following:

- SPARQL 1.0 support
- SPARQL 1.1/Update support
- Partial SPARQL 1.1 query support
- JSON-LD parser
- Turtle, TriG, N-Quads, N-Triples and N3 parsers
- W3C RDF Interfaces API
- RDF graph events API
- Custom filter functions
- Browser persistence using IndexedDB

## Documentation

Documentation for the store can be found [here](http://antoniogarrote.github.com/rdfstore-js/doc/index.html).

## SPARQL support

rdfstore-js supports at the moment SPARQL 1.0 and most of SPARQL 1.1/Update.
Only some parts of SPARQL 1.1 query have been implemented yet.

This is a list of the different kind of queries currently implemented:

- SELECT queries
- UNION, OPTIONAL clauses
- NAMED GRAPH identifiers
- LIMIT, OFFSET
- ORDER BY clauses
- SPARQL 1.0 filters and builtin functions
- variable aliases
- variable aggregation: MAX, MIN, COUNT, AVG, SUM functions
- GROUP BY clauses
- HAVING clauses
- DISTINCT query modifier
- CONSTRUCT queries
- ASK queries
- INSERT DATA queries
- DELETE DATA queries
- DELETE WHERE queries
- WITH/DELETE/INSERT/WHERE queries
- LOAD queries
- CREATE GRAPH clauses
- DROP DEFAULT/NAMED/ALL/GRAPH clauses
- CLEAR DEFAULT/NAMED/ALL/Graph clauses
- FILTER EXISTS / NOT EXISTS operators
- BIND
- FILTER IN / NOT IN operators
- property paths: sequence `/`, inverse `^`, alternative `|`, and the modifiers `*`, `+`, `?`. Negated property sets (`!`) and `{n,m}` are not supported.

Not supported: DESCRIBE, SERVICE, and the update operations ADD, MOVE and COPY.

Built-in functions: `STR`, `LANG`, `LANGMATCHES`, `DATATYPE`, `BOUND`, `BNODE`, `sameTerm`, `isIRI`/`isURI`, `isBLANK`, `isLITERAL`, `REGEX`, `EXISTS`/`NOT EXISTS`, and the aggregates `COUNT`, `SUM`, `MIN`, `MAX`, `AVG`, `GROUP_CONCAT`.

*Since v0.9.18-alpha.27.*

SPARQL 1.1 functions not listed in this section (`COALESCE`, `IF`, `ABS`, `NOW`, …) fail with `NonSupportedSparqlFeatureError` naming the function. The query fails before it runs, so also when no solution reaches the function.

XSD casts (`xsd:integer(…)`, `xsd:double(…)`, `xsd:date(…)`, …) check the lexical form of their argument and the range of the target type: an invalid or out-of-range cast (`xsd:integer("3abc")`, `xsd:byte(300)`, `xsd:date("2021-02-29")`) and a cast of a language-tagged literal are errors, so `BIND` leaves its variable unbound and `FILTER` drops the solution; use `STR()` first for a language-tagged literal. Dates and dateTimes without a time zone are read as UTC.

*Since v0.9.18-alpha.28.*

`MINUS` is supported: it removes the solutions that a solution of its pattern is compatible with and shares a variable with.

`VALUES` is supported, inside a pattern and after the query: its rows are joined with the solutions, and `UNDEF` leaves a variable unbound. After a grouped query, the rows are joined with the groups after `HAVING`, so `SELECT` and `ORDER BY` can use its variables.

Subqueries are supported: their solutions, projected to their `SELECT` list, are joined with the solutions of the outer pattern. Inside `GRAPH ?g`, a subquery is evaluated once per named graph, with that graph as its default graph, so its `LIMIT` and aggregates apply per graph.

The SPARQL 1.1 string functions are supported: `STRLEN`, `SUBSTR`, `UCASE`, `LCASE`, `STRSTARTS`, `STRENDS`, `CONTAINS`, `STRBEFORE`, `STRAFTER`, `ENCODE_FOR_URI`, `CONCAT` and `REPLACE`. They count characters outside the Basic Multilingual Plane as one character. The patterns of `REGEX` and `REPLACE` are JavaScript regular expressions over UTF-16 code units: `.` matches only half of such a character, and `\p{…}` classes are not supported.

The aggregate `SAMPLE` is supported. Aggregates skip unbound values. `COUNT`, `MIN`, `MAX` and `SAMPLE` also skip values whose expression is an error; `SUM`, `AVG` and `GROUP_CONCAT` leave their variable unbound for such a value, as they do for a value they don't take: a value that is no number for `SUM` and `AVG`, one that is no string literal (an IRI, a blank node, a number) for `GROUP_CONCAT`. To concatenate such values, convert them first: `GROUP_CONCAT(STR(?v))`.

DESCRIBE, SERVICE, ADD, MOVE, COPY and unsupported property paths also fail with `NonSupportedSparqlFeatureError` before the query runs. An update with one of them changes nothing, even if it is in a later operation.

Variables in `INSERT DATA` and `DELETE DATA`, and blank nodes in `DELETE DATA`, `DELETE WHERE` and a `DELETE` template, are syntax errors. To delete triples with a blank node, match it with a variable: `DELETE WHERE { ?b ex:name "Anna" ; ?p ?o }`.

*Since v0.9.18-alpha.29.*

Inside the pattern of `EXISTS` and `NOT EXISTS`, the variables of the outer solution have its values. SPARQL 1.1 defines this by putting the values in place of the variables. This leaves `BOUND` of an outer variable undefined, and a `MINUS` inside the pattern no longer compares the outer variables, which the [SPARQL EXISTS report](https://w3c.github.io/sparql-exists/docs/sparql-exists.html) considers a bug in the SPARQL specification. In these two cases rdfstore-js differs from SPARQL 1.1 and follows the SPARQL 1.2 working draft, which gives the outer solution to every group of the pattern:

- Both sides of a `MINUS` inside the pattern share the outer variables, so `FILTER EXISTS { ?x :p :c MINUS { ?x :p :c } }` is false. Unlike a `MINUS` outside `EXISTS`, it also removes the solutions of its left side when the two sides have no variable of their own in common: `FILTER EXISTS { ?y :q ?z MINUS { ?w :r ?v } }` is false as soon as both patterns match.
- `BOUND` of an outer variable is true, also in a `BIND` or a nested group. Inside a subquery, only the outer variables the subquery projects are bound.

In a grouped query, `HAVING` sees the group variables and the aggregates, as in SPARQL 1.1, and an ungrouped variable of the pattern is taken there and in `ORDER BY` as `SAMPLE` of it. Unlike SPARQL 1.1, a `SELECT` alias or a variable of the `VALUES` after the query in `HAVING`, or a variable outside the pattern in `HAVING` or `ORDER BY`, fails the query with a `SparqlParserError` (`Variable ?n is not bound before HAVING`), as 1.1 would leave it unbound in every group; write the aggregate instead: `HAVING (COUNT(?o) > 1)`.

`GROUP BY` and `HAVING` work in `CONSTRUCT` and `ASK` queries as in `SELECT`. A grouped `CONSTRUCT` builds its template once per group that passes `HAVING`. A template can't hold an aggregate, so it sees only the group variables and the variables of the `VALUES` after the query. Unlike SPARQL 1.1, which leaves out every triple with another variable, such a variable fails the query with a `SparqlParserError` (`Variable ?o of the template is neither grouped nor bound by VALUES`), as it is unbound in every group. To put an aggregate into the template, bind it in a subquery: `CONSTRUCT { ?s :count ?n } WHERE { { SELECT ?s (COUNT(?o) AS ?n) { ?s :p ?o } GROUP BY ?s } }`.

A grouped `ASK` is true if a group passes `HAVING`. SPARQL 1.1 gives `ASK` the solution modifiers, but also says that it does not include `ORDER BY`, `LIMIT` or `OFFSET`; these fail an `ASK` with a `SparqlParserError`.

Aggregates can be used in `SELECT`, `HAVING` and `ORDER BY`, as SPARQL 1.1 says. An aggregate in `FILTER`, `BIND` or `GROUP BY`, or inside another aggregate, fails the request with a `SparqlParserError` before it runs (`Aggregates are not allowed in FILTER`), also inside `EXISTS` and subqueries. To filter on an aggregate, use `HAVING`, or a subquery that binds it.


## Installation

Install the fork directly from GitHub, pinned to a release tag:

```bash
$ yarn add rdfstore@webern-unibas-ch/rdfstore-js#v0.9.18-alpha.28
```

With npm: `npm install github:webern-unibas-ch/rdfstore-js#v0.9.18-alpha.28`. All available versions are listed under [Tags](https://github.com/webern-unibas-ch/rdfstore-js/tags).

## Building

The project uses [Yarn](https://yarnpkg.com/) 4, which ships with [Node.js](https://nodejs.org/) via [Corepack](https://nodejs.org/api/corepack.html). Enable it once, then install the dependencies:

```bash
$ corepack enable
$ yarn install
```

The browser versions can be built using the `build` script:

```bash
$ yarn run build
```

It writes a script-tag bundle (`dist/rdfstore.js`, `dist/rdfstore_min.js`) and an ES module bundle (`dist/rdfstore.mjs`, `dist/rdfstore_min.mjs`).

## Module formats

*ES module support (`import` in Node.js, the `browser` export condition and the `.mjs` bundles): since v0.9.18-alpha.24.*

Which file you get depends on how the package is loaded:

| Environment | Entry | API |
|---|---|---|
| Node.js, `require('rdfstore')` or `import('rdfstore')` | `src/store.js` | `create`, `connect`, `Store`, `promises` (named exports with `import`) |
| Bundlers targeting the browser (esbuild, Vite, webpack, Rollup), via the `browser` export condition | `dist/rdfstore.mjs` | named exports `create`, `connect`, `Store`, `promises`, plus a default export |
| `<script src="dist/rdfstore_min.js">` | `dist/rdfstore.js`, `dist/rdfstore_min.js` | global `rdfstore` |
| `<script type="module">` | `dist/rdfstore_min.mjs` | as the ES module bundle |

```javascript
// ES modules, e.g. as a lazily loaded chunk in a browser app
const { create } = await import('rdfstore');

create(function(err, store) {
  // the new store is ready
});
```

The browser bundles replace Node's `http`, `https`, `url`, `fs` and `path` modules with empty stubs. Loading a local file therefore only works through the Node.js entry. In the browser, load data from strings.

*Since v0.9.18-alpha.25.*

For remote URLs (`LOAD <url>`), give the store a network transport, for example one based on `fetch`:

```javascript
store.setNetworkTransport({
  load: function(uri, accept, callback) {
    fetch(uri, { headers: { Accept: accept } })
      .then(function(res) {
        if (!res.ok) throw new Error('HTTP error: ' + res.status);
        return res.text().then(function(data) {
          return { headers: { 'content-type': res.headers.get('content-type') }, data: data, uri: res.url };
        });
      })
      .then(function(result) { callback(null, result); }, callback);
  }
});
```

The transport applies to that store only.

TypeScript declarations ship with the package (`types/rdfstore.d.ts`) and are picked up automatically for every entry above. They cover the store, its promise API, the query results (`SelectResult`, `Graph`, ...) and the RDF Interfaces model.

## Tests

To execute the whole test suite of the library (unit specs, the W3C SPARQL 1.1
syntax test suites and the end-to-end tests), run:

```bash
$ yarn run test
```

## API

This is a small overview of the rdfstore-js API.

### Store creation

```javascript
//nodejs only
var rdfstore = require('rdfstore');

// in the browser the rdfstore object
// is already defined

// alt 1
rdfstore.create(function(err, store) {
  // the new store is ready
});


// alt 2
new rdfstore.Store(function(err, store) {
  // the new store is ready
});
```

### Query execution

```javascript
// simple query execution
store.execute("SELECT * { ?s ?p ?o }", function(err, results){
  if(!err) {
	// process results
	if(results[0].s.token === 'uri') {
	  console.log(results[0].s.value);
	}
  }
});

// execution with an explicit default and named graph

var defaultGraph = [graph1, graph2, ...]; // graph URIs as strings
var namedGraphs  = [graph3, graph4, ...];

store.executeWithEnvironment("SELECT * { ?s ?p ?o }",defaultGraph,
  namedGraphs, function(err, results) {
  if(!err) {
	// process results
  }
});
```

*Since v0.9.18-alpha.25.*

Several default graphs (several `FROM`, or the default graphs passed to `execute`) are merged: a triple in more than one of them comes back once.

*Since v0.9.18-alpha.29.*

`GRAPH` reads the named graphs of the dataset only. A query that names no dataset (no `FROM` or `FROM NAMED`, no graphs passed to `execute`) has all graphs of the store as its named graphs, so `GRAPH ?g` ranges over all of them without `FROM NAMED`. The same holds for the `WHERE` of an update without `USING` or `USING NAMED`, with `WITH` too, so `DELETE WHERE { GRAPH ?g { ?s ?p ?o } }` deletes the triples of every named graph.

A query that names a dataset has exactly the named graphs of its `FROM NAMED` clauses that the store holds: with `FROM` alone it has none, and `GRAPH` matches nothing (SPARQL 1.1, 13.2.1). The default graph of the store is no named graph, so `GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph>` matches nothing either; outside `GRAPH`, a query reads it as its default graph.

### Union default graph

*Since v0.9.18-alpha.25.*

With the option `unionDefaultGraph`, a query that names no dataset (no `FROM` or `FROM NAMED`, no graphs passed to `execute`) reads all graphs of the store. Data can be loaded into named graphs and still be queried without `GRAPH`:

```javascript
rdfstore.create({unionDefaultGraph: true}, function(err, store) {
  store.load("text/turtle", curated, "http://example.org/curated", function() {
    store.load("text/turtle", generated, "http://example.org/generated", function() {
      // sees the triples of both graphs and of the default graph
      store.execute("SELECT * { ?s ?p ?o }", function(err, results) { /* ... */ });
    });
  });
});
```

- The default graph of such a query is the merge of the default graph and all named graphs; a triple in several graphs comes back once. Blank nodes are shared between the graphs of a store, so the same blank node in two graphs is one node.
- `GRAPH ?g` ranges over all named graphs, without `FROM NAMED`. It does not bind the default graph.
- A query that names a dataset reads exactly that dataset, as without the option.
- The option changes queries only. Updates (`INSERT DATA`, `DELETE WHERE`, `INSERT`/`DELETE … WHERE`, `CLEAR DEFAULT`), `store.insert`, `store.delete`, `store.load`, `store.graph()` and `store.node()` without a graph use the store's own default graph, as before. So `SELECT * { ?s ?p ?o }` finds the triples of the named graphs, but `DELETE WHERE { ?s ?p ?o }` does not delete them: use `GRAPH <g>` or `DROP GRAPH <g>`.

### Error handling

*Since v0.9.18-alpha.25.*

Every callback is called exactly once, as `callback(err, result)`. If the operation fails, `err` is an `Error` and `result` is not set. This covers SPARQL syntax errors, unsupported SPARQL features (`err.name === 'NonSupportedSparqlFeatureError'`), and data that cannot be loaded or parsed. None of these are thrown, so a failing query inside another callback cannot crash the process.

```javascript
store.execute("SELECT * WHERE { ?s ", function(err, results) {
  if(err) {
    console.error(err.message); // SPARQL syntax error
    return;
  }
  // process results
});
```

A SPARQL syntax error has `err.name === 'SyntaxError'` (it is the parser's own error class, so test the name, not `instanceof SyntaxError`).

Two cases still throw synchronously: calling a method with the wrong arguments (a programming error), and an exception thrown by your own callback, which the store does not catch and never reports back to you as `err`.

*Since v0.9.18-alpha.27.*

A syntax error gives the position of the mistake in the query text as `err.location.start` (`line` and `column` count from 1, `offset` from 0), and `err.message` lists what was expected there. A broken token (an unclosed string or IRI) is reported at its start.

### Promise API

*Since v0.9.18-alpha.25.*

`rdfstore.promises.create()` and `store.promises` offer the asynchronous methods with promises instead of callbacks. Each method takes the same arguments as its callback version, minus the callback. It resolves with the callback's result and rejects with its error.

```javascript
const store = await rdfstore.promises.create();

const count = await store.promises.load('text/turtle', turtleString);
const results = await store.promises.execute('SELECT * { ?s ?p ?o }');

try {
  await store.promises.execute('SELECT * WHERE { ?s ');
} catch(err) {
  console.error(err.message); // SPARQL syntax error
}

await store.promises.close();
```

The promise methods are `execute`, `executeWithEnvironment`, `load`, `insert`, `delete`, `clear`, `graph`, `node`, `registeredGraphs` and `close`. Calling a promise method with the wrong arguments rejects instead of throwing.

The promise API lives in its own namespace, so the callback API keeps working unchanged. The callback methods also keep their optional callbacks: `store.execute(query)` without a callback still ignores the result instead of returning a promise. The events API has no promise version, because its listeners fire more than once.

### Construct queries RDF Interfaces API

```javascript
var query = "CONSTRUCT { <http://example.org/people/Alice> ?p ?o } \
			 WHERE { <http://example.org/people/Alice> ?p ?o  }";

store.execute(query, function(err, graph){
  if(graph.some(store.rdf.filters.p(store.rdf.resolve('foaf:name')))) {
	nameTriples = graph.match(null,
							  store.rdf.createNamedNode(rdf.resolve('foaf:name')),
							  null);

	nameTriples.forEach(function(triple) {
	  console.log(triple.object.valueOf());
	});
  }
});
```

### Loading remote graphs

rdfstore-js will try to retrieve remote RDF resources across the network when a 'LOAD' SPARQL query is executed.
The node.js build of the library will use regular TCP sockets and perform proper content negotiation. It will also follow a limited number of redirections.
```javascript
store.execute('LOAD <http://dbpedialite.org/titles/Lisp_%28programming_language%29>\
			   INTO GRAPH <http://example.org/lisp>', function(err){
  if(!err) {
	var query = 'PREFIX foaf:<http://xmlns.com/foaf/0.1/> SELECT ?o \
				 FROM NAMED <http://example.org/lisp> { GRAPH <http://example.org/lisp> { ?s foaf:page ?o} }';
	store.execute(query, function(err, results) {
	  // process results
	});
  }
})
```

*Since v0.9.18-alpha.25.*

The browser bundles have no HTTP client of their own: give the store a network transport, as shown in [Module formats](#module-formats).

`LOAD <uri>` adds the triples to the default graph, `LOAD <uri> INTO GRAPH <g>` to the graph `<g>`.

*Since v0.9.18-alpha.28.*

The triples of a named graph in a TriG, N-Quads or JSON-LD document go into the graph of that name, also with `INTO GRAPH`.

The `Accept` header of a request lists the media types of the parsers registered at that moment: the built-in ones, then those of `registerParser` in the order of registration. The response is read by the parser registered for its media type, else for a known alias of it (`application/x-turtle`, `text/rdf+n3`, `text/x-nquads`), else by the first parser registered as `type/*` or as a name without a slash that is the subtype or its suffix after `+` (`json` for `application/ld+json`). Any other media type fails the load with `Unknown media type`. Relative IRIs in the document resolve against its URL, after a redirect against the URL of the target, or against the `baseURI` option of `store.load('remote', uri, { baseURI }, callback)`. A transport set with `store.setNetworkTransport` can give the URL it loaded as `uri` in its result (`{ headers, data, uri }`); without it, relative IRIs resolve against the requested URL.

The built-in transport follows at most three redirects and refuses one from HTTPS to HTTP. It follows redirects to any other host, also to addresses in a local network: a server that runs `LOAD` with URLs from its users should remove the transport with `store.setNetworkTransport(null)`, or set one that checks every URL it requests, redirect targets included.

*Since v0.9.18-alpha.29.*

`LOAD SILENT <uri>` succeeds also when the document can't be loaded or stored, so the operations after it in the same request run.

### High level interface

The following interface is a convenience API to work with Javascript code instead of using SPARQL query strings. It is built on top of the RDF Interfaces W3C API.

```javascript
/* retrieving a whole graph as JS Interafce API graph object */

store.graph(graphUri, function(err, graph){
  // process graph
});


/* Exporting a graph to N3 (this function is not part of W3C's API)*/
store.graph(graphUri, function(err, graph){
  var serialized = graph.toNT();
});


/* retrieving a single node in the graph as a JS Interface API graph object */

store.node(subjectUri, function(err, node) {
  //process node
});

store.node(subjectUri, graphUri, function(err, node) {
  //process node
});



/* inserting a JS Interface API graph object into the store */

// inserted in the default graph
store.insert(graph, function(err) {}) ;

// inserted in graphUri
store.insert(graph, graphUri, function(err) {}) ;



/* deleting a JS Interface API graph object into the store */

// deleted from the default graph
store.delete(graph, function(err){});

// deleted from graphUri
store.delete(graph, graphUri, function(err){});



/* clearing a graph */

// clears the default graph
store.clear(function(err){});

// clears a named graph
store.clear(graphUri, function(err){});



/* Parsing and loading a graph */

// loading local data
store.load("text/turtle", turtleString, function(err, results) {});

// loading remote data
store.load('remote', remoteGraphUri, function(err, results) {});



/* Registering a parser for a new media type */

// The parser object implements parse(data, graph, options, callback)
// and calls back with the parsed quads.

store.registerParser("application/rdf+xml", rdXmlParser);
```

*Since v0.9.18-alpha.28.*

`store.insert` calls back with an error and inserts nothing if a term is invalid: an IRI with one of the characters `<>"{}|^\` or a backtick, a malformed language tag, or a predicate that is no IRI. An `INSERT DATA` request is checked the same way, for example a prefixed name that takes such a character from a namespace registered with `registerDefaultNamespace`; none of the request's operations runs. `DELETE DATA`, `CLEAR`, `DROP` and `LOAD` don't check their terms, so `store.delete` can remove an invalid IRI that a loaded document brought in. `toNT()` writes the characters that N-Triples doesn't allow in an IRI as `\uXXXX` and throws an error for a malformed language tag.

A simple literal and its `xsd:string` form are one term, as in RDF 1.1: `"x"` and `"x"^^xsd:string` are stored once, and DISTINCT, joins, aggregates, `sameTerm` and `equals` of the RDF Interfaces take them as one. Results never carry `xsd:string`: SELECT results, observed queries, CONSTRUCT graphs and the arguments of custom functions give such a literal as a simple literal, also a value computed in the query (`BIND("x"^^xsd:string AS ?v)`, `xsd:string(…)`). Inside the query a cast keeps the datatype, and `DATATYPE` gives `xsd:string` for both forms; to tell a string from other literals, test `DATATYPE(?v) = xsd:string` in the query, or `type == null` and `lang == null` on a result literal. This holds for every loader: a string loaded from JSON-LD is found by `"x"` like one loaded from Turtle.

A parser registered with `registerParser` calls back with quads whose `subject`, `predicate`, `object` and `graph` are term objects, as SELECT results give them (`{ token: "uri", value }`, `{ token: "literal", value, type, lang }` with `type` and `lang` only when set, `{ token: "blank", value }`), or in the string forms `{ uri: "…" }`, `{ literal: '"v"' }`, `{ literal: '"v"@lang' }`, `{ literal: '"v"^^<datatype>' }` and `{ blank: "_:label" }`. In the string form of a literal, the language tag and the datatype can't hold a `"`; term objects have no such limit.

The parser's `parse(data, graph, options, callback)` gets the graph of the load as an IRI term and the options of `load`, among them `baseURI` (for a remote document or a `file://` URL its URL, unless the caller gives one). It calls back with `callback(err)` or `callback(null, quads)`; a return value is ignored. The graph of each quad must be an IRI. A load calls back with an error and stores nothing when the parser calls back without a list of quads, or with a quad that lacks a term or whose graph is no IRI.

`store.load` reads Turtle (`text/turtle`), TriG (`application/trig`), N-Quads (`application/n-quads`), N-Triples (`application/n-triples`), N3 (`text/n3`) and JSON-LD (`application/ld+json`, `application/json`), each strictly in its format: TriG or N-Quads loaded as `text/turtle` fail with a syntax error. The triples of a named graph in TriG, N-Quads or JSON-LD go into the graph of that name, the others into the graph of the load. A load fails with an error and stores nothing for a document with a graph named by a blank node, an RDF 1.2 triple term, a literal with a base direction (`"x"@en--ltr`), or a variable or formula of N3. The `baseURI` option resolves relative IRIs in JSON-LD as in the other formats; a `file://` URL is the base of its document unless `baseURI` is given. `store.load(mediaType, data, null, callback)` loads into the default graph.

### RDF Interface API

The store object includes a 'rdf' object implementing a RDF environment as described in the [RDF Interfaces 1.0](http://www.w3.org/TR/rdf-interfaces/) W3C's working draft.
This object can be used to access to the full RDF Interfaces 1.0 API.

```javascript
var graph = store.rdf.createGraph();
graph.addAction(rdf.createAction(store.rdf.filters.p(store.rdf.resolve("foaf:name")),
								 function(triple){ var name = triple.object.valueOf();
												   var name = name.slice(0,1).toUpperCase()
												   + name.slice(1, name.length);
												   triple.object = store.rdf.createNamedNode(name);
												   return triple;}));

store.rdf.setPrefix("ex", "http://example.org/people/");
graph.add(store.rdf.createTriple( store.rdf.createNamedNode(store.rdf.resolve("ex:Alice")),
								  store.rdf.createNamedNode(store.rdf.resolve("foaf:name")),
								  store.rdf.createLiteral("alice") ));

var triples = graph.match(null, store.rdf.createNamedNode(store.rdf.resolve("foaf:name")), null).toArray();

console.log("worked? "+(triples[0].object.valueOf() === 'Alice'));
```

### Default Prefixes

Default RDF name-spaces can be specified using the *registerDefaultNamespace*. These names will be included automatically in all queries. If the same name-space is specified by the client in the query string the new prefix will shadow the default one.
A collection of common name-spaces like rdf, rdfs, foaf, etc. can be automatically registered using the *registerDefaultProfileNamespace* function.

```javascript
new Store({name:'test', overwrite:true}, function(err,store){
	store.execute('INSERT DATA {  <http://example/person1> <http://xmlns.com/foaf/0.1/name> "Celia" }', function(err){

	   store.registerDefaultProfileNamespaces();

	   store.execute('SELECT * { ?s foaf:name ?name }', function(err,results) {
		   test.ok(results.length === 1);
		   test.ok(results[0].name.value === "Celia");
	   });
	});
});
```

*Since v0.9.18-alpha.28.*

A query or update that uses a prefix neither declared in it nor registered as a default passes a `SyntaxError` to the callback, with the prefix in `err.message` and without `err.location`. None of its operations runs. `registerDefaultNamespace('', ns)` registers the empty prefix, as in `:a`.

### JSON-LD Support

rdfstore-js reads JSON-LD with [jsonld.js](https://github.com/digitalbazaar/jsonld.js), the other formats with [N3.js](https://github.com/rdfjs/N3.js).

```javascript
		jsonld = {
		  "@context":
		  {
			 "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
			 "xsd": "http://www.w3.org/2001/XMLSchema#",
			 "name": "http://xmlns.com/foaf/0.1/name",
			 "age": {"@id": "http://xmlns.com/foaf/0.1/age", "@type": "xsd:integer" },
			 "homepage": {"@id": "http://xmlns.com/foaf/0.1/homepage", "@type": "xsd:anyURI" },
			 "ex": "http://example.org/people/"
		  },
		  "@id": "ex:john_smith",
		  "name": "John Smith",
		  "age": "41",
		  "homepage": "http://example.org/home/"
		};

store.setPrefix("ex", "http://example.org/people/");

store.load("application/ld+json", jsonld, "ex:test", function(err,results) {
  store.node("ex:john_smith", "ex:test", function(err, graph) {
	// process graph here
  });
});
```

### Events API

rdfstore-js implements an experimental events API that allows clients to observe changes in the RDF graph and receive notifications when parts of this graph changes.
The two main event functions are *subscribe* that makes possible to set up a callback function that will be invoked each time triples matching a certain pattern passed as an argument are added or removed, and the function *startObservingNode* that will be invoked with the modified version of the node each time triples are added or removed from the node.

```javascript
var cb = function(event, triples){
  // it will receive a notifications where a triple matching
  // the pattern s:http://example/boogk, p:*, o:*, g:*
  // is inserted or removed.
  if(event === 'added') {
	console.log(triples.length+" triples have been added");
  } else if(event === 'deleted') {
	console.log(triples.length+" triples have been deleted");
  }
}

store.subscribe("http://example/book",null,null,null,cb);


// .. do something;

// stop receiving notifications
store.unsubscribe(cb);
```

The main difference between both methods is that *subscribe* receives the triples that have changed meanwhile *startObservingNode* receives alway the whole node with its updated triples. *startObservingNode* receives the node as a RDF Interface graph object.

```javascript
var cb = function(node){
  // it will receive the updated version of the node each
  // time it is modified.
  // If the node does not exist, the graph received will
  // not contain triples.
  console.log("The node has now "+node.toArray().length+" nodes");
}

// if only tow arguments are passed, the default graph will be used.
// A graph uri can be passed as an optional second argument.
store.startObservingNode("http://example/book",cb);


// .. do something;

// stop receiving notifications
store.stopObservingNode(cb);
```

In the same way, there are *startObservingQuery* and *stopObservingQuery* functions that makes possible to set up callbacks for whole SPARQL queries.
The store will try to be smart and not perform unnecessary evaluations of these query after quad insertion/deletions. Nevertheless too broad queries must be used carefully with the events API.

*Since v0.9.18-alpha.25.*

The optional third argument of *startObservingQuery* is called once the initial query has run, after the listener has received its result. It gets `null`, or the error if the query failed (the listener is then not called).

*Since v0.9.18-alpha.27.*

A query with a syntax error or an unsupported feature, and an update, are also passed to that third argument, and nothing is observed. Without a third argument, `startObservingQuery` throws them.

*Since v0.9.18-alpha.28.*

ASK queries can be observed too: the listener gets `true` or `false`.

*Since v0.9.18-alpha.29.*

A query whose initial run fails is not observed either: its error goes to the third argument, or is thrown asynchronously without one. An error of a later run, after an update, is thrown asynchronously.

*startObservingNode* takes an optional ready callback as its last argument, called once the listener has received the node, with `null` or the error. A blank node can't be observed as a node: it is passed to the ready callback as a `TypeError`, or thrown asynchronously without one. The ready callback of *subscribe* gets `null`.

A blank node in an observed query (`_:x`, `[ … ]`, a collection) matches like a variable, as it does in the query; so does a blank node label as the subject of *subscribe*.

An observed query runs again when a change matches one of its triple patterns, those inside EXISTS and NOT EXISTS included. A pattern outside GRAPH matches changes in the graphs of the query's FROM clauses; without FROM, in the default graph of the store (with `unionDefaultGraph`, in every graph). An error in the pattern of an EXISTS, such as a BIND to a variable already in scope, goes to the third argument when the query is registered, as a syntax error does, also when the query has no solutions yet.

An exception thrown by an event listener of *subscribe*, *startObservingNode* or *startObservingQuery* is thrown asynchronously, after the other listeners got their events, so it neither reaches nor stops the update that triggered it. In Node, it ends the process. A listener that can fail should catch its own errors:

```javascript
store.subscribe(null, null, null, null, function(event, triples) {
  try {
    send(triples);
  } catch (e) {
    console.error(e);
  }
});
```

### Custom Filter Functions

Custom filter function can be registered into the store using the *registerCustomFunction* function. This function receives two argument, the name of the custom function and the associated implementation. This functions will be available in a SPARQL query using the prefix *custom*.
You can also use a full URI to identify the function that is going to be registered.
The function implementation will receive two arguments, an object linking to the store query filters engine and a list with the actual arguments. Arguments will consist of literal or URIs objects. Results from the function must also be literal or URI objects.

The query filters engine can be used to access auxiliary function to transform literals into JavaScript types using the *effectiveTypeValue* function, boolean values using the *effectiveBooleanValue*, to build boolean literal objects (*ebvTrue*, *ebvFalse*) or return an error with the *ebvError*. The source code of the *QueryFilters* object, in `src/query_filters/query_filters.js` and the `query_filters_*.js` modules next to it, documents the additional helper functions.

The following test shows a simple examples of how custom functions can be invoked:

```javascript
new Store({name:'test', overwrite:true}, function(err,store) {
	store.load(
		'text/n3',
		'@prefix test: <http://test.com/> .\
		 test:A test:prop 5.\
		 test:B test:prop 4.\
		 test:C test:prop 1.\
		 test:D test:prop 3.',
		function(err) {

			var invoked = false;
            // instead of 'my_addition_check' a full URI can be used 'http://test.com/my_fns/my_addition_check'
			store.registerCustomFunction('my_addition_check', function(engine,args) {
		// equivalent to var v1 = parseInt(args[0].value), v2 = parseInt(args[1].value);

		var v1 = engine.effectiveTypeValue(args[0]);
		var v2 = engine.effectiveTypeValue(args[1]);

		// equivalent to return {token: 'literal', type:"http://www.w3.org/2001/XMLSchema#boolean", value:(v1+v2<5)};

		return engine.ebvBoolean(v1+v2<5);
	});

	   store.execute(
				'PREFIX test: <http://test.com/> \
				 SELECT * { ?x test:prop ?v1 .\
							?y test:prop ?v2 .\
							filter(custom:my_addition_check(?v1,?v2)) }',
				function(err) {
				   test.ok(results.length === 3);
		   for(var i=0; i<results.length; i++) {
			test.ok(parseInt(results[i].v1.value) + parseInt(results[i].v2.value) < 5 );
		}
		test.done()
		}
	);
  });
});
```

*Since v0.9.18-alpha.27.*

A query calling a `custom:` function that is not registered fails with `NonSupportedSparqlFeatureError` before it runs. Custom functions and SPARQL built-ins never stand in for each other, even with the same name: a function registered as `coalesce` runs only for `custom:coalesce(…)`, never for `COALESCE(…)`, and `custom:coalesce(…)` never runs the built-in `COALESCE(…)`.

*Since v0.9.18-alpha.28.*

A custom function gets its arguments in the form of SELECT results: an `xsd:string` literal comes as a simple literal, without `type`, whether it is stored or computed in the query.

### Persistence

The store can be persisted in the browser using IndexedDB as the backend. In order to make the store persistent,
the 'persistent' flag must be set to true in the store creation options.
Additionally, a 'name' option can also be passed for the store. Different persistent instances of the store can be
opened using different names.

Persistence requires a native IndexedDB implementation (browser window or web worker). In Node.js, use the default in-memory store. (The SQLite-based IndexedDB emulation for Node.js was removed in v0.9.18-alpha.23.)

*Since v0.9.18-alpha.28.*

The persistent store keeps literals in a new form. A store written by an earlier version can't be read: open it with `overwrite: true` and load its data again.

### Controlling the frequency of function yielding

Performance of the store can be improved by reducing the frequency the 'nexTick' mechanism is used to cancel the the calls stack.
You can reduce this frequency by invoking the `yieldFrequency` function on the Store object and passing a bigger number:

``` javascript
var rdfstore = require('rdfstore')
rdfstore.Store.yieldFrequency(200); // will only yield after 200 invocations of nextTick

```
If the number is too big a number can produce stack overflow errors during execution. If you find this problem, reduce the value provided for `yieldFrequency`.

## Dependencies

The library include dependencies to two semantic-web libraries for
parsing:

- [N3.js library](https://github.com/RubenVerborgh/N3.js/), developed
  by Ruben Verborgh and released under the MIT license.

- [jsonld](https://github.com/digitalbazaar/jsonld.js), developed by Digital Bazaar and released under the New BSD license.

~~##Frontend~~

~~A stand-along frontend for the store built using electron has been added in version 0.9.7. You can build the frontend running the command:~~

```bash
$ gulp frontend
```

~~The file will be added under the releases directory.~~ (Removed in v0.9.18-alpha.1 due to dependency maintenance issues.)

## Contributing

This fork focuses on keeping the existing functionality working with current dependencies. For now, pull requests are limited to the maintainers. Please open an [issue](https://github.com/webern-unibas-ch/rdfstore-js/issues) to report a bug or suggest a change.

## Authors

- Antonio Garrote (original author), email: antoniogarrote@gmail.com, twitter: @antoniogarrote
- Stefan Münnich ([@musicEnfanthen](https://github.com/musicEnfanthen)), maintainer of this fork since 2022


## License

Licensed under the [MIT License](http://opensource.org/licenses/MIT), copyright Antonio Garrote 2011-2015, fork modifications copyright musicEnfanthen 2022-2026
