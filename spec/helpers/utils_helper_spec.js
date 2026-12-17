const Utils = require("../../src/utils");

const { rejection } = require("./promises_helper");
const UtilsHelper = require("./utils_helper");

// calls nextTick the given number of times with the function
const repeatNextTick = (times, f) => {
    for (let i = 0; i < times; i++) {
        Utils.nextTick(f);
    }
};

describe("UtilsHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(UtilsHelper).sort();

        expect(names).toEqual(["synchronously", "uncaughtExceptions"]);
    });

    describe("#synchronously()", () => {
        it("... should return the result of the function", () => {
            const result = UtilsHelper.synchronously(() => "ok");

            expect(result).toBe("ok");
        });

        it("... should run every step at once", () => {
            const step = jasmine.createSpy("step");

            UtilsHelper.synchronously(() => repeatNextTick(250, step));

            expect(step).toHaveBeenCalledTimes(250);
        });

        it("... should pass on an exception of the function", () => {
            const error = new Error("thrown by the function");

            const call = () =>
                UtilsHelper.synchronously(() => {
                    throw error;
                });

            expect(call).toThrow(error);
        });

        // by default one of 100 steps in a row is deferred
        describe("... should set the yield frequency back to its default", () => {
            [
                { name: "for a function that returns", run: () => {} },
                {
                    name: "for a function that throws",
                    run: () => {
                        throw new Error("thrown by the function");
                    },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const step = jasmine.createSpy("step");

                    try {
                        UtilsHelper.synchronously(testCase.run);
                    } catch {
                        // only the yield frequency is under test
                    }

                    repeatNextTick(100, step);

                    expect(step).toHaveBeenCalledTimes(99);
                });
            });
        });
    });

    describe("#uncaughtExceptions()", () => {
        it("... should give every exception left uncaught, in order", async () => {
            const first = new Error("first");
            const second = new Error("second");
            const throwLater = (error, delay) =>
                setTimeout(() => {
                    throw error;
                }, delay);

            const exceptions = await UtilsHelper.uncaughtExceptions(() => {
                throwLater(first, 0);
                throwLater(second, 10);
            });

            expect(exceptions.length).toBe(2);
            expect(exceptions[0]).toBe(first);
            expect(exceptions[1]).toBe(second);
        });

        it("... should give an empty list if nothing is left uncaught", async () => {
            const exceptions = await UtilsHelper.uncaughtExceptions(() => {});

            expect(exceptions).toEqual([]);
        });

        it("... should leave out a rejection nobody handles", async () => {
            const exceptions = await UtilsHelper.uncaughtExceptions(() => {
                Promise.reject(new Error("rejected"));
            });

            expect(exceptions).toEqual([]);
        });

        it("... should pass on an exception of the function and remove its listener", async () => {
            const error = new Error("thrown by the function");
            const before = process.listenerCount("uncaughtExceptionMonitor");

            const err = await rejection(
                UtilsHelper.uncaughtExceptions(() => {
                    throw error;
                }),
            );
            const after = process.listenerCount("uncaughtExceptionMonitor");

            expect(err).toBe(error);
            expect(after).toBe(before);
        });
    });
});
