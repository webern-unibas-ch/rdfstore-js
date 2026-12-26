"use strict";

const Terms = require("../terms");
const Utils = require("../utils");

const GroupCheck = require("./group_check");
const SparqlParser = require("./parser");

class NonSupportedSparqlFeatureError extends Error {
    constructor(feature, message) {
        super(message || "SPARQL feature " + feature + " non supported");
        this.name = "NonSupportedSparqlFeatureError";
        this.feature = feature;
    }
}

class SparqlParserError extends Error {
    constructor(message) {
        super(message || "Error parsing SPARQL query");
        this.name = "SparqlParserError";
    }
}

/**
 * @doc
 *
 * Based on <http://www.w3.org/2001/sw/DataAccess/rq23/rq24-algebra.html>
 * W3C's note
 */
const AbstractQueryTree = function () {
    // Intentionally left empty: the parsing and rewriting methods live on the prototype.
};

// The builtins QueryFilters.runBuiltInCall evaluates; the grammar parses every SPARQL 1.1 builtin.
const IMPLEMENTED_BUILTINS = new Set([
    "bnode",
    "bound",
    "concat",
    "contains",
    "datatype",
    "encode_for_uri",
    "exists",
    "isblank",
    "isliteral",
    "isuri",
    "lang",
    "langmatches",
    "lcase",
    "notexists",
    "replace",
    "sameterm",
    "str",
    "strafter",
    "strbefore",
    "strends",
    "strlen",
    "strstarts",
    "substr",
    "ucase",
]);

// The graph patterns the grammar parses but the store does not evaluate, by token: [feature, message]
const UNSUPPORTED_PATTERNS = new Map([
    ["inlineData", ["VALUES", "VALUES is not supported"]],
    ["minusgraphpattern", ["MINUS", "MINUS is not supported"]],
    ["servicegraphpattern", ["SERVICE", "SERVICE is not supported"]],
    ["subselect", ["subquery", "Subqueries are not supported"]],
]);

// Throws NonSupportedSparqlFeatureError for the first part of the syntax tree the store does not evaluate: DESCRIBE,
// a graph pattern, property path or builtin and, given the registered custom functions, a custom:name call
// not among them. So a request using one fails before it runs, whatever the data.
const rejectUnsupportedFeatures = function (node, customFns) {
    if (node == null || typeof node !== "object") return;
    if (UNSUPPORTED_PATTERNS.has(node.token)) {
        throw new NonSupportedSparqlFeatureError(...UNSUPPORTED_PATTERNS.get(node.token));
    }
    if (node.token === "path") {
        // throws for an unsupported path
        AbstractQueryTree.normalizePath(node);
        return;
    }
    let name = null;
    if (node.kind === "describe") {
        name = "DESCRIBE";
    } else if (node.expressionType === "builtincall" && !IMPLEMENTED_BUILTINS.has(node.builtincall)) {
        name = node.builtincall.toUpperCase();
    } else if (node.expressionType === "custom" && customFns != null && !Object.hasOwn(customFns, node.name)) {
        name = "custom:" + node.name;
    }
    if (name != null) {
        throw new NonSupportedSparqlFeatureError(name, name + " is not supported");
    }
    for (const key in node) {
        rejectUnsupportedFeatures(node[key], customFns);
    }
};

// The syntax tree of a query or update text, parsed with its codepoint escapes decoded (SPARQL 1.1 §19.2); a syntax
// error gives its position in query_string. customFns: the registered custom functions (QueryEngine.customFns);
// without them, custom:name calls are not checked
AbstractQueryTree.prototype.parseQueryString = function (query_string, customFns) {
    let syntaxTree;
    try {
        syntaxTree = SparqlParser.parse(Utils.normalizeUnicodeLiterals(query_string));
    } catch (e) {
        if (e?.location != null) {
            e.location.start = Utils.originalLocation(query_string, e.location.start.offset);
            e.location.end = Utils.originalLocation(query_string, e.location.end.offset);
        }
        throw e;
    }
    rejectUnsupportedFeatures(syntaxTree, customFns);
    return syntaxTree;
};

