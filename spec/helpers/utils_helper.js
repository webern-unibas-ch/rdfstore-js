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

/**
 * Runs the function and waits for the first uncaught exception (at most a second), then 50 ms for more; resolves with
 * the uncaught exceptions, none if there are none. A rejection that nobody handles ends the wait too, but isn't in the
 * list.
 */
async function uncaughtExceptions(run) {
    const exceptions = [];
    // Node calls it for an uncaught exception only, Jasmine's spy also for a rejection
    const monitor = (err) => exceptions.push(err);
    process.on("uncaughtExceptionMonitor", monitor);
    try {
        await jasmine.spyOnGlobalErrorsAsync(async (globalErrorSpy) => {
            const reported = new Promise((resolve) => {
                const timeout = setTimeout(resolve, 1000);
                globalErrorSpy.and.callFake(() => {
                    clearTimeout(timeout);
                    resolve();
                });
            });
            run();
            await reported;
            await new Promise((resolve) => {
                setTimeout(resolve, 50);
            });
        });
    } finally {
        process.off("uncaughtExceptionMonitor", monitor);
    }
    return exceptions;
}

module.exports = { synchronously, uncaughtExceptions };
