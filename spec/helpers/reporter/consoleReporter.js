let reporters = require("jasmine-reporters");

let terminalReporter = new reporters.TerminalReporter({
    color: true,
    showStack: true,
    verbosity: 3,
});
jasmine.getEnv().addReporter(terminalReporter);