AbstractQueryTree.prototype.parseExecutableUnit = function (executableUnit) {
    if (executableUnit.kind === "select") {
        return this.parseSelect(executableUnit);
    } else if (executableUnit.kind === "ask") {
        return this.parseSelect(executableUnit);
    } else if (executableUnit.kind === "modify") {
        return this.parseSelect(executableUnit);
    } else if (executableUnit.kind === "construct") {
        return this.parseSelect(executableUnit);
    } else if (executableUnit.kind === "insertdata") {
        return executableUnit;
    } else if (executableUnit.kind === "deletedata") {
        return executableUnit;
    } else if (executableUnit.kind === "load") {
        return executableUnit;
    } else if (executableUnit.kind === "clear") {
        return executableUnit;
    } else if (executableUnit.kind === "drop") {
        return executableUnit;
    } else if (executableUnit.kind === "create") {
        return executableUnit;
    } else {
        throw new Error("unknown executable unit: " + executableUnit.kind);
    }
};

// Throws a SparqlParserError for a SELECT that can't be grouped (GroupCheck.groupProblem): a grouped SELECT may
// project and use only group variables, aggregates and SELECT aliases. Other units are left unchecked.
const rejectUngroupable = function (unit) {
    const problem = unit.kind === "select" ? GroupCheck.groupProblem(unit) : null;
    if (problem != null) {
        throw new SparqlParserError(problem);
    }
};

// Throws a SparqlParserError for a variable of a GROUP BY or SELECT expression that is in scope of the built pattern
// or of the expressions before it (SPARQL 1.1 18.2.1)
const rejectReassignedVariables = function (unit) {
    const scope = AbstractQueryTree.inScopeVariables(unit.pattern, {});
    const introduce = function (clause, variable) {
        if (scope[variable.value] === true) {
            throw new SparqlParserError(clause + ": variable ?" + variable.value + " is already in scope");
        }
        scope[variable.value] = true;
    };
    for (const condition of unit.group ?? []) {
        if (condition.token === "aliased_expression") {
            introduce("GROUP BY", condition.alias);
        }
    }
    for (const projected of unit.projection ?? []) {
        if (projected.kind === "aliased") {
            introduce("SELECT", projected.alias);
        }
    }
};

AbstractQueryTree.prototype.parseSelect = function (syntaxTree, graph) {
    if (syntaxTree == null) {
        return null;
    }
    syntaxTree.pattern = this.build(syntaxTree.pattern, {}, graph);
    rejectReassignedVariables(syntaxTree);
    rejectUngroupable(syntaxTree);
    return syntaxTree;
};

// numbers the internal variables (fresh: of property path sequences, graph: of GRAPH ?g); module-wide, because
// EXISTS builds its pattern per solution, and the outer solution it is bound with carries the outer ones
let internalVariableCounter = 0;

/**
 * Builds the algebra expression of a pattern. graph is the active graph (SPARQL 1.1 18.6) the patterns inside
 * GRAPH are matched against: an IRI, or for GRAPH ?g an internal variable that the GRAPH node maps to ?g
 * after its patterns are evaluated, so that ?g itself is not bound inside (W3C graph-variable-scope).
 */
AbstractQueryTree.prototype.build = function (node, env, graph) {
    if (node.token === "groupgraphpattern") {
        return this._buildGroupGraphPattern(node, env, graph);
    } else if (node.token === "basicgraphpattern") {
        if (graph != null) {
            for (const triple of node.triplesContext) {
                triple.graph = Utils.copyTerm(graph);
            }
        }
        let bgp = {
            kind: "BGP",
            value: node.triplesContext,
        };
        bgp = AbstractQueryTree.translatePathExpressionsInBGP(bgp, env);
        return bgp;
    } else if (node.token === "graphunionpattern") {
        const a = this.build(node.value[0], env, graph);
        const b = this.build(node.value[1], env, graph);

        return {
            kind: "UNION",
            value: [a, b],
        };
    } else if (node.token === "graphgraphpattern") {
        let internal = null;
        if (node.graph.token === "var") {
            internal = Terms.variable("graph:" + internalVariableCounter++);
        }
        // an inner GRAPH sets its own active graph
        const c = this.build(node.value, env, internal || node.graph);
        return {
            kind: "GRAPH",
            value: c,
            graph: node.graph,
            internal: internal,
        };
    } else if (node.token != null) {
        throw new NonSupportedSparqlFeatureError(
            node.token,
            "Non implemented SPARQL graph pattern: '" + node.token + "'",
        );
    } else {
        throw new SparqlParserError("Error parsing graph pattern: '" + JSON.stringify(node) + "'");
    }
};

