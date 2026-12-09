"use strict";

/**
 * Evaluates property paths (SPARQL 1.1 section 18.4): the PATH nodes of the algebra (see
 * AbstractQueryTree.translatePathExpressionsInBGP). A path is evaluated to a relation, a list of
 * [start, end] node pairs per graph. Nodes are OIDs; a constant that is not in the store is a term
 * object, which only a zero-length path reaches.
 *
 * The default graph is one graph, also if it merges several (FROM). Under GRAPH ?g each named graph of
 * the dataset is evaluated on its own, and every solution binds the graph.
 */

const Utils = require("./utils");

const PropertyPaths = {};

// a Map/Set key for a node
const nodeKey = function (node) {
    return typeof node === "number" ? node : "t" + JSON.stringify(node);
};

const pairKey = function (pair) {
    return nodeKey(pair[0]) + " " + nodeKey(pair[1]);
};

const distinctPairs = function (pairs) {
    const seen = new Set();
    const acum = [];
    for (const pair of pairs) {
        const key = pairKey(pair);
        if (!seen.has(key)) {
            seen.add(key);
            acum.push(pair);
        }
    }
    return acum;
};

// applies fn to the pairs of every graph
const mapRelation = function (relation, fn) {
    const result = new Map();
    relation.forEach(function (pairs, graph) {
        result.set(graph, fn(pairs, graph));
    });
    return result;
};

/**
 * An end of the path: {variable: name}, or {node: OID or term}. A blank node of the query matches like a
 * variable; a bound one (EXISTS) carries its OID.
 */
const resolveEndpoint = function (ctx, term, callback) {
    if (term.token === "var") {
        callback({ variable: term.value });
    } else if (term.token === "blank") {
        if (term.oid == null) {
            callback({ variable: "blank:" + term.value });
        } else {
            callback({ node: term.oid !== -1 ? term.oid : { token: "blank", value: term.value } });
        }
    } else {
        ctx.engine.normalizeTerm(term, ctx.env, false, function (oid) {
            if (oid != null && oid !== -1) {
                callback({ node: oid });
            } else if (term.token === "uri") {
                callback({ node: { token: "uri", value: Utils.lexicalFormBaseUri(term, ctx.env) } });
            } else {
                callback({ node: ctx.engine.lexicon.parseLiteral(Utils.lexicalFormLiteral(term, ctx.env)) });
            }
        });
    }
};

// the graphs to evaluate the path in: the default graph, the GRAPH IRI if it is in the dataset, or the named
// graphs of the dataset (GRAPH ?g)
const graphKeys = function (ctx, callback) {
    if (ctx.graph == null) {
        callback(["default"]);
    } else if (ctx.graph.token === "var") {
        const keys = [];
        for (const graph of ctx.dataset.named) {
            if (keys.indexOf(graph.oid) === -1) {
                keys.push(graph.oid);
            }
        }
        callback(keys);
    } else {
        ctx.engine.isDatasetGraph(ctx.graph, ctx.dataset, ctx.env, function (inDataset) {
            callback(inDataset ? ["graph"] : []);
        });
    }
};

// the solutions of one triple pattern over the path's graph(s), as a relation of the subject and object
const matchTriple = function (ctx, predicate, callback) {
    const triple = {
        subject: { token: "var", value: "path:s" },
        predicate: predicate,
        object: { token: "var", value: "path:o" },
    };
    if (ctx.graph != null) {
        triple.graph = Utils.clone(ctx.graph, true);
    }
    ctx.engine.executeAndBGP(
        null,
        ctx.dataset,
        { kind: "BGP", value: [triple], scoped: true },
        ctx.env,
        function (err, results) {
            if (err != null) {
                return callback(err);
            }
            const relation = new Map();
            ctx.keys.forEach(function (key) {
                relation.set(key, []);
            });
            const graphVariable = ctx.graph != null && ctx.graph.token === "var" ? ctx.graph.value : null;
            results = results || [];
            for (const result of results) {
                const pairs = relation.get(graphVariable == null ? ctx.keys[0] : result[graphVariable]);
                if (pairs != null) {
                    pairs.push([result["path:s"], result["path:o"]]);
                }
            }
            // a graph is a set of triples (several default graphs may hold the same triple)
            callback(null, mapRelation(relation, distinctPairs));
        },
    );
};

