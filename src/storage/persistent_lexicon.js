"use strict";

const Terms = require("../terms");
const Utils = require("../utils");

const { Lexicon: InMemoryLexicon } = require("./lexicon");

/**
 * Temporal implementation of the lexicon
 */

const PersistentLexicon = function (callback, dbName) {
    Utils.registerIndexedDB(this);

    this.defaultGraphOid = 0;
    this.defaultGraphUri = "https://github.com/antoniogarrote/rdfstore-js#default_graph";
    this.defaultGraphUriTerm = Terms.iri(this.defaultGraphUri);
    this.oidCounter = 1;

    this.dbName = dbName || "rdfstorejs";
    const request = this.indexedDB.open(this.dbName + "_lexicon", 1);
    request.onerror = function (event) {
        callback(null, new Error("Error opening IndexedDB: " + event.target.errorCode));
    };
    request.onsuccess = (event) => {
        this.db = event.target.result;
        callback(this);
    };
    request.onupgradeneeded = (event) => {
        this.db = event.target.result;

        // graphs
        const graphStore = this.db.createObjectStore("knownGraphs", { keyPath: "oid" });
        graphStore.createIndex("uriToken", "uriToken", { unique: true });
        // uris,literal,blanks mapping
        const uriStore = this.db.createObjectStore("components", { keyPath: "id", autoIncrement: true });
        uriStore.createIndex("value", "value", { unique: true });
    };
};

/**
 * Registers a new graph in the lexicon list of known graphs.
 * @param oid
 * @param uriToken
 * @param callback
 */
PersistentLexicon.prototype.registerGraph = function (oid, uriToken, callback) {
    if (oid != this.defaultGraphOid) {
        const transaction = this.db.transaction(["knownGraphs"], "readwrite");
        transaction.onerror = function (event) {
            callback(null, new Error(event.target.statusCode));
        };
        const objectStore = transaction.objectStore("knownGraphs");
        const request = objectStore.get(uriToken);
        request.onsuccess = function (event) {
            const graphData = event.target.result;
            if (graphData) {
                // found graph -> return
                callback(true);
            } else {
                const requestAdd = objectStore.add({ oid: oid, uriToken: uriToken });
                requestAdd.onsuccess = function (_) {
                    callback(true);
                };
            }
        };
    } else {
        callback();
    }
};

/**
 * Returns the list of known graphs OIDs or URIs.
 * @param returnUris
 * @param callback
 */
PersistentLexicon.prototype.registeredGraphs = function (returnUris, callback) {
    const graphs = [];
    const objectStore = this.db.transaction(["knownGraphs"], "readwrite").objectStore("knownGraphs");

    const request = objectStore.openCursor();
    request.onsuccess = function (event) {
        const cursor = event.target.result;
        if (cursor) {
            if (returnUris === true) {
                graphs.push(cursor.value.uriToken);
            } else {
                graphs.push(cursor.value.oid);
            }
            cursor.continue();
        } else {
            callback(graphs);
        }
    };
    request.onerror = function (event) {
        callback(null, new Error("Error retrieving data from the cursor: " + event.target.errorCode));
    };
};

// Calls back with the named graphs as IRI terms with their OIDs, from one walk of the list of known graphs
PersistentLexicon.prototype.registeredGraphTerms = function (callback) {
    const graphs = [];
    const objectStore = this.db.transaction(["knownGraphs"], "readwrite").objectStore("knownGraphs");

    const request = objectStore.openCursor();
    request.onsuccess = function (event) {
        const cursor = event.target.result;
        if (cursor) {
            graphs.push({ ...Terms.iri(cursor.value.uriToken), oid: cursor.value.oid });
            cursor.continue();
        } else {
            callback(graphs);
        }
    };
    request.onerror = function (event) {
        callback(null, new Error("Error retrieving data from the cursor: " + event.target.errorCode));
    };
};

/**
 * Registers a URI in the lexicon. It returns the allocated OID for the URI.
 * As a side effect it increases the cost counter for that URI if it is already registered.
 * @param uri
 * @param callback
 * @returns URI's OID.
 */
