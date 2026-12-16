"use strict";

/**
 * Resolves with the OIDs of the blank nodes in the in-memory lexicon, as strings.
 */
async function blankOids(lexicon) {
    return (await walkTree(lexicon.oidBlanks)).map((node) => node.key);
}

/**
 * Resolves with the number of entries in the in-memory lexicon's term maps (URI and literal,
 * both directions). A fully released term set counts 0.
 */
async function lexiconTermCount(lexicon) {
    let count = 0;
    for (const tree of [lexicon.uris, lexicon.oidUris, lexicon.literals, lexicon.oidLiterals]) {
        count += (await walkTree(tree)).length;
    }
    return count;
}

/**
 * Resolves with the OID of a new blank node.
 */
function registerBlank(lexicon) {
    return new Promise((resolve) => {
        lexicon.registerBlank(resolve);
    });
}

/**
 * Resolves with the graphs registered in the lexicon.
 */
function registeredGraphs(lexicon) {
    return new Promise((resolve) => {
        lexicon.registeredGraphs(true, resolve);
    });
}

/**
 * Registers the URI (or counts one more reference to it) and resolves with its OID.
 */
function registerUri(lexicon, uri) {
    return new Promise((resolve) => {
        lexicon.registerUri(uri, resolve);
    });
}

/**
 * Resolves with the OID of the URI, or -1 if the lexicon does not hold it.
 */
function resolveUri(lexicon, uri) {
    return new Promise((resolve) => {
        lexicon.resolveUri(uri, resolve);
    });
}

/**
 * Resolves with the term of the OID, or null if the lexicon does not hold it.
 */
function retrieve(lexicon, oid) {
    return new Promise((resolve) => {
        lexicon.retrieve(oid, resolve);
    });
}

/**
 * Resolves with the nodes of a B-tree ({ key, data }) in key order.
 */
function walkTree(tree) {
    const nodes = [];
    return new Promise((resolve) => {
        tree.walk(
            (node) => {
                nodes.push(node);
            },
            () => {
                resolve(nodes);
            },
        );
    });
}

module.exports = {
    blankOids,
    lexiconTermCount,
    registerBlank,
    registeredGraphs,
    registerUri,
    resolveUri,
    retrieve,
    walkTree,
};
