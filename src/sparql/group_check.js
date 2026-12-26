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

// The variables used in an expression, without those inside aggregates and the patterns of EXISTS / NOT EXISTS.
GroupCheck.expressionVariables = function (expression, vars) {
    if (expression == null || typeof expression !== "object") {
        return vars;
    }
    if (expression.token === "var") {
        vars.push(expression.value);
    } else if (
        expression.expressionType !== "aggregate" &&
        expression.builtincall !== "exists" &&
        expression.builtincall !== "notexists"
    ) {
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

// The group of a SELECT: its GROUP BY conditions, 'singleGroup' for aggregates (in SELECT or ORDER BY) or HAVING
// without GROUP BY, null for an ungrouped query.
GroupCheck.implicitGroup = function (unit) {
    if (unit.group != null) {
        return unit.group;
    }
    const expressions = unit.projection.map((projected) => projected.expression);
    if (unit.order != null) {
        expressions.push(...unit.order.map((orderCondition) => orderCondition.expression));
    }
    return unit.having != null || GroupCheck.containsAggregate(expressions) ? "singleGroup" : null;
};

// The first variable that SELECT expressions, HAVING or ORDER BY of a grouped query use outside aggregates and
// that is neither a group variable nor, more leniently than SPARQL, a projected name; null if there is none.
GroupCheck.ungroupedVariable = function (group, projection, having, order) {
    const expressions = projection.map((projected) => projected.expression);
    if (having != null) {
        expressions.push(...having);
    }
    if (order != null) {
        expressions.push(...order.map((orderCondition) => orderCondition.expression));
    }
    const projected = projection.map((item) => (item.alias ? item.alias.value : item.value.value));
    const inScope = new Set(GroupCheck.groupVariables(group).concat(projected));
    return GroupCheck.expressionVariables(expressions, []).find((variable) => !inScope.has(variable)) ?? null;
};

// false for SELECT * and for a projected variable, plain or aliased, that GROUP BY doesn't bind; expressions
// are checked by ungroupedVariable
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
