"use strict";

const { styleText } = require("node:util");

// Opt-in reporter: lists suites and specs as they run, next to Jasmine's default reporter.
// Usage: yarn specs:verbose, or yarn jasmine --helper=support/spec_names_reporter.js [spec files…]; not with --parallel.
// The name is printed before the spec runs, so after a hang or crash the last line names the culprit.
// The mark after the name comes from the default reporter: "." passed, "F" failed, "*" pending.
// The duration is coloured by status; styleText drops colours when stdout is no terminal or NO_COLOR is set.

const STATUS_COLOR = { passed: "green", failed: "red", pending: "yellow", notApplicable: "yellow", excluded: "gray" };
const noColor = process.argv.includes("--no-color");
const forceColor = process.argv.includes("--color");

const style = (format, text) =>
    noColor ? text : styleText(format, text, { stream: process.stdout, validateStream: !forceColor });
const write = (text) => process.stdout.write(text);

// Open suites; a suite's name is printed with its first listed spec, so --filter output lists only matching suites.
const suites = [];
let skipped = false;

// Specs that --filter or --filter-path skip are left out; Jasmine's filters only call getFullName and getPath.
const isFiltered = (spec) => {
    const path = suites.map((suite) => suite.description).concat(spec.description);
    const specFilter = jasmine.getEnv().configuration().specFilter;
    return !specFilter({ getFullName: () => spec.fullName, getPath: () => path });
};

jasmine.getEnv().addReporter({
    suiteStarted(suite) {
        suites.push({ description: suite.description, printed: false });
    },
    suiteDone() {
        suites.pop();
    },
    specStarted(spec) {
        skipped = isFiltered(spec);
        if (skipped) return;
        suites.forEach((suite, depth) => {
            if (!suite.printed) write("\n" + "  ".repeat(depth) + style("bold", suite.description));
            suite.printed = true;
        });
        write("\n" + "  ".repeat(suites.length) + spec.description + " ");
    },
    specDone(spec) {
        if (skipped) return;
        const text = spec.status === "excluded" ? "excluded" : spec.duration + " ms";
        write(" " + style(STATUS_COLOR[spec.status] || "reset", text));
    },
    jasmineDone() {
        write("\n\n");
    },
});
