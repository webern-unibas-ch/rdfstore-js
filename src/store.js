"use strict";

const { QueryEngine } = require("./query_engine/query_engine");
const RDFModel = require("./rdf/rdf_model");
const { Lexicon: InMemoryLexicon } = require("./storage/lexicon");
const { PersistentLexicon } = require("./storage/persistent_lexicon");
const { PersistentQuadBackend: PersistentBackend } = require("./storage/persistent_quad_backend");
const { QuadBackend: InMemoryQuadBackend } = require("./storage/quad_backend");
const { createStorePromises } = require("./store_promises");
const Terms = require("./terms");
const Utils = require("./utils");

// The callback of a call without one
const noop = () => {};

// The error of quads with a node that _nodeToTerm can't convert, null if there is none
const unknownNodeError = function (quads) {
    return quads.some((quad) => quad.subject == null || quad.predicate == null || quad.object == null)
        ? new Error("A term must be a NamedNode, a Literal or a BlankNode")
        : null;
};

// The IRI of a CURIE, an IRI unchanged
const resolved = function (store, iri) {
    return store.rdf.resolve(iri) ?? iri;
};

// The term of the engine for an optional graph (a NamedNode), null for the default graph
const graphTermOf = function (store, graph) {
    return graph == null ? null : store._nodeToTerm(graph);
};

// The triples of an RDF Interfaces graph as quads of the engine in a graph, given as its term, which they share
const quadsOf = function (store, triples, graphTerm) {
    const quads = [];
    triples.forEach((triple) => {
        quads.push({
            subject: store._nodeToTerm(triple.subject),
            predicate: store._nodeToTerm(triple.predicate),
            object: store._nodeToTerm(triple.object),
            graph: graphTerm,
        });
    });
    return quads;
};

/**
 * Creates a new store.<br/>
 * <br/>
 * It takes an optional map of configuration options and a callback
 * function; without the callback it throws a TypeError.<br/>
 *
 * @constructor
 * @param {Object} [params]
 * <ul>
 *  <li> persistent:  should the store use persistence? </li>
 *  <li> treeOrder: in versions of the store backed by the native indexing system, the order of the BTree indices</li>
 *  <li> name: when using persistence, the name for this store. In the MongoDB backed version, name of the DB used by the store. By default <code>'rdfstore_js'</code> is used</li>
 *  <li> overwrite: clears the persistent storage </li>
 *  <li> maxCacheSize: if using persistence, maximum size of the index cache </li>
 *  <li> unionDefaultGraph: if true, a query that names no dataset reads the merge of all graphs as its default graph,
 *       and GRAPH ?g ranges over all named graphs. Updates are not affected.</li>
 * </ul>
 * @param {Function} callback Callback that will be invoked when the store has been created
 */
const Store = function (arg1, arg2) {
    // a single argument is the callback; params is a copy, as the store adds treeOrder, backend and lexicon to it
    const [params, callback] = arguments.length == 1 ? [{}, arg1] : [{ ...arg1 }, arg2];
    // without a callback the caller couldn't tell when the store is ready; checked before any step is deferred
    if (typeof callback !== "function") {
        throw new TypeError("Optional parameters and a callback must be provided");
    }

    if (params["treeOrder"] == null) {
        params["treeOrder"] = 15;
    }

    let Lexicon = InMemoryLexicon;
    let QuadBackend = InMemoryQuadBackend;
    if (params["persistent"] === true) {
        Lexicon = PersistentLexicon;
        QuadBackend = PersistentBackend;
    }
    // subscribe listener -> its adapters (one per subscribe call), keyed by function identity
    // (an object would key by source text)
    this.functionMap = new Map();

    this.customFns = {};
    new Lexicon((lexicon) => {
        const createQuadBackend = () => {
            new QuadBackend(params, (backend) => {
                const createEngine = () => {
                    params.backend = backend;
                    params.lexicon = lexicon;
                    this.engine = new QueryEngine(params);

                    callback(null, this);
                };
                if (params["overwrite"]) {
                    backend.clear(createEngine);
                } else {
                    createEngine();
                }
            });
        };
        if (params["overwrite"] === true) {
            // delete lexicon values
            lexicon.clear(createQuadBackend);
        } else {
            createQuadBackend();
        }
    }, params["name"]);
};

/**
 * An instance of RDF JS Interface <code>RDFEnvironment</code>
 * associated to this graph instance.
 */
Store.prototype.rdf = RDFModel.rdf;

