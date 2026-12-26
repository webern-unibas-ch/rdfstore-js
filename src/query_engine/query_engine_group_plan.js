"use strict";

const GroupCheck = require("../sparql/group_check");
const Terms = require("../terms");

const QueryEngineGroupPlan = {};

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

// How a grouped query evaluates its expressions. Aggregates inside SELECT expressions, HAVING and ORDER BY
// become variables of each group's scope (see QueryEngineGrouping.groupScope). Outside aggregates, these
// expressions may use the group variables and, more leniently than SPARQL, the SELECT aliases;
// `ungroupedVariable` names the first other variable.
QueryEngineGroupPlan.planGroups = function (group, projection, having, order) {
    const plan = {
        groupVars: GroupCheck.groupVariables(group),
        aggregates: [],
        projection: [],
        having: [],
        order: [],
    };
    const expressions = [];
    for (const item of projection) {
        // a single aggregate is computed over the group, any other expression evaluated on the group's scope
        const evaluated = item.expression != null && item.expression.expressionType !== "aggregate";
        const expression = evaluated ? QueryEngineGroupPlan.extractAggregates(item.expression, plan.aggregates) : null;
        plan.projection.push({
            name: item.alias ? item.alias.value : item.value.value,
            item: item,
            expression: expression,
        });
        if (evaluated) {
            expressions.push(expression);
        }
    }
    if (having != null) {
        for (const condition of having) {
            const expression = QueryEngineGroupPlan.extractAggregates(condition, plan.aggregates);
            plan.having.push(expression);
            expressions.push(expression);
        }
    }
    if (order != null) {
        for (const orderItem of order) {
            const expression = QueryEngineGroupPlan.extractAggregates(orderItem.expression, plan.aggregates);
            plan.order.push({ direction: orderItem.direction, expression: expression });
            expressions.push(expression);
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
    const used = GroupCheck.expressionVariables(expressions, []);
    for (let i = 0; i < used.length && plan.ungroupedVariable == null; i++) {
        if (inScope[used[i]] !== true) {
            plan.ungroupedVariable = used[i];
        }
    }
    return plan;
};

module.exports = QueryEngineGroupPlan;
