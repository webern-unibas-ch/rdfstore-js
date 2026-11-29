"use strict";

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
 * Resolves with the graphs registered in the lexicon.
 */
function registeredGraphs(lexicon) {
    return new Promise(function (resolve) {
        lexicon.registeredGraphs(true, resolve);
    });
}

/**
 * Resolves with the nodes of a B-tree ({ key, data }) in key order.
 */
function walkTree(tree) {
    const nodes = [];
    return new Promise(function (resolve) {
        tree.walk(
            function (node) {
                nodes.push(node);
            },
            function () {
                resolve(nodes);
            },
        );
    });
}

module.exports = { lexiconTermCount, registeredGraphs, walkTree };
