"use strict";

const RDFModel = require("./rdf/rdf_model");
const { Pattern } = require("./storage/quad_index");
const Terms = require("./terms");
const Utils = require("./utils");

const Callbacks = {};

Callbacks.ANYTHING = Terms.variable("_");
// the graph of a pattern for any graph but the default one, a variable no query can name (see _addToIndex)
Callbacks.NAMED_GRAPHS = Terms.variable("named graphs");

Callbacks.added = "added";
Callbacks.deleted = "deleted";
Callbacks.eventsFlushed = "eventsFlushed";

// Throws err asynchronously, as DOM dispatchEvent reports a listener's exception: the other listeners still get their
// events, and the error stays visible without reaching the caller of the update or the registration
const throwLater = (err) => {
    queueMicrotask(() => {
        throw err;
    });
};

// Passes err to the ready callback, or throws it later without one
const callBackOrThrow = (callback, err) => {
    if (callback == null) {
        throwLater(err);
    } else {
        callback(err);
    }
};

// Calls a listener with args; an exception of it is thrown later
const callListener = (listener, ...args) => {
    try {
        listener(...args);
    } catch (e) {
        throwLater(e);
    }
};

Callbacks.CallbacksBackend = function () {
    this.engine = arguments[0];
    this.indexMap = {};
    // node listener -> its observers (one per startObservingNode call), keyed by function
    // identity: a plain object would key by the function's source text
    this.observersMap = new Map();
    this.queriesIndexMap = {};
    this.emptyNotificationsMap = {};
    this.queriesList = [];
    this.pendingQueries = [];
    this.matchedQueries = [];
    this.updateInProgress = null;
    this.indices = ["SPOG", "GP", "OGS", "POG", "GSP", "OS"];
    this.componentOrders = {
        SPOG: ["subject", "predicate", "object", "graph"],
        GP: ["graph", "predicate", "subject", "object"],
        OGS: ["object", "graph", "subject", "predicate"],
        POG: ["predicate", "object", "graph", "subject"],
        GSP: ["graph", "subject", "predicate", "object"],
        OS: ["object", "subject", "predicate", "graph"],
    };

    this.callbackCounter = 0;
    this.callbacksMap = {};
    // listener -> one entry per subscribe call: its id once registered, and whether it was unsubscribed before
    this.subscriptions = new Map();
    // per subscription id: the pattern and its OIDs, whose lexicon references unsubscribe gives back
    this.callbackTerms = {};
    // patterns of stopped listeners and queries; the next update or load releases their lexicon references
    // (see releasePendingTerms), so that releasing never runs alongside an operation that registers terms
    this.termsToRelease = [];

    this.queryCounter = 0;
    this.queriesMap = {};
    this.queriesCallbacksMap = {};
    this.queriesInverseMap = {};
    // per observed query id: the patterns and their OIDs, whose lexicon references stopObservingQuery gives back
    this.queriesTerms = {};

    for (const indexKey of this.indices) {
        this.indexMap[indexKey] = {};
        this.queriesIndexMap[indexKey] = {};
    }
};

Callbacks.CallbacksBackend.prototype.startGraphModification = function () {
    this.pendingQueries = [...this.queriesList];
    this.matchedQueries = [];
    this.updateInProgress ??= { [Callbacks.added]: [], [Callbacks.deleted]: [] };
};

// A quad with its literals as the lexicon gives them back (see Terms.canonicalLiteral), the quad itself if they are
const storedForm = function (quad) {
    let copy = null;
    for (const component of ["subject", "predicate", "object", "graph"]) {
        const term = quad[component];
        if (term?.token === "literal") {
            const canonical = Terms.canonicalLiteral(term);
            if (canonical !== term) {
                copy = copy ?? { ...quad };
                copy[component] = canonical;
            }
        }
    }
    return copy ?? quad;
};

// quadPair: the quad's terms and their OIDs
Callbacks.CallbacksBackend.prototype.nextGraphModification = function (event, quadPair) {
    this.updateInProgress[event].push([storedForm(quadPair[0]), quadPair[1]]);
};

