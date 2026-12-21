"use strict";

// imports
const Utils = require("../utils");
const QueryFilters = require("../query_filters/query_filters").QueryFilters;

const RDFModel = {};

/**
 * Implementation of <http://www.w3.org/TR/rdf-interfaces/>
 */

// Uris map

RDFModel.defaultContext = {
    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    rdfs: "http://www.w3.org/2000/01/rdf-schema#",
    owl: "http://www.w3.org/2002/07/owl#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
    dcterms: "http://purl.org/dc/terms/",
    foaf: "http://xmlns.com/foaf/0.1/",
    cal: "http://www.w3.org/2002/12/cal/ical#",
    vcard: "http://www.w3.org/2006/vcard/ns# ",
    geo: "http://www.w3.org/2003/01/geo/wgs84_pos#",
    cc: "http://creativecommons.org/ns#",
    sioc: "http://rdfs.org/sioc/ns#",
    doap: "http://usefulinc.com/ns/doap#",
    com: "http://purl.org/commerce#",
    ps: "http://purl.org/payswarm#",
    gr: "http://purl.org/goodrelations/v1#",
    sig: "http://purl.org/signature#",
    ccard: "http://purl.org/commerce/creditcard#",
    ldp: "http://www.w3.org/ns/ldp#",
};

RDFModel.UrisMap = function () {
    this.defaultNs = "";
    this.interfaceProperties = ["get", "remove", "set", "setDefault", "addAll", "resolve", "shrink"];
};

RDFModel.UrisMap.prototype.values = function () {
    const collected = {};
    for (const p in this) {
        if (
            !Utils.include(this.interfaceProperties, p) &&
            typeof this[p] !== "function" &&
            p !== "defaultNs" &&
            p !== "interfaceProperties"
        ) {
            collected[p] = this[p];
        }
    }

    return collected;
};

RDFModel.UrisMap.prototype.get = function (prefix) {
    if (prefix.includes(" ")) {
        throw new Error("Prefix must not contain any whitespaces");
    }
    return this[prefix];
};

RDFModel.UrisMap.prototype.remove = function (prefix) {
    if (prefix.includes(" ")) {
        throw new Error("Prefix must not contain any whitespaces");
    }

    delete this[prefix];

    return null;
};

RDFModel.UrisMap.prototype.set = function (prefix, iri) {
    if (prefix.includes(" ")) {
        throw new Error("Prefix must not contain any whitespaces");
    }

    this[prefix] = iri;
};

RDFModel.UrisMap.prototype.setDefault = function (iri) {
    this.defaultNs = iri;
};

RDFModel.UrisMap.prototype.addAll = function (prefixMap, override) {
    for (const prefix in prefixMap) {
        if (!Utils.include(this.interfaceProperties, prefix)) {
            if (this[prefix] != null) {
                if (override === true) {
                    this[prefix] = prefixMap[prefix];
                }
            } else {
                this[prefix] = prefixMap[prefix];
            }
        }
    }

    return this;
};

RDFModel.UrisMap.prototype.resolve = function (curie) {
    const parts = curie.split(":");
    const ns = parts[0];
    const suffix = parts[1];
    if (ns === "") {
        if (this.defaultNs == null) {
            return null;
        } else {
            return this.defaultNs + suffix;
        }
    } else if (this[ns] != null) {
        return this[ns] + suffix;
    } else {
        return null;
    }
};

RDFModel.UrisMap.prototype.shrink = function (iri) {
    for (const ns in this) {
        const prefix = this[ns];
        if (iri.startsWith(prefix)) {
            if (prefix !== "" && ns != "defaultNs") {
                const suffix = iri.split(prefix)[1];
                return ns + ":" + suffix;
            }
        }
    }

    return iri;
};

// Profile

RDFModel.Profile = function () {
    this.prefixes = new RDFModel.UrisMap();
    this.terms = new RDFModel.UrisMap();
};

RDFModel.Profile.prototype.importProfile = function (profile, override) {
    this.prefixes.addAll(profile.prefixes, override);
    this.terms.addAll(profile.terms, override);
};