/**
 * Promise versions of the asynchronous methods, see src/store_promises.js.
 * Built on first access, so stores that only use callbacks don't pay for it.
 */
Object.defineProperty(Store.prototype, "promises", {
    get: function () {
        const promises = createStorePromises(this);
        Object.defineProperty(this, "promises", { value: promises });
        return promises;
    },
});
Store.prototype.rdf.api = RDFModel;

/**
 * Registers a new function with an associated name that can
 * be invoked as 'custom:fn_name(arg1,arg2,...,argn)' inside
 * a SPARQL query.
 * <br/>
 * The registered function will receive two arguments, an
 * instance of the store's query filters engine and a list
 * with the arguments received by the function in the SPARQL query.
 * <br/>
 * The function must return a single token value that can
 * consist in a literal value or an URI.
 * <br/>
 * The following is an example literal value:
 * {token: 'literal', type:"http://www.w3.org/2001/XMLSchema#integer", value:'3'}
 * This is an example URI value:
 * {token: 'uri', value:'http://test.com/my_uri'}
 * <br/>
 * The query filters engine can be used to perform common operations
 * on the input values.
 * An error can be returne dusing the 'ebvError' function of the engine.
 * True and false values can be built directly using the 'ebvTrue' and
 * 'ebvFalse' functions.
 *
 * A complete reference of the available functions can be found in the
 * documentation or source code of the QueryFilters module.
 *
 * @arguments:
 * @param {String} [name]: name of the custom function, it will be accesible as custom:name in the query
 * @param {Function} [function]: lambda function with the code for the query custom function.
 */
Store.prototype.registerCustomFunction = function (name, fn) {
    this.customFns[name] = fn;
    this.engine.setCustomFunctions(this.customFns);
};

/**
 * Executes a query in the store.<br/>
 * <br/>
 * There are two possible ways of invoking this function,
 * providing a pair of arrays of namespaces that will be
 * used to compute the union of the default and named
 * dataset, or without them.
 * <br/>
 * <br/>
 * Both invocations receive as an optional last parameter
 * a callback function that will receive the return status
 * of the query and the results.
 * <br/>
 * <br/>
 * Results can have different formats:
 * <ul>
 *  <li> SELECT queries: array of binding maps </li>
 *  <li> CONSTRUCT queries: RDF JS Interface Graph object </li>
 *  <li> ASK queries: JS boolean value </li>
 *  <li> LOAD/INSERT... queries: Number of triples modified/inserted </li>
 * </ul>
 *
 * @arguments:
 * @param {String} query
 * @param {String} [defaultURIs] default namespaces
 * @param {String} [namespacesURIs] named namespaces
 * @param {Function} [callback]
 */
Store.prototype.execute = function () {
    if (arguments.length === 3 || arguments.length === 4) {
        this.executeWithEnvironment(...arguments);
    } else if (arguments.length === 1 || arguments.length === 2) {
        this.engine.execute(arguments[0], arguments[1] || noop);
    } else {
        throw new TypeError("A query, optional default and named graphs and an optional callback must be provided");
    }
};

/**
 * A variation of the execute function that expects
 * arguments containing values for the default and named
 * graphs that will be used in the query.
 *
 *
 * @arguments:
 * @param {String} query
 * @param {String[]} defaultGraphs the IRIs of the default graphs
 * @param {String[]} namedGraphs the IRIs of the named graphs
 * @param {Function} [callback] gets a TypeError if a graph argument isn't an array
 */
Store.prototype.executeWithEnvironment = function () {
    let queryString, defaultGraphs, namedGraphs, callback;

    if (arguments.length === 3) {
        queryString = arguments[0];
        callback = noop;
        defaultGraphs = arguments[1];
        namedGraphs = arguments[2];
    } else if (arguments.length === 4) {
        queryString = arguments[0];
        callback = arguments[3] || noop;
        defaultGraphs = arguments[1];
        namedGraphs = arguments[2];
    } else {
        throw new TypeError("A query, the default and named graphs and an optional callback must be provided");
    }

    // e.g. queries.map(execute) passes an index and the array: call back with an error instead of
    // querying the wrong graphs (a string would give one graph per character)
    if (!Array.isArray(defaultGraphs) || !Array.isArray(namedGraphs)) {
        callback(new TypeError("defaultGraphs and namedGraphs must be arrays of graph URIs"));
        return;
    }

    defaultGraphs = defaultGraphs.map((graph) => Terms.iri(graph));
    namedGraphs = namedGraphs.map((graph) => Terms.iri(graph));

    this.engine.execute(queryString, callback, defaultGraphs, namedGraphs);
};