// every node of each graph (subjects and objects), for zero-length paths between two variables
const graphNodes = function (ctx, callback) {
    if (ctx.nodes != null) {
        return callback(null, ctx.nodes);
    }
    matchTriple(ctx, { token: "var", value: "path:p" }, function (err, relation) {
        if (err != null) {
            return callback(err);
        }
        ctx.nodes = mapRelation(relation, function (pairs) {
            const nodes = new Set();
            for (const [start, end] of pairs) {
                nodes.add(start);
                nodes.add(end);
            }
            return Array.from(nodes);
        });
        callback(null, ctx.nodes);
    });
};

// the zero-length pairs: the start (or end) nodes of the path (a constant also if it is not in the graph), else
// every node of the graph. Inside |, / or a modifier the ends are not known, so the constant ends of the whole path
// are added: they need not be in the graph either (<x> (:p?|:q) ?y gives ?y = <x>), and pair only with themselves.
const zeroLength = function (ctx, ends, callback) {
    const nodes = ends.starts || ends.ends;
    if (nodes !== undefined) {
        callback(
            null,
            new Map(
                ctx.keys.map(function (key) {
                    return [
                        key,
                        nodes.map(function (n) {
                            return [n, n];
                        }),
                    ];
                }),
            ),
        );
    } else {
        graphNodes(ctx, function (err, nodes) {
            if (err != null) {
                return callback(err);
            }
            callback(
                null,
                mapRelation(nodes, function (list) {
                    return distinctPairs(
                        list.concat(ctx.boundNodes).map(function (n) {
                            return [n, n];
                        }),
                    );
                }),
            );
        });
    }
};

// the nodes reachable from start in one or more steps; iterative, so that long chains and cycles end
const reachable = function (adjacency, start) {
    const visited = new Set();
    const pending = (adjacency.get(start) || []).slice();
    while (pending.length > 0) {
        const node = pending.pop();
        if (!visited.has(node)) {
            visited.add(node);
            const next = adjacency.get(node);
            if (next != null) {
                for (const nextNode of next) {
                    if (!visited.has(nextNode)) {
                        pending.push(nextNode);
                    }
                }
            }
        }
    }
    return visited;
};

// the transitive closure of a relation (path+), distinct pairs; only from the start nodes or to the end nodes
const closure = function (pairs, ends) {
    const backwards = ends.starts === undefined && ends.ends !== undefined;
    const adjacency = new Map();
    for (const [start, end] of pairs) {
        const from = backwards ? end : start;
        const to = backwards ? start : end;
        if (!adjacency.has(from)) {
            adjacency.set(from, []);
        }
        adjacency.get(from).push(to);
    }
    const starts = ends.starts || ends.ends || Array.from(adjacency.keys());
    const acum = [];
    for (const start of starts) {
        reachable(adjacency, start).forEach(function (node) {
            acum.push(backwards ? [node, start] : [start, node]);
        });
    }
    return acum;
};

// joins two relations on the end of the first and the start of the second
const compose = function (left, right) {
    const byStart = new Map();
    for (const [start, end] of right) {
        const key = nodeKey(start);
        if (!byStart.has(key)) {
            byStart.set(key, []);
        }
        byStart.get(key).push(end);
    }
    const acum = [];
    for (const [start, middle] of left) {
        const ends = byStart.get(nodeKey(middle));
        if (ends != null) {
            for (const end of ends) {
                acum.push([start, end]);
            }
        }
    }
    return acum;
};

/**
 * Evaluates a path to a relation (Map graph -> pairs). ends holds the nodes the whole path starts (starts) or ends
 * (ends) at, undefined if any; inner paths get {} and are evaluated over the whole graph.
 */