PersistentLexicon.prototype.registerUri = function (uri, callback) {
    if (uri === this.defaultGraphUri) {
        callback(this.defaultGraphOid);
    } else {
        const objectStore = this.db.transaction(["components"], "readwrite").objectStore("components");
        const request = objectStore.index("value").get("_u:" + uri);
        request.onsuccess = function (event) {
            const uriData = event.target.result;
            if (uriData) {
                // found in index -> update
                uriData.counter++;
                const oid = uriData.id;
                const requestUpdate = objectStore.put(uriData);
                requestUpdate.onsuccess = function (_) {
                    callback(oid);
                };
                requestUpdate.onerror = function (eventUpdate) {
                    callback(null, new Error("Error updating the URI data" + eventUpdate.target.errorCode));
                };
            } else {
                // not found -> create
                const requestAdd = objectStore.add({ value: "_u:" + uri, counter: 0, uri: true });
                requestAdd.onsuccess = function (eventAdd) {
                    callback(eventAdd.target.result);
                };
                requestAdd.onerror = function (eventAdd) {
                    callback(null, new Error("Error inserting the URI data" + eventAdd.target.errorCode));
                };
            }
        };
        request.onerror = function (event) {
            callback(null, new Error("Error retrieving the URI data" + event.target.errorCode));
        };
    }
};

/**
 * Returns the OID associated to the URI.
 * If the URI hasn't been  associated in the lexicon, -1 is returned.
 * @param uri
 * @param callback
 */
PersistentLexicon.prototype.resolveUri = function (uri, callback) {
    if (uri === this.defaultGraphUri) {
        callback(this.defaultGraphOid);
    } else {
        const objectStore = this.db.transaction(["components"]).objectStore("components");
        const request = objectStore.index("value").get("_u:" + uri);
        request.onsuccess = function (event) {
            if (event.target.result != null) {
                callback(event.target.result.id);
            } else callback(-1);
        };
        request.onerror = function (event) {
            callback(null, new Error("Error retrieving uri data " + event.target.errorCode));
        };
    }
};

/**
 * Register a new blank node in the lexicon.
 * @param label
 * @returns {string}
 */
PersistentLexicon.prototype.registerBlank = function (callback) {
    const oidStr = Utils.guid();

    const objectStore = this.db.transaction(["components"], "readwrite").objectStore("components");
    const requestAdd = objectStore.add({ value: "_b:" + oidStr, counter: 0, label: true });
    requestAdd.onsuccess = function (event) {
        callback(event.target.result);
    };
    requestAdd.onerror = function (event) {
        callback(null, new Error("Error inserting the URI data" + event.target.errorCode));
    };
};

/**
 * Registers a new literal in the index.
 * @param literal
 * @param callback
 * @returns the OID of the newly registered literal
 */
PersistentLexicon.prototype.registerLiteral = function (literal, callback) {
    const objectStore = this.db.transaction(["components"], "readwrite").objectStore("components");
    const request = objectStore.index("value").get("_l:" + literal);
    request.onsuccess = function (event) {
        const literalData = event.target.result;
        if (literalData) {
            // found in index -> update
            literalData.counter++;
            const oid = literalData.id;
            const requestUpdate = objectStore.put(literalData);
            requestUpdate.onsuccess = function () {
                callback(oid);
            };
            requestUpdate.onerror = function (eventUpdate) {
                callback(null, new Error("Error updating the literal data" + eventUpdate.target.errorCode));
            };
        } else {
            // not found -> create
            const requestAdd = objectStore.add({ value: "_l:" + literal, counter: 0, literal: true });
            requestAdd.onsuccess = function (eventAdd) {
                callback(eventAdd.target.result);
            };
            requestAdd.onerror = function (eventAdd) {
                callback(null, new Error("Error inserting the literal data" + eventAdd.target.errorCode));
            };
        }
    };
    request.onerror = function (event) {
        callback(null, new Error("Error retrieving the literal data" + event.target.errorCode));
    };
};

/**
 * Returns the OID of the resolved literal or -1 if no literal is found.
 * @param literal
 * @param callback
 */
PersistentLexicon.prototype.resolveLiteral = function (literal, callback) {
    const objectStore = this.db.transaction(["components"]).objectStore("components");
    const request = objectStore.index("value").get("_l:" + literal);
    request.onsuccess = function (event) {
        if (event.target.result != null) {
            callback(event.target.result.id);
        } else callback(-1);
    };
    request.onerror = function (event) {
        callback(null, new Error("Error retrieving literal data " + event.target.errorCode));
    };
};

/**
 * Parses a literal URI string into a token object
 * @param uriString
 * @returns A token object with the parsed URI.
 */
PersistentLexicon.prototype.parseUri = function (uriString) {
    return InMemoryLexicon.prototype.parseUri(uriString);
};

// An error of retrieve, also as a warning: the callers take one argument, so the warning is its only trace
const warnedError = function (message) {
    console.warn(message);
    return new Error(message);
};