/**
 * Retrieves all the quads belonging to a certain graph
 * in the store as a RDF JS Interface Graph object.<br/>
 * <br/>
 * The function accepts as mandatory parameter a callback
 * function that will receive the a success notification and the returned graph.<br/>
 * <br/>
 * Optionally, the URI of the graph can also be passed as
 * the first argument. If no graph is specified, the
 * default graph will be returned.<br/>
 *
 * @arguments
 * @param {String} [graphURI] If this parameter is missing, the default graph will be returned
 * @param {Functon} callback
 */
Store.prototype.graph = function () {
    let graphUri = null;
    let callback = null;
    if (arguments.length === 1) {
        callback = arguments[0] || noop;
        graphUri = this.engine.lexicon.defaultGraphUri;
    } else if (arguments.length === 2) {
        callback = arguments[1] || noop;
        graphUri = arguments[0];
    } else {
        throw new TypeError("An optional graph and a callback must be provided");
    }

    this.engine.tripleGraph(null, resolved(this, graphUri), callback);
};

/**
 * Retrieves all the quads belonging to a certain node
 * in the store as a RDF JS Interface Graph object containing
 * the collection of triples whose subject is the provided
 * node URI.<br/>
 * <br/>
 * The function accepts as mandatory parameters the node URI and
 * a callback unction that will receive a success notification and the returned node.<br/>
 * <br/>
 * Optionally, the URI of the graph where the node is contained
 * can also be passed as the first argument. <br/>
 * <br/>
 * If no graph is specified, the node will be looked into the
 * default graph.<br/>
 *
 * @arguments
 * @param {String} nodeURI URI of the node to look for
 * @param {String} [graphURI] If this parameter is missing, the node will be looked into the default graph
 * @param {Function} callback
 */
Store.prototype.node = function () {
    let graphUri = null;
    let callback = null;
    let nodeUri = null;
    if (arguments.length === 2) {
        nodeUri = arguments[0];
        callback = arguments[1] || noop;
        graphUri = this.engine.lexicon.defaultGraphUri;
    } else if (arguments.length === 3) {
        nodeUri = arguments[0];
        graphUri = arguments[1];
        callback = arguments[2] || noop;
    } else {
        throw new TypeError("A node, an optional graph and a callback must be provided");
    }

    this.engine.tripleGraph(resolved(this, nodeUri), resolved(this, graphUri), callback);
};

/**
 * Associates an event listener function to a node URI. Every time the collection
 * of triples whose subject is the specified node URI changes, because an
 * insertion or deletion, the provided callback function will be invoked
 * receiving as a parameter a RDF JS Interface Graph object with the new
 * collection of triples.<br/>
 * <br/>
 * The function accepts the URI of the node to observe, optionally the URI of the
 * graph to observe it in (the default graph without it), the function that will
 * receive the event notifications and an optional ready callback.<br/>
 *<br/>
 * LOAD queries, batch loading data into the store, do not
 * trigger events by default. If you wish to be notified
 * by changes triggered by this kind of queries, invoke
 * the *setBatchLoadEvents* function with a true argument.<br/>
 *<br/>
 * The event listener function can be removed using the stopObservingNode function.
 * An exception of the event listener is thrown asynchronously, after the other listeners got their events.
 *
 * @arguments
 * @param {String} nodeURI URI of the node to observe; a blank node can't be observed
 * @param {String} [graphURI] URI of the graph to observe the node in
 * @param {Function} eventListener Function that will be notified with the events
 * @param {Function} [callback] optional function that will be invoked once the event listener is set up (after the listener received the node), with the error or null. A blank node, or a node whose triples can't be read, is passed to it as an error and nothing is observed; without it, that error is thrown asynchronously.
 */
Store.prototype.startObservingNode = function (uri, ...args) {
    // (uri, listener[, callback]) or (uri, graphUri, listener[, callback])
    if (typeof args[0] === "function") {
        this.engine.callbacksBackend.observeNode(uri, args[0], args[1]);
    } else {
        this.engine.callbacksBackend.observeNode(uri, args[0], args[1], args[2]);
    }
};

/**
 * Removes a callback function associated to a node, from every node it was registered for.<br/>
 * The event listener function object must be passed as an argument.<br/>
 *
 * @arguments
 * @param {Function} eventListener The event listener function to remove, the same passed as an argument to startObservingNode
 */
