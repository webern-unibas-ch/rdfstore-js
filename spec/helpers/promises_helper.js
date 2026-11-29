"use strict";

/**
 * Resolves with the error the promise rejects with, or with null if it resolves.
 */
function rejection(promise) {
    return promise.then(
        function () {
            return null;
        },
        function (err) {
            return err;
        },
    );
}

module.exports = { rejection };
