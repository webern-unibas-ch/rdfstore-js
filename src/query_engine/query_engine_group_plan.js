"use strict";

const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");

const QueryEngineGroupPlan = {};

// The name of an aggregate in `aggregates` ({name, key, expression}), listed under the next '#aggregate<n>' if no equal
// one is listed yet ('#' can't occur in a SPARQL variable)
const aggregateName = function (expression, aggregates) {
    const key = JSON.stringify(expression);
    const listed = aggregates.find((aggregate) => aggregate.key === key);
    if (listed != null) {
        return listed.name;
    }
    const name = "#aggregate" + aggregates.length;
    aggregates.push({ name: name, key: key, expression: expression });
    return name;
};

// SAMPLE of a variable, as the parser gives it
const sampleOf = (variable) => ({
    token: "expression",
    expressionType: "aggregate",
    aggregateType: "sample",
    distinct: null,
    expression: { token: "expression", expressionType: "atomic", primaryexpression: "var", value: variable },
});

// Copy of the expression with each aggregate replaced by a variable '#aggregate<n>', so that aggregates can be used
// inside expressions; the distinct aggregates are added to `aggregates` (aggregateName). With `visible` (a Set), a
// variable outside it is replaced as SAMPLE of it, as SPARQL 1.1 18.2.4.1 does with an unaggregated variable. An
// EXISTS / NOT EXISTS call is returned as it is: the aggregates of its pattern are those of a subquery, and its
// variables are bound with the group's scope.
QueryEngineGroupPlan.extractAggregates = function (expression, aggregates, visible = null) {
    if (expression == null || typeof expression !== "object" || GroupCheck.isExistsCall(expression)) {
        return expression;
    }
    if (expression.expressionType === "aggregate") {
        return {
            token: "expression",
            expressionType: "atomic",
            primaryexpression: "var",
            value: Terms.variable(aggregateName(expression, aggregates)),
        };
    }
    // a variable on its own (BOUND) or inside an atomic expression
    if (expression.token === "var" && visible != null && !visible.has(expression.value)) {
        return Terms.variable(aggregateName(sampleOf(expression), aggregates));
    }
    const copy = Array.isArray(expression) ? [] : {};
    for (const prop in expression) {
        copy[prop] = QueryEngineGroupPlan.extractAggregates(expression[prop], aggregates, visible);
    }
    return copy;
};

/**
 * How a grouped query evaluates its expressions (see QueryEngineGrouping.selectGroups). Every aggregate, projected
 * alone or inside an expression of SELECT, HAVING or ORDER BY, becomes a variable of each group's scope; so does an
 * ungrouped variable of HAVING and ORDER BY, as SAMPLE of it (GroupCheck.visibleVariables). valuesVars: the variables
 * of the VALUES after the query. Assumes a query that passes GroupCheck.groupProblem.
 */
QueryEngineGroupPlan.planGroups = function (group, projection, having, order, valuesVars = []) {
    const aggregates = [];
    const visible = GroupCheck.visibleVariables(group, projection, valuesVars);
    const extract = (expression, sampled = null) =>
        QueryEngineGroupPlan.extractAggregates(expression, aggregates, sampled);
    // a projected variable is bound by GROUP BY or by the VALUES after the query
    const planProjection = projection.map((item) => ({
        name: GroupCheck.projectedName(item),
        expression: item.expression == null ? null : extract(item.expression),
    }));
    return {
        groupVars: GroupCheck.groupVariables(group),
        aggregates: aggregates,
        projection: planProjection,
        having: (having ?? []).map((expression) => extract(expression, visible.having)),
        order: (order ?? []).map((orderItem) => ({
            direction: orderItem.direction,
            expression: extract(orderItem.expression, visible.order),
        })),
    };
};

module.exports = QueryEngineGroupPlan;