// Announces the changes collected since the start: the deleted quads, the added ones, eventsFlushed, then the matched
// queries' new results; calls back true once they are dispatched
Callbacks.CallbacksBackend.prototype.endGraphModification = function (callback) {
    const changes = this.updateInProgress;
    if (changes == null) return callback(true);
    this.updateInProgress = null;
    this.sendNotification(Callbacks.deleted, changes[Callbacks.deleted]);
    this.sendNotification(Callbacks.added, changes[Callbacks.added]);
    this.sendEmptyNotification(Callbacks.eventsFlushed, null);
    this.dispatchQueries(() => callback(true));
};

Callbacks.CallbacksBackend.prototype.cancelGraphModification = function () {
    this.updateInProgress = null;
};

// Passes each listener whose pattern one of the quads matches those quads, and moves the pending queries they match to
// the matched ones (see dispatchQueries)
Callbacks.CallbacksBackend.prototype.sendNotification = function (event, quadPairs) {
    // per listener id: the quads its pattern matches
    const notifications = {};
    for (const quadPair of quadPairs) {
        for (const indexKey of this.indices) {
            const order = this.componentOrders[indexKey];
            this._searchCallbacksInIndex(this.indexMap[indexKey], order, quadPair, notifications);
            // once every query is matched, a bulk load needn't walk the queries index for each further quad
            if (this.pendingQueries.length !== 0) {
                this._searchQueriesInIndex(this.queriesIndexMap[indexKey], order, quadPair);
            }
        }
    }
    this.dispatchNotifications(event, notifications);
};

Callbacks.CallbacksBackend.prototype.sendEmptyNotification = function (event, value) {
    for (const callback of this.emptyNotificationsMap[event] || []) {
        callback(event, value);
    }
};

// Passes each listener the event with its quads
Callbacks.CallbacksBackend.prototype.dispatchNotifications = function (event, notifications) {
    for (const callbackId in notifications) {
        const callback = this.callbacksMap[callbackId];
        // null if unsubscribed by a listener called before it
        if (callback != null) callListener(callback, event, notifications[callbackId]);
    }
};

// Calls keep with each id in the nodes of an index on the path of a quad's OIDs (normalized), from its root along the
// order of the index, and keeps in the index only the ids it gives true for. The ids of patterns for any named graph
// (node.named, see _addToIndex) count only for a quad outside the default graph, so stopped queries leave them only at
// the next change in a named graph.
const searchIndex = function (index, order, normalized, defaultGraphOid, keep) {
    const keys = normalized.graph === defaultGraphOid ? ["_"] : ["_", "named"];
    const keepIds = (node) => {
        for (const key of keys) {
            if (node[key] != null) node[key] = node[key].filter((id) => keep(id));
        }
    };
    let node = index;
    for (const component of order) {
        keepIds(node);
        node = node[normalized[component]];
        if (node == null) return;
    }
    keepIds(node);
};

// Adds the quad to the notifications of the listeners whose pattern it matches; drops the ids of removed listeners
Callbacks.CallbacksBackend.prototype._searchCallbacksInIndex = function (index, order, quadPair, notifications) {
    const [quad, normalized] = quadPair;
    searchIndex(index, order, normalized, this.engine.lexicon.defaultGraphOid, (callbackId) => {
        if (this.callbacksMap[callbackId] == null) return false;
        notifications[callbackId] ??= [];
        notifications[callbackId].push(quad);
        return true;
    });
};

// Adds id to an index of patterns: in the node on the path of the pattern's OIDs (normalized; a variable is a string)
// along the order of the index, up to its first variable; to its ids for any named graph (named) for the graph
// NAMED_GRAPHS, else to its ids for any graph (_)
Callbacks.CallbacksBackend.prototype._addToIndex = function (indexMap, normalized, id) {
    const indexKey = this._indexForPattern(new Pattern(normalized));
    let node = indexMap[indexKey];
    for (const component of this.componentOrders[indexKey]) {
        const value = normalized[component];
        if (typeof value === "string") break;
        node[value] ??= {};
        node = node[value];
    }
    const key = normalized.graph === Callbacks.NAMED_GRAPHS.value ? "named" : "_";
    node[key] ??= [];
    node[key].push(id);
};

Callbacks.CallbacksBackend.prototype.subscribeEmpty = function (event, callback) {
    const callbacks = this.emptyNotificationsMap[event] || [];
    callbacks.push(callback);
    this.emptyNotificationsMap[event] = callbacks;
};