Store.prototype.stopObservingNode = function (callback) {
    this.engine.callbacksBackend.stopObservingNode(callback);
};

/**
 * Associates an event listener function to a SPARQL SELECT or
 * CONSTRUCT query.<br/>
 * Every time an update (insert, delete...) query modified the
 * triples in the store in a way that modifies the output of the
 * query, the event listener will be invoked with an updated
 * result.<br/>
 *<br/>
 * LOAD queries, batch loading data into the store, do not
 * trigger events by default. If you wish to be notified
 * by changes triggered by this kind of queries, invoke
 * the <code>setBatchLoadEvents</code> function with a true argument.<br/>
 *<br/>
 * The event listener function can be removed invoking the
 * <code>stopObservingQuery</code> function.
 *
 * @arguments
 * @param {String} query SELECT, CONSTRUCT or ASK SPARQL query
 * @param {Function} eventListener the function that will receive the notifications, with the query's result as <code>execute</code> gives it
 * @param {Function} [callback] optional function that will be invoked once the event listener is set up and the initial query has run (after the listener received its result), with the query's error or null. A query that does not parse, is not supported or is an update is passed to it at once and nothing is observed; without it, that error is thrown. A query whose initial run fails is not observed either; its error is passed to it, or thrown asynchronously without it.<br/>
 * An exception of the event listener is thrown asynchronously, after the other listeners got their events.
 */
Store.prototype.startObservingQuery = function () {
    const query = arguments[0];
    const callback = arguments[1];
    const endCallback = arguments[2];
    this.engine.callbacksBackend.observeQuery(query, callback, endCallback);
};

/**
 * Stops observing a SPARQL query: removes every callback registered for it.<br/>
 *
 * @arguments
 * @param {String} query The query string, the same passed as an argument to startObservingQuery
 */
Store.prototype.stopObservingQuery = function (query) {
    this.engine.callbacksBackend.stopObservingQuery(query);
};

/**
 * Associates an event listener to a pattern expressed as the
 * subject, predicate, object and graph string parameters passed
 * to the function. To match any value in that position, a <code>null</code>
 * value can be passed as an argument. e.g. <code>subscribe(null, null, null, g, cb)</code>,
 * will be notified with any change in the g graph. A blank node label as the subject
 * matches any subject, as a blank node in a query pattern does.<br/>
 *<br/>
 * Results will be notified as an Array of RDF JS Interface
 * <code>Triple</code> objects.<br/>
 *<br/>
 * LOAD queries, batch loading data into the store, do not
 * trigger events by default. If you wish to be notified
 * by changes triggered by this kind of queries, invoke
 * the <code>setBatchLoadEvents</code> function with a true argument.<br/>
 * An exception of the event listener is thrown asynchronously, after the other listeners got their events.
 *
 * @arguments
 * @param {String} s subject or null for any subject
 * @param {String} p predicate or null for any predicate
 * @param {String} o object or null for any object
 * @param {String} g graph or null for any graph
 * @param {Function} event listener function that will be notified when a change occurs
 * @param {Function} [readyCallback] invoked with null once the subscription has been registered
 */
Store.prototype.subscribe = function (s, p, o, g, callback, readyCallback) {
    const adapterCb = (event, triples) => {
        const acum = [];
        const bindings = [];

        triples.forEach((triple) => {
            const subject = RDFModel.buildRDFResource(triple.subject, bindings);
            const predicate = RDFModel.buildRDFResource(triple.predicate, bindings);
            const object = RDFModel.buildRDFResource(triple.object, bindings);
            if (subject != null && predicate != null && object != null) {
                triple = new RDFModel.Triple(subject, predicate, object);
                acum.push(triple);
            }
        });
        callback(event, acum);
    };

    this.functionMap.set(callback, (this.functionMap.get(callback) || []).concat(adapterCb));
    this.engine.callbacksBackend.subscribe(
        s,
        p,
        o,
        g,
        adapterCb,
        typeof readyCallback === "function" ? readyCallback : noop,
    );
};

/**
 * Removes an event listener from every pattern it was subscribed to.
 * The function passed as an argument to <code>subscribe</code> must be
 * passed as an argument.
 *
 * @arguments
 * @param {Function} callback The event listener to be removed
 */
Store.prototype.unsubscribe = function (callback) {
    const adapters = this.functionMap.get(callback) || [];
    for (const adapter of adapters) {
        this.engine.callbacksBackend.unsubscribe(adapter);
    }
    this.functionMap.delete(callback);
};

