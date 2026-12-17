"use strict";

const Utils = require("../../src/utils");

/**
 * Runs the function with every step of the iteration helpers (Utils.nextTick) at once, so that its work is done on
 * return and an exception of a callback reaches the caller; returns its result. What the function defers by other
 * means (a document parser, a promise) still runs later. Sets the yield frequency back to its default.
 */
function synchronously(run) {
    Utils.yieldFrequency(Number.POSITIVE_INFINITY);
    try {
        return run();
    } finally {
        Utils.yieldFrequency(100);
    }
}

module.exports = { synchronously };