/**
 * Translates the property paths of a basic graph pattern. A path of IRIs, sequences and inverses (`:p/^:q`)
 * becomes triple patterns joined by internal variables (fresh:), which the planner joins like the others. Any
 * other path (with *, +, ?, |) becomes a PATH node, evaluated by PropertyPaths. A basic graph pattern with
 * PATH nodes becomes a BGP_SCOPE with its parts, the triple patterns first: they are joined in order (see
 * QueryEngine.executeBGPScope), and its blank nodes and internal variables are dropped only after the join.
 */
AbstractQueryTree.translatePathExpressionsInBGP = function (bgp, env) {
    const triples = [];
    const paths = [];
    for (const triple of bgp.value) {
        if (triple.predicate?.token === "path") {
            const path = AbstractQueryTree.normalizePath(triple.predicate);
            if (isPlainPath(path)) {
                expandPlainPath(triple.subject, path, triple.object, triple.graph, triples);
            } else {
                const pathPattern = { kind: "PATH", subject: triple.subject, path: path, object: triple.object };
                if (triple.graph != null) {
                    pathPattern.graph = triple.graph;
                }
                paths.push(pathPattern);
            }
        } else {
            triples.push(triple);
        }
    }

    if (paths.length === 0) {
        bgp.value = triples;
        return bgp;
    }
    const parts = triples.length > 0 ? [{ kind: "BGP", value: triples, scoped: true }].concat(paths) : paths;
    return { kind: "BGP_SCOPE", value: parts };
};

/**
 * The path of the parser as a tree of {type: 'link', iri}, {type: 'inverse', path}, {type: 'seq', paths},
 * {type: 'alt', paths} and {type: 'zeroOrMore' | 'oneOrMore' | 'zeroOrOne', path}.
 */
AbstractQueryTree.normalizePath = function (node) {
    if (node.token !== "path") {
        return { type: "link", iri: node };
    }
    let path;
    if (node.kind === "element") {
        path = AbstractQueryTree.normalizePath(node.value);
    } else if (node.kind === "sequence" || node.kind === "alternative") {
        path = {
            type: node.kind === "sequence" ? "seq" : "alt",
            paths: node.value.map(AbstractQueryTree.normalizePath),
        };
    } else if (node.kind === "inversePath") {
        path = { type: "inverse", path: AbstractQueryTree.normalizePath(node.value) };
    } else if (node.kind === "negatedPropertySet") {
        throw new NonSupportedSparqlFeatureError(
            "negated property set",
            "Negated property sets (!) in property paths are not supported",
        );
    } else {
        throw new NonSupportedSparqlFeatureError("path expression " + node.kind);
    }

    const modifier = node.modifier;
    if (modifier == null) {
        return path;
    } else if (modifier === "*") {
        return { type: "zeroOrMore", path: path };
    } else if (modifier === "+") {
        return { type: "oneOrMore", path: path };
    } else if (modifier === "?") {
        return { type: "zeroOrOne", path: path };
    } else {
        throw new NonSupportedSparqlFeatureError(
            "property path modifier",
            "Property path modifiers {n,m} are not supported",
        );
    }
};

const isPlainPath = function (path) {
    if (path.type === "link") {
        return true;
    } else if (path.type === "inverse") {
        return isPlainPath(path.path);
    } else if (path.type === "seq") {
        return path.paths.every(isPlainPath);
    } else {
        return false;
    }
};

const expandPlainPath = function (subject, path, object, graph, acum) {
    if (path.type === "link") {
        const triple = { subject: Utils.copyTerm(subject), predicate: path.iri, object: Utils.copyTerm(object) };
        if (graph != null) {
            triple.graph = Utils.copyTerm(graph);
        }
        acum.push(triple);
    } else if (path.type === "inverse") {
        // ^p runs p backwards
        const innerSubject = object;
        const innerObject = subject;
        expandPlainPath(innerSubject, path.path, innerObject, graph, acum);
    } else {
        let current = subject;
        for (let i = 0; i < path.paths.length; i++) {
            const next = i === path.paths.length - 1 ? object : Terms.variable("fresh:" + internalVariableCounter++);
            expandPlainPath(current, path.paths[i], next, graph, acum);
            current = next;
        }
    }
};

