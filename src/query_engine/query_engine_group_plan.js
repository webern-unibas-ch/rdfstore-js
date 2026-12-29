"use strict";

const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");

const QueryEngineGroupPlan = {};

// Copy of the expression with each aggregate replaced by a variable '#aggregate<n>' ('#' can't occur in a
// SPARQL variable), so that aggregates can be used inside expressions. The distinct aggregates are added
// to `aggregates` as {name, key, expression}. An EXISTS / NOT EXISTS call is returned as it is: the aggregates of its
// pattern are those of a subquery.
QueryEngineGroupPlan.extractAggregates = function (expression, aggregates) {
    if (expression == null || typeof expression !== "object" || GroupCheck.isExistsCall(expression)) {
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

// How a grouped query evaluates its expressions. Aggregates inside SELECT expressions, HAVING and ORDER BY
// become variables of each group's scope (see QueryEngineGrouping.groupScope). Assumes a query that passes
// GroupCheck.groupProblem.
QueryEngineGroupPlan.planGroups = function (group, projection, having, order) {
    const aggregates = [];
    const extract = (expression) => QueryEngineGroupPlan.extractAggregates(expression, aggregates);
    // a single aggregate is computed over the group, any other expression evaluated on the group's scope
    const planProjection = projection.map((item) => ({
        name: GroupCheck.projectedName(item),
        item: item,
        expression:
            item.expression != null && item.expression.expressionType !== "aggregate" ? extract(item.expression) : null,
    }));
    return {
        groupVars: GroupCheck.groupVariables(group),
        aggregates: aggregates,
        projection: planProjection,
        having: (having ?? []).map((expression) => extract(expression)),
        order: (order ?? []).map((orderItem) => ({
            direction: orderItem.direction,
            expression: extract(orderItem.expression),
        })),
    };
};

module.exports = QueryEngineGroupPlan;
