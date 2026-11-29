const reporters = require("jasmine-reporters");

const terminalReporter = new reporters.TerminalReporter({
    color: true,
    showStack: true,
    verbosity: 3,
});
jasmine.getEnv().addReporter(terminalReporter);