/**
 * The IRIs of the links in a path
 */
AbstractQueryTree.pathLinks = function (path, acum) {
    if (path.type === "link") {
        acum.push(path.iri);
    } else if (path.type === "seq" || path.type === "alt") {
        for (const subpath of path.paths) {
            AbstractQueryTree.pathLinks(subpath, acum);
        }
    } else {
        AbstractQueryTree.pathLinks(path.path, acum);
    }
    return acum;
};

// The start of a group: the empty pattern. Inside GRAPH it matches the active graph(s), see
// QueryEngine.executeEMPTY_PATTERN, so every solution binds the graph; the EXISTS of the group's filters get it too.
const groupStart = function (graph, filters) {
    const start = { kind: "EMPTY_PATTERN" };
    if (graph != null) {
        start.graph = Utils.copyTerm(graph);
        for (const filter of filters) {
            AbstractQueryTree.setExistsGraph(filter.value, graph);
        }
    }
    return start;
};

// Extends the patterns so far with a BIND; its variable must not be in scope yet (SPARQL 1.1 18.2.1)
const extendWithBind = function (patterns, bind, scope) {
    const variable = bind.as.value;
    if (scope[variable] === true) {
        throw new SparqlParserError("BIND: variable ?" + variable + " is already in scope");
    }
    scope[variable] = true;
    if (patterns.kind === "EXTEND") {
        patterns.binds.push(bind);
        return patterns;
    }
    return { kind: "EXTEND", value: patterns, binds: [bind] };
};

// The patterns so far, left-joined with the pattern of an OPTIONAL; its filters become the filters of the LEFT_JOIN
const leftJoin = function (patterns, optional) {
    if (optional.kind === "FILTER") {
        return { kind: "LEFT_JOIN", lvalue: patterns, rvalue: optional.value, filter: optional.filter };
    }
    return { kind: "LEFT_JOIN", lvalue: patterns, rvalue: optional, filter: [] };
};

// The patterns so far, joined with the next pattern. The first pattern replaces the start of the group, as inside
// GRAPH it binds the active graph too, except an inner GRAPH: it joins the start of the group (W3C graph-nested-2/3)
const joinPattern = function (patterns, pattern, graph) {
    if (patterns.kind === "EMPTY_PATTERN" && (graph == null || pattern.kind !== "GRAPH")) {
        return pattern;
    }
    return { kind: "JOIN", lvalue: patterns, rvalue: pattern };
};

AbstractQueryTree.prototype._buildGroupGraphPattern = function (node, env, graph) {
    let patterns = groupStart(graph, node.filters);
    // variables in scope of the patterns so far
    const scope = {};
    const buildInScope = (pattern) => {
        const built = this.build(pattern, env, graph);
        AbstractQueryTree.inScopeVariables(built, scope);
        return built;
    };

    for (const pattern of node.patterns) {
        if (pattern.token === "bind") {
            patterns = extendWithBind(patterns, pattern, scope);
        } else if (pattern.token === "optionalgraphpattern") {
            patterns = leftJoin(patterns, buildInScope(pattern.value));
        } else {
            patterns = joinPattern(patterns, buildInScope(pattern), graph);
        }
    }

    if (node.filters.length > 0) {
        return { kind: "FILTER", filter: node.filters, value: patterns };
    }
    return patterns;
};

/**
 * Records the active graph on every EXISTS / NOT EXISTS in a filter expression of a group inside GRAPH.
 * QueryFilters.preprocessExistentialFilters builds the EXISTS pattern per solution with that graph, an
 * internal graph variable replaced by its value in the solution.
 */
AbstractQueryTree.setExistsGraph = function (expression, graph) {
    if (expression == null || typeof expression !== "object") {
        return;
    }
    if (
        expression.expressionType === "builtincall" &&
        (expression.builtincall === "exists" || expression.builtincall === "notexists")
    ) {
        expression.graph = Utils.copyTerm(graph);
    } else {
        for (const p in expression) {
            AbstractQueryTree.setExistsGraph(expression[p], graph);
        }
    }
};

