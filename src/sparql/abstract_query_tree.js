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
const UNSUPPORTED_PATTERNS = new Map([["servicegraphpattern", ["SERVICE", "SERVICE is not supported"]]]);

// The queries and update operations the grammar parses but the store does not run, by kind: their keyword
const UNSUPPORTED_UNITS = new Map([
    ["describe", "DESCRIBE"],
    ["add", "ADD"],
    ["move", "MOVE"],
    ["copy", "COPY"],
]);

// Throws NonSupportedSparqlFeatureError for the first part of the syntax tree the store does not evaluate: DESCRIBE,
// ADD, MOVE, COPY, a graph pattern, property path or builtin and, given the registered custom functions, a custom:name
// call not among them. So a request using one fails before it runs, whatever the data.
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
    if (node.token === "executableunit" && UNSUPPORTED_UNITS.has(node.kind)) {
        name = UNSUPPORTED_UNITS.get(node.kind);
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
    const aggregateProblem = GroupCheck.aggregateProblem(syntaxTree);
    if (aggregateProblem != null) {
        throw new SparqlParserError(aggregateProblem);
    }
    return syntaxTree;
};

AbstractQueryTree.prototype.parseExecutableUnit = function (executableUnit) {
    switch (executableUnit.kind) {
        case "select":
        case "ask":
        case "modify":
        case "construct":
            return this.parseSelect(executableUnit);
        case "insertdata":
        case "deletedata":
        case "load":
        case "clear":
        case "drop":
        case "create":
            return executableUnit;
        default:
            throw new Error("unknown executable unit: " + executableUnit.kind);
    }
};

// Throws a SparqlParserError for an ASK with ORDER BY, LIMIT or OFFSET: SPARQL 1.1 gives ASK a SolutionModifier ([12])
// for GROUP BY and HAVING, but "An ASK query does not include ORDER BY, LIMIT or OFFSET" (15.1)
const rejectAskModifiers = function (unit) {
    if (unit.kind === "ask" && (unit.order != null || unit.limit != null || unit.offset != null)) {
        throw new SparqlParserError("ASK does not take ORDER BY, LIMIT or OFFSET");
    }
};

// Throws a SparqlParserError for a unit that can't be grouped (GroupCheck.groupProblem, with the variables of the
// built pattern; the VALUES after a grouped query isn't joined to it)
const rejectUngroupable = function (unit) {
    if (GroupCheck.implicitGroup(unit) == null) {
        return;
    }
    const problem = GroupCheck.groupProblem(unit, Object.keys(AbstractQueryTree.inScopeVariables(unit.pattern, {})));
    if (problem != null) {
        throw new SparqlParserError(problem);
    }
};

// Throws a SparqlParserError for a variable of a GROUP BY or SELECT expression that is in scope of the built pattern
// or of the expressions before it (SPARQL 1.1 18.2.1); the VALUES of a grouped query comes before SELECT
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
    if (unit.values != null) {
        AbstractQueryTree.inScopeVariables(unit.values, scope);
    }
    for (const projected of unit.projection) {
        if (projected.kind === "aliased") {
            introduce("SELECT", projected.alias);
        }
    }
};

// The VALUES pattern of a VALUES block: its variables and rows, null for UNDEF
const valuesPattern = (node) => ({ kind: "VALUES", variables: node.variables, rows: node.rows });

/**
 * The VALUES after a query is joined after the grouping (SPARQL 1.1 18.2.4.3): without grouping it joins the
 * pattern, a grouped query keeps it as its VALUES pattern (QueryEngineGrouping.selectGroups).
 */
const joinTrailingValues = function (unit) {
    if (unit.values == null) {
        return;
    }
    const values = valuesPattern(unit.values);
    if (GroupCheck.implicitGroup(unit) == null) {
        unit.pattern = { kind: "JOIN", lvalue: unit.pattern, rvalue: values };
        delete unit.values;
    } else {
        unit.values = values;
    }
};

