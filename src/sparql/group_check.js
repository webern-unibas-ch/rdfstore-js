"use strict";

const GroupCheck = {};

// true if an aggregate (COUNT, SUM, ...) occurs anywhere in the expression tree
GroupCheck.containsAggregate = function (expression) {
    if (expression == null || typeof expression !== "object") {
        return false;
    }
    if (expression.expressionType === "aggregate") {
        return true;
    }
    for (const key in expression) {
        if (GroupCheck.containsAggregate(expression[key])) {
            return true;
        }
    }
    return false;
};

// The variables used in an expression, without the patterns of EXISTS / NOT EXISTS.
GroupCheck.expressionVariables = function (expression, vars) {
    if (expression == null || typeof expression !== "object") {
        return vars;
    }
    if (expression.token === "var") {
        vars.push(expression.value);
    } else if (expression.builtincall !== "exists" && expression.builtincall !== "notexists") {
        for (const key in expression) {
            GroupCheck.expressionVariables(expression[key], vars);
        }
    }
    return vars;
};

// The variables a GROUP BY binds: grouped variables and the aliases of grouped expressions.
GroupCheck.groupVariables = function (group) {
    const vars = [];
    if (group === "singleGroup") {
        return vars;
    }
    for (const condition of group) {
        if (condition.token === "var") {
            vars.push(condition.value);
        } else if (condition.token === "aliased_expression") {
            vars.push(condition.alias.value);
        }
    }
    return vars;
};

// false for SELECT * and for a projected variable, plain or aliased, that GROUP BY doesn't bind; expressions
// are checked by planGroups
GroupCheck.checkGroupSemantics = function (groupVars, projectionVars) {
    if (projectionVars[0].kind === "*") {
        return false;
    }
    // aggregates without GROUP BY ('singleGroup') have no group variables: nothing may be projected without being aggregated
    const projection = {};
    const names = GroupCheck.groupVariables(groupVars);
    for (const name of names) {
        projection[name] = true;
    }

    for (const projectionVar of projectionVars) {
        if (projectionVar.kind === "var") {
            if (projection[projectionVar.value.value] == null) {
                return false;
            }
        } else if (projectionVar.kind === "aliased" && projectionVar.expression?.primaryexpression === "var") {
            if (projection[projectionVar.expression.value.value] == null) {
                return false;
            }
        }
    }

    return true;
};

module.exports = GroupCheck;
