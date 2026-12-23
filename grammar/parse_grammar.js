const fs = require("node:fs");

const peggy = require("peggy");

console.log("Starting parsing grammar");

const grammar = fs.readFileSync("grammar/sparql_query.grammar", "utf8");
const parser = peggy.generate(grammar, { output: "source" });
fs.writeFileSync("src/sparql/parser.js", "module.exports = " + parser);

console.log("✅ Finished parsing grammar");