Callbacks.CallbacksBackend.prototype.unsubscribeEmpty = function (event, callback) {
    let callbacks = this.emptyNotificationsMap[event];
    if (callbacks != null) {
        callbacks = Utils.reject(callbacks, (cb) => cb === callback);
    }
    this.emptyNotificationsMap[event] = callbacks;
};

Callbacks.CallbacksBackend.prototype.subscribe = function (s, p, o, g, callback, doneCallback) {
    const quad = this._tokenizeComponents(s, p, o, g);
    const queryEnv = { blanks: {}, outCache: {} };
    const subscription = { id: null, cancelled: false };
    if (!this.subscriptions.has(callback)) this.subscriptions.set(callback, []);
    this.subscriptions.get(callback).push(subscription);
    this.engine.normalizeQuad(quad, queryEnv, true, (normalized) => {
        if (subscription.cancelled) {
            this.termsToRelease.push({ quad: quad, key: normalized });
            if (doneCallback != null) doneCallback(null);
            return;
        }
        this.callbackCounter++;
        subscription.id = this.callbackCounter;
        this.callbacksMap[subscription.id] = callback;
        this.callbackTerms[subscription.id] = { quad: quad, key: normalized };
        this._addToIndex(this.indexMap, normalized, subscription.id);
        if (doneCallback != null) doneCallback(null);
    });
};

Callbacks.CallbacksBackend.prototype.unsubscribe = function (callback) {
    for (const subscription of this.subscriptions.get(callback) || []) {
        // one that subscribe has not registered yet is dropped instead
        subscription.cancelled = true;
        const id = subscription.id;
        if (id != null) {
            delete this.callbacksMap[id];
            this.termsToRelease.push(this.callbackTerms[id]);
            delete this.callbackTerms[id];
        }
    }
    this.subscriptions.delete(callback);
};

// Releases the lexicon references of stopped listeners and queries, then calls callback. Called at the start
// of every update and load, inside it: B-tree changes must not interleave with another operation's.
Callbacks.CallbacksBackend.prototype.releasePendingTerms = function (callback) {
    const terms = this.termsToRelease;
    this.termsToRelease = [];
    const lexicon = this.engine.lexicon;
    Utils.eachSeries(
        terms,
        (entry, k) => {
            lexicon.release(entry.quad, entry.key, () => {
                k();
            });
        },
        () => {
            callback();
        },
    );
};

// The term of a pattern component: a variable that matches anything for null, else the IRI
const patternTerm = (uri) => (uri == null ? Callbacks.ANYTHING : Terms.iri(uri));

Callbacks.CallbacksBackend.prototype._tokenizeComponents = function (s, p, o, g) {
    return {
        // a blank node label matches any subject, as a blank node of a query pattern does
        subject: s?.startsWith("_:") ? Callbacks.ANYTHING : patternTerm(s),
        predicate: patternTerm(p),
        object: patternTerm(o),
        graph: patternTerm(g),
    };
};

// The first index whose order starts with the bound components of the pattern (its indexKey), SPOG for none
Callbacks.CallbacksBackend.prototype._indexForPattern = function (pattern) {
    const bound = pattern.indexKey;
    return this.indices.find((indexKey) =>
        this.componentOrders[indexKey].slice(0, bound.length).every((component) => bound.includes(component)),
    );
};

// (uri, callback[, doneCallback]) or (uri, graphUri, callback[, doneCallback])
Callbacks.CallbacksBackend.prototype.observeNode = function (uri, ...args) {
    const [graphUri, callback, doneCallback] =
        typeof args[0] === "function" ? [this.engine.lexicon.defaultGraphUri, ...args] : args;
    // a blank node label would subscribe to any subject (see _tokenizeComponents)
    if (uri.startsWith("_:")) {
        callBackOrThrow(doneCallback, new TypeError("A blank node can't be observed as a node: " + uri));
        return;
    }
    this.engine.tripleGraph(uri, graphUri, (err, node) => {
        if (err) {
            callBackOrThrow(doneCallback, err);
            return;
        }
        // the listener gets the node once per update that changed it, after eventsFlushed
        let changed = false;
        const observer = (event, quads) => {
            if (event !== Callbacks.eventsFlushed) {
                changed = true;
                applyChanges(node, event, quads);
            } else if (changed) {
                changed = false;
                callListener(callback, node);
            }
        };
        this.observersMap.set(callback, (this.observersMap.get(callback) || []).concat(observer));
        this.subscribeEmpty(Callbacks.eventsFlushed, observer);
        this.subscribe(uri, null, null, null, observer, () => {
            callListener(callback, node);
            if (doneCallback) doneCallback(null);
        });
    });
};

