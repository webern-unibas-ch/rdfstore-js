"use strict";

const GroupCheck = {};

// true if an aggregate (COUNT, SUM, ...) occurs anywhere in the expression tree but inside the pattern of an EXISTS /
// NOT EXISTS, whose aggregates are those of a subquery
GroupCheck.containsAggregate = function (expression) {
    if (expression == null || typeof expression !== "object" || GroupCheck.isExistsCall(expression)) {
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

// true for an EXISTS / NOT EXISTS call; the walks over an expression stop there, as its pattern is evaluated apart
GroupCheck.isExistsCall = function (expression) {
    return (
        expression.expressionType === "builtincall" &&
        (expression.builtincall === "exists" || expression.builtincall === "notexists")
    );
};

// The variables used in an expression, without those inside aggregates and the patterns of EXISTS / NOT EXISTS.
GroupCheck.expressionVariables = function (expression, vars) {
    if (expression == null || typeof expression !== "object") {
        return vars;
    }
    if (expression.token === "var") {
        vars.push(expression.value);
    } else if (expression.expressionType !== "aggregate" && !GroupCheck.isExistsCall(expression)) {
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

// The expressions of SELECT, HAVING and ORDER BY (undefined for a projected variable)
const clauseExpressions = (projection, having, order) => [
    ...projection.map((item) => item.expression),
    ...(having ?? []),
    ...(order ?? []).map((orderCondition) => orderCondition.expression),
];

// The name a projected item binds: its alias or its variable.
GroupCheck.projectedName = function (item) {
    return item.alias ? item.alias.value : item.value.value;
};

// The group of a SELECT: its GROUP BY conditions, 'singleGroup' for aggregates (in SELECT or ORDER BY) or HAVING
// without GROUP BY, null for an ungrouped query.
GroupCheck.implicitGroup = function (unit) {
    if (unit.group != null) {
        return unit.group;
    }
    // ASK and CONSTRUCT have no projection
    const expressions = clauseExpressions(unit.projection ?? [], null, unit.order);
    return unit.having != null || GroupCheck.containsAggregate(expressions) ? "singleGroup" : null;
};

// The first variable that SELECT expressions, HAVING or ORDER BY of a grouped query use outside aggregates and
// that is neither a group variable nor, more leniently than SPARQL, a projected name; null if there is none.
// valuesVars: the variables of the VALUES after the query, which SELECT and ORDER BY may use too, as it is joined
// after HAVING (SPARQL 1.1 18.2.4.3).
GroupCheck.ungroupedVariable = function (group, projection, having, order, valuesVars = []) {
    const projectedNames = projection.map((item) => GroupCheck.projectedName(item));
    const grouped = new Set(GroupCheck.groupVariables(group).concat(projectedNames));
    const joined = new Set([...grouped, ...valuesVars]);
    const firstOutside = (expressions, inScope) =>
        GroupCheck.expressionVariables(expressions, []).find((variable) => !inScope.has(variable));
    const selectExpressions = projection.map((item) => item.expression);
    const orderExpressions = (order ?? []).map((orderCondition) => orderCondition.expression);
    return (
        firstOutside(selectExpressions, joined) ??
        firstOutside(having ?? [], grouped) ??
        firstOutside(orderExpressions, joined) ??
        null
    );
};

// false for SELECT * and for a projected variable that neither GROUP BY nor the VALUES after the query (valuesVars)
// binds; expressions, aliased variables included, are checked by ungroupedVariable. The single group binds no
// variables.
GroupCheck.checkGroupSemantics = function (group, projection, valuesVars = []) {
    if (projection[0].kind === "*") {
        return false;
    }
    const bound = new Set([...GroupCheck.groupVariables(group), ...valuesVars]);
    return projection.every((item) => item.kind !== "var" || bound.has(item.value.value));
};

// Why a SELECT can't be grouped as SPARQL 1.1 asks (18.2.4.1), as a message; null if it can or isn't grouped.
GroupCheck.groupProblem = function (unit) {
    const group = GroupCheck.implicitGroup(unit);
    if (group == null) {
        return null;
    }
    const valuesVars = (unit.values?.variables ?? []).map((variable) => variable.value);
    if (!GroupCheck.checkGroupSemantics(group, unit.projection, valuesVars)) {
        return "Incompatible Group and Projection variables";
    }
    const ungrouped = GroupCheck.ungroupedVariable(group, unit.projection, unit.having, unit.order, valuesVars);
    return ungrouped == null ? null : "Variable ?" + ungrouped + " is neither grouped nor aggregated";
};

module.exports = GroupCheck;
