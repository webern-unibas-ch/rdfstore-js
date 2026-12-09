"use strict";

const Utils = require("./utils");
const Tree = require("./btree").Tree;

/**
 * Temporal implementation of the lexicon
 */

const Lexicon = function (callback) {
    this.defaultGraphOid = 0;
    this.defaultGraphUri = "https://github.com/antoniogarrote/rdfstore-js#default_graph";
    this.defaultGraphUriTerm = { token: "uri", prefix: null, suffix: null, value: this.defaultGraphUri };
    this.oidCounter = 1;

    Utils.seq(
        (k) => {
            new Tree(2, (tree) => {
                this.uris = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.literals = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.knownGraphs = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidUris = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidLiterals = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidBlanks = tree;
                k();
            });
        },
    )(() => {
        if (callback != null) callback(this);
    });
};

/**
 * Registers a new graph in the lexicon list of known graphs.
 * @param oid
 * @param uriToken
 * @param callback
 */
Lexicon.prototype.registerGraph = function (oid, uriToken, callback) {
    if (oid != this.defaultGraphOid) {
        this.knownGraphs.insert(oid, uriToken, function () {
            callback();
        });
    } else {
        callback();
    }
};

/**
 * Returns the list of known graphs OIDs or URIs.
 * @param returnUris
 * @param callback
 */
Lexicon.prototype.registeredGraphs = function (returnUris, callback) {
    const graphs = [];
    this.knownGraphs.walk(
        function (node) {
            if (returnUris === true) {
                graphs.push(node.data);
            } else {
                graphs.push(node.key);
            }
        },
        function () {
            callback(graphs);
        },
    );
};

/**
 * Registers a URI in the lexicon. It returns the allocated OID for the URI.
 * As a side effect it increases the cost counter for that URI if it is already registered.
 * @param uri
 * @param callback
 * @returns URI's OID.
 */
Lexicon.prototype.registerUri = function (uri, callback) {
    if (uri === this.defaultGraphUri) {
        callback(this.defaultGraphOid);
    } else {
        this.uris.search(uri, (oidData) => {
            if (oidData == null) {
                const oid = this.oidCounter;
                const oidStr = "u" + oid;
                this.oidCounter++;

                Utils.seq(
                    (k) => {
                        this.uris.insert(uri, [oid, 0], function () {
                            k();
                        });
                    },
                    (k) => {
                        this.oidUris.insert(oidStr, uri, function () {
                            k();
                        });
                    },
                )(function () {
                    callback(oid);
                });
            } else {
                const oid = oidData[0];
                oidData[1] = oidData[1] + 1;
                callback(oid);
            }
        });
    }
};

/**
 * Returns the OID associated to the URI.
 * If the URI hasn't been  associated in the lexicon, -1 is returned.
 * @param uri
 * @param callback
 */
Lexicon.prototype.resolveUri = function (uri, callback) {
    if (uri === this.defaultGraphUri) {
        callback(this.defaultGraphOid);
    } else {
        this.uris.search(uri, function (oidData) {
            if (oidData != null) {
                callback(oidData[0]);
            } else {
                callback(-1);
            }
        });
    }
};

/**
 * Register a new blank node in the lexicon.
 * @param label
 * @returns {string}
 */
Lexicon.prototype.registerBlank = function (callback) {
    const oid = this.oidCounter;
    this.oidCounter++;
    const oidStr = "" + oid;
    this.oidBlanks.insert(oidStr, oidStr, function () {
        callback(oid);
    });
};

/**
 * Registers a new literal in the index.
 * @param literal
 * @param callback
 * @returns the OID of the newly registered literal
 */
Lexicon.prototype.registerLiteral = function (literal, callback) {
    this.literals.search(literal, (oidData) => {
        if (oidData == null) {
            const oid = this.oidCounter;
            const oidStr = "l" + oid;
            this.oidCounter++;

            Utils.seq(
                (k) => {
                    this.literals.insert(literal, [oid, 0], function () {
                        k();
                    });
                },
                (k) => {
                    this.oidLiterals.insert(oidStr, literal, function () {
                        k();
                    });
                },
            )(function () {
                callback(oid);
            });
        } else {
            const oid = oidData[0];
            oidData[1] = oidData[1] + 1;
            callback(oid);
        }
    });
};

/**
 * Returns the OID of the resolved literal or -1 if no literal is found.
 * @param literal
 * @param callback
 */
Lexicon.prototype.resolveLiteral = function (literal, callback) {
    this.literals.search(literal, function (oidData) {
        if (oidData != null) {
            callback(oidData[0]);
        } else {
            callback(-1);
        }
    });
};

/**
 * Transforms a literal string into a token object.
 * @param literalString
 * @returns A token object with the parsed literal.
 */
Lexicon.prototype.parseLiteral = function (literalString) {
    let parts = literalString.lastIndexOf("@");
    if (
        parts != -1 &&
        literalString[parts - 1] === '"' &&
        literalString.substring(parts, literalString.length).match(/^@[a-zA-Z]+(-[a-zA-Z0-9]+)*$/) != null
    ) {
        const value = literalString.substring(1, parts - 1);
        const lang = literalString.substring(parts + 1, literalString.length).toLowerCase();
        return { token: "literal", value: value, lang: lang };
    }

    parts = literalString.lastIndexOf("^^");
    if (
        parts != -1 &&
        literalString[parts - 1] === '"' &&
        literalString[parts + 2] === "<" &&
        literalString[literalString.length - 1] === ">"
    ) {
        const value = literalString.substring(1, parts - 1);
        const type = literalString.substring(parts + 3, literalString.length - 1);

        return { token: "literal", value: value, type: type };
    }

    const value = literalString.substring(1, literalString.length - 1);
    return { token: "literal", value: value };
};