// The patterns an algebra expression is built from; throws for a kind not listed here, so that a new kind is added
// here first (BGP and PATH, which hold triple patterns and a path, are handled by the callers first). Not every child puts its variables in scope:
// inScopeVariables handles such kinds itself.
const childPatterns = function (aqt) {
    switch (aqt.kind) {
        case "BGP_SCOPE":
        case "UNION":
            return aqt.value;
        case "EXTEND":
        case "FILTER":
        case "GRAPH":
            return [aqt.value];
        case "JOIN":
        case "LEFT_JOIN":
            return [aqt.lvalue, aqt.rvalue];
        case "EMPTY_PATTERN":
            return [];
        default:
            throw new Error("Unknown pattern: " + aqt.kind);
    }
};

/**
 * Adds the variables in scope of an algebra expression to acum (SPARQL 1.1 18.2.1). Inside GRAPH ?g the
 * patterns match an internal graph variable, and ?g is in scope only after the GRAPH.
 */
AbstractQueryTree.inScopeVariables = function (aqt, acum) {
    if (aqt.kind === "BGP") {
        for (const triple of aqt.value) {
            ["subject", "predicate", "object"].forEach((component) => {
                if (triple[component]?.token === "var") {
                    acum[triple[component].value] = true;
                }
            });
        }
    } else if (aqt.kind === "PATH") {
        [aqt.subject, aqt.object].forEach((term) => {
            if (term?.token === "var") {
                acum[term.value] = true;
            }
        });
    } else {
        for (const child of childPatterns(aqt)) {
            AbstractQueryTree.inScopeVariables(child, acum);
        }
        if (aqt.kind === "GRAPH" && aqt.graph.token === "var") {
            acum[aqt.graph.value] = true;
        } else if (aqt.kind === "EXTEND") {
            for (const bind of aqt.binds) {
                acum[bind.as.value] = true;
            }
        }
    }
    return acum;
};

/**
 * Collects the triple patterns of a unit or pattern into acum: those of its BGPs, and one for each IRI of a property
 * path, so that observers see changes to them
 */
AbstractQueryTree.prototype.collectBasicTriples = function (aqt, acum = []) {
    if (aqt.kind === "BGP") {
        acum.push(...aqt.value);
    } else if (aqt.kind === "PATH") {
        for (const link of AbstractQueryTree.pathLinks(aqt.path, [])) {
            const triple = {
                subject: Terms.variable("path:s"),
                predicate: link,
                object: Terms.variable("path:o"),
            };
            if (aqt.graph != null) {
                triple.graph = aqt.graph;
            }
            acum.push(triple);
        }
    } else if (aqt.kind === "select" || aqt.kind === "ask" || aqt.kind === "construct") {
        this.collectBasicTriples(aqt.pattern, acum);
    } else {
        for (const child of childPatterns(aqt)) {
            this.collectBasicTriples(child, acum);
        }
    }

    return acum;
};

/**
 * Replaces bindings in an AQT
 */
