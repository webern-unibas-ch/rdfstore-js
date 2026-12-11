"use strict";

const { QueryFilters, solutionKey } = require("./query_filters_base");

const QueryFiltersBuiltins = {};

QueryFiltersBuiltins.runBuiltInCall = function (builtincall, args, bindings, queryEngine, dataset, env) {
    if (builtincall === "notexists" || builtincall === "exists") {
        // args holds the results checkFilters computed per solution, so this function stays synchronous
        return args[solutionKey(bindings)];
    } else {
        const ops = QueryFilters.runArguments(args, bindings, queryEngine, dataset, env);
        if (QueryFilters.isEbvError(ops)) {
            return ops;
        }

        if (builtincall === "str") {
            if (ops[0].token === "literal") {
                // lexical form literals
                return { token: "literal", value: "" + ops[0].value };
            } else if (ops[0].token === "uri") {
                // codepoint URIs
                return { token: "literal", value: ops[0].value };
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "lang") {
            if (ops[0].token === "literal") {
                if (ops[0].lang != null) {
                    return { token: "literal", value: "" + ops[0].lang };
                } else {
                    return { token: "literal", value: "" };
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "datatype") {
            if (ops[0].token === "literal") {
                const lit = ops[0];
                if (lit.type != null) {
                    if (typeof lit.type === "string") {
                        return { token: "uri", value: lit.type, prefix: null, suffix: null };
                    } else {
                        return lit.type;
                    }
                } else if (lit.lang == null) {
                    return {
                        token: "uri",
                        value: "http://www.w3.org/2001/XMLSchema#string",
                        prefix: null,
                        suffix: null,
                    };
                } else {
                    return QueryFilters.ebvError();
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "isliteral") {
            if (ops[0].token === "literal") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "isblank") {
            if (ops[0].token === "blank") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "isuri" || builtincall === "isiri") {
            if (ops[0].token === "uri") {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "sameterm") {
            const op1 = ops[0];
            const op2 = ops[1];
            let res = QueryFilters.RDFTermEquality(op1, op2, queryEngine, env);
            if (QueryFilters.isEbvError(res)) {
                res = false;
            }
            return QueryFilters.ebvBoolean(res);
        } else if (builtincall === "langmatches") {
            const lang = ops[0];
            const langRange = ops[1];

            if (lang.token === "literal" && langRange.token === "literal") {
                if (langRange.value === "*" && lang.value != "") {
                    return QueryFilters.ebvTrue();
                } else {
                    // RFC 4647 basic filtering: the range equals the tag or is a prefix ending before a '-'
                    const tag = lang.value.toLowerCase();
                    const range = langRange.value.toLowerCase();
                    return QueryFilters.ebvBoolean(tag === range || tag.startsWith(range + "-"));
                }
            } else {
                return QueryFilters.ebvError();
            }
        } else if (builtincall === "bound") {
            const boundVar = ops[0].value;
            if (boundVar == null) {
                return QueryFilters.ebvError();
            } else if (bindings[boundVar] != null) {
                return QueryFilters.ebvTrue();
            } else {
                return QueryFilters.ebvFalse();
            }
        } else if (builtincall === "bnode") {
            // a new blank node per call; BNODE(str) gives the same one for the same string within a solution.
            // Its label never matches a blank node of the store (_:<oid>) or of a CONSTRUCT template (_:b<n>).
            if (ops.length === 0) {
                return { token: "blank", value: "_:bnode" + ++queryEngine.bnodeCounter };
            }
            if (!QueryFilters.isSimpleLiteral(ops[0]) && !QueryFilters.isXsdType("string", ops[0])) {
                return QueryFilters.ebvError();
            }
            let labels = queryEngine.bnodeLabels.get(bindings);
            if (labels == null) {
                labels = new Map();
                queryEngine.bnodeLabels.set(bindings, labels);
            }
            if (!labels.has(ops[0].value)) {
                labels.set(ops[0].value, "_:bnode" + ++queryEngine.bnodeCounter);
            }
            return { token: "blank", value: labels.get(ops[0].value) };
        } else {
            // unreachable: parseQueryString rejects the builtins not handled above (IMPLEMENTED_BUILTINS)
            throw new Error("Unknown builtin call " + builtincall);
        }
    }
};

QueryFiltersBuiltins.runUnaryExpression = function (unaryexpression, expression, bindings, queryEngine, dataset, env) {
    const op = QueryFilters.runFilter(expression, bindings, queryEngine, dataset, env);
    if (QueryFilters.isEbvError(op)) {
        return op;
    }

    if (unaryexpression === "!") {
        const res = QueryFilters.ebv(op);
        if (QueryFilters.isEbvError(res)) {
            return res;
        } else {
            return QueryFilters.ebvBoolean(!res);
        }
    } else if (unaryexpression === "+") {
        if (QueryFilters.isNumeric(op)) {
            return op;
        } else {
            return QueryFilters.ebvError();
        }
    } else if (unaryexpression === "-") {
        if (QueryFilters.isNumeric(op)) {
            const clone = {};
            for (const p in op) {
                clone[p] = op[p];
            }
            clone.value = -clone.value;
            return clone;
        } else {
            return QueryFilters.ebvError();
        }
    }
};

QueryFiltersBuiltins.runRegex = function (text, pattern, flags, bindings, queryEngine, dataset, env) {
    if (text != null) {
        text = QueryFilters.runFilter(text, bindings, queryEngine, dataset, env);
    } else {
        return QueryFilters.ebvError();
    }

    if (pattern != null) {
        pattern = QueryFilters.runFilter(pattern, bindings, queryEngine, dataset, env);
    } else {
        return QueryFilters.ebvError();
    }

    if (flags != null) {
        flags = QueryFilters.runFilter(flags, bindings, queryEngine, dataset, env);
    }

    if (pattern?.token === "literal" && (flags == null || flags.token === "literal")) {
        pattern = pattern.value;
        flags = flags == null ? null : flags.value;
    } else {
        return QueryFilters.ebvError();
    }

    if (text?.token == "var") {
        if (bindings[text.value] != null) {
            text = bindings[text.value];
        } else {
            return QueryFilters.ebvError();
        }
    } else if (text?.token === "literal") {
        if (text.type == null || QueryFilters.isXsdType("string", text)) {
            text = text.value;
        } else {
            return QueryFilters.ebvError();
        }
    } else {
        return QueryFilters.ebvError();
    }

    let regex;
    if (flags == null) {
        regex = new RegExp(pattern);
    } else {
        regex = new RegExp(pattern, flags.toLowerCase());
    }
    if (regex.exec(text)) {
        return QueryFilters.ebvTrue();
    } else {
        return QueryFilters.ebvFalse();
    }
};

module.exports = QueryFiltersBuiltins;