// Adds the quads to the node's graph, or removes them for the deleted event; leaves out a quad with a term it can't
// build
const applyChanges = function (node, event, quads) {
    const bindings = [];
    for (const quad of quads) {
        const s = RDFModel.buildRDFResource(quad.subject, bindings);
        const p = RDFModel.buildRDFResource(quad.predicate, bindings);
        const o = RDFModel.buildRDFResource(quad.object, bindings);
        if (s == null || p == null || o == null) continue;
        const triple = new RDFModel.Triple(s, p, o);
        if (event === Callbacks.added) {
            node.add(triple);
        } else {
            node.remove(triple);
        }
    }
};

Callbacks.CallbacksBackend.prototype.stopObservingNode = function (callback) {
    const observers = this.observersMap.get(callback);
    if (observers) {
        this.observersMap.delete(callback);
        for (const observer of observers) {
            this.unsubscribe(observer);
            this.unsubscribeEmpty(Callbacks["eventsFlushed"], observer);
        }
        return true;
    } else {
        return false;
    }
};

// Queries

// A query that does not parse, has an undeclared prefix, is not supported or is an update registers nothing; its error
// goes to endCallback, or is thrown without one. A query whose initial run fails is unregistered again; its error goes
// to endCallback, or is thrown asynchronously without one, as is an exception of the listener.
Callbacks.CallbacksBackend.prototype.observeQuery = function (query, callback, endCallback) {
    let quads;
    try {
        quads = this._observedPatterns(query);
    } catch (e) {
        if (endCallback == null) throw e;
        endCallback(Utils.toError(e));
        return;
    }
    const id = this.queryCounter;
    this.queryCounter++;
    this.queriesMap[id] = query;
    // a query observed more than once has one id per call
    this.queriesInverseMap[query] = (this.queriesInverseMap[query] || []).concat(id);
    this.queriesList.push(id);
    this.queriesCallbacksMap[id] = callback;

    this._registerQueryPatterns(id, quads, () => {
        // ready only after the initial result, so that changes made from it notify after that result
        this.engine.execute(query, (err, results) => {
            if (err) {
                this._unregisterQuery(id);
                callBackOrThrow(endCallback, err);
                return;
            }
            callListener(callback, results);
            if (endCallback != null) endCallback(null);
        });
    });
};

// A blank node of a pattern as a variable that matches anything, as it matches in the query
const unblank = (term) => (term.token === "blank" ? Callbacks.ANYTHING : term);

// The triple patterns of a query to observe, their IRIs resolved: a pattern outside GRAPH once for each graph of the
// default graph, as the engine reads it (QueryEngineQuery.defaultGraphTerms), one inside GRAPH by the named graphs
// (_namedGraphPatterns), a blank node as a variable that matches anything, as in the query. Throws for a query that
// can't be observed.
Callbacks.CallbacksBackend.prototype._observedPatterns = function (query) {
    const aqt = this.engine.abstractQueryTree;
    const syntaxTree = aqt.parseQueryString(query, this.engine.customFns);
    if (syntaxTree.kind !== "query") throw new Error("Only queries can be observed, not updates");
    const termsError = this.engine.resolveTerms(syntaxTree);
    if (termsError != null) throw termsError;
    const unit = aqt.parseSelect(syntaxTree.units[0]);
    const defaultGraphs = this.engine.defaultGraphTerms(unit);
    return aqt.collectBasicTriples(unit).flatMap((triple) => {
        const quad = { ...triple, subject: unblank(triple.subject), object: unblank(triple.object) };
        return quad.graph == null
            ? defaultGraphs.map((graph) => ({ ...quad, graph: graph }))
            : this._namedGraphPatterns(unit, quad);
    });
};