// The algebra of a unit with a pattern (SELECT, ASK, CONSTRUCT, the WHERE part of an update); a unit without a SELECT
// list (ASK, CONSTRUCT, an update) gets an empty one, as only SELECT has expressions to extend by (SPARQL 1.1 18.2.4.4)
// and its solutions are not projected. The EXISTS of its clauses are built without an active graph: inside GRAPH, a
// subquery is evaluated with that graph as its default graph (see subselectPattern).
AbstractQueryTree.prototype.parseSelect = function (syntaxTree) {
    if (syntaxTree == null) {
        return null;
    }
    rejectAskModifiers(syntaxTree);
    syntaxTree.projection ??= [];
    syntaxTree.pattern = this.build(syntaxTree.pattern, {}, null);
    buildExists(this, unitClauses(syntaxTree), {}, null);
    joinTrailingValues(syntaxTree);
    rejectReassignedVariables(syntaxTree);
    rejectUngroupable(syntaxTree);
    return syntaxTree;
};

// The expressions of a unit's clauses: SELECT, GROUP BY, HAVING and ORDER BY
const unitClauses = (unit) => [unit.projection, unit.group, unit.having, unit.order];

// numbers the internal variables (fresh: of property path sequences, graph: of GRAPH ?g); module-wide, so that those
// of an EXISTS pattern differ from those of the outer solution it is bound with
let internalVariableCounter = 0;

// numbers the EXISTS / NOT EXISTS calls; module-wide, so that the calls of an EXISTS pattern differ from the outer ones
let existsCallCounter = 0;

/**
 * Builds the pattern of each EXISTS / NOT EXISTS call of the expressions in the active graph (see build), when the
 * query is parsed, so that an error in it is raised then. The algebra goes into the call's own field `pattern`, and
 * the call gets an id, by which QueryFilters.preprocessExistentialFilters keeps its results: copies of the call
 * (one per solution, extractAggregates) keep it.
 */
