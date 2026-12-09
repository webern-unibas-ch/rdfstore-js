"use strict";

/**
 * Resolves with the error the promise rejects with, or with null if it resolves.
 */
function rejection(promise) {
    return promise.then(
        () => null,
        (err) => err,
    );
}

module.exports = { rejection };
