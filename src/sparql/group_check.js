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

// the keys of the triples of a pattern or template and the quads of a DATA block, which hold only terms: the walk of
// aggregateProblem skips them, as they make up most of a large request
const TERM_LISTS = new Set(["triplesContext", "quads"]);

// The message for the first aggregate of a syntax tree outside SELECT, HAVING and ORDER BY, or null: "Aggregate
// functions may only be used in SELECT, HAVING and ORDER BY clauses" (SPARQL 1.1 19.8), and not inside another
// aggregate (erratum errata-query-5). The walk goes into the patterns of EXISTS and subqueries, which have their own.
GroupCheck.aggregateProblem = function (node) {
    if (node == null || typeof node !== "object") {
        return null;
    }
    if (node.token === "filter" && GroupCheck.containsAggregate(node.value)) {
        return "Aggregates are not allowed in FILTER";
    }
    if (node.token === "bind" && GroupCheck.containsAggregate(node.expression)) {
        return "Aggregates are not allowed in BIND";
    }
    if (Array.isArray(node.group) && node.group.some((condition) => GroupCheck.containsAggregate(condition))) {
        return "Aggregates are not allowed in GROUP BY";
    }
    if (node.expressionType === "aggregate" && GroupCheck.containsAggregate(node.expression)) {
        return "Aggregates are not allowed inside an aggregate";
    }
    for (const key in node) {
        const problem = TERM_LISTS.has(key) ? null : GroupCheck.aggregateProblem(node[key]);
        if (problem != null) {
            return problem;
        }
    }
    return null;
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

// The expressions of SELECT (undefined for a projected variable) and ORDER BY
const selectExpressions = (projection) => projection.map((item) => item.expression);
const orderExpressions = (order) => (order ?? []).map((orderCondition) => orderCondition.expression);

// The name a projected item binds: its alias or its variable.
GroupCheck.projectedName = function (item) {
    return item.alias ? item.alias.value : item.value.value;
};

// The group of a query: its GROUP BY conditions, 'singleGroup' for aggregates (in SELECT or ORDER BY) or HAVING
// without GROUP BY, null for an ungrouped query.
GroupCheck.implicitGroup = function (unit) {
    if (unit.group != null) {
        return unit.group;
    }
    // the parser gives ASK and CONSTRUCT no SELECT list, parseSelect an empty one
    const expressions = [...selectExpressions(unit.projection ?? []), ...orderExpressions(unit.order)];
    return unit.having != null || GroupCheck.containsAggregate(expressions) ? "singleGroup" : null;
};

// The first variable the expressions use outside aggregates and the patterns of EXISTS that is not visible (a Set);
// null if there is none
GroupCheck.unboundVariable = function (expressions, visible) {
    return GroupCheck.expressionVariables(expressions, []).find((variable) => !visible.has(variable)) ?? null;
};

/**
 * The variables a grouped query binds before each clause, as Sets, without the ungrouped variables of the pattern:
 * HAVING comes after the aggregates and before the VALUES after the query and the SELECT expressions (SPARQL 1.1
 * 18.2.4.1), so it sees the group variables only. SELECT and ORDER BY also see the projected names (SELECT more
 * leniently than SPARQL, whose 11.4 allows no alias in a SELECT expression) and the variables of the VALUES after the
 * query (valuesVars).
 */
GroupCheck.visibleVariables = function (group, projection, valuesVars) {
    const groupVars = GroupCheck.groupVariables(group);
    const projectedNames = projection.map((item) => GroupCheck.projectedName(item));
    const afterHaving = new Set([...groupVars, ...projectedNames, ...valuesVars]);
    return { having: new Set(groupVars), select: afterHaving, order: afterHaving };
};

// false for SELECT * and for a projected variable that neither GROUP BY nor the VALUES after the query (valuesVars)
// binds; expressions, aliased variables included, are checked by groupProblem. The single group binds no variables.
GroupCheck.checkGroupSemantics = function (group, projection, valuesVars = []) {
    if (projection[0]?.kind === "*") {
        return false;
    }
    const bound = new Set([...GroupCheck.groupVariables(group), ...valuesVars]);
    return projection.every((item) => item.kind !== "var" || bound.has(item.value.value));
};

// The variables of the triples of a CONSTRUCT template, in order
GroupCheck.templateVariables = function (template) {
    const vars = [];
    for (const triple of template.triplesContext) {
        for (const term of [triple.subject, triple.predicate, triple.object]) {
            if (term.token === "var") {
                vars.push(term.value);
            }
        }
    }
    return vars;
};

/**
 * Why a SELECT, ASK or CONSTRUCT can't be grouped as SPARQL 1.1 asks (18.2.4.1), as a message; null if it can or isn't
 * grouped. patternVars: the variables in scope of its pattern. HAVING and ORDER BY take SAMPLE of an ungrouped
 * variable of the pattern (QueryEngineGroupPlan.planGroups), as SPARQL 1.1 does; unlike 1.1, a variable that is
 * unbound in every group there (a SELECT alias or a variable of the VALUES after the query in HAVING, one outside the
 * pattern) is rejected, as 1.1 would make the condition an error, or the order the same, for every group. Likewise,
 * unlike 1.1, a variable of a CONSTRUCT template that neither GROUP BY nor the VALUES after the query binds is
 * rejected, as 1.1 would leave out every triple with it (16.2); a template can't hold an aggregate.
 */
GroupCheck.groupProblem = function (unit, patternVars = []) {
    const group = GroupCheck.implicitGroup(unit);
    if (group == null) {
        return null;
    }
    const valuesVars = (unit.values?.variables ?? []).map((variable) => variable.value);
    const projection = unit.projection ?? [];
    if (!GroupCheck.checkGroupSemantics(group, projection, valuesVars)) {
        return "Incompatible Group and Projection variables";
    }
    const visible = GroupCheck.visibleVariables(group, projection, valuesVars);
    const ungrouped = GroupCheck.unboundVariable(selectExpressions(projection), visible.select);
    if (ungrouped != null) {
        return "Variable ?" + ungrouped + " is neither grouped nor aggregated";
    }
    if (unit.template != null) {
        // a CONSTRUCT has an empty SELECT list, so its template sees the group variables and the VALUES variables
        const templateVar = GroupCheck.templateVariables(unit.template).find((name) => !visible.select.has(name));
        if (templateVar != null) {
            return "Variable ?" + templateVar + " of the template is neither grouped nor bound by VALUES";
        }
    }
    const unbound = (clause, expressions, names) => {
        const variable = GroupCheck.unboundVariable(expressions, new Set([...names, ...patternVars]));
        return variable == null ? null : "Variable ?" + variable + " is not bound before " + clause;
    };
    return (
        unbound("HAVING", unit.having ?? [], visible.having) ??
        unbound("ORDER BY", orderExpressions(unit.order), visible.order)
    );
};

module.exports = GroupCheck;