// The patterns of a triple inside GRAPH, by the named graphs of the unit's dataset, as the engine reads them
// (QueryEngineQuery.completeDataset): for a dataset the unit gives, the triple once for each FROM NAMED graph its graph
// matches, also for one the store doesn't hold yet, which may be created later; else the triple with its graph, for a
// graph variable NAMED_GRAPHS. The store's default graph is no named graph: none for it.
Callbacks.CallbacksBackend.prototype._namedGraphPatterns = function (unit, quad) {
    const engine = this.engine;
    let graphs;
    if (engine.datasetChoice(unit.dataset, engine.unionDefaultGraph, unit.kind) === "given") {
        const named = Utils.distinctBy(unit.dataset.named, (graph) => graph.value);
        graphs = quad.graph.token === "var" ? named : named.filter((graph) => graph.value === quad.graph.value);
    } else {
        graphs = [quad.graph.token === "var" ? Callbacks.NAMED_GRAPHS : quad.graph];
    }
    return graphs
        .filter((graph) => graph.value !== engine.lexicon.defaultGraphUri)
        .map((graph) => ({ ...quad, graph: graph }));
};

// Registers the patterns of an observed query under its id, then calls done; keeps their lexicon references for
// stopObservingQuery, or gives them to the next release if the query is stopped meanwhile
Callbacks.CallbacksBackend.prototype._registerQueryPatterns = function (id, quads, done) {
    const queryEnv = { blanks: {}, outCache: {} };
    Utils.eachSeries(
        quads,
        (quad, k) => {
            this.engine.normalizeQuad(quad, queryEnv, true, (normalized) => {
                const terms = { quad: quad, key: normalized };
                if (this.queriesMap[id] == null) {
                    this.termsToRelease.push(terms);
                } else {
                    this.queriesTerms[id] ??= [];
                    this.queriesTerms[id].push(terms);
                }
                this._addToIndex(this.queriesIndexMap, normalized, id);
                k();
            });
        },
        done,
    );
};

Callbacks.CallbacksBackend.prototype.stopObservingQuery = function (query) {
    const ids = this.queriesInverseMap[query];
    if (ids != null) {
        for (const id of ids) {
            this._unregisterQuery(id);
        }
    }
};

// Removes one observation of a query, by its id, unless it is stopped already; the next update or load releases the
// lexicon references of its patterns (see releasePendingTerms)
Callbacks.CallbacksBackend.prototype._unregisterQuery = function (id) {
    const query = this.queriesMap[id];
    if (query == null) return;
    const ids = this.queriesInverseMap[query].filter((queryId) => queryId !== id);
    if (ids.length === 0) {
        delete this.queriesInverseMap[query];
    } else {
        this.queriesInverseMap[query] = ids;
    }
    delete this.queriesMap[id];
    delete this.queriesCallbacksMap[id];
    this.termsToRelease.push(...(this.queriesTerms[id] ?? []));
    delete this.queriesTerms[id];
    this.queriesList = this.queriesList.filter((queryId) => queryId !== id);
};

// Moves the pending queries whose pattern the quad matches to the matched ones; drops the ids of stopped queries
Callbacks.CallbacksBackend.prototype._searchQueriesInIndex = function (index, order, quadPair) {
    searchIndex(index, order, quadPair[1], this.engine.lexicon.defaultGraphOid, (queryId) => {
        if (Utils.include(this.pendingQueries, queryId)) {
            Utils.remove(this.pendingQueries, (pendingQueryId) => pendingQueryId === queryId);
            this.matchedQueries.push(queryId);
        }
        return this.queriesMap[queryId] != null;
    });
};

// Runs each matched query again (each once: it leaves the pending ones when matched) and passes its result to its
// listener; a query stopped by an earlier listener is skipped, the error of a failing run is thrown asynchronously, as
// a listener's exception is
Callbacks.CallbacksBackend.prototype.dispatchQueries = function (callback) {
    Utils.eachSeries(
        this.matchedQueries,
        (queryId, k) => {
            const query = this.queriesMap[queryId];
            if (query == null) return k();
            this.engine.execute(query, (err, results) => {
                if (err) {
                    throwLater(err);
                } else {
                    callListener(this.queriesCallbacksMap[queryId], results);
                }
                k();
            });
        },
        callback,
    );
};

Callbacks.CallbacksBackend.added = Callbacks.added;
Callbacks.CallbacksBackend.deleted = Callbacks.deleted;
Callbacks.CallbacksBackend.eventsFlushed = Callbacks.eventsFlushed;

module.exports = Callbacks;