const evaluate = function (ctx, path, ends, callback) {
    if (path.type === "link") {
        matchTriple(ctx, path.iri, callback);
    } else if (path.type === "inverse") {
        evaluate(ctx, path.path, { starts: ends.ends, ends: ends.starts }, function (err, relation) {
            callback(
                err,
                err != null
                    ? null
                    : mapRelation(relation, function (pairs) {
                          return pairs.map(function (pair) {
                              return [pair[1], pair[0]];
                          });
                      }),
            );
        });
    } else if (path.type === "alt") {
        let union = null;
        Utils.eachSeries(
            path.paths,
            function (part, k) {
                evaluate(ctx, part, ends, function (err, relation) {
                    if (err == null) {
                        union =
                            union == null
                                ? relation
                                : mapRelation(union, function (pairs, graph) {
                                      return pairs.concat(relation.get(graph));
                                  });
                    }
                    k(err);
                });
            },
            function (err) {
                callback(err, err != null ? null : union);
            },
        );
    } else if (path.type === "seq") {
        // step by step from the start nodes, or backwards from the end nodes: each part starts (ends) only at the
        // nodes the parts before reached
        const backwards = ends.starts === undefined && ends.ends !== undefined;
        const parts = backwards ? path.paths.slice().reverse() : path.paths;
        let result = null;
        let reached = backwards ? ends.ends : ends.starts;
        Utils.eachSeries(
            parts,
            function (part, k) {
                evaluate(ctx, part, backwards ? { ends: reached } : { starts: reached }, function (err, relation) {
                    if (err != null) {
                        return k(err);
                    }
                    result =
                        result == null
                            ? relation
                            : mapRelation(result, function (pairs, graph) {
                                  return backwards
                                      ? compose(relation.get(graph), pairs)
                                      : compose(pairs, relation.get(graph));
                              });
                    if (reached !== undefined) {
                        const nodes = new Map();
                        result.forEach(function (pairs) {
                            pairs.forEach(function (pair) {
                                const node = backwards ? pair[0] : pair[1];
                                nodes.set(nodeKey(node), node);
                            });
                        });
                        reached = Array.from(nodes.values());
                    }
                    k();
                });
            },
            function (err) {
                callback(err, err != null ? null : result);
            },
        );
    } else if (path.type === "oneOrMore" || path.type === "zeroOrMore" || path.type === "zeroOrOne") {
        // a closure needs the whole relation of its inner path
        evaluate(ctx, path.path, path.type === "zeroOrOne" ? ends : {}, function (err, relation) {
            if (err != null) {
                return callback(err);
            }
            const steps = mapRelation(relation, function (pairs) {
                return path.type === "zeroOrOne" ? pairs : closure(pairs, ends);
            });
            if (path.type === "oneOrMore") {
                return callback(null, steps);
            }
            zeroLength(ctx, ends, function (err, identity) {
                if (err != null) {
                    return callback(err);
                }
                callback(
                    null,
                    mapRelation(steps, function (pairs, graph) {
                        return distinctPairs(identity.get(graph).concat(pairs));
                    }),
                );
            });
        });
    } else {
        callback(new Error("Unknown property path: " + path.type));
    }
};

const sameNode = function (a, b) {
    return nodeKey(a) === nodeKey(b);
};

/**
 * The solutions of a PATH node: bindings of its variables (and of the graph variable under GRAPH ?g). candidates
 * may restrict a variable start or end to nodes, the values a join will keep: {starts: [...], ends: [...]}.
 */
PropertyPaths.execute = function (engine, dataset, pattern, env, candidates, callback) {
    const ctx = { engine: engine, dataset: dataset, env: env, graph: pattern.graph };
    resolveEndpoint(ctx, pattern.subject, function (subject) {
        resolveEndpoint(ctx, pattern.object, function (object) {
            graphKeys(ctx, function (keys) {
                ctx.keys = keys;
                if (keys.length === 0) {
                    return callback(null, []);
                }
                const ends = {
                    starts: subject.node !== undefined ? [subject.node] : candidates.starts,
                    ends: object.node !== undefined ? [object.node] : candidates.ends,
                };
                ctx.boundNodes = [subject.node, object.node].filter(function (node) {
                    return node !== undefined;
                });
                evaluate(ctx, pattern.path, ends, function (err, relation) {
                    if (err != null) {
                        return callback(err);
                    }
                    const graphVariable = ctx.graph != null && ctx.graph.token === "var" ? ctx.graph.value : null;
                    const sameVariable = subject.variable != null && subject.variable === object.variable;
                    const solutions = [];
                    relation.forEach(function (pairs, graph) {
                        for (const pair of pairs) {
                            if (
                                (subject.variable == null && !sameNode(pair[0], subject.node)) ||
                                (object.variable == null && !sameNode(pair[1], object.node)) ||
                                (sameVariable && !sameNode(pair[0], pair[1]))
                            ) {
                                continue;
                            }
                            const solution = {};
                            if (subject.variable != null) {
                                solution[subject.variable] = pair[0];
                            }
                            if (object.variable != null) {
                                solution[object.variable] = pair[1];
                            }
                            if (graphVariable != null) {
                                solution[graphVariable] = graph;
                            }
                            solutions.push(solution);
                        }
                    });
                    callback(null, solutions);
                });
            });
        });
    });
};

module.exports = {
    PropertyPaths: PropertyPaths,
};