RDFModel.Profile.prototype.resolve = function (toResolve) {
    if (toResolve.includes(":")) {
        return this.prefixes.resolve(toResolve);
    } else if (this.terms[toResolve] != null) {
        return this.terms.resolve(toResolve);
    } else {
        return null;
    }
};

RDFModel.Profile.prototype.setDefaultPrefix = function (iri) {
    this.prefixes.setDefault(iri);
};

RDFModel.Profile.prototype.setDefaultVocabulary = function (iri) {
    this.terms.setDefault(iri);
};

RDFModel.Profile.prototype.setPrefix = function (prefix, iri) {
    this.prefixes.set(prefix, iri);
};

RDFModel.Profile.prototype.setTerm = function (term, iri) {
    this.terms.set(term, iri);
};

// RDF environemnt
RDFModel.RDFEnvironment = function () {
    RDFModel.Profile.call(this);
    this.blankNodeCounter = 0;
    this.filters = {
        s: function (s) {
            return function (t) {
                return t.subject.equals(s);
            };
        },
        p: function (p) {
            return function (t) {
                return t.predicate.equals(p);
            };
        },
        o: function (o) {
            return function (t) {
                return t.object.equals(o);
            };
        },
        sp: function (s, p) {
            return function (t) {
                return t.subject.equals(s) && t.predicate.equals(p);
            };
        },
        so: function (s, o) {
            return function (t) {
                return t.subject.equals(s) && t.object.equals(o);
            };
        },
        po: function (p, o) {
            return function (t) {
                return t.predicate.equals(p) && t.object.equals(o);
            };
        },
        spo: function (s, p, o) {
            return function (t) {
                return t.subject.equals(s) && t.predicate.equals(p) && t.object.equals(o);
            };
        },
        describes: function (v) {
            return function (t) {
                return t.subject.equals(v) || t.object.equals(v);
            };
        },
        type: (o) => {
            const type = this.resolve("rdf:type");
            return function (t) {
                return t.predicate.equals(type) && t.object.equals(o);
            };
        },
    };

    for (const p in RDFModel.defaultContext) {
        this.prefixes.set(p, RDFModel.defaultContext[p]);
    }
};
RDFModel.RDFEnvironment.prototype = Object.create(RDFModel.Profile.prototype, {
    constructor: { value: RDFModel.RDFEnvironment, writable: true, configurable: true },
});

RDFModel.RDFEnvironment.prototype.createBlankNode = function () {
    const bnode = new RDFModel.BlankNode(this.blankNodeCounter);
    this.blankNodeCounter++;
    return bnode;
};

RDFModel.RDFEnvironment.prototype.createNamedNode = function (value) {
    const resolvedValue = this.resolve(value);
    if (resolvedValue != null) {
        return new RDFModel.NamedNode(resolvedValue);
    } else {
        return new RDFModel.NamedNode(value);
    }
};

RDFModel.RDFEnvironment.prototype.createLiteral = function (value, language, datatype) {
    if (datatype != null) {
        return new RDFModel.Literal(value, language, datatype.toString());
    } else {
        return new RDFModel.Literal(value, language, datatype);
    }
};

RDFModel.RDFEnvironment.prototype.createTriple = function (subject, predicate, object) {
    return new RDFModel.Triple(subject, predicate, object);
};

RDFModel.RDFEnvironment.prototype.createGraph = function (triples) {
    const graph = new RDFModel.Graph();
    if (triples != null) {
        for (const triple of triples) {
            graph.add(triple);
        }
    }
    return graph;
};

RDFModel.RDFEnvironment.prototype.createAction = function (test, action) {
    return function (triple) {
        if (test(triple)) {
            return action(triple);
        } else {
            return triple;
        }
    };
};

RDFModel.RDFEnvironment.prototype.createProfile = function (empty) {
    // empty (opt);
    if (empty === true) {
        return new RDFModel.RDFEnvironment.Profile();
    } else {
        const profile = new RDFModel.RDFEnvironment.Profile();
        profile.importProfile(this);

        return profile;
    }
};

