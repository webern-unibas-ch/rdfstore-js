"use strict";

const RDFModel = require("./rdf/rdf_model");
const { Pattern } = require("./storage/quad_index");
const Terms = require("./terms");
const Utils = require("./utils");

const Callbacks = {};

Callbacks.ANYTHING = Terms.variable("_");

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
    if (this.ongoingModification !== true) {
        this.pendingQueries = [...this.queriesList];
        this.matchedQueries = [];

        if (this.updateInProgress == null) {
            this.updateInProgress = {};
            this.updateInProgress[Callbacks["added"]] = [];
            this.updateInProgress[Callbacks["deleted"]] = [];
        }
    }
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

Callbacks.CallbacksBackend.prototype.endGraphModification = function (callback) {
    if (this.ongoingModification !== true) {
        if (this.updateInProgress != null) {
            const tmp = this.updateInProgress;
            this.updateInProgress = null;
            this.sendNotification(Callbacks["deleted"], tmp[Callbacks["deleted"]], () => {
                this.sendNotification(Callbacks["added"], tmp[Callbacks["added"]], () => {
                    this.sendEmptyNotification(Callbacks["eventsFlushed"], null, () => {
                        this.dispatchQueries(() => {
                            callback(true);
                        });
                    });
                });
            });
        } else {
            callback(true);
        }
    } else {
        callback(true);
    }
};

Callbacks.CallbacksBackend.prototype.cancelGraphModification = function () {
    if (this.ongoingModification !== true) {
        this.updateInProgress = null;
    }
};

Callbacks.CallbacksBackend.prototype.sendNotification = function (event, quadPairs, doneCallback) {
    const notificationsMap = {};
    for (const quadPair of quadPairs) {
        for (const indexKey in this.indexMap) {
            let index = this.indexMap[indexKey];
            const order = this.componentOrders[indexKey];
            this._searchCallbacksInIndex(index, order, event, quadPair, notificationsMap);
            if (this.pendingQueries.length != 0) {
                index = this.queriesIndexMap[indexKey];
                this._searchQueriesInIndex(index, order, quadPair);
            }
        }
    }

    this.dispatchNotifications(notificationsMap);

    if (doneCallback != null) doneCallback(true);
};

Callbacks.CallbacksBackend.prototype.sendEmptyNotification = function (event, value, doneCallback) {
    const callbacks = this.emptyNotificationsMap[event] || [];
    for (const callback of callbacks) {
        callback(event, value);
    }
    doneCallback();
};

Callbacks.CallbacksBackend.prototype.dispatchNotifications = function (notificationsMap) {
    for (const callbackId in notificationsMap) {
        const callback = this.callbacksMap[callbackId];
        // unsubscribed by a listener called before it
        if (callback == null) continue;
        const deleted = notificationsMap[callbackId][Callbacks["deleted"]];
        if (deleted != null) {
            callListener(callback, Callbacks["deleted"], deleted);
        }
        for (const event in notificationsMap[callbackId]) {
            if (event != Callbacks["deleted"]) {
                callListener(callback, event, notificationsMap[callbackId][event]);
            }
        }
    }
};