/**
 * Parses a literal URI string into a token object
 * @param uriString
 * @returns A token object with the parsed URI.
 */
Lexicon.prototype.parseUri = function (uriString) {
    return { token: "uri", value: uriString };
};

/**
 * Retrieves a token containing the URI, literal or blank node associated
 * to the provided OID.
 * If no value is found, null is returned.
 * @param oid
 * @param callback
 * @returns parsed token or null if not found.
 */
Lexicon.prototype.retrieve = function (oid, callback) {
    if (oid === this.defaultGraphOid) {
        callback({
            token: "uri",
            value: this.defaultGraphUri,
            prefix: null,
            suffix: null,
            defaultGraph: true,
        });
    } else {
        Utils.seq(
            (found, k) => {
                this.oidUris.search("u" + oid, (maybeUri) => {
                    if (maybeUri != null) {
                        k(null, this.parseUri(maybeUri));
                    } else {
                        k(null, null);
                    }
                });
            },
            (found, k) => {
                if (found == null) {
                    this.oidLiterals.search("l" + oid, (maybeLiteral) => {
                        if (maybeLiteral != null) {
                            k(null, this.parseLiteral(maybeLiteral));
                        } else {
                            k(null, null);
                        }
                    });
                } else {
                    k(null, found);
                }
            },
            (found, k) => {
                if (found == null) {
                    this.oidBlanks.search("" + oid, function (maybeBlank) {
                        if (maybeBlank != null) {
                            k(null, { token: "blank", value: "_:" + oid });
                        } else {
                            k(null, null);
                        }
                    });
                } else {
                    k(null, found);
                }
            },
        )(null, function (_, found) {
            callback(found);
        });
    }
};

/**
 * Empties the lexicon and restarts the counters.
 * @param callback
 */
Lexicon.prototype.clear = function (callback) {
    this.defaultGraphOid = 0;
    this.defaultGraphUri = "https://github.com/antoniogarrote/rdfstore-js#default_graph";
    this.defaultGraphUriTerm = { token: "uri", prefix: null, suffix: null, value: this.defaultGraphUri };
    this.oidCounter = 1;

    Utils.seq(
        (k) => {
            new Tree(2, (tree) => {
                this.uris = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.literals = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.knownGraphs = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidUris = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidLiterals = tree;
                k();
            });
        },
        (k) => {
            new Tree(2, (tree) => {
                this.oidBlanks = tree;
                k();
            });
        },
    )(function () {
        if (callback != null) callback();
    });
};

/**
 * Removes the values associated to the subject, predicate, object and graph
 * values of the provided quad. Blank nodes are left alone: other quads may still
 * use them, so the query engine releases them with unregisterBlank.
 * @param quad
 * @param key
 * @param callback
 */
Lexicon.prototype.unregister = function (quad, key, callback) {
    const unregisterTerm = (term, oid, k) => {
        if (term == null || term.token === "blank") {
            k();
        } else {
            this._unregisterTerm(term.token, oid, k);
        }
    };
    Utils.seq(
        function (k) {
            unregisterTerm(quad.subject, key.subject, k);
        },
        function (k) {
            unregisterTerm(quad.predicate, key.predicate, k);
        },
        function (k) {
            unregisterTerm(quad.object, key.object, k);
        },
        function (k) {
            unregisterTerm(quad.graph, key.graph, k);
        },
    )(function () {
        callback(true);
    });
};

/**
 * Releases the references to a quad's terms that registering it just added, when no quad was added
 * (a duplicate) or one more after a quad was removed.
 * @param quad
 * @param key
 * @param callback
 */
Lexicon.prototype.release = function (quad, key, callback) {
    this.unregister(quad, key, callback);
};

/**
 * Removes a blank node that no quad uses anymore.
 * @param oid
 * @param callback
 */
Lexicon.prototype.unregisterBlank = function (oid, callback) {
    this._unregisterTerm("blank", oid, callback);
};

/**
 * Drops one reference to the URI or literal with this OID, and removes the term once nothing uses it.
 * @private
 */
Lexicon.prototype._releaseTerm = function (values, oids, oidStr, oid, removeMore, callback) {
    oids.search(oidStr, function (value) {
        if (value == null) return callback();
        values.search(value, function (oidData) {
            if (oidData == null || "" + oidData[0] !== "" + oid) return callback();
            if (oidData[1] > 0) {
                oidData[1]--;
                return callback();
            }
            values.delete(value, function () {
                oids.delete(oidStr, function () {
                    if (removeMore == null) return callback();
                    removeMore(callback);
                });
            });
        });
    });
};

/**
 * Unregisters a value, either URI, literal or blank.
 * @param kind
 * @param oid
 * @param callback
 * @private
 */
Lexicon.prototype._unregisterTerm = function (kind, oid, callback) {
    if (kind === "uri") {
        if (oid != this.defaultGraphOid) {
            this._releaseTerm(
                this.uris,
                this.oidUris,
                "u" + oid,
                oid,
                (k) => {
                    // in case this URI is a graph identifier
                    this.knownGraphs.delete(oid, function () {
                        k();
                    });
                },
                callback,
            );
        } else {
            callback();
        }
    } else if (kind === "literal") {
        this._releaseTerm(this.literals, this.oidLiterals, "l" + oid, oid, null, callback);
    } else if (kind === "blank") {
        this.oidBlanks.delete("" + oid, function () {
            callback();
        });
    } else {
        callback();
    }
};

module.exports = {
    Lexicon: Lexicon,
};