/**
 * Register a combination of prefix and URI fragment in the default instance
 * of the RDF JS Interface API <code>RDFEnvironment</code> object associated
 * to the store and available through the <code>storeInstance.rdf</code> property.
 *
 * @arguments
 * @param {String} prefix The prefix to be associated
 * @param {String} URIFragment URI fragment the provided prefix will be resolved
 */
Store.prototype.setPrefix = function (prefix, uri) {
    this.rdf.setPrefix(prefix, uri);
};

/**
 * Defines the URI that will be used by default by the RDF JS Interface
 * API <code>RDFEnvironment</code> object associated to the store and available
 * through the <code>storeInstance.rdf</code> property.
 *
 * @arguments
 * @param {String} URIFragment The URI fragment will be used by default
 */
Store.prototype.setDefaultPrefix = function (uri) {
    this.rdf.setDefaultPrefix(uri);
};

/**
 * Inserts a RDF JS Interface API <code>Graph</code> object into the store.
 * The function receives a mandatory <code>Graph</code> object whose triples
 * will be inserted. Optionally, a URI string for a graph and a
 * callback function can be passed as arguments.<br/>
 * <br/>
 * If no graph URI is specified, triples will be inserted into the
 * default graph.<br/>
 * <br/>
 * If the callback function is specified, it will be invoked when all the
 * triples had been inserted into the store.<br/>
 * <br/>
 * If a term is invalid (an IRI with one of the characters <code>&lt;&gt;"{}|^`\</code>, a malformed language tag, a
 * predicate that is no IRI), the callback gets an error and no triple is inserted.
 *
 * @arguments
 * @param {RDFModel.Graph} triples a RDF JS Interface <code>Graph</code> object
 * @param {String} [graphURI] URI of the graph where the triples will be inserted. If it is missing, triples will be inserted in the default graph
 * @param {String} [callback] A callback function that will be invoked with a success notification and the number of triples inserted
 */
Store.prototype.insert = function () {
    let graph;
    let triples;
    let callback;
    if (arguments.length === 1) {
        triples = arguments[0];
        callback = noop;
    } else if (arguments.length === 2) {
        triples = arguments[0];
        callback = arguments[1] || noop;
    } else if (arguments.length === 3) {
        triples = arguments[0];
        graph = this.rdf.createNamedNode(arguments[1]);
        callback = arguments[2] || noop;
    } else {
        throw new TypeError("The triples to insert and an optional callback, with a graph before it must be provided");
    }

    // the engine checks the terms of the quads (QueryEngineTerms.resolveTerms); the graph name is checked here, as
    // without triples it reaches no quad
    const graphTerm = graphTermOf(this, graph);
    const graphProblem = graphTerm == null ? null : Terms.termProblem(graphTerm);
    if (graphProblem != null) return callback(new Error(graphProblem));
    const quads = quadsOf(this, triples, graphTerm);
    const nodeError = unknownNodeError(quads);
    if (nodeError != null) return callback(nodeError);

    this.engine.insertQuads(quads, callback);
};

// The term of the engine for an RDF Interfaces node (a NamedNode with a CURIE resolved), null for anything else
Store.prototype._nodeToTerm = function (node) {
    if (node.interfaceName === "NamedNode") {
        return Terms.iri(resolved(this, String(node.valueOf())));
    } else if (node.interfaceName === "BlankNode") {
        return Terms.blank(node.valueOf());
    } else if (node.interfaceName === "Literal") {
        const value = String(node.nominalValue);
        const datatype = node.datatype || node.type;
        if (node.language != null) {
            return Terms.literal(value, null, String(node.language).toLowerCase());
        } else if (datatype == null) {
            return Terms.literal(value);
        } else if (typeof datatype !== "string" && datatype.interfaceName !== "NamedNode") {
            // neither an IRI nor a NamedNode (as createLiteral takes it): no RDF Interfaces datatype
            return null;
        }
        return Terms.literal(value, String(datatype));
    }
    return null;
};

/**
 * Removes the triples in a RDF JS Interface API <code>Graph</code> object from the store.
 * The function receives a mandatory <code>Graph</code> object whose triples
 * will be removed. Optionally, a URI string for a graph and a
 * callback function can be passed as arguments.<br/>
 * <br/>
 * If no graph URI is specified, triples will be removed from the
 * default graph.<br/>
 * <br/>
 * Triples with a blank node are skipped: they stay in the store.<br/>
 * <br/>
 * If the callback function is specified, it will be invoked when all the
 * triples had been removed from the store.
 *
 * @arguments
 * @param {RDFModel.Graph} triples a RDF JS Interface <code>Graph</code> object
 * @param {String} [graphURI] URI of the graph where the triples will be removed from. If it is missing, triples will be removed from the default graph
 * @param {String} [callback] A callback function that will be invoked with a success notification
 */
