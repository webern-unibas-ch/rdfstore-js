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

/**
 * A callback (err, result) that resolves the promise with the result, or rejects it with the error as passed
 * (unlike Utils.toPromise, which turns it into an Error), so a spec sees what the engine passes on.
 */
function settle(resolve, reject) {
    return (err, result) => (err == null ? resolve(result) : reject(err));
}

module.exports = { rejection, settle };
