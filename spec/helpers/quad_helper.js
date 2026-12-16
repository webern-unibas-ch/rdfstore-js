"use strict";

/**
 * The components of a quad or index key as one string, "s p o g".
 */
function keyRow(key) {
    return [key.subject, key.predicate, key.object, key.graph].join(" ");
}

/**
 * The components of a quad as the indices hold them: OIDs (numbers), in a pattern also variables (strings).
 */
function quadComponents(subject, predicate, object, graph) {
    return { subject, predicate, object, graph };
}

module.exports = { keyRow, quadComponents };
