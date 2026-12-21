const PromisesHelper = require("./promises_helper");

// a promise settled by the callback settle gives, called with (err, result)
const settlePromise = (err, result) =>
    new Promise((resolve, reject) => {
        PromisesHelper.settle(resolve, reject)(err, result);
    });

describe("PromisesHelper", () => {
    it("... should provide its functions", () => {
        const names = Object.keys(PromisesHelper).sort();

        expect(names).toEqual(["rejection", "settle", "thrown"]);
    });

    describe("#rejection()", () => {
        it("... should resolve with the error the promise rejects with", async () => {
            const error = new Error("failed");

            const err = await PromisesHelper.rejection(Promise.reject(error));

            expect(err).toBe(error);
        });

        describe("... should resolve with null for a promise that resolves", () => {
            // result: the value the promise resolves with
            [
                { name: "for a value", result: "ok" },
                { name: "for an error object", result: new Error("a result") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const err = await PromisesHelper.rejection(Promise.resolve(testCase.result));

                    expect(err).toBe(null);
                });
            });
        });
    });

    describe("#settle()", () => {
        describe("... should resolve with the result", () => {
            [
                { name: "for the error null", err: null },
                { name: "for the error undefined", err: undefined },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const result = await settlePromise(testCase.err, "ok");

                    expect(result).toBe("ok");
                });
            });
        });

        describe("... should reject with the error as passed", () => {
            [
                { name: "for an Error", err: new Error("failed") },
                { name: "for a string", err: "failed" },
                { name: "for false", err: false },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const err = await PromisesHelper.rejection(settlePromise(testCase.err, "ok"));

                    expect(err).toBe(testCase.err);
                });
            });
        });
    });

    describe("#thrown()", () => {
        describe("... should return what the function throws", () => {
            [
                { name: "for an Error", value: new Error("failed") },
                { name: "for a string", value: "failed" },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const err = PromisesHelper.thrown(() => {
                        throw testCase.value;
                    });

                    expect(err).toBe(testCase.value);
                });
            });
        });

        it("... should return null for a function that returns", () => {
            const err = PromisesHelper.thrown(() => new Error("a result"));

            expect(err).toBe(null);
        });
    });
});
