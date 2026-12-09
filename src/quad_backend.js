"use strict";

// imports
const QuadIndex = require("./quad_index").QuadIndex;
const Utils = require("./utils");

/*
 * "perfect" indices for RDF indexing
 *
 * SPOG (?, ?, ?, ?), (s, ?, ?, ?), (s, p, ?, ?), (s, p, o, ?), (s, p, o, g)
 * GP   (?, ?, ?, g), (?, p, ?, g)
 * OGS  (?, ?, o, ?), (?, ?, o, g), (s, ?, o, g)
 * POG  (?, p, ?, ?), (?, p, o, ?), (?, p, o, g)
 * GSP  (s, ?, ?, g), (s, p, ?, g)
 * OS   (s, ?, o, ?)
 *
 * @param configuration['treeOrder'] Tree order for the indices that are going to be created
 * @return The newly created backend.
 */
const QuadBackend = function (configuration, callback) {
    this.indexMap = {};
    this.treeOrder = configuration["treeOrder"];
    this.indices = configuration["index"] || QuadBackend.allIndices;
    this.componentOrders = QuadBackend.componentOrders;

    Utils.eachSeries(
        this.indices,
        (indexKey, k) => {
            new QuadIndex(
                {
                    order: this.treeOrder,
                    componentOrder: this.componentOrders[indexKey],
                },
                (tree) => {
                    this.indexMap[indexKey] = tree;
                    k();
                },
            );
        },
        () => {
            callback(this);
        },
    );
};

QuadBackend.allIndices = ["SPOG", "GP", "OGS", "POG", "GSP", "OS"];
QuadBackend.componentOrders = {
    SPOG: ["subject", "predicate", "object", "graph"],
    GP: ["graph", "predicate", "subject", "object"],
    OGS: ["object", "graph", "subject", "predicate"],
    POG: ["predicate", "object", "graph", "subject"],
    GSP: ["graph", "subject", "predicate", "object"],
    OS: ["object", "subject", "predicate", "graph"],
};

QuadBackend.prototype._indexForPattern = function (pattern) {
    const indexKey = pattern.indexKey;

    for (const index of QuadBackend.allIndices) {
        const indexComponents = QuadBackend.componentOrders[index];
        for (let j = 0; j < indexComponents.length; j++) {
            if (Utils.include(indexKey, indexComponents[j]) === false) {
                break;
            }
            if (j == indexKey.length - 1) {
                return index;
            }
        }
    }

    return "SPOG"; // If no other match, we return the more generic index
};

QuadBackend.prototype.index = function (quad, callback) {
    Utils.eachSeries(
        this.indices,
        (indexKey, k) => {
            const index = this.indexMap[indexKey];
            index.insert(quad, function () {
                k();
            });
        },
        function () {
            callback(true);
        },
    );
};

QuadBackend.prototype.range = function (pattern, callback) {
    const indexKey = this._indexForPattern(pattern);
    const index = this.indexMap[indexKey];
    if (index != null) {
        index.range(pattern, function (quads) {
            callback(quads);
        });
    }
};

QuadBackend.prototype.search = function (quad, callback) {
    const index = this.indexMap["SPOG"];
    if (index != null) {
        index.search(quad, function (result) {
            callback(result != null);
        });
    }
};

QuadBackend.prototype.delete = function (quad, callback) {
    Utils.eachSeries(
        this.indices,
        (indexKey, k) => {
            const index = this.indexMap[indexKey];
            index.delete(quad, function () {
                k();
            });
        },
        function () {
            callback(true);
        },
    );
};

QuadBackend.prototype.clear = function (callback) {
    Utils.eachSeries(
        this.indices,
        (indexKey, k) => {
            new QuadIndex(
                {
                    order: this.treeOrder,
                    componentOrder: this.componentOrders[indexKey],
                },
                (tree) => {
                    this.indexMap[indexKey] = tree;
                    k();
                },
            );
        },
        function () {
            callback(true);
        },
    );
};

module.exports.QuadBackend = QuadBackend;