RDFModel.RDFEnvironment.prototype.createTermMap = function (empty) {
    if (empty === true) {
        return new RDFModel.UrisMap();
    } else {
        const cloned = this.terms.values();
        const termMap = new RDFModel.UrisMap();

        for (const p in cloned) {
            termMap[p] = cloned[p];
        }

        return termMap;
    }
};

RDFModel.RDFEnvironment.prototype.createPrefixMap = function (empty) {
    if (empty === true) {
        return new RDFModel.UrisMap();
    } else {
        const cloned = this.prefixes.values();
        const prefixMap = new RDFModel.UrisMap();

        for (const p in cloned) {
            prefixMap[p] = cloned[p];
        }

        return prefixMap;
    }
};

// Common RDFNode interface

RDFModel.RDFNode = function (interfaceName) {
    this.interfaceName = interfaceName;
};

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

// the node as a string that is the same for equal nodes: kind, value, language tag in lower case or datatype,
// with no datatype for xsd:string
const termKey = function (node) {
    const language = node.language == null ? null : String(node.language).toLowerCase();
    const datatype = language == null && (node.datatype || node.type) ? String(node.datatype || node.type) : null;
    return JSON.stringify([
        node.interfaceName,
        String(node.nominalValue),
        language,
        datatype === XSD_STRING ? null : datatype,
    ]);
};

// the keys of the terms in lines; JSON has no line breaks in its strings
const tripleKey = function (triple) {
    return termKey(triple.subject) + "\n" + termKey(triple.predicate) + "\n" + termKey(triple.object);
};

RDFModel.RDFNode.prototype.equals = function (otherNode) {
    if (otherNode.interfaceName == null) {
        return this.valueOf() == otherNode;
    }

    // most nodes differ in kind or value: only the others need their keys, for language and datatype
    if (
        this.interfaceName !== otherNode.interfaceName ||
        String(this.nominalValue) !== String(otherNode.nominalValue)
    ) {
        return false;
    }
    return termKey(this) === termKey(otherNode);
};

// Blank node

RDFModel.BlankNode = function (bnodeId) {
    RDFModel.RDFNode.call(this, "BlankNode");
    this.nominalValue = "_:" + bnodeId;
    this.bnodeId = bnodeId;
};

RDFModel.BlankNode.prototype = Object.create(RDFModel.RDFNode.prototype, {
    constructor: { value: RDFModel.BlankNode, writable: true, configurable: true },
});

RDFModel.BlankNode.prototype.toString = function () {
    return this.nominalValue;
};

RDFModel.BlankNode.prototype.toNT = function () {
    return this.nominalValue;
};

RDFModel.BlankNode.prototype.valueOf = function () {
    return this.nominalValue;
};

// Literal node

RDFModel.Literal = function (value, language, datatype) {
    RDFModel.RDFNode.call(this, "Literal");
    this.nominalValue = value;
    if (language != null) {
        this.language = language;
    } else if (datatype != null) {
        this.datatype = datatype;
    }
};

RDFModel.Literal.prototype = Object.create(RDFModel.RDFNode.prototype, {
    constructor: { value: RDFModel.Literal, writable: true, configurable: true },
});

// value in quotes, with the language tag or the datatype, which is given in angle brackets
const quotedLiteral = function (value, language, datatype) {
    const quoted = '"' + value + '"';
    if (language != null) {
        return quoted + "@" + language;
    } else if (datatype) {
        return quoted + "^^" + datatype;
    }

    return quoted;
};

// the characters N-Triples doesn't allow in a string, with their escapes
const NT_ESCAPES = { "\\": String.raw`\\`, '"': String.raw`\"`, "\n": String.raw`\n`, "\r": String.raw`\r` };

