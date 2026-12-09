"use strict";

const QueryEngineAggregates = {};

// true if an aggregate (COUNT, SUM, ...) occurs anywhere in the expression tree
QueryEngineAggregates.containsAggregate = function (expression) {
    if (expression == null || typeof expression !== "object") {
        return false;
    }
    if (expression.expressionType === "aggregate") {
        return true;
    }
    for (const key in expression) {
        if (QueryEngineAggregates.containsAggregate(expression[key])) {
            return true;
        }
    }
    return false;
};

// Copy of the expression with each aggregate replaced by a variable '#aggregate<n>' ('#' can't occur in a
// SPARQL variable), so that aggregates can be used inside expressions. The distinct aggregates are added
// to `aggregates` as {name, key, expression}.
QueryEngineAggregates.extractAggregates = function (expression, aggregates) {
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
            value: { token: "var", value: name },
        };
    }
    const copy = Array.isArray(expression) ? [] : {};
    for (const prop in expression) {
        copy[prop] = QueryEngineAggregates.extractAggregates(expression[prop], aggregates);
    }
    return copy;
};

// The variables used in an expression, without the patterns of EXISTS / NOT EXISTS.
QueryEngineAggregates.expressionVariables = function (expression, vars) {
    if (expression == null || typeof expression !== "object") {
        return vars;
    }
    if (expression.token === "var") {
        vars.push(expression.value);
    } else if (expression.builtincall !== "exists" && expression.builtincall !== "notexists") {
        for (const key in expression) {
            QueryEngineAggregates.expressionVariables(expression[key], vars);
        }
    }
    return vars;
};

// The variables a GROUP BY binds: grouped variables and the aliases of grouped expressions.
QueryEngineAggregates.groupVariables = function (group) {
    const vars = [];
    if (group === "singleGroup") {
        return vars;
    }
    for (let i = 0; i < group.length; i++) {
        if (group[i].token === "var") {
            vars.push(group[i].value);
        } else if (group[i].token === "aliased_expression") {
            vars.push(group[i].alias.value);
        }
    }
    return vars;
};

// How a grouped query evaluates its expressions. Aggregates inside SELECT expressions, HAVING and ORDER BY
// become variables of each group's scope (see groupScope). Outside aggregates, these expressions may use
// the group variables and, more leniently than SPARQL, the SELECT aliases; `ungroupedVariable` names the
// first other variable.
QueryEngineAggregates.planGroups = function (group, projection, having, order) {
    const plan = {
        groupVars: QueryEngineAggregates.groupVariables(group),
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
            expression: evaluated ? QueryEngineAggregates.extractAggregates(expression, plan.aggregates) : null,
        });
        if (evaluated) {
            expressions.push(plan.projection[i].expression);
        }
    }
    if (having != null) {
        for (let i = 0; i < having.length; i++) {
            plan.having.push(QueryEngineAggregates.extractAggregates(having[i], plan.aggregates));
            expressions.push(plan.having[i]);
        }
    }
    if (order != null) {
        for (let i = 0; i < order.length; i++) {
            plan.order.push({
                direction: order[i].direction,
                expression: QueryEngineAggregates.extractAggregates(order[i].expression, plan.aggregates),
            });
            expressions.push(plan.order[i].expression);
        }
    }

    const inScope = {};
    const names = plan.groupVars.concat(
        plan.projection.map(function (projected) {
            return projected.name;
        }),
        plan.aggregates.map(function (aggregate) {
            return aggregate.name;
        }),
    );
    for (let i = 0; i < names.length; i++) {
        inScope[names[i]] = true;
    }
    const used = QueryEngineAggregates.expressionVariables(expressions, []);
    for (let i = 0; i < used.length && plan.ungroupedVariable == null; i++) {
        if (inScope[used[i]] !== true) {
            plan.ungroupedVariable = used[i];
        }
    }
    return plan;
};

module.exports = QueryEngineAggregates;