Callbacks.CallbacksBackend.prototype._searchCallbacksInIndex = function (
    index,
    order,
    event,
    quadPair,
    notificationsMap,
) {
    const [quad, normalized] = quadPair;

    for (let i = 0; i < order.length + 1; i++) {
        const matched = index["_"] || [];

        const filteredIds = [];
        for (const callbackId of matched) {
            if (this.callbacksMap[callbackId] != null) {
                notificationsMap[callbackId] = notificationsMap[callbackId] || {};
                notificationsMap[callbackId][event] = notificationsMap[callbackId][event] || [];
                notificationsMap[callbackId][event].push(quad);
                filteredIds.push(callbackId);
            }
        }
        index["_"] = filteredIds;
        const component = order[i];
        if (index["" + normalized[component]] != null) {
            index = index["" + normalized[component]];
        } else {
            break;
        }
    }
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
        // registers the subscription in the index node's list of ids
        const register = (ids) => {
            this.callbackCounter++;
            subscription.id = this.callbackCounter;
            ids.push(subscription.id);
            this.callbacksMap[subscription.id] = callback;
            this.callbackTerms[subscription.id] = { quad: quad, key: normalized };
        };
        const pattern = new Pattern(normalized);
        const indexKey = this._indexForPattern(pattern);
        const indexOrder = this.componentOrders[indexKey];
        let index = this.indexMap[indexKey];
        for (let i = 0; i < indexOrder.length; i++) {
            const component = indexOrder[i];
            const quadValue = normalized[component];
            if (quadValue === "_") {
                if (index["_"] == null) {
                    index["_"] = [];
                }
                register(index["_"]);
                break;
            } else if (i === indexOrder.length - 1) {
                index[quadValue] = index[quadValue] || { _: [] };
                register(index[quadValue]["_"]);
            } else {
                index[quadValue] = index[quadValue] || {};
                index = index[quadValue];
            }
        }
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
    if (terms.length === 0) return callback();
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

Callbacks.CallbacksBackend.prototype._tokenizeComponents = function (s, p, o, g) {
    const pattern = {};

    // a blank node label matches any subject, as a blank node of a query pattern does
    if (s == null || s.startsWith("_:")) {
        pattern["subject"] = Callbacks.ANYTHING;
    } else {
        pattern["subject"] = Terms.iri(s);
    }

    if (p == null) {
        pattern["predicate"] = Callbacks.ANYTHING;
    } else {
        pattern["predicate"] = Terms.iri(p);
    }

    if (o == null) {
        pattern["object"] = Callbacks.ANYTHING;
    } else {
        pattern["object"] = Terms.iri(o);
    }

    if (g == null) {
        pattern["graph"] = Callbacks.ANYTHING;
    } else {
        pattern["graph"] = Terms.iri(g);
    }

    return pattern;
};

Callbacks.CallbacksBackend.prototype._indexForPattern = function (pattern) {
    const indexKey = pattern.indexKey;
    const matchingIndices = this.indices;

    for (const index of matchingIndices) {
        const indexComponents = this.componentOrders[index];
        for (const [j, indexComponent] of indexComponents.entries()) {
            if (Utils.include(indexKey, indexComponent) === false) {
                break;
            }
            if (j == indexKey.length - 1) {
                return index;
            }
        }
    }

    return "SPOG"; // If no other match, we return the most generic index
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
    const bindings = [];
    this.engine.tripleGraph(uri, graphUri, (err, graph) => {
        if (!err) {
            const node = graph;
            let mustFlush = false;
            const observer = (event, triples) => {
                if (event === "eventsFlushed" && mustFlush) {
                    mustFlush = false;
                    callListener(callback, node);
                } else if (event !== "eventsFlushed") {
                    mustFlush = true;
                    for (const quad of triples) {
                        const s = RDFModel.buildRDFResource(quad.subject, bindings);
                        const p = RDFModel.buildRDFResource(quad.predicate, bindings);
                        const o = RDFModel.buildRDFResource(quad.object, bindings);
                        if (s != null && p != null && o != null) {
                            const triple = new RDFModel.Triple(s, p, o);
                            if (event === Callbacks["added"]) {
                                node.add(triple);
                            } else if (event === Callbacks["deleted"]) {
                                node.remove(triple);
                            }
                        }
                    }
                }
            };
            this.observersMap.set(callback, (this.observersMap.get(callback) || []).concat(observer));
            this.subscribeEmpty(Callbacks["eventsFlushed"], observer);
            this.subscribe(uri, null, null, null, observer, () => {
                callListener(callback, node);
                if (doneCallback) doneCallback(null);
            });
        } else {
            callBackOrThrow(doneCallback, err);
        }
    });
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

Callbacks.CallbacksBackend.prototype.observeQuery = function (query, callback, endCallback) {
    // a query that does not parse, has an undeclared prefix, is not supported or is an update registers nothing; its
    // error goes to endCallback, or is thrown without one. A query whose initial run fails is unregistered again; its
    // error goes to endCallback, or is thrown asynchronously without one, as is an exception of the listener
    let queryParsed, parsedTree, patterns;
    try {
        const aqt = this.engine.abstractQueryTree;
        queryParsed = aqt.parseQueryString(query, this.engine.customFns);
        if (queryParsed.kind !== "query") throw new Error("Only queries can be observed, not updates");
        const termsError = this.engine.resolveTerms(queryParsed);
        if (termsError != null) throw termsError;
        parsedTree = aqt.parseSelect(queryParsed.units[0]);
        patterns = aqt.collectBasicTriples(parsedTree);
    } catch (e) {
        if (endCallback == null) throw e;
        endCallback(Utils.toError(e));
        return;
    }
    // the patterns have their IRIs resolved
    const queryEnv = { blanks: {}, outCache: {} };
    const counter = this.queryCounter;
    this.queryCounter++;
    this.queriesMap[counter] = query;
    // a query observed more than once has one id per call
    this.queriesInverseMap[query] = (this.queriesInverseMap[query] || []).concat(counter);
    this.queriesList.push(counter);
    this.queriesCallbacksMap[counter] = callback;

    // a pattern outside GRAPH matches in each graph of the default graph
    const defaultGraphs = this._defaultGraphs(parsedTree.dataset);
    const quads = patterns.flatMap((quad) =>
        quad.graph == null ? defaultGraphs.map((graph) => ({ ...quad, graph: graph })) : [quad],
    );

    Utils.eachSeries(
        quads,
        (quad, k) => {
            // a blank node of a pattern matches like a variable, as in the query; none is registered for it
            for (const component of ["subject", "object"]) {
                if (quad[component].token === "blank") quad[component] = Callbacks.ANYTHING;
            }

            this.engine.normalizeQuad(quad, queryEnv, true, (normalized) => {
                if (this.queriesMap[counter] != null) {
                    this.queriesTerms[counter] ??= [];
                    this.queriesTerms[counter].push({
                        quad: quad,
                        key: normalized,
                    });
                } else {
                    // stopped while its patterns were still being registered
                    this.termsToRelease.push({ quad: quad, key: normalized });
                }
                const pattern = new Pattern(normalized);
                const indexKey = this._indexForPattern(pattern);
                const indexOrder = this.componentOrders[indexKey];
                let index = this.queriesIndexMap[indexKey];

                for (let j = 0; j < indexOrder.length; j++) {
                    const component = indexOrder[j];
                    const quadValue = normalized[component];
                    if (typeof quadValue === "string") {
                        if (index["_"] == null) {
                            index["_"] = [];
                        }
                        index["_"].push(counter);
                        break;
                    } else if (j === indexOrder.length - 1) {
                        index[quadValue] = index[quadValue] || { _: [] };
                        index[quadValue]["_"].push(counter);
                    } else {
                        index[quadValue] = index[quadValue] || {};
                        index = index[quadValue];
                    }
                }
                k();
            });
        },
        () => {
            // ready only after the initial result, so that changes made from it notify after that result
            this.engine.execute(query, (err, results) => {
                if (err) {
                    this._unregisterQuery(counter);
                    callBackOrThrow(endCallback, err);
                    return;
                }
                callListener(callback, results);
                if (endCallback != null) endCallback(null);
            });
        },
    );
};

// The graphs an observed query's default graph merges, as QueryEngine.executeSelect chooses them: the FROM graphs;
// none with only FROM NAMED; without a dataset the default graph of the store, with a union default graph every graph
Callbacks.CallbacksBackend.prototype._defaultGraphs = function (dataset) {
    if (dataset.implicit.length > 0) {
        return dataset.implicit;
    } else if (dataset.named.length > 0) {
        return [];
    } else if (this.engine.unionDefaultGraph) {
        return [Terms.variable("graph:union")];
    }
    return [this.engine.lexicon.defaultGraphUriTerm];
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

Callbacks.CallbacksBackend.prototype._searchQueriesInIndex = function (index, order, quadPair) {
    const normalized = quadPair[1];

    for (let i = 0; i < order.length + 1; i++) {
        const matched = index["_"] || [];

        const filteredIds = [];
        for (const queryId of matched) {
            if (Utils.include(this.pendingQueries, queryId)) {
                Utils.remove(this.pendingQueries, (pendingQueryId) => pendingQueryId === queryId);
                this.matchedQueries.push(queryId);
            }
            // removing IDs for queries no longer being observed
            if (this.queriesMap[queryId] != null) {
                filteredIds.push(queryId);
            }
        }
        index["_"] = filteredIds;

        const component = order[i];
        if (index["" + normalized[component]] != null) {
            index = index["" + normalized[component]];
        } else {
            break;
        }
    }
};

// Runs each matched query again and passes its result to its listener; a query stopped by an earlier listener is
// skipped, the error of a failing run is thrown asynchronously, as a listener's exception is
Callbacks.CallbacksBackend.prototype.dispatchQueries = function (callback) {
    const toDispatchMap = {};

    Utils.eachSeries(
        this.matchedQueries,
        (queryId, k) => {
            const query = this.queriesMap[queryId];
            // avoid duplicate notifications
            if (toDispatchMap[queryId] == null && query != null) {
                toDispatchMap[queryId] = true;
                const queryCallback = this.queriesCallbacksMap[queryId];

                this.engine.execute(query, (err, results) => {
                    if (err) {
                        throwLater(err);
                    } else {
                        callListener(queryCallback, results);
                    }
                    k();
                });
            } else {
                k();
            }
        },
        () => {
            callback();
        },
    );
};

Callbacks.CallbacksBackend.added = Callbacks.added;
Callbacks.CallbacksBackend.deleted = Callbacks.deleted;
Callbacks.CallbacksBackend.eventsFlushed = Callbacks.eventsFlushed;

module.exports = Callbacks;