Store.prototype.delete = function () {
    let graph;
    let triples;
    let callback;
    if (arguments.length === 1) {
        triples = arguments[0];
        callback = noop;
    } else if (arguments.length === 2) {
        triples = arguments[0];
        callback = arguments[1] || noop;
    } else if (arguments.length === 3) {
        triples = arguments[0];
        graph = this.rdf.createNamedNode(arguments[1]);
        callback = arguments[2] || noop;
    } else {
        throw new TypeError("The triples to delete and an optional callback, with a graph before it must be provided");
    }

    // a blank node is skipped: its label doesn't tell which store it is from
    const isDeletable = (term) => term.token !== "blank";
    const quads = quadsOf(this, triples, graphTermOf(this, graph));
    const nodeError = unknownNodeError(quads);
    if (nodeError != null) return callback(nodeError);
    const deletable = quads.filter(
        (quad) => isDeletable(quad.subject) && isDeletable(quad.predicate) && isDeletable(quad.object),
    );

    this.engine.deleteQuads(deletable, callback);
};

/**
 * Removes all the triples stored in a graph.
 *
 * The URI of the graph and a callback function can be
 * optinally passed as parameters.<br/>
 * <br/>
 * If no graph URI is specified, all triples in the
 * default graph will be removed.
 *
 * @arguments
 * @param {String} [graph] the URI of the graph the triples must be removed from
 * @param {Function} [callback] a function that will be invoked with a success notification
 */
Store.prototype.clear = function () {
    let graph;
    let callback;

    if (arguments.length === 0) {
        graph = this.rdf.createNamedNode(this.engine.lexicon.defaultGraphUri);
        callback = noop;
    } else if (arguments.length === 1) {
        graph = this.rdf.createNamedNode(this.engine.lexicon.defaultGraphUri);
        callback = arguments[0] || noop;
    } else if (arguments.length === 2) {
        graph = this.rdf.createNamedNode(arguments[0]);
        callback = arguments[1] || noop;
    } else {
        throw new TypeError("An optional callback, with a graph before it must be provided");
    }

    this.engine.clearGraph(this._nodeToTerm(graph), callback);
};

/**
 * Boolean value determining if loading RDF must produce
 * triple add events and fire callbacks.<br/>
 * Default value is false.
 *
 * @arguments
 * @param {boolean} mustFireEvents true/false value.
 */
Store.prototype.setBatchLoadEvents = function (mustFireEvents) {
    this.engine.eventsOnBatchLoad = mustFireEvents;
};

/**
 * Registers a namespace prefix that will be automatically declared
 * in all the queries.<br/>
 * <br/>
 * The prefix will also be inserte in the default <code>RDFEnvironment</code> object
 * associated to the <code>rdf</code> property of the store instance.
 *
 * @arguments
 * @param {String} ns the name space to be regsitered
 * @param {String} prefix the URI fragment associated to the name space
 */
Store.prototype.registerDefaultNamespace = function (ns, prefix) {
    this.rdf.prefixes.set(ns, prefix);
    this.engine.registerDefaultNamespace(ns, prefix);
};

/**
 * Registers the default namespaces declared in the RDF JS Interfaces
 * specification in the default Profile.
 */
Store.prototype.registerDefaultProfileNamespaces = function () {
    const defaultNsMap = this.rdf.prefixes.values();
    for (const p in defaultNsMap) {
        this.registerDefaultNamespace(p, defaultNsMap[p]);
    }
};