// an IRI in N-Triples; the characters it doesn't allow there (up to the space, and <>"{}|^`\) as \uXXXX
const iriToNT = function (iri) {
    const escaped = String(iri).replace(
        /[^!-\uFFFF]|[<>"{}|^`\\]/g,
        (char) => String.raw`\u` + char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"),
    );
    return "<" + escaped + ">";
};

// the value as it is, for reading; toNT() escapes it
RDFModel.Literal.prototype.toString = function () {
    const datatype = this.datatype || this.type;
    return quotedLiteral(this.nominalValue, this.language, datatype && "<" + datatype + ">");
};

// throws for an invalid language tag, which N-Triples has no escape for
RDFModel.Literal.prototype.toNT = function () {
    if (this.language != null && !Utils.isLanguageTag(this.language)) {
        throw new Error("Invalid language tag: " + this.language);
    }
    const escaped = String(this.nominalValue).replace(/[\\"\n\r]/g, (char) => NT_ESCAPES[char]);
    const datatype = this.datatype || this.type;
    return quotedLiteral(escaped, this.language, datatype && iriToNT(datatype));
};

RDFModel.Literal.prototype.valueOf = function () {
    return QueryFilters.effectiveTypeValue({
        token: "literal",
        type: this.type || this.datatype,
        value: this.nominalValue,
        language: this.language,
    });
};

// NamedNode node

RDFModel.NamedNode = function (val) {
    RDFModel.RDFNode.call(this, "NamedNode");
    if (val.value != null) {
        this.nominalValue = val.value;
    } else {
        this.nominalValue = val;
    }
};

RDFModel.NamedNode.prototype = Object.create(RDFModel.RDFNode.prototype, {
    constructor: { value: RDFModel.NamedNode, writable: true, configurable: true },
});

RDFModel.NamedNode.prototype.toString = function () {
    return this.nominalValue;
};

RDFModel.NamedNode.prototype.toNT = function () {
    return iriToNT(this.nominalValue);
};

RDFModel.NamedNode.prototype.valueOf = function () {
    return this.nominalValue;
};

// Triple interface
RDFModel.Triple = function (subject, predicate, object) {
    this.subject = subject;
    this.predicate = predicate;
    this.object = object;
};

RDFModel.Triple.prototype.equals = function (otherTriple) {
    return (
        this.subject.equals(otherTriple.subject) &&
        this.predicate.equals(otherTriple.predicate) &&
        this.object.equals(otherTriple.object)
    );
};

RDFModel.Triple.prototype.toString = function () {
    return this.subject.toNT() + " " + this.predicate.toNT() + " " + this.object.toNT() + " . \r\n";
};

// Graph interface

RDFModel.Graph = function () {
    this.triples = [];
    this.duplicates = new Set();
    this.actions = [];
    this.length = 0;
};

// adds the triple unless the graph has an equal one
const addOnce = function (graph, triple) {
    const key = tripleKey(triple);
    if (!graph.duplicates.has(key)) {
        graph.duplicates.add(key);
        graph.triples.push(triple);
    }

    graph.length = graph.triples.length;
};

RDFModel.Graph.prototype.add = function (triple) {
    for (const action of this.actions) {
        triple = action(triple);
    }

    addOnce(this, triple);
    return this;
};

// with run, the action changes the triples of the graph too; of the triples it makes equal, the first stays
RDFModel.Graph.prototype.addAction = function (tripleAction, run) {
    this.actions.push(tripleAction);
    if (run) {
        // a new graph first, so that the graph stays as it is if the action throws
        const changed = new RDFModel.Graph();
        for (const triple of this.triples) {
            addOnce(changed, tripleAction(triple));
        }
        this.triples = changed.triples;
        this.duplicates = changed.duplicates;
        this.length = changed.length;
    }

    return this;
};

RDFModel.Graph.prototype.addAll = function (graph) {
    const newTriples = graph.toArray();
    for (const triple of newTriples) {
        this.add(triple);
    }

    return this;
};

RDFModel.Graph.prototype.remove = function (triple) {
    let toRemove = null;
    for (let i = 0; i < this.triples.length; i++) {
        if (this.triples[i].equals(triple)) {
            this.duplicates.delete(tripleKey(this.triples[i]));
            toRemove = i;
            break;
        }
    }

    if (toRemove != null) {
        this.triples.splice(toRemove, 1);
    }

    this.length = this.triples.length;
    return this;
};

RDFModel.Graph.prototype.toArray = function () {
    return this.triples;
};

RDFModel.Graph.prototype.some = function (p) {
    for (const triple of this.triples) {
        if (p(triple, this) === true) {
            return true;
        }
    }

    return false;
};

RDFModel.Graph.prototype.every = function (p) {
    for (const triple of this.triples) {
        if (p(triple, this) === false) {
            return false;
        }
    }

    return true;
};

RDFModel.Graph.prototype.filter = function (f) {
    const tmp = new RDFModel.Graph();

    for (const triple of this.triples) {
        if (f(triple, this) === true) {
            tmp.add(triple);
        }
    }

    return tmp;
};

RDFModel.Graph.prototype.forEach = function (f) {
    for (const triple of this.triples) {
        f(triple, this);
    }
};

// a new graph, without actions, with the triples of both graphs, each once
RDFModel.Graph.prototype.merge = function (g) {
    return new RDFModel.Graph().addAll(this).addAll(g);
};

RDFModel.Graph.prototype.match = function (subject, predicate, object, limit) {
    const graph = new RDFModel.Graph();

    let matched = 0;
    for (const triple of this.triples) {
        if (subject == null || triple.subject.equals(subject)) {
            if (predicate == null || triple.predicate.equals(predicate)) {
                if (object == null || triple.object.equals(object)) {
                    if (limit == null || matched < limit) {
                        matched++;
                        graph.add(triple);
                    } else {
                        return graph;
                    }
                }
            }
        }
    }

    return graph;
};

RDFModel.Graph.prototype.removeMatches = function (subject, predicate, object) {
    const toRemove = [];
    for (const triple of this.triples) {
        if (subject == null || triple.subject.equals(subject)) {
            if (predicate == null || triple.predicate.equals(predicate)) {
                if (object == null || triple.object.equals(object)) {
                    toRemove.push(triple);
                }
            }
        }
    }

    for (const triple of toRemove) {
        this.remove(triple);
    }

    return this;
};

RDFModel.Graph.prototype.toNT = function () {
    let n3 = "";

    this.forEach((triple) => {
        n3 = n3 + triple.toString();
    });

    return n3;
};

// Builders for the query engine

RDFModel.buildRDFResource = function (value, bindings, engine, env) {
    if (value.token === "blank") {
        return RDFModel.buildBlankNode(value, bindings, engine, env);
    } else if (value.token === "literal") {
        return RDFModel.buildLiteral(value, bindings, engine, env);
    } else if (value.token === "uri") {
        return RDFModel.buildNamedNode(value, bindings, engine, env);
    } else if (value.token === "var") {
        const result = bindings[value.value];
        if (result != null) {
            return RDFModel.buildRDFResource(result, bindings, engine, env);
        } else {
            return null;
        }
    } else {
        return null;
    }
};

RDFModel.buildBlankNode = function (value, bindings, engine, env) {
    if (value.valuetmp != null) {
        value.value = value.valuetmp;
    }
    if (value.value.startsWith("_:")) {
        value.value = value.value.split("_:")[1];
    }
    return new RDFModel.BlankNode(value.value);
};

// the events of an update give the datatype as a term object, a prefixed name too
RDFModel.buildLiteral = function (value, bindings, engine, env) {
    let datatype = value.type;
    if (datatype != null && typeof datatype === "object") {
        datatype = RDFModel.buildNamedNode(datatype, bindings, engine, env).nominalValue;
    }
    return new RDFModel.Literal(value.value, value.lang, datatype);
};

RDFModel.buildNamedNode = function (value, bindings, engine, env) {
    if (value.value != null) {
        return new RDFModel.NamedNode(value);
    } else if (value.prefix != null) {
        const prefix = engine.resolveNsInEnvironment(value.prefix, env);
        value.value = prefix + value.suffix;
        return new RDFModel.NamedNode(value);
    } else {
        return new RDFModel.NamedNode(value);
    }
};

RDFModel.rdf = new RDFModel.RDFEnvironment();

module.exports = RDFModel;
