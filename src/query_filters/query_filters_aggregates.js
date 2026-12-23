"use strict";

const { isStringLiteral, QueryFilters, solutionKey, xmlSchema } = require("./query_filters_base");
const Utils = require("../utils");

const QueryFiltersAggregates = {};

const integer = (number) => ({ token: "literal", type: xmlSchema + "integer", value: "" + number });

// The value of an aggregate's expression for one solution: undefined if it is unbound (a variable without a value),
// which aggregates skip, else a term or an error, which each aggregate handles as SPARQL 1.1 defines
const aggregateValue = function (expression, bindings, queryEngine, dataset, env) {
    return QueryFilters.runFilter(expression.expression, bindings, queryEngine, dataset, env);
};

// The values of an aggregate's expression over the group, without the unbound ones
const aggregateValues = function (expression, group, queryEngine, dataset, env) {
    const values = [];
    for (const solution of group) {
        const value = aggregateValue(expression, solution, queryEngine, dataset, env);
        if (value != null) {
            values.push(value);
        }
    }
    return values;
};

// The values without the unbound ones and errors, which COUNT, MIN, MAX and SAMPLE skip
const validValues = (expression, group, queryEngine, dataset, env) =>
    aggregateValues(expression, group, queryEngine, dataset, env).filter((value) => !QueryFilters.isEbvError(value));

// The items once each by their key (a term's by default) for DISTINCT, else all of them
const distinctValues = function (items, expression, key = Utils.hashTerm) {
    if (expression.distinct == null) {
        return items;
    }
    const seen = new Set();
    return items.filter((item) => {
        const itemKey = key(item);
        if (seen.has(itemKey)) {
            return false;
        }
        seen.add(itemKey);
        return true;
    });
};

// An aggregate without GROUP BY over no solutions: SPARQL 1.1 defines 0 for COUNT, SUM, AVG and "" for GROUP_CONCAT
const emptyGroupValue = function (aggregateType) {
    if (aggregateType === "count" || aggregateType === "sum" || aggregateType === "avg") {
        return integer(0);
    } else if (aggregateType === "group_concat") {
        return { token: "literal", value: "" };
    }
    // MIN, MAX, SAMPLE and a grouped variable stay unbound, like an unmatched OPTIONAL variable
    return null;
};

// SPARQL defines MIN and MAX by the ORDER BY order, which also orders values that < can't compare
const minMax = function (expression, group, queryEngine, dataset, env) {
    const sign = expression.aggregateType === "max" ? 1 : -1;
    const order = (a, b) =>
        queryEngine.compareFilteredBindings({ value: [a] }, { value: [b] }, [{ direction: "ASC" }], env);
    let best = null;
    for (const value of validValues(expression, group, queryEngine, dataset, env)) {
        if (best === null || sign * order(value, best) > 0) {
            best = value;
        }
    }

    return best ?? QueryFilters.ebvError();
};

const count = function (expression, group, queryEngine, dataset, env) {
    const counted =
        expression.expression === "*"
            ? distinctValues(group, expression, solutionKey)
            : distinctValues(validValues(expression, group, queryEngine, dataset, env), expression);
    return integer(counted.length);
};

// The sum and the number of the values for SUM and AVG; null if a value is an error or no number, which makes the
// aggregate an error
const sumOf = function (expression, group, queryEngine, dataset, env) {
    const numbers = [];
    for (const solution of group) {
        const value = aggregateValue(expression, solution, queryEngine, dataset, env);
        if (value == null) {
            continue;
        } else if (!QueryFilters.isNumeric(value)) {
            return null;
        }
        numbers.push(value);
    }
    const added = distinctValues(numbers, expression);
    return {
        sum: added.reduce((subtotal, number) => QueryFilters.runSumFunction(subtotal, number), integer(0)),
        count: added.length,
    };
};

const sum = function (expression, group, queryEngine, dataset, env) {
    const total = sumOf(expression, group, queryEngine, dataset, env);
    return total === null ? QueryFilters.ebvError() : total.sum;
};

const avg = function (expression, group, queryEngine, dataset, env) {
    const total = sumOf(expression, group, queryEngine, dataset, env);
    if (total === null) {
        return QueryFilters.ebvError();
    } else if (total.count === 0) {
        // AVG of no values is 0, as for an empty group
        return total.sum;
    }
    return QueryFilters.runDivFunction(total.sum, integer(total.count));
};

// SPARQL 1.1 defines GROUP_CONCAT by CONCAT, which takes string literals only (as runConcat): any other value, or an
// error, makes it an error
const groupConcat = function (expression, group, queryEngine, dataset, env) {
    const values = aggregateValues(expression, group, queryEngine, dataset, env);
    if (!values.every((value) => isStringLiteral(value))) {
        return QueryFilters.ebvError();
    }
    const separator = expression.separator ?? " ";
    return {
        token: "literal",
        value: distinctValues(values, expression)
            .map((literal) => literal.value)
            .join(separator),
    };
};

// Any value of the group: the first that is no error
const sample = function (expression, group, queryEngine, dataset, env) {
    return validValues(expression, group, queryEngine, dataset, env)[0] ?? QueryFilters.ebvError();
};

const AGGREGATES = { min: minMax, max: minMax, count, sum, avg, group_concat: groupConcat, sample };

// A projected item of a grouped query over one group: an aggregate, its value with a lexical form, or a variable of
// GROUP BY
QueryFiltersAggregates.runAggregator = function (aggregator, bindingsGroup, queryEngine, dataset, env) {
    if (bindingsGroup == null || bindingsGroup.length === 0) {
        return emptyGroupValue(aggregator.expression?.aggregateType);
    } else if (aggregator.kind === "var") {
        return bindingsGroup[0][aggregator.value.value];
    }
    const expression = aggregator.expression;
    return QueryFilters.resultTerm(
        AGGREGATES[expression.aggregateType](expression, bindingsGroup, queryEngine, dataset, env),
    );
};

module.exports = QueryFiltersAggregates;
