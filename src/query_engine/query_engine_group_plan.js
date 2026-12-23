"use strict";

const Terms = require("../terms");

const QueryEngineGroupPlan = {};

// true if an aggregate (COUNT, SUM, ...) occurs anywhere in the expression tree
QueryEngineGroupPlan.containsAggregate = function (expression) {
    if (expression == null || typeof expression !== "object") {
        return false;
    }
    if (expression.expressionType === "aggregate") {
        return true;
    }
    for (const key in expression) {
        if (QueryEngineGroupPlan.containsAggregate(expression[key])) {
            return true;
        }
    }
    return false;
};

// Copy of the expression with each aggregate replaced by a variable '#aggregate<n>' ('#' can't occur in a
// SPARQL variable), so that aggregates can be used inside expressions. The distinct aggregates are added
// to `aggregates` as {name, key, expression}.
QueryEngineGroupPlan.extractAggregates = function (expression, aggregates) {
    if (expression == null || typeof expression !== "object") {
        return expression;
    }
    if (expression.expressionType === "aggregate") {
        const key = JSON.stringify(expression);
        let name = null;
        for (let i = 0; i < aggregates.length && name == null; i++) {
            if (aggregates[i].key === key) {
                name = aggregates[i].name;
            }
        }
        if (name == null) {
            name = "#aggregate" + aggregates.length;
            aggregates.push({ name: name, key: key, expression: expression });
        }
        return {
            token: "expression",
            expressionType: "atomic",
            primaryexpression: "var",
            value: Terms.variable(name),
        };
    }
    const copy = Array.isArray(expression) ? [] : {};
    for (const prop in expression) {
        copy[prop] = QueryEngineGroupPlan.extractAggregates(expression[prop], aggregates);
    }
    return copy;
};

// The variables used in an expression, without the patterns of EXISTS / NOT EXISTS.
QueryEngineGroupPlan.expressionVariables = function (expression, vars) {
    if (expression == null || typeof expression !== "object") {
        return vars;
    }
    if (expression.token === "var") {
        vars.push(expression.value);
    } else if (expression.builtincall !== "exists" && expression.builtincall !== "notexists") {
        for (const key in expression) {
            QueryEngineGroupPlan.expressionVariables(expression[key], vars);
        }
    }
    return vars;
};

// The variables a GROUP BY binds: grouped variables and the aliases of grouped expressions.
QueryEngineGroupPlan.groupVariables = function (group) {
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
QueryEngineGroupPlan.checkGroupSemantics = function (groupVars, projectionVars) {
    if (projectionVars[0].kind === "*") {
        return false;
    }
    // aggregates without GROUP BY ('singleGroup') have no group variables: nothing may be projected without being aggregated
    const projection = {};
    const names = QueryEngineGroupPlan.groupVariables(groupVars);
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

// How a grouped query evaluates its expressions. Aggregates inside SELECT expressions, HAVING and ORDER BY
// become variables of each group's scope (see QueryEngineGrouping.groupScope). Outside aggregates, these
// expressions may use the group variables and, more leniently than SPARQL, the SELECT aliases;
// `ungroupedVariable` names the first other variable.
QueryEngineGroupPlan.planGroups = function (group, projection, having, order) {
    const plan = {
        groupVars: QueryEngineGroupPlan.groupVariables(group),
        aggregates: [],
        projection: [],
        having: [],
        order: [],
    };
    const expressions = [];
    for (let i = 0; i < projection.length; i++) {
        const expression = projection[i].expression;
        // a single aggregate is computed over the group, any other expression evaluated on the group's scope
        const evaluated = expression != null && expression.expressionType !== "aggregate";
        plan.projection.push({
            name: projection[i].alias ? projection[i].alias.value : projection[i].value.value,
            item: projection[i],
            expression: evaluated ? QueryEngineGroupPlan.extractAggregates(expression, plan.aggregates) : null,
        });
        if (evaluated) {
            expressions.push(plan.projection[i].expression);
        }
    }
    if (having != null) {
        for (let i = 0; i < having.length; i++) {
            plan.having.push(QueryEngineGroupPlan.extractAggregates(having[i], plan.aggregates));
            expressions.push(plan.having[i]);
        }
    }
    if (order != null) {
        for (let i = 0; i < order.length; i++) {
            plan.order.push({
                direction: order[i].direction,
                expression: QueryEngineGroupPlan.extractAggregates(order[i].expression, plan.aggregates),
            });
            expressions.push(plan.order[i].expression);
        }
    }

    const inScope = {};
    const names = plan.groupVars.concat(
        plan.projection.map((projected) => projected.name),
        plan.aggregates.map((aggregate) => aggregate.name),
    );
    for (const name of names) {
        inScope[name] = true;
    }
    const used = QueryEngineGroupPlan.expressionVariables(expressions, []);
    for (let i = 0; i < used.length && plan.ungroupedVariable == null; i++) {
        if (inScope[used[i]] !== true) {
            plan.ungroupedVariable = used[i];
        }
    }
    return plan;
};

module.exports = QueryEngineGroupPlan;