AbstractQueryTree.prototype.bind = function (aqt, bindings) {
    if (aqt.graph?.token === "var" && bindings[aqt.graph.value] != null) {
        aqt.graph = bindings[aqt.graph.value];
    }
    if (aqt.kind === "FILTER" || aqt.kind === "LEFT_JOIN") {
        aqt.filter = aqt.filter.map((f) => ({ token: "filter", value: this._bindFilter(f.value, bindings) }));
    }
    if (aqt.kind === "select") {
        aqt.pattern = this.bind(aqt.pattern, bindings);
    } else if (aqt.kind === "BGP") {
        aqt.value = this._bindTripleContext(aqt.value, bindings);
    } else if (aqt.kind === "PATH") {
        if (aqt.subject.token === "var" && bindings[aqt.subject.value] != null) {
            aqt.subject = bindings[aqt.subject.value];
        }
        if (aqt.object.token === "var" && bindings[aqt.object.value] != null) {
            aqt.object = bindings[aqt.object.value];
        }
    } else if (aqt.kind === "BGP_SCOPE") {
        aqt.value = aqt.value.map((part) => this.bind(part, bindings));
    } else if (aqt.kind === "UNION") {
        aqt.value[0] = this.bind(aqt.value[0], bindings);
        aqt.value[1] = this.bind(aqt.value[1], bindings);
    } else if (aqt.kind === "GRAPH") {
        if (aqt.internal != null && aqt.graph.token !== "var") {
            // ?g was bound above: the patterns inside match that graph
            const graphBindings = {};
            for (const v in bindings) {
                graphBindings[v] = bindings[v];
            }
            graphBindings[aqt.internal.value] = aqt.graph;
            aqt.internal = null;
            aqt.value = this.bind(aqt.value, graphBindings);
        } else {
            aqt.value = this.bind(aqt.value, bindings);
        }
    } else if (aqt.kind === "LEFT_JOIN" || aqt.kind === "JOIN") {
        aqt.lvalue = this.bind(aqt.lvalue, bindings);
        aqt.rvalue = this.bind(aqt.rvalue, bindings);
    } else if (aqt.kind === "FILTER") {
        aqt.value = this.bind(aqt.value, bindings);
    } else if (aqt.kind === "EXTEND") {
        aqt.value = this.bind(aqt.value, bindings);
        aqt.binds = aqt.binds.map((b) => ({
            token: "bind",
            expression: this._bindFilter(b.expression, bindings),
            as: b.as,
        }));
    } else if (aqt.kind === "EMPTY_PATTERN") {
        // nothing
    } else {
        throw new Error("Unknown pattern: " + aqt.kind);
    }

    return aqt;
};

AbstractQueryTree.prototype._bindTripleContext = function (triples, bindings) {
    for (const triple of triples) {
        // the graph stays: a bound graph variable is replaced like the other components
        delete triple["variables"];
        for (const p in triple) {
            const comp = triple[p];
            if (comp?.token === "var" && bindings[comp.value] != null) {
                triple[p] = bindings[comp.value];
            }
        }
    }

    return triples;
};

AbstractQueryTree.prototype._bindFilter = function (filterExpr, bindings) {
    if (filterExpr.expressionType != null) {
        const expressionType = filterExpr.expressionType;
        if (expressionType == "relationalexpression") {
            filterExpr.op1 = this._bindFilter(filterExpr.op1, bindings);
            filterExpr.op2 = this._bindFilter(filterExpr.op2, bindings);
        } else if (expressionType == "conditionalor" || expressionType == "conditionaland") {
            for (let i = 0; i < filterExpr.operands.length; i++) {
                filterExpr.operands[i] = this._bindFilter(filterExpr.operands[i], bindings);
            }
        } else if (expressionType == "additiveexpression") {
            filterExpr.summand = this._bindFilter(filterExpr.summand, bindings);
            for (const summand of filterExpr.summands) {
                summand.expression = this._bindFilter(summand.expression, bindings);
            }
        } else if (expressionType == "builtincall") {
            for (let i = 0; i < filterExpr.args.length; i++) {
                filterExpr.args[i] = this._bindFilter(filterExpr.args[i], bindings);
            }
        } else if (expressionType == "multiplicativeexpression") {
            filterExpr.factor = this._bindFilter(filterExpr.factor, bindings);
            for (const factor of filterExpr.factors) {
                factor.expression = this._bindFilter(factor.expression, bindings);
            }
        } else if (expressionType == "unaryexpression") {
            filterExpr.expression = this._bindFilter(filterExpr.expression, bindings);
        } else if (expressionType == "irireforfunction") {
            for (let i = 0; filterExpr.args != null && i < filterExpr.args.length; i++) {
                filterExpr.args[i] = this._bindFilter(filterExpr.args[i], bindings);
            }
        } else if (expressionType == "atomic") {
            if (filterExpr.primaryexpression == "var") {
                // lookup the var in the bindings
                if (bindings[filterExpr.value.value] != null) {
                    const val = bindings[filterExpr.value.value];
                    if (val.token === "uri") {
                        filterExpr.primaryexpression = "iri";
                    } else {
                        filterExpr.primaryexpression = "literal";
                    }
                    filterExpr.value = val;
                }
            }
        }
    }

    return filterExpr;
};

module.exports = {
    AbstractQueryTree: AbstractQueryTree,
    NonSupportedSparqlFeatureError: NonSupportedSparqlFeatureError,
    SparqlParserError: SparqlParserError,
};