/**
 * Load triples into a graph in the store. Data can be passed directly to the method
 * or a remote URI specifying where the data is located can be used.<br/>
 *<br/>
 * If the data is passed directly to the load function, the media type stating the format
 * of the data must also be passed to the function.<br/>
 *<br/>
 * If an URI is passed as a parameter, the store will attempt to perform content negotiation
 * with the remote server and get a representation for the RDF data matching one of the
 * RDF parsers registered in the store. In this case, the media type parameter must be
 * set to the <code>'remote'</code> value.<br/>
 *<br/>
 * An additional URI for the graph where the parsed data will be loaded and a callback function
 * can be also passed as parameters. If no graph is specified, triples will be loaded in the
 * default graph. The triples of a named graph in a TriG, N-Quads or JSON-LD document are loaded
 * into the graph of that name.<br/>
 *<br/>
 * By default loading data will not trigger notification through the events API. If events needs to
 * be triggered, the function <code>setBatchLoadEvents</code> must be invoked with a true parameter.
 *
 * @arguments
 * @param {String} mediaType Media type of the data to be parsed (text/turtle, application/trig, application/n-quads, application/n-triples, text/n3, application/ld+json, application/json or that of a registered parser) or the value <code>'remote'</code> if a URI for the data is passed instead
 * @param {String} data RDF data to be parsed and loaded or an URI where the data will be retrieved after performing content negotiation
 * @param {String} [graph] Graph where the parsed triples will be inserted. If it is not specified, triples will be loaded in the default graph
 * @param {Function} callback that will be invoked with a success notification and the number of triples loaded.
 */
Store.prototype.load = function () {
    let mediaType;
    let data;
    let graph;
    let callback;
    let options = {};

    if (arguments.length === 3) {
        graph = this.rdf.createNamedNode(this.engine.lexicon.defaultGraphUri);
        mediaType = arguments[0];
        data = arguments[1];
        callback = arguments[2] || noop;
    } else if (arguments.length === 4) {
        mediaType = arguments[0];
        data = arguments[1];
        options = arguments[2];
        if (typeof options === "string") {
            graph = this.rdf.createNamedNode(options);
            options = {};
        } else {
            const { graph: graphUri, ...parseOptions } = options ?? {};
            graph = this.rdf.createNamedNode(graphUri || this.engine.lexicon.defaultGraphUri);
            options = parseOptions;
        }
        callback = arguments[3] || noop;
    } else {
        throw new TypeError("A media type, the data, an optional graph and a callback must be provided");
    }

    const graphTerm = Terms.iri(graph.valueOf());
    if (mediaType === "remote") {
        const source = Terms.iri(resolved(this, data));
        this.engine.loadInto(source, graphTerm, options, callback);
    } else {
        const parser = this.engine.rdfLoader.parsers[mediaType];

        if (!parser) return callback(new Error("Cannot find parser for the provided media type:" + mediaType));

        const cb = (err, quads) => {
            if (err) {
                callback(err);
            } else {
                this.engine.batchLoad(quads, callback);
            }
        };

        if (typeof data === "string" && data.startsWith("file://")) {
            this.engine.rdfLoader.loadFromFile(parser, graphTerm, data, options, cb);
        } else {
            this.engine.rdfLoader.tryToParse(parser, graphTerm, data, options, cb);
        }
    }
};

/**
 * Registers a new parser associated to the provided media type. If there is a parser already registered for
 * that media type, the new parser will replace the old one.<br/>
 *<br/>
 * Parsers must implement a function <code>parse(data, graph, options, callback)</code>: the data to parse, the
 * graph of the load as an IRI term, the options of <code>load</code> (<code>baseURI</code> among them) and a
 * callback. A return value is ignored: the parser calls <code>callback(err)</code> or
 * <code>callback(null, quads)</code> with an array of objects with properties 'subject', 'predicate', 'object'
 * and 'graph' (an IRI), each a term object as SELECT results give it:
 *<br/>
 *<ul>
 * <li><code>{token: 'uri', value: 'uri'}</code></li>
 * <li><code>{token: 'literal', value: 'literal', type: 'datatype', lang: 'lang'}</code>, with <code>type</code>
 * and <code>lang</code> only when set</li>
 * <li><code>{token: 'blank', value: '_:label'}</code></li>
 *</ul>
 * or in a string form, whose language tag and datatype can't hold a <code>"</code>:
 *<ul>
 * <li><code>{literal: '"literal"'}</code></li>
 * <li><code>{literal: '"literal"^^&lt;datatype&gt;'}</code></li>
 * <li><code>{literal: '"literal"@lang'}</code></li>
 * <li><code>{uri: 'uri'}</code></li>
 * <li><code>{blank: '_:label'}</code></li>
 *</ul>
 *<br/>
 * The provided media type will be used to perform content negotiation when dealing with remote
 * resources, or to select the parser in the <code>load</code> function.
 *
 * @arguments
 * @param {String} mediaType the media type for this parser
 * @param {String} parser an object containing the *parse* function with the parser logic
 */
Store.prototype.registerParser = function (mediaType, parser) {
    this.engine.rdfLoader.registerParser(mediaType, parser);
};

