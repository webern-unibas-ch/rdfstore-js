let fs = require("fs");
let peggy = require("peggy");

console.log("Starting parsing grammar");

let grammar = fs.readFileSync("grammar/sparql_query.grammar", "utf8");
let parser = peggy.generate(grammar, { output: "source" });
fs.writeFileSync("src/parser.js", "module.exports = " + parser);

console.log("✅ Finished parsing grammar");