const buildExists = function (tree, expressions, env, graph) {
    for (const call of AbstractQueryTree.existsCalls(expressions)) {
        call.pattern = tree.build(call.args[0], env, graph);
        call.args = [];
        call.id = existsCallCounter++;
    }
};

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
    } else if (node.token === "inlineData") {
        return valuesPattern(node);
    } else if (node.token === "subselect") {
        return subselectPattern(this, node, graph);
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

// The SUBSELECT of a subquery. Its pattern is built without the active graph: inside GRAPH,
// QueryEngine.executeSUBSELECT evaluates the subquery with that graph as its default graph (SPARQL 1.1 18.6).
const subselectPattern = function (tree, node, graph) {
    const subselect = { kind: "SUBSELECT", unit: tree.parseSelect(node) };
    if (graph != null) {
        subselect.graph = Utils.copyTerm(graph);
    }
    return subselect;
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
            paths: node.value.map((part) => AbstractQueryTree.normalizePath(part)),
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
        return path.paths.every((part) => isPlainPath(part));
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
// QueryEngine.executeEMPTY_PATTERN, so every solution binds the graph, which the EXISTS patterns of the group match.
const groupStart = function (graph) {
    const start = { kind: "EMPTY_PATTERN" };
    if (graph != null) {
        start.graph = Utils.copyTerm(graph);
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
// GRAPH it matches the active graph too, except an inner GRAPH (W3C graph-nested-2/3) and VALUES, which match none:
// they join the start of the group
const joinPattern = function (patterns, pattern, graph) {
    if (
        patterns.kind === "EMPTY_PATTERN" &&
        (graph == null || (pattern.kind !== "GRAPH" && pattern.kind !== "VALUES"))
    ) {
        return pattern;
    }
    return { kind: "JOIN", lvalue: patterns, rvalue: pattern };
};

// The patterns so far minus the pattern of a MINUS, whose variables are not in scope after it. Inside GRAPH ?g both
// sides bind its internal variable, which doesn't count as shared (W3C graph-minus): the MINUS node names it.
const minus = function (patterns, pattern, graph) {
    const internal = graph?.token === "var" ? graph : null;
    return { kind: "MINUS", lvalue: patterns, rvalue: pattern, internal: internal };
};

AbstractQueryTree.prototype._buildGroupGraphPattern = function (node, env, graph) {
    let patterns = groupStart(graph);
    // variables in scope of the patterns so far
    const scope = {};
    const buildInScope = (pattern) => {
        const built = this.build(pattern, env, graph);
        AbstractQueryTree.inScopeVariables(built, scope);
        return built;
    };

    buildExists(this, node.filters, env, graph);
    for (const pattern of node.patterns) {
        if (pattern.token === "bind") {
            buildExists(this, pattern.expression, env, graph);
            patterns = extendWithBind(patterns, pattern, scope);
        } else if (pattern.token === "optionalgraphpattern") {
            patterns = leftJoin(patterns, buildInScope(pattern.value));
        } else if (pattern.token === "minusgraphpattern") {
            patterns = minus(patterns, this.build(pattern.value, env, graph), graph);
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
 * Adds the EXISTS / NOT EXISTS calls of an expression, or of a list or object of expressions, to acum, at any depth,
 * but not those inside the pattern of one: they are evaluated with that pattern. Each call is added once: the parser
 * gives each comparison of IN the same left operand.
 */
AbstractQueryTree.existsCalls = function (expression, acum = []) {
    if (expression == null || typeof expression !== "object") {
        return acum;
    }
    if (GroupCheck.isExistsCall(expression)) {
        if (!acum.includes(expression)) {
            acum.push(expression);
        }
    } else {
        for (const p in expression) {
            AbstractQueryTree.existsCalls(expression[p], acum);
        }
    }
    return acum;
};

// The patterns an algebra expression is built from; throws for a kind not listed here, so that a new kind is added
// here first. The callers handle BGP and PATH (triple patterns, a path) before. Not every child puts its variables
// in scope: inScopeVariables handles such kinds itself.
const childPatterns = function (aqt) {
    switch (aqt.kind) {
        case "BGP_SCOPE":
        case "UNION":
            return aqt.value;
        case "EXTEND":
        case "FILTER":
        case "GRAPH":
            return [aqt.value];
        case "SUBSELECT":
            return [aqt.unit.pattern];
        case "JOIN":
        case "LEFT_JOIN":
        case "MINUS":
            return [aqt.lvalue, aqt.rvalue];
        case "EMPTY_PATTERN":
        case "VALUES":
            return [];
        default:
            throw new Error("Unknown pattern: " + aqt.kind);
    }
};

// The names of the variables a SELECT unit (a query or a subquery) projects, in order: those of its SELECT list, or with
// SELECT * those in scope of its pattern (SPARQL 1.1 18.2.1)
AbstractQueryTree.projectedVariables = function (unit) {
    const projection = unit.projection;
    if (projection[0].kind === "*") {
        return Object.keys(AbstractQueryTree.inScopeVariables(unit.pattern, {}));
    }
    return projection.map((item) => GroupCheck.projectedName(item));
};

/**
 * Adds the variables in scope of an algebra expression to acum (SPARQL 1.1 18.2.1). Inside GRAPH ?g the
 * patterns match an internal graph variable, and ?g is in scope only after the GRAPH. Of a MINUS, only the left
 * side's variables are in scope, of a subquery only those it projects.
 */
AbstractQueryTree.inScopeVariables = function (aqt, acum) {
    if (aqt.kind === "MINUS") {
        AbstractQueryTree.inScopeVariables(aqt.lvalue, acum);
    } else if (aqt.kind === "SUBSELECT") {
        for (const name of AbstractQueryTree.projectedVariables(aqt.unit)) {
            acum[name] = true;
        }
    } else if (aqt.kind === "BGP") {
        for (const triple of aqt.value) {
            [triple.subject, triple.predicate, triple.object].forEach((term) => addPatternVariable(term, acum));
        }
    } else if (aqt.kind === "PATH") {
        [aqt.subject, aqt.object].forEach((term) => addPatternVariable(term, acum));
    } else {
        for (const child of childPatterns(aqt)) {
            AbstractQueryTree.inScopeVariables(child, acum);
        }
        for (const variable of ownVariables(aqt)) {
            acum[variable.value] = true;
        }
    }
    return acum;
};

// Adds a term of a triple pattern or path to acum if it is a variable of the query: the internal variables that join
// the parts of a path sequence (fresh:, see translatePathExpressionsInBGP) are dropped from the solutions
const addPatternVariable = function (term, acum) {
    if (term?.token === "var" && !term.value.startsWith("fresh:")) {
        acum[term.value] = true;
    }
};

// The variables a pattern puts in scope besides those of its child patterns: ?g of GRAPH ?g, those of BIND and
// VALUES
const ownVariables = function (aqt) {
    switch (aqt.kind) {
        case "GRAPH":
            return aqt.graph.token === "var" ? [aqt.graph] : [];
        case "EXTEND":
            return aqt.binds.map((bind) => bind.as);
        case "VALUES":
            return aqt.variables;
        default:
            return [];
    }
};

// Adds the triple patterns of a subquery to acum; inside GRAPH with the active graph, as its pattern and the EXISTS
// of its clauses are built without it (subselectPattern)
const subselectTriples = function (subselect, acum) {
    const triples = [];
    patternTriples(subselect.unit, triples);
    for (const triple of triples) {
        acum.push(triple.graph == null && subselect.graph != null ? { ...triple, graph: subselect.graph } : triple);
    }
};

// The expressions of a unit or pattern node itself, which may hold EXISTS calls: a unit's clauses, the filters of
// FILTER and LEFT_JOIN, the binds of EXTEND; those buildExists builds the EXISTS of
const nodeExpressions = function (aqt) {
    switch (aqt.kind) {
        case "select":
        case "ask":
        case "construct":
            return unitClauses(aqt);
        case "FILTER":
        case "LEFT_JOIN":
            return aqt.filter;
        case "EXTEND":
            return aqt.binds;
        default:
            return [];
    }
};

// Adds the triple patterns of a BGP or property path to acum, or those of the parts of another node (patternTriples)
const nodeTriples = function (aqt, acum) {
    if (aqt.kind === "BGP") {
        for (const triple of aqt.value) {
            acum.push(triple);
        }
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
        patternTriples(aqt.pattern, acum);
    } else if (aqt.kind === "SUBSELECT") {
        subselectTriples(aqt, acum);
    } else {
        for (const child of childPatterns(aqt)) {
            patternTriples(child, acum);
        }
    }
};

// Adds the triple patterns of the BGPs and property paths of a unit or pattern to acum, then those of the patterns of
// the EXISTS calls of its own expressions
const patternTriples = function (aqt, acum) {
    nodeTriples(aqt, acum);
    for (const call of AbstractQueryTree.existsCalls(nodeExpressions(aqt))) {
        patternTriples(call.pattern, acum);
    }
};

/**
 * Collects the triple patterns of a unit or pattern into acum: those of its BGPs, one for each IRI of a property path,
 * and those of the patterns of its EXISTS calls, at any depth, so that observers see changes to them
 */
AbstractQueryTree.prototype.collectBasicTriples = function (aqt, acum = []) {
    patternTriples(aqt, acum);
    return acum;
};

// the value of a bound variable, otherwise the term itself
const boundTerm = (term, bindings) =>
    term?.token === "var" && bindings[term.value] != null ? bindings[term.value] : term;

// The rows of a VALUES pattern that the bound variables match, with their values for UNDEF: its join with the bindings
const boundRows = function (values, bindings) {
    const rows = [];
    for (const row of values.rows) {
        const bound = values.variables.map((variable, i) => bindings[variable.value] ?? row[i]);
        if (bound.every((term, i) => row[i] == null || Terms.termKey(term) === Terms.termKey(row[i]))) {
            rows.push(bound);
        }
    }
    return rows;
};

// The bindings of the named variables that are bound
const boundSubset = function (names, bindings) {
    const subset = {};
    for (const name of names) {
        if (bindings[name] != null) {
            subset[name] = bindings[name];
        }
    }
    return subset;
};

/**
 * Replaces the bound variables of an algebra expression by their values, in place. The pattern of an EXISTS inside
 * it stays: QueryFilters.preprocessExistentialFilters evaluates it with the outer solution. A variable that BIND or
 * the SELECT list of a subquery binds gets its value only after their pattern is matched: they keep its outer value
 * as outerBindings, and QueryEngine.executeEXTEND and executeSUBSELECT keep only the solutions compatible with it.
 * Inside a subquery only its projected variables are bound: its other variables are not those of the outer solution.
 */
AbstractQueryTree.prototype.bind = function (aqt, bindings) {
    if (aqt.graph != null) {
        aqt.graph = boundTerm(aqt.graph, bindings);
    }
    if (aqt.kind === "FILTER" || aqt.kind === "LEFT_JOIN") {
        for (const filter of aqt.filter) {
            this._bindFilter(filter.value, bindings);
        }
    }
    let innerBindings = bindings;
    switch (aqt.kind) {
        case "select":
            this.bind(aqt.pattern, bindings);
            return aqt;
        case "BGP":
            this._bindTripleContext(aqt.value, bindings);
            return aqt;
        case "PATH":
            aqt.subject = boundTerm(aqt.subject, bindings);
            aqt.object = boundTerm(aqt.object, bindings);
            return aqt;
        case "GRAPH":
            if (aqt.internal != null && aqt.graph.token !== "var") {
                // ?g was bound above: the patterns inside match that graph
                innerBindings = { ...bindings, [aqt.internal.value]: aqt.graph };
                aqt.internal = null;
            }
            break;
        case "EXTEND":
            for (const bind of aqt.binds) {
                this._bindFilter(bind.expression, bindings);
            }
            aqt.outerBindings = boundSubset(
                aqt.binds.map((bind) => bind.as.value),
                bindings,
            );
            break;
        case "VALUES":
            aqt.rows = boundRows(aqt, bindings);
            return aqt;
        case "SUBSELECT":
            aqt.outerBindings = boundSubset(AbstractQueryTree.projectedVariables(aqt.unit), bindings);
            this.bind(aqt.unit.pattern, aqt.outerBindings);
            return aqt;
        default:
        // the other kinds have nothing to bind but their patterns
    }
    for (const child of childPatterns(aqt)) {
        this.bind(child, innerBindings);
    }
    return aqt;
};

AbstractQueryTree.prototype._bindTripleContext = function (triples, bindings) {
    for (const triple of triples) {
        // the graph stays: a bound graph variable is replaced like the other components
        delete triple["variables"];
        for (const p in triple) {
            triple[p] = boundTerm(triple[p], bindings);
        }
    }

    return triples;
};

/**
 * Replaces the bound variables of an expression by their values, in place, at any depth but inside the pattern of
 * an EXISTS (see bind).
 */
AbstractQueryTree.prototype._bindFilter = function (filterExpr, bindings) {
    if (filterExpr.expressionType === "atomic") {
        const value = filterExpr.primaryexpression === "var" ? bindings[filterExpr.value.value] : null;
        if (value != null) {
            filterExpr.primaryexpression = value.token === "uri" ? "iri" : "literal";
            filterExpr.value = value;
        }
    } else if (!GroupCheck.isExistsCall(filterExpr)) {
        for (const p in filterExpr) {
            const part = filterExpr[p];
            if (part != null && typeof part === "object") {
                this._bindFilter(part, bindings);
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