/**
 * Returns the URI of all the graphs currently contained
 * in the store
 *
 * @arguments:
 * @param {Function} callback function that will receive a success notification and the array of graph URIs
 */
Store.prototype.registeredGraphs = function (callback) {
    this.engine.lexicon.registeredGraphs(true, (graphs) => {
        const graphNodes = graphs.map((graph) => new RDFModel.NamedNode(graph));

        callback(null, graphNodes);
    });
};

/**
 * Returns the network transport this store uses to fetch remote graphs (SPARQL <code>LOAD</code>).
 *
 * The default transport uses Node's http/https modules. The browser bundles have no default
 * transport that works: set one with the <code>setNetworkTransport</code> function.
 */
Store.prototype.getNetworkTransport = function () {
    return this.engine.rdfLoader.networkTransport;
};

/**
 * Sets the network transport this store uses to fetch remote graphs. It applies to this store only.<br/>
 * <br/>
 * A network transport is an object implementing the <code>load(uri, accept, callback)</code>
 * function. It receives the URI to load and the value of the HTTP 'Accept' header for the
 * store's registered parsers, and calls <code>callback(err)</code> on failure or
 * <code>callback(null, {headers: {'content-type': ...}, data: string, uri: string})</code> on success.
 * <code>uri</code>, the URI it loaded (after redirects), is optional: relative IRIs of the document
 * resolve against it, else against the requested URI.
 *
 * @arguments
 * @param networkTransportImpl object implementing the transport *load* function.
 */
Store.prototype.setNetworkTransport = function (networkTransportImpl) {
    this.engine.rdfLoader.networkTransport = networkTransportImpl;
};

/**
 * Clean-up function releasing all temporary resources held by the
 * store instance.
 */
Store.prototype.close = function (cb) {
    if (cb == null) cb = noop;
    if (this.engine.close) this.engine.close(cb);
    else cb();
};

/**
 * Version of the store
 */
Store.VERSION = "0.9.18-alpha.28";

/**
 * Create a new RDFStore instance that will be
 * executed in a web worker in the browser or a new process
 * in Node.js.
 * <br/>
 * <br/>
 * The first argument to this function is the URL/FS location
 * of the store script.
 * <br/>
 * <br/>
 * This parameter is mandatory in the browser. It is safe to
 * ignore this parameter in Node.js.
 * <br/>
 * <br/>
 * If support for web workers is not present, a regular
 * store object will be initialized and returned.
 * <br/>
 * <br/>
 *
 * @param {String} [scriptPath] URL of the RDFStore script
 * @param {Object[]} [args] Arguments to be passed to the store that will be created
 * @param {Function} callback Callback function that will be invoked with an error flag and the connection/store object.
 */
const connect = function () {
    let callback;
    if (arguments.length == 1) {
        callback = arguments[0];
    } else if (arguments.length == 2) {
        callback = arguments[1];
    } else {
        callback = arguments[2];
    }
    callback(new Error("Store#connect is not supported in the 0.9.X series of the library"));
};

/**
 * Creates a new instance of the store.
 *
 * If only one argument is passed it must be a
 * callback function that will be invoked when the
 * store had been created.<br/>
 * <br/>
 * If two arguments are passed the first one must
 * be a map of configuration parameters for the
 * store, and the second one the callback function.<br/>
 * <br/>
 * Without a callback it throws a TypeError.<br/>
 * <br/>
 * Take a look at the Store constructor function for
 * a detailed list of possible configuration parameters.<br/>
 *
 * @param {Object} [params] configuration parameters of the store that will be created
 * @param {Function} callback Callback function that will be invoked with an error flag and the connection/store object.
 */
const create = function () {
    if (arguments.length == 1) {
        return new Store(arguments[0]);
    } else if (arguments.length == 2) {
        return new Store(arguments[0], arguments[1]);
    } else {
        return new Store();
    }
};

Store.yieldFrequency = function (val) {
    Utils.yieldFrequency(val);
};

/**
 * Promise version of <code>create</code>: resolves with the new store.
 * The store's own promise methods are in <code>store.promises</code>.
 *
 * @param {Object} [params] configuration parameters, see the Store constructor
 */
const promises = {
    create: function (params) {
        return Utils.toPromise((cb) => {
            new Store(params || {}, cb);
        });
    },
};

module.exports.Store = Store;
module.exports.create = create;
module.exports.connect = connect;
module.exports.promises = promises;
