"use strict";

const AbstractQueryTree = require("../sparql/abstract_query_tree").AbstractQueryTree;
const Callbacks = require("../graph_callbacks").CallbacksBackend;
const RDFLoader = require("../rdf/rdf_loader").RDFLoader;
const Utils = require("../utils");

const QueryEngine = function (params) {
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
    const declarations = prologue?.declarations ?? [];
    for (const declaration of declarations) {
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
    let syntaxTree;
    try {
        syntaxTree = this.abstractQueryTree.parseQueryString(queryString, this.customFns);
    } catch (e) {
        return callback(Utils.toError(e));
    }
    this.executeTree(syntaxTree, callback, defaultDataset, namedDataset);
};

// Runs a parsed query or update, its IRIs resolved first (resolveTerms): a request with an undeclared prefix fails
// before any of its operations runs. To run one with terms that come from outside, put them into the tree: in a query
// text, a term could end early and add SPARQL of its own.
QueryEngine.prototype.executeTree = function (syntaxTree, callback, defaultDataset, namedDataset) {
    const done = Utils.once(callback);
    let modificationStarted = false;
    try {
        const runnable = syntaxTree?.token === "query" && (syntaxTree.kind == "update" || syntaxTree.kind == "query");
        const termsError = runnable ? this.resolveTerms(syntaxTree) : null;
        if (syntaxTree == null) {
            done(new Error("Error parsing query string"));
        } else if (termsError != null) {
            done(termsError);
        } else if (syntaxTree.token === "query" && syntaxTree.kind == "update") {
            this.callbacksBackend.startGraphModification();
            modificationStarted = true;
            this.executeUpdate(syntaxTree, (err, result) => {
                if (this.lexicon.updateAfterWrite) this.lexicon.updateAfterWrite();

                if (err) {
                    this.callbacksBackend.cancelGraphModification();
                    done(err, result);
                } else {
                    this.callbacksBackend.endGraphModification(() => {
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
        done(Utils.toError(e));
    }
};

module.exports = {
    QueryEngine: QueryEngine,
};
