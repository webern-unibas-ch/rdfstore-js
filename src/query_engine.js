"use strict";

const AbstractQueryTree = require("./abstract_query_tree").AbstractQueryTree;
const Callbacks = require("./graph_callbacks").CallbacksBackend;
const RDFLoader = require("./rdf_loader").RDFLoader;
const Utils = require("./utils");

const QueryEngine = function (params) {
    if (arguments.length != 0) {
        this.backend = params.backend;
        this.lexicon = params.lexicon;
        // batch loads should generate events?
        this.eventsOnBatchLoad = params.eventsOnBatchLoad || false;
        // list of namespaces that will be automatically added to every query
        this.defaultPrefixes = {};
        this.abstractQueryTree = new AbstractQueryTree();
        this.rdfLoader = new RDFLoader(params["communication"]);
        this.callbacksBackend = new Callbacks(this);
        this.customFns = params.customFns || {};
        // queries without a dataset read all graphs (store option unionDefaultGraph)
        this.unionDefaultGraph = params.unionDefaultGraph === true;
        // labels of the blank nodes BNODE() creates, unique for the engine; per solution, BNODE(str) -> label
        this.bnodeCounter = 0;
        this.bnodeLabels = new WeakMap();
    }
};

// the methods of each concern live in their own module; a name may be defined only once across them
Object.assign(
    QueryEngine.prototype,
    require("./query_engine_grouping"),
    require("./query_engine_modifiers"),
    require("./query_engine_patterns"),
    require("./query_engine_query"),
    require("./query_engine_terms"),
    require("./query_engine_update"),
);

QueryEngine.prototype.setCustomFunctions = function (customFns) {
    this.customFns = customFns;
};

// Adds the PREFIX and BASE declarations of a prologue to env, after those it has (the default prefixes for a new env)
QueryEngine.prototype.registerNsInEnvironment = function (prologue, env) {
    const namespaces = {};
    let p;
    const previous = env.namespaces || this.defaultPrefixes;
    for (p in previous) {
        namespaces[p] = previous[p];
    }

    // in order: a BASE resolves against the BASE before it, a PREFIX IRI against the BASE in effect there
    let base = env.base || null;
    const declarations = prologue != null && prologue.declarations != null ? prologue.declarations : [];
    for (let i = 0; i < declarations.length; i++) {
        const declaration = declarations[i];
        if (declaration.token === "base") {
            base = Utils.resolveIri(base, declaration.value);
        } else if (declaration.token === "prefix") {
            namespaces[declaration.prefix] = Utils.resolveIri(base, declaration.local);
        }
    }

    env.namespaces = namespaces;
    env.base = base;
};

QueryEngine.prototype.resolveNsInEnvironment = function (prefix, env) {
    const namespaces = env.namespaces;
    return namespaces[prefix];
};

QueryEngine.prototype.registerDefaultNamespace = function (ns, prefix) {
    this.defaultPrefixes[ns] = prefix;
};

QueryEngine.prototype.execute = function (queryString, callback, defaultDataset, namedDataset) {
    const that = this;
    const done = Utils.once(callback);
    let modificationStarted = false;
    let normalized = queryString;
    try {
        normalized = Utils.normalizeUnicodeLiterals(queryString);
        const syntaxTree = this.abstractQueryTree.parseQueryString(normalized, this.customFns);
        if (syntaxTree == null) {
            done(new Error("Error parsing query string"));
        } else if (syntaxTree.token === "query" && syntaxTree.kind == "update") {
            this.callbacksBackend.startGraphModification();
            modificationStarted = true;
            this.executeUpdate(syntaxTree, function (err, result) {
                if (that.lexicon.updateAfterWrite) that.lexicon.updateAfterWrite();

                if (err) {
                    that.callbacksBackend.cancelGraphModification();
                    done(err, result);
                } else {
                    that.callbacksBackend.endGraphModification(function () {
                        done(null, result);
                    });
                }
            });
        } else if (syntaxTree.token === "query" && syntaxTree.kind == "query") {
            this.executeQuery(syntaxTree, done, defaultDataset, namedDataset);
        } else {
            done(new Error("Cannot execute query of kind " + syntaxTree.kind));
        }
    } catch (e) {
        // an exception from the caller's own callback is not a query error: let it propagate
        if (done.called) throw e;
        if (modificationStarted) this.callbacksBackend.cancelGraphModification();
        // the parser saw the query with its \uXXXX escapes decoded: give the syntax error's position in the caller's text
        if (e != null && e.location != null && normalized !== queryString) {
            e.location.start = Utils.originalLocation(queryString, e.location.start.offset);
            e.location.end = Utils.originalLocation(queryString, e.location.end.offset);
        }
        done(Utils.toError(e));
    }
};

module.exports = {
    QueryEngine: QueryEngine,
};