// Calls back with the literal of a stored lexicon key (see Terms.canonicalLiteralKey, a JSON array); a key of an
// earlier version (the quoted literal, '"x"@en') is an error
const retrieveLiteral = function (key, callback) {
    if (key.startsWith("[")) {
        callback(Terms.canonicalLiteralFromKey(key));
    } else {
        callback(
            null,
            warnedError(
                "A literal stored by an earlier version of the store: open it with overwrite: true and load its data again",
            ),
        );
    }
};

/**
 * Retrieves a token containing the URI, literal or blank node associated
 * to the provided OID.
 * If no value is found, null is returned.
 * @param oid
 * @param callback
 * @returns parsed token or null if not found.
 */
PersistentLexicon.prototype.retrieve = function (oid, callback) {
    if (oid === this.defaultGraphOid) {
        callback({ ...Terms.iri(this.defaultGraphUri), defaultGraph: true });
    } else {
        const transaction = this.db.transaction(["components"]);
        const request = transaction.objectStore("components").get(oid);
        request.onsuccess = (event) => {
            if (event.target.result != null) {
                if (event.target.result.label != null) {
                    const label = "_:" + event.target.result.id;
                    callback(Terms.blank(label));
                } else if (event.target.result.uri != null) {
                    callback(this.parseUri(event.target.result.value.slice(3, event.target.result.value.length)));
                } else if (event.target.result.literal != null) {
                    retrieveLiteral(event.target.result.value.slice(3), callback);
                } else {
                    callback(null, warnedError("Unknown type of component " + JSON.stringify(event.target.result)));
                }
            } else {
                callback(null, null);
            }
        };
        request.onerror = function (event) {
            callback(null, new Error("Error searching in blanks data " + event.target.errorCode));
        };
    }
};

/**
 * Empties the PersistentLexicon and restarts the counters.
 * @param callback
 */
PersistentLexicon.prototype.clear = function (callback) {
    this.defaultGraphOid = 0;
    this.defaultGraphUri = "https://github.com/antoniogarrote/rdfstore-js#default_graph";
    this.defaultGraphUriTerm = Terms.iri(this.defaultGraphUri);

    const transaction = this.db.transaction(["components"], "readwrite");
    const components = transaction.objectStore("components");

    const k = function () {
        if (callback != null) callback();
    };

    const request = components.clear();
    request.onsuccess = k;
    request.onerror = k;
};

/**
 * Removes the values associated to the subject, predicate, object and graph
 * values of the provided quad. Blank nodes are left alone: other quads may still
 * use them, so the query engine releases them with unregisterBlank.
 * @param quad
 * @param key
 * @param callback
 */
PersistentLexicon.prototype.unregister = function (quad, key, callback) {
    const unregisterTerm = (term, oid, k) => {
        if (term == null || term.token === "blank") {
            k();
        } else {
            this._unregisterTerm(term.token, oid, k);
        }
    };
    Utils.seq(
        (k) => {
            unregisterTerm(quad.subject, key.subject, k);
        },
        (k) => {
            unregisterTerm(quad.predicate, key.predicate, k);
        },
        (k) => {
            unregisterTerm(quad.object, key.object, k);
        },
        (k) => {
            unregisterTerm(quad.graph, key.graph, k);
        },
    )(() => {
        callback(true);
    });
};

/**
 * A no-op: _unregisterTerm here ignores the reference counter and deletes the term, so releasing
 * the references of a duplicate would remove terms that stored quads still use.
 * @param quad
 * @param key
 * @param callback
 */
PersistentLexicon.prototype.release = function (quad, key, callback) {
    callback(true);
};

/**
 * Removes a blank node that no quad uses anymore.
 * @param oid
 * @param callback
 */
PersistentLexicon.prototype.unregisterBlank = function (oid, callback) {
    this._unregisterTerm("blank", oid, callback);
};

/**
 * Unregisters a value, either URI, literal or blank.
 * @param kind
 * @param oid
 * @param callback
 * @private
 */
PersistentLexicon.prototype._unregisterTerm = function (kind, oid, callback) {
    let request;
    const transaction = this.db.transaction(["components", "knownGraphs"], "readwrite");
    if (kind === "uri") {
        if (oid != this.defaultGraphOid) {
            const removeKnownGraphs = function () {
                const requestDelete = transaction.objectStore("knownGraphs").delete(oid);
                requestDelete.onsuccess = function () {
                    callback();
                };
            };
            request = transaction.objectStore("components").delete(oid);
            request.onsuccess = removeKnownGraphs;
        } else {
            callback();
        }
    } else {
        request = transaction.objectStore("components").delete(oid);
        request.onsuccess = function () {
            callback();
        };
    }
};

module.exports = {
    PersistentLexicon: PersistentLexicon,
};
