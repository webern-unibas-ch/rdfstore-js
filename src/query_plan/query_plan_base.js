"use strict";

// The QueryPlan object, which query_plan.js fills with its own functions (the planner) and those of the
// query_plan_* modules (BGP execution, solution operators). The modules call each other through QueryPlan, so a
// module works only once query_plan.js has filled it: require query_plan.js, never a module alone.
const QueryPlan = {};

module.exports = {
    QueryPlan: QueryPlan,
};
