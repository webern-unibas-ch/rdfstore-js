const RDFModel = require("../../src/rdf/rdf_model");

const { withPrefixes } = require("../helpers/engine_helper");
const { moduleNames } = require("../helpers/module_helper");
const { thrown } = require("../helpers/promises_helper");
const { blank, iri, literal, NS, unknownTerm, variable } = require("../helpers/term_helper");

// a named node in the namespace ex, e.g. node("a")
const node = (name) => new RDFModel.NamedNode(NS.ex + name);

// a triple of three such nodes, e.g. triple("a p b")
const triple = (names) => new RDFModel.Triple(...names.split(" ").map(node));

// a graph of such triples, e.g. graphOf("a p b", "a p c")
const graphOf = (...triples) => new RDFModel.RDFEnvironment().createGraph(triples.map(triple));

// a triple of the nodes a and p with the literal as object
const literalTriple = (object) => new RDFModel.Triple(node("a"), node("p"), object);

describe("RDFModel", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(RDFModel);

        expect(names).toEqual({
            exported: [
                "BlankNode",
                "buildBlankNode",
                "buildLiteral",
                "buildNamedNode",
                "buildRDFResource",
                "defaultContext",
                "Graph",
                "Literal",
                "NamedNode",
                "Profile",
                "rdf",
                "RDFEnvironment",
                "RDFNode",
                "Triple",
                "UrisMap",
            ],
            BlankNode: { statics: [], methods: ["toNT", "toString", "valueOf"] },
            Graph: {
                statics: [],
                methods: [
                    "add",
                    "addAction",
                    "addAll",
                    "every",
                    "filter",
                    "forEach",
                    "match",
                    "merge",
                    "remove",
                    "removeMatches",
                    "some",
                    "toArray",
                    "toNT",
                ],
            },
            Literal: { statics: [], methods: ["toNT", "toString", "valueOf"] },
            NamedNode: { statics: [], methods: ["toNT", "toString", "valueOf"] },
            Profile: {
                statics: [],
                methods: [
                    "importProfile",
                    "resolve",
                    "setDefaultPrefix",
                    "setDefaultVocabulary",
                    "setPrefix",
                    "setTerm",
                ],
            },
            RDFEnvironment: {
                statics: [],
                methods: [
                    "createAction",
                    "createBlankNode",
                    "createGraph",
                    "createLiteral",
                    "createNamedNode",
                    "createPrefixMap",
                    "createProfile",
                    "createTermMap",
                    "createTriple",
                ],
            },
            RDFNode: { statics: [], methods: ["equals"] },
            Triple: { statics: [], methods: ["equals", "toString"] },
            UrisMap: {
                statics: [],
                methods: ["addAll", "get", "remove", "resolve", "set", "setDefault", "shrink", "values"],
            },
        });
    });

    it("... should share an environment with the prefixes of defaultContext", () => {
        const resolved = RDFModel.rdf.resolve("foaf:name");

        expect(RDFModel.rdf).toBeInstanceOf(RDFModel.RDFEnvironment);
        expect(resolved).toBe("http://xmlns.com/foaf/0.1/name");
    });

    describe("... should give an instance its own non-enumerable constructor", () => {
        [
            {
                name: "for an environment",
                instance: new RDFModel.RDFEnvironment(),
                own: RDFModel.RDFEnvironment,
                parent: RDFModel.Profile,
            },
            {
                name: "for a blank node",
                instance: new RDFModel.BlankNode(0),
                own: RDFModel.BlankNode,
                parent: RDFModel.RDFNode,
            },
            {
                name: "for a literal",
                instance: new RDFModel.Literal("alice"),
                own: RDFModel.Literal,
                parent: RDFModel.RDFNode,
            },
            { name: "for a named node", instance: node("a"), own: RDFModel.NamedNode, parent: RDFModel.RDFNode },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const descriptor = Object.getOwnPropertyDescriptor(testCase.own.prototype, "constructor");

                expect(testCase.instance.constructor).toBe(testCase.own);
                expect(testCase.instance).toBeInstanceOf(testCase.parent);
                expect(descriptor.enumerable).toBe(false);
            });
        });
    });

    describe("#buildBlankNode()", () => {
        // term: the blank node of the engine; label: that of the built node
        [
            { name: "... should build a blank node from a label without _:", term: blank("1"), label: "_:1" },
            { name: "... should build a blank node from a label with _:", term: blank("_:1"), label: "_:1" },
            {
                name: "... should prefer the label in valuetmp",
                term: { token: "blank", value: "_:1", valuetmp: "_:2" },
                label: "_:2",
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const built = RDFModel.buildBlankNode(testCase.term);

                expect(built).toBeInstanceOf(RDFModel.BlankNode);
                expect(built.nominalValue).toBe(testCase.label);
            });
        });
    });

    describe("#buildLiteral()", () => {
        [
            {
                name: "... should build a plain literal",
                term: literal("x"),
                expected: new RDFModel.Literal("x"),
            },
            {
                name: "... should build a literal with a language",
                term: literal("x", null, "en"),
                expected: new RDFModel.Literal("x", "en"),
            },
            {
                name: "... should build a literal with a datatype",
                term: literal("1", NS.xsd + "integer"),
                expected: new RDFModel.Literal("1", null, NS.xsd + "integer"),
            },
            {
                name: "... should give a datatype given as a term as its IRI",
                term: literal("1", iri(NS.xsd + "integer")),
                expected: new RDFModel.Literal("1", null, NS.xsd + "integer"),
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const built = RDFModel.buildLiteral(testCase.term);

                expect(built).toEqual(testCase.expected);
            });
        });

        it("... should resolve a datatype given as a prefixed name in the query environment", () => {
            const engine = { resolveNsInEnvironment: jasmine.createSpy("resolve").and.returnValue(NS.xsd) };
            const env = {};
            const term = literal("1", { token: "uri", value: null, prefix: "xsd", suffix: "integer" });

            const built = RDFModel.buildLiteral(term, {}, engine, env);

            expect(built).toEqual(new RDFModel.Literal("1", null, NS.xsd + "integer"));
            expect(engine.resolveNsInEnvironment).toHaveBeenCalledOnceWith("xsd", env);
        });
    });

    describe("#buildNamedNode()", () => {
        it("... should build a named node from an IRI", () => {
            const built = RDFModel.buildNamedNode(iri(NS.ex + "a"));

            expect(built).toEqual(node("a"));
        });

        it("... should resolve a prefixed name in the query environment", () => {
            const engine = { resolveNsInEnvironment: jasmine.createSpy("resolve").and.returnValue(NS.ex) };
            const env = {};
            const term = { token: "uri", value: null, prefix: "ex", suffix: "a" };

            const built = RDFModel.buildNamedNode(term, {}, engine, env);

            expect(built).toEqual(node("a"));
            expect(engine.resolveNsInEnvironment).toHaveBeenCalledOnceWith("ex", env);
        });
    });

    describe("#buildRDFResource()", () => {
        // term: the term of a template; bindings: the solution it is built for
        [
            {
                name: "... should build a blank node",
                term: blank("1"),
                bindings: {},
                expected: new RDFModel.BlankNode("1"),
            },
            {
                name: "... should build a literal",
                term: literal("x", null, "en"),
                bindings: {},
                expected: new RDFModel.Literal("x", "en"),
            },
            {
                name: "... should build a named node",
                term: iri(NS.ex + "a"),
                bindings: {},
                expected: node("a"),
            },
            {
                name: "... should build the value of a bound variable",
                term: variable("x"),
                bindings: { x: iri(NS.ex + "a"), y: iri(NS.ex + "b") },
                expected: node("a"),
            },
            {
                name: "... should give null for an unbound variable",
                term: variable("x"),
                bindings: { y: iri(NS.ex + "b") },
                expected: null,
            },
            {
                name: "... should give null for a term of another kind",
                term: unknownTerm(),
                bindings: {},
                expected: null,
            },
        ].forEach((testCase) => {
            it(testCase.name, () => {
                const built = RDFModel.buildRDFResource(testCase.term, testCase.bindings);

                expect(built).toEqual(testCase.expected);
            });
        });

        it("... should resolve the prefixed name a variable is bound to", () => {
            const engine = { resolveNsInEnvironment: jasmine.createSpy("resolve").and.returnValue(NS.ex) };
            const env = {};
            const bindings = { x: { token: "uri", value: null, prefix: "ex", suffix: "a" } };

            const built = RDFModel.buildRDFResource(variable("x"), bindings, engine, env);

            expect(built).toEqual(node("a"));
            expect(engine.resolveNsInEnvironment).toHaveBeenCalledOnceWith("ex", env);
        });
    });

    describe("BlankNode", () => {
        it("... should keep its ID and label", () => {
            const blankNode = new RDFModel.BlankNode(7);

            expect(blankNode.interfaceName).toBe("BlankNode");
            expect(blankNode.bnodeId).toBe(7);
            expect(blankNode.nominalValue).toBe("_:7");
        });

        describe("#toNT()", () => {
            it("... should give the label", () => {
                const text = new RDFModel.BlankNode(7).toNT();

                expect(text).toBe("_:7");
            });
        });

        describe("#toString()", () => {
            it("... should give the label", () => {
                const text = new RDFModel.BlankNode(7).toString();

                expect(text).toBe("_:7");
            });
        });

        describe("#valueOf()", () => {
            it("... should give the label", () => {
                const value = new RDFModel.BlankNode(7).valueOf();

                expect(value).toBe("_:7");
            });
        });
    });

    describe("Graph", () => {
        // pattern: subject, predicate and object, as names of node() or null; matches: the triples of PATTERN_DATA
        // that fit the pattern; others: the remaining ones
        const PATTERN_DATA = ["a p b", "a p c", "a q b", "d p b"];
        const PATTERNS = [
            {
                name: "for no component",
                pattern: [null, null, null],
                matches: ["a p b", "a p c", "a q b", "d p b"],
                others: [],
            },
            {
                name: "for a subject",
                pattern: ["a", null, null],
                matches: ["a p b", "a p c", "a q b"],
                others: ["d p b"],
            },
            {
                name: "for a predicate",
                pattern: [null, "p", null],
                matches: ["a p b", "a p c", "d p b"],
                others: ["a q b"],
            },
            {
                name: "for an object",
                pattern: [null, null, "b"],
                matches: ["a p b", "a q b", "d p b"],
                others: ["a p c"],
            },
            {
                name: "for a subject and a predicate",
                pattern: ["a", "p", null],
                matches: ["a p b", "a p c"],
                others: ["a q b", "d p b"],
            },
            {
                name: "for a subject and an object",
                pattern: ["a", null, "b"],
                matches: ["a p b", "a q b"],
                others: ["a p c", "d p b"],
            },
            {
                name: "for a predicate and an object",
                pattern: [null, "p", "b"],
                matches: ["a p b", "d p b"],
                others: ["a p c", "a q b"],
            },
            {
                name: "for all components",
                pattern: ["a", "p", "b"],
                matches: ["a p b"],
                others: ["a p c", "a q b", "d p b"],
            },
            {
                name: "for a subject that doesn't occur",
                pattern: ["x", "p", "b"],
                matches: [],
                others: ["a p b", "a p c", "a q b", "d p b"],
            },
            {
                name: "for a predicate that doesn't occur",
                pattern: ["a", "x", "b"],
                matches: [],
                others: ["a p b", "a p c", "a q b", "d p b"],
            },
            {
                name: "for an object that doesn't occur",
                pattern: ["a", "p", "x"],
                matches: [],
                others: ["a p b", "a p c", "a q b", "d p b"],
            },
        ];

        it("... should start empty", () => {
            const graph = new RDFModel.Graph();

            expect(graph.length).toBe(0);
            expect(graph.triples).toEqual([]);
        });

        describe("#add()", () => {
            it("... should add a triple and return the graph", () => {
                const graph = graphOf("a p b");

                const result = graph.add(triple("a p c"));

                expect(result).toBe(graph);
                expect(graph.length).toBe(2);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c")]);
            });

            it("... should not add a triple twice", () => {
                const graph = graphOf("a p b");

                graph.add(triple("a p b"));

                expect(graph.length).toBe(1);
                expect(graph.triples).toEqual([triple("a p b")]);
            });

            it("... should add literals that differ in their language", () => {
                const english = literalTriple(new RDFModel.Literal("x", "en"));
                const german = literalTriple(new RDFModel.Literal("x", "de"));
                const graph = new RDFModel.RDFEnvironment().createGraph([english]);

                graph.add(german);

                expect(graph.triples).toEqual([english, german]);
            });

            describe("... should add an equal triple only once", () => {
                // objects: two literals that are equal; the graph gets a triple with each as object
                [
                    {
                        name: "for language tags that differ in case",
                        objects: [new RDFModel.Literal("x", "en"), new RDFModel.Literal("x", "EN")],
                    },
                    {
                        name: "for a plain literal and its xsd:string form",
                        objects: [new RDFModel.Literal("x"), new RDFModel.Literal("x", null, NS.xsd + "string")],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const [first, second] = testCase.objects.map(literalTriple);
                        const graph = new RDFModel.RDFEnvironment().createGraph([first]);

                        graph.add(second);

                        expect(graph.length).toBe(1);
                        expect(graph.triples).toEqual([first]);
                    });
                });
            });

            it("... should keep a blank node and a named node apart whose IRI is its label", () => {
                const blankSubject = new RDFModel.Triple(new RDFModel.BlankNode(0), node("p"), node("b"));
                const iriSubject = new RDFModel.Triple(new RDFModel.NamedNode("_:0"), node("p"), node("b"));
                const graph = new RDFModel.RDFEnvironment().createGraph([blankSubject]);

                graph.add(iriSubject);

                expect(graph.triples).toEqual([blankSubject, iriSubject]);
            });

            it("... should pass the triple through the actions in their order", () => {
                const first = jasmine.createSpy("first").and.returnValue(triple("a p c"));
                const second = jasmine.createSpy("second").and.returnValue(triple("a p d"));
                const graph = graphOf().addAction(first).addAction(second);

                graph.add(triple("a p b"));

                expect(first).toHaveBeenCalledOnceWith(triple("a p b"));
                expect(second).toHaveBeenCalledOnceWith(triple("a p c"));
                expect(graph.triples).toEqual([triple("a p d")]);
            });

            it("... should not add a triple that an action turns into one of the graph", () => {
                const graph = graphOf("a p b").addAction(() => triple("a p b"));

                graph.add(triple("a p c"));

                expect(graph.length).toBe(1);
                expect(graph.triples).toEqual([triple("a p b")]);
            });
        });

        describe("#addAction()", () => {
            it("... should leave the triples of the graph as they are and return the graph", () => {
                const graph = graphOf("a p b");
                const action = jasmine.createSpy("action").and.returnValue(triple("a p c"));

                const result = graph.addAction(action);

                expect(result).toBe(graph);
                expect(action).not.toHaveBeenCalled();
                expect(graph.triples).toEqual([triple("a p b")]);
            });

            it("... should run the action on the triples of the graph with run", () => {
                const graph = graphOf("a p b", "a p c");
                const action = (changed) => new RDFModel.Triple(changed.subject, node("q"), changed.object);

                graph.addAction(action, true);

                expect(graph.triples).toEqual([triple("a q b"), triple("a q c")]);
            });

            it("... should keep the first of the triples the action makes equal with run", () => {
                const graph = graphOf("a p b", "a q b", "a p c");
                const action = (changed) => new RDFModel.Triple(changed.subject, node("r"), changed.object);

                graph.addAction(action, true);

                expect(graph.length).toBe(2);
                expect(graph.triples).toEqual([triple("a r b"), triple("a r c")]);
            });

            it("... should not add a triple again that the action made with run", () => {
                const rdf = new RDFModel.RDFEnvironment();
                const toQ = (changed) => new RDFModel.Triple(changed.subject, node("q"), changed.object);
                const graph = graphOf("a p b").addAction(rdf.createAction(rdf.filters.p(node("p")), toQ), true);

                graph.add(triple("a q b"));

                expect(graph.length).toBe(1);
                expect(graph.triples).toEqual([triple("a q b")]);
            });

            it("... should leave the triples of the graph as they are if the action throws with run", () => {
                const graph = graphOf("a p b", "a p c");
                const action = (changed) => {
                    if (changed.object.equals(node("c"))) {
                        throw new Error("thrown by the action");
                    }
                    return changed;
                };

                const err = thrown(() => graph.addAction(action, true));

                expect(err && err.message).toBe("thrown by the action");
                expect(graph.length).toBe(2);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c")]);
            });

            it("... should change only the added triples that pass the test of createAction", () => {
                const rdf = new RDFModel.RDFEnvironment();
                const capitalize = (added) => {
                    const value = added.object.valueOf();
                    const capitalized = new RDFModel.Literal(value.slice(0, 1).toUpperCase() + value.slice(1));
                    return new RDFModel.Triple(added.subject, added.predicate, capitalized);
                };
                const graph = rdf.createGraph();

                graph.addAction(rdf.createAction(rdf.filters.p(node("name")), capitalize));
                graph.add(new RDFModel.Triple(node("a"), node("name"), new RDFModel.Literal("alice")));
                graph.add(new RDFModel.Triple(node("a"), node("nick"), new RDFModel.Literal("ally")));

                expect(graph.triples).toEqual([
                    new RDFModel.Triple(node("a"), node("name"), new RDFModel.Literal("Alice")),
                    new RDFModel.Triple(node("a"), node("nick"), new RDFModel.Literal("ally")),
                ]);
            });
        });

        describe("#addAll()", () => {
            it("... should add the triples of the other graph once and return the graph", () => {
                const graph = graphOf("a p b", "a p c");
                const other = graphOf("a p c", "a p d");

                const result = graph.addAll(other);

                expect(result).toBe(graph);
                expect(graph.length).toBe(3);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c"), triple("a p d")]);
                expect(other.triples).toEqual([triple("a p c"), triple("a p d")]);
            });

            it("... should pass the triples through the actions", () => {
                const graph = graphOf().addAction(() => triple("a p x"));

                graph.addAll(graphOf("a p b"));

                expect(graph.triples).toEqual([triple("a p x")]);
            });
        });

        describe("#every()", () => {
            it("... should give true if all triples pass the test", () => {
                const result = graphOf("a p b", "a p c").every((tested) => tested.subject.equals(node("a")));

                expect(result).toBe(true);
            });

            it("... should give true for an empty graph", () => {
                const result = graphOf().every(() => false);

                expect(result).toBe(true);
            });

            it("... should give false if a triple fails the test", () => {
                const result = graphOf("a p b", "a p c").every((tested) => tested.object.equals(node("b")));

                expect(result).toBe(false);
            });

            it("... should pass the test the triple and the graph", () => {
                const graph = graphOf("a p b");
                const test = jasmine.createSpy("test").and.returnValue(true);

                graph.every(test);

                expect(test).toHaveBeenCalledOnceWith(triple("a p b"), graph);
            });
        });

        describe("#filter()", () => {
            it("... should give a new graph of the triples that pass the test", () => {
                const graph = graphOf("a p b", "a p c", "d p b");

                const result = graph.filter((tested) => tested.object.equals(node("b")));

                expect(result).toBeInstanceOf(RDFModel.Graph);
                expect(result.length).toBe(2);
                expect(result.triples).toEqual([triple("a p b"), triple("d p b")]);
                expect(graph.length).toBe(3);
            });

            it("... should pass the test the triple and the graph", () => {
                const graph = graphOf("a p b");
                const test = jasmine.createSpy("test").and.returnValue(true);

                graph.filter(test);

                expect(test).toHaveBeenCalledOnceWith(triple("a p b"), graph);
            });

            describe("via a query", () => {
                const prefixed = withPrefixes("foaf");
                const PEOPLE = `
                    :alice a foaf:Person ; foaf:knows :bob .
                    :bob a foaf:Person ; foaf:knows :alice .
                    :carol a foaf:Agent ; foaf:name "Carol"`;

                it("... should find the triples about a node", async () => {
                    const rdf = new RDFModel.RDFEnvironment();
                    const engine = await prefixed.engineWith(PEOPLE);

                    const graph = await prefixed.queryResults(engine, "CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }");
                    const found = graph.filter(rdf.filters.describes(NS.ex + "alice"));
                    const sorted = found.toArray().map(String).sort();

                    expect(sorted).toEqual([
                        `<${NS.ex}alice> <${NS.rdf}type> <${NS.foaf}Person> . \r\n`,
                        `<${NS.ex}alice> <${NS.foaf}knows> <${NS.ex}bob> . \r\n`,
                        `<${NS.ex}bob> <${NS.foaf}knows> <${NS.ex}alice> . \r\n`,
                    ]);
                });

                it("... should find the nodes of a type", async () => {
                    const rdf = new RDFModel.RDFEnvironment();
                    const engine = await prefixed.engineWith(PEOPLE);

                    const graph = await prefixed.queryResults(engine, "CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }");
                    const found = graph.filter(rdf.filters.type(NS.foaf + "Person"));
                    const sorted = found
                        .toArray()
                        .map((typed) => typed.subject.valueOf())
                        .sort();

                    expect(sorted).toEqual([NS.ex + "alice", NS.ex + "bob"]);
                });
            });
        });

        describe("#forEach()", () => {
            it("... should call the function with each triple and the graph, in order", () => {
                const graph = graphOf("a p b", "a p c");
                const visit = jasmine.createSpy("visit");

                graph.forEach(visit);

                const calls = visit.calls.allArgs();

                expect(calls).toEqual([
                    [triple("a p b"), graph],
                    [triple("a p c"), graph],
                ]);
            });
        });

        describe("#match()", () => {
            describe("... should give a new graph of the matching triples", () => {
                PATTERNS.forEach((testCase) => {
                    it(testCase.name, () => {
                        const graph = graphOf(...PATTERN_DATA);
                        const pattern = testCase.pattern.map((name) => name && node(name));

                        const result = graph.match(...pattern);

                        expect(result).toBeInstanceOf(RDFModel.Graph);
                        expect(result.length).toBe(testCase.matches.length);
                        expect(result.triples).toEqual(testCase.matches.map(triple));
                        expect(graph.triples).toEqual(PATTERN_DATA.map(triple));
                    });
                });
            });

            it("... should match all triples without arguments", () => {
                const result = graphOf("a p b", "d q c").match();

                expect(result.triples).toEqual([triple("a p b"), triple("d q c")]);
            });

            it("... should match IRIs given as strings", () => {
                const result = graphOf(...PATTERN_DATA).match(NS.ex + "a", NS.ex + "p", NS.ex + "b");

                expect(result.triples).toEqual([triple("a p b")]);
            });

            it("... should match a literal", () => {
                const alice = new RDFModel.Triple(node("a"), node("name"), new RDFModel.Literal("Alice"));
                const bob = new RDFModel.Triple(node("b"), node("name"), new RDFModel.Literal("Bob"));
                const graph = new RDFModel.RDFEnvironment().createGraph([alice, bob]);

                const result = graph.match(null, null, new RDFModel.Literal("Bob"));

                expect(result.triples).toEqual([bob]);
            });

            it("... should not match a literal of another language or datatype", () => {
                const english = literalTriple(new RDFModel.Literal("1", "en"));
                const integer = literalTriple(new RDFModel.Literal("1", null, NS.xsd + "integer"));
                const graph = new RDFModel.RDFEnvironment().createGraph([english, integer]);

                const result = graph.match(null, null, new RDFModel.Literal("1", "de"));

                expect(result.triples).toEqual([]);
            });

            describe("... should give at most limit triples, the first ones", () => {
                [
                    { name: "for a limit of 0", subject: "a", limit: 0, matches: [] },
                    { name: "for a limit of 1", subject: "a", limit: 1, matches: ["a p b"] },
                    {
                        name: "for a limit of the number of matches",
                        subject: "a",
                        limit: 3,
                        matches: ["a p b", "a p c", "a q b"],
                    },
                    {
                        name: "for a limit above the number of matches",
                        subject: "a",
                        limit: 4,
                        matches: ["a p b", "a p c", "a q b"],
                    },
                    {
                        name: "for a match after more other triples than the limit",
                        subject: "d",
                        limit: 1,
                        matches: ["d p b"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const graph = graphOf(...PATTERN_DATA);

                        const result = graph.match(node(testCase.subject), null, null, testCase.limit);

                        expect(result.triples).toEqual(testCase.matches.map(triple));
                    });
                });
            });
        });

        describe("#merge()", () => {
            it("... should give a new graph with the triples of both graphs, each once, and leave both unchanged", () => {
                const graph = graphOf("a p b", "a p c");
                const other = graphOf("a p c", "a p d");

                const result = graph.merge(other);

                expect(result).toBeInstanceOf(RDFModel.Graph);
                expect(result).not.toBe(graph);
                expect(result.length).toBe(3);
                expect(result.triples).toEqual([triple("a p b"), triple("a p c"), triple("a p d")]);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c")]);
                expect(other.triples).toEqual([triple("a p c"), triple("a p d")]);
            });

            it("... should not pass the triples through the actions of the graph", () => {
                const graph = graphOf("a p b").addAction(() => triple("a p x"));

                const result = graph.merge(graphOf("a p c"));

                expect(result.triples).toEqual([triple("a p b"), triple("a p c")]);
            });
        });

        describe("#remove()", () => {
            it("... should remove an equal triple and return the graph", () => {
                const graph = graphOf("a p b", "a p c", "a p d");

                const result = graph.remove(triple("a p c"));

                expect(result).toBe(graph);
                expect(graph.length).toBe(2);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p d")]);
            });

            it("... should leave the graph unchanged for a triple it doesn't contain", () => {
                const graph = graphOf("a p b", "a p c");

                graph.remove(triple("a p d"));

                expect(graph.length).toBe(2);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c")]);
            });

            it("... should let a removed triple be added again", () => {
                const graph = graphOf("a p b");

                graph.remove(triple("a p b"));
                graph.add(triple("a p b"));

                expect(graph.length).toBe(1);
                expect(graph.triples).toEqual([triple("a p b")]);
            });

            it("... should remove the literal of the given language only", () => {
                const english = literalTriple(new RDFModel.Literal("x", "en"));
                const german = literalTriple(new RDFModel.Literal("x", "de"));
                const graph = new RDFModel.RDFEnvironment().createGraph([english, german]);

                graph.remove(german);

                expect(graph.triples).toEqual([english]);
            });

            it("... should let a triple be added again that was removed with its language tag in another case", () => {
                const english = literalTriple(new RDFModel.Literal("x", "en"));
                const upper = literalTriple(new RDFModel.Literal("x", "EN"));
                const graph = new RDFModel.RDFEnvironment().createGraph([english]);

                graph.remove(upper);
                graph.add(english);

                expect(graph.length).toBe(1);
                expect(graph.triples).toEqual([english]);
            });
        });

        describe("#removeMatches()", () => {
            describe("... should remove the matching triples and return the graph", () => {
                PATTERNS.forEach((testCase) => {
                    it(testCase.name, () => {
                        const graph = graphOf(...PATTERN_DATA);
                        const pattern = testCase.pattern.map((name) => name && node(name));

                        const result = graph.removeMatches(...pattern);

                        expect(result).toBe(graph);
                        expect(graph.length).toBe(testCase.others.length);
                        expect(graph.triples).toEqual(testCase.others.map(triple));
                    });
                });
            });

            it("... should remove all triples without arguments", () => {
                const graph = graphOf("a p b", "d q c");

                graph.removeMatches();

                expect(graph.length).toBe(0);
                expect(graph.triples).toEqual([]);
            });

            it("... should match IRIs given as strings", () => {
                const graph = graphOf(...PATTERN_DATA);

                graph.removeMatches(NS.ex + "a", NS.ex + "p", NS.ex + "b");

                expect(graph.triples).toEqual([triple("a p c"), triple("a q b"), triple("d p b")]);
            });

            it("... should not remove a literal of another language or datatype", () => {
                const english = literalTriple(new RDFModel.Literal("1", "en"));
                const integer = literalTriple(new RDFModel.Literal("1", null, NS.xsd + "integer"));
                const graph = new RDFModel.RDFEnvironment().createGraph([english, integer]);

                graph.removeMatches(null, null, new RDFModel.Literal("1", "de"));

                expect(graph.triples).toEqual([english, integer]);
            });
        });

        describe("#some()", () => {
            it("... should give true if a triple passes the test", () => {
                const result = graphOf("a p b", "a p c").some((tested) => tested.object.equals(node("c")));

                expect(result).toBe(true);
            });

            it("... should give false if no triple passes the test", () => {
                const result = graphOf("a p b", "a p c").some((tested) => tested.object.equals(node("d")));

                expect(result).toBe(false);
            });

            it("... should give false for an empty graph", () => {
                const result = graphOf().some(() => true);

                expect(result).toBe(false);
            });

            it("... should pass the test the triple and the graph", () => {
                const graph = graphOf("a p b");
                const test = jasmine.createSpy("test").and.returnValue(false);

                graph.some(test);

                expect(test).toHaveBeenCalledOnceWith(triple("a p b"), graph);
            });
        });

        describe("#toArray()", () => {
            it("... should give the triples in the order they were added", () => {
                const triples = graphOf("d p b", "a p c").toArray();

                expect(triples).toEqual([triple("d p b"), triple("a p c")]);
            });
        });

        describe("#toNT()", () => {
            it("... should give one line per triple", () => {
                const graph = new RDFModel.RDFEnvironment().createGraph([
                    new RDFModel.Triple(new RDFModel.BlankNode(0), node("p"), node("b")),
                    literalTriple(new RDFModel.Literal("alice")),
                ]);

                const text = graph.toNT();

                expect(text).toBe(
                    "_:0 <http://example/p> <http://example/b> . \r\n" +
                        '<http://example/a> <http://example/p> "alice" . \r\n',
                );
            });

            it("... should give an empty string for an empty graph", () => {
                const text = graphOf().toNT();

                expect(text).toBe("");
            });
        });
    });

    describe("Literal", () => {
        // text: the literal in N-Triples
        const LITERALS = [
            { name: "for a plain literal", node: new RDFModel.Literal("alice"), text: '"alice"' },
            { name: "for a literal with a language", node: new RDFModel.Literal("alice", "en"), text: '"alice"@en' },
            {
                name: "for a literal with a datatype",
                node: new RDFModel.Literal("alice", null, NS.xsd + "string"),
                text: '"alice"^^<http://www.w3.org/2001/XMLSchema#string>',
            },
        ];

        it("... should keep its value and datatype", () => {
            const typed = new RDFModel.Literal("1", null, NS.xsd + "integer");

            expect(typed.interfaceName).toBe("Literal");
            expect(typed.nominalValue).toBe("1");
            expect(typed.language).toBe(undefined);
            expect(typed.datatype).toBe(NS.xsd + "integer");
        });

        it("... should keep the language alone if it gets a datatype too", () => {
            const tagged = new RDFModel.Literal("x", "en", NS.xsd + "string");

            expect(tagged.language).toBe("en");
            expect(tagged.datatype).toBe(undefined);
        });

        describe("#toNT()", () => {
            describe("... should give the literal in N-Triples", () => {
                LITERALS.forEach((testCase) => {
                    it(testCase.name, () => {
                        const text = testCase.node.toNT();

                        expect(text).toBe(testCase.text);
                    });
                });
            });

            describe("... should escape the value", () => {
                [
                    { name: "for a quote", node: new RDFModel.Literal('a"b'), text: '"a\\"b"' },
                    { name: "for a backslash", node: new RDFModel.Literal("a\\nb"), text: '"a\\\\nb"' },
                    { name: "for a line feed", node: new RDFModel.Literal("a\nb"), text: '"a\\nb"' },
                    { name: "for a carriage return", node: new RDFModel.Literal("a\rb"), text: '"a\\rb"' },
                    { name: "for several quotes", node: new RDFModel.Literal('"a"'), text: '"\\"a\\""' },
                    { name: "for a literal with a language", node: new RDFModel.Literal('"', "en"), text: '"\\""@en' },
                    {
                        name: "for a literal with a datatype",
                        node: new RDFModel.Literal('"', null, NS.ex + "type"),
                        text: '"\\""^^<http://example/type>',
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const text = testCase.node.toNT();

                        expect(text).toBe(testCase.text);
                    });
                });
            });

            it("... should give a number as a string", () => {
                const text = new RDFModel.Literal(5).toNT();

                expect(text).toBe('"5"');
            });

            it("... should escape the characters a datatype IRI can't have", () => {
                const text = new RDFModel.Literal("x", null, NS.ex + "a> . <b").toNT();

                expect(text).toBe('"x"^^<http://example/a\\u003E\\u0020.\\u0020\\u003Cb>');
            });

            describe("... should throw for an invalid language tag", () => {
                [
                    { name: "for the text of a triple", tag: "en . <http://example/a> <http://example/p> 1" },
                    { name: "for an empty tag", tag: "" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const tagged = new RDFModel.Literal("x", testCase.tag);

                        const call = () => tagged.toNT();

                        expect(call).toThrowError("Invalid language tag: " + testCase.tag);
                    });
                });
            });
        });

        describe("#toString()", () => {
            it("... should leave quotes, backslashes and line breaks unescaped", () => {
                const text = new RDFModel.Literal('a"b\\c\nd').toString();

                expect(text).toBe('"a"b\\c\nd"');
            });

            describe("... should give the value in quotes with its language or datatype", () => {
                LITERALS.forEach((testCase) => {
                    it(testCase.name, () => {
                        const text = testCase.node.toString();

                        expect(text).toBe(testCase.text);
                    });
                });
            });
        });

        describe("#valueOf()", () => {
            describe("... should give the JavaScript value", () => {
                [
                    { name: "for a plain literal", node: new RDFModel.Literal("alice"), value: "alice" },
                    {
                        name: "for a literal with a language",
                        node: new RDFModel.Literal("alice", "en"),
                        value: "alice",
                    },
                    {
                        name: "for an xsd:integer",
                        node: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                        value: 1,
                    },
                    {
                        name: "for an xsd:boolean with whitespace around it",
                        node: new RDFModel.Literal(" true ", null, NS.xsd + "boolean"),
                        value: true,
                    },
                    {
                        name: "for the xsd:boolean 0",
                        node: new RDFModel.Literal("0", null, NS.xsd + "boolean"),
                        value: false,
                    },
                    {
                        name: "for an invalid xsd:boolean",
                        node: new RDFModel.Literal("maybe", null, NS.xsd + "boolean"),
                        value: undefined,
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const value = testCase.node.valueOf();

                        expect(value).toBe(testCase.value);
                    });
                });
            });
        });
    });

    describe("NamedNode", () => {
        describe("... should keep the IRI", () => {
            [
                { name: "for a string", value: NS.ex + "a" },
                { name: "for a term", value: iri(NS.ex + "a") },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const namedNode = new RDFModel.NamedNode(testCase.value);

                    expect(namedNode.interfaceName).toBe("NamedNode");
                    expect(namedNode.nominalValue).toBe("http://example/a");
                });
            });
        });

        describe("#toNT()", () => {
            it("... should give the IRI in angle brackets", () => {
                const text = node("a").toNT();

                expect(text).toBe("<http://example/a>");
            });

            it("... should escape the characters an IRI can't have", () => {
                const text = node('é\t <>"{}|^`\\').toNT();

                expect(text).toBe(
                    "<http://example/é\\u0009\\u0020\\u003C\\u003E\\u0022\\u007B\\u007D\\u007C\\u005E\\u0060\\u005C>",
                );
            });
        });

        describe("#toString()", () => {
            it("... should give the IRI", () => {
                const text = node("card#i").toString();

                expect(text).toBe("http://example/card#i");
            });
        });

        describe("#valueOf()", () => {
            it("... should give the IRI", () => {
                const value = node("a").valueOf();

                expect(value).toBe("http://example/a");
            });
        });
    });

    describe("Profile", () => {
        it("... should start without prefixes and terms", () => {
            const profile = new RDFModel.Profile();

            expect(profile.prefixes).toEqual(new RDFModel.UrisMap());
            expect(profile.terms).toEqual(new RDFModel.UrisMap());
        });

        describe("#importProfile()", () => {
            // override: the second argument; prefixes and terms: those of the profile after the import
            [
                {
                    name: "... should add prefixes and terms and keep those it has",
                    override: undefined,
                    prefixes: { ex: "http://example/old/", foaf: NS.foaf },
                    terms: { knows: "http://example/old/knows", name: NS.foaf + "name" },
                },
                {
                    name: "... should replace the prefixes and terms it has with override",
                    override: true,
                    prefixes: { ex: "http://example/new/", foaf: NS.foaf },
                    terms: { knows: "http://example/new/knows", name: NS.foaf + "name" },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const profile = new RDFModel.Profile();
                    profile.setPrefix("ex", "http://example/old/");
                    profile.setTerm("knows", "http://example/old/knows");

                    const imported = new RDFModel.Profile();
                    imported.setPrefix("ex", "http://example/new/");
                    imported.setPrefix("foaf", NS.foaf);
                    imported.setTerm("knows", "http://example/new/knows");
                    imported.setTerm("name", NS.foaf + "name");

                    profile.importProfile(imported, testCase.override);

                    const prefixes = profile.prefixes.values();
                    const terms = profile.terms.values();

                    expect(prefixes).toEqual(testCase.prefixes);
                    expect(terms).toEqual(testCase.terms);
                });
            });
        });

        describe("#resolve()", () => {
            it("... should resolve a CURIE with the prefixes", () => {
                const profile = new RDFModel.Profile();
                profile.setPrefix("ex", NS.ex);

                const resolved = profile.resolve("ex:a");

                expect(resolved).toBe("http://example/a");
            });

            // no spec for a name that is a term: the result ends in "undefined" (#554)
            it("... should give null for a name that is no term", () => {
                const resolved = new RDFModel.Profile().resolve("knows");

                expect(resolved).toBe(null);
            });
        });

        describe("#setDefaultPrefix()", () => {
            it("... should set the default namespace of the prefixes", () => {
                const profile = new RDFModel.Profile();

                profile.setDefaultPrefix(NS.ex);

                const resolved = profile.prefixes.resolve(":a");

                expect(resolved).toBe("http://example/a");
            });
        });

        describe("#setDefaultVocabulary()", () => {
            it("... should set the default namespace of the terms", () => {
                const profile = new RDFModel.Profile();

                profile.setDefaultVocabulary(NS.ex);

                const resolved = profile.terms.resolve(":a");

                expect(resolved).toBe("http://example/a");
            });
        });

        describe("#setPrefix()", () => {
            it("... should set the prefix", () => {
                const profile = new RDFModel.Profile();

                profile.setPrefix("ex", NS.ex);

                const prefixes = profile.prefixes.values();

                expect(prefixes).toEqual({ ex: NS.ex });
            });
        });

        describe("#setTerm()", () => {
            it("... should set the term", () => {
                const profile = new RDFModel.Profile();

                profile.setTerm("knows", NS.foaf + "knows");

                const terms = profile.terms.values();

                expect(terms).toEqual({ knows: NS.foaf + "knows" });
            });
        });
    });

    describe("RDFEnvironment", () => {
        it("... should start with the prefixes of defaultContext", () => {
            const prefixes = new RDFModel.RDFEnvironment().prefixes.values();

            expect(prefixes).toEqual(RDFModel.defaultContext);
        });

        describe("filters", () => {
            // filter: the name of the filter; args: its arguments, as names of node(); it tests the triple "a p b"
            describe("... should accept a triple", () => {
                [
                    { name: "for s and its subject", filter: "s", args: ["a"] },
                    { name: "for p and its predicate", filter: "p", args: ["p"] },
                    { name: "for o and its object", filter: "o", args: ["b"] },
                    { name: "for sp and its subject and predicate", filter: "sp", args: ["a", "p"] },
                    { name: "for so and its subject and object", filter: "so", args: ["a", "b"] },
                    { name: "for po and its predicate and object", filter: "po", args: ["p", "b"] },
                    { name: "for spo and all its components", filter: "spo", args: ["a", "p", "b"] },
                    { name: "for describes and its subject", filter: "describes", args: ["a"] },
                    { name: "for describes and its object", filter: "describes", args: ["b"] },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const filters = new RDFModel.RDFEnvironment().filters;
                        const test = filters[testCase.filter](...testCase.args.map(node));

                        const result = test(triple("a p b"));

                        expect(result).toBe(true);
                    });
                });
            });

            describe("... should reject a triple", () => {
                [
                    { name: "for s and another subject", filter: "s", args: ["x"] },
                    { name: "for p and another predicate", filter: "p", args: ["x"] },
                    { name: "for o and another object", filter: "o", args: ["x"] },
                    { name: "for sp and another subject", filter: "sp", args: ["x", "p"] },
                    { name: "for sp and another predicate", filter: "sp", args: ["a", "x"] },
                    { name: "for so and another subject", filter: "so", args: ["x", "b"] },
                    { name: "for so and another object", filter: "so", args: ["a", "x"] },
                    { name: "for po and another predicate", filter: "po", args: ["x", "b"] },
                    { name: "for po and another object", filter: "po", args: ["p", "x"] },
                    { name: "for spo and another subject", filter: "spo", args: ["x", "p", "b"] },
                    { name: "for spo and another predicate", filter: "spo", args: ["a", "x", "b"] },
                    { name: "for spo and another object", filter: "spo", args: ["a", "p", "x"] },
                    { name: "for describes and its predicate", filter: "describes", args: ["p"] },
                    { name: "for type and another predicate than rdf:type", filter: "type", args: ["b"] },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const filters = new RDFModel.RDFEnvironment().filters;
                        const test = filters[testCase.filter](...testCase.args.map(node));

                        const result = test(triple("a p b"));

                        expect(result).toBe(false);
                    });
                });
            });

            it("... should accept a triple with the type", () => {
                const typed = new RDFModel.Triple(node("a"), new RDFModel.NamedNode(NS.rdf + "type"), node("C"));
                const test = new RDFModel.RDFEnvironment().filters.type(node("C"));

                const result = test(typed);

                expect(result).toBe(true);
            });

            it("... should reject a triple with another type", () => {
                const typed = new RDFModel.Triple(node("a"), new RDFModel.NamedNode(NS.rdf + "type"), node("C"));
                const test = new RDFModel.RDFEnvironment().filters.type(node("D"));

                const result = test(typed);

                expect(result).toBe(false);
            });

            it("... should reject a triple whose literal has another language for o", () => {
                const english = literalTriple(new RDFModel.Literal("x", "en"));
                const test = new RDFModel.RDFEnvironment().filters.o(new RDFModel.Literal("x", "de"));

                const result = test(english);

                expect(result).toBe(false);
            });
        });

        describe("#createAction()", () => {
            it("... should give the result of the action for a triple that passes the test", () => {
                const test = jasmine.createSpy("test").and.returnValue(true);
                const action = jasmine.createSpy("action").and.returnValue(triple("a p c"));
                const guarded = new RDFModel.RDFEnvironment().createAction(test, action);

                const result = guarded(triple("a p b"));

                expect(result).toEqual(triple("a p c"));
                expect(test).toHaveBeenCalledOnceWith(triple("a p b"));
                expect(action).toHaveBeenCalledOnceWith(triple("a p b"));
            });

            it("... should give the triple itself if it fails the test", () => {
                const action = jasmine.createSpy("action");
                const guarded = new RDFModel.RDFEnvironment().createAction(() => false, action);
                const unchanged = triple("a p b");

                const result = guarded(unchanged);

                expect(result).toBe(unchanged);
                expect(action).not.toHaveBeenCalled();
            });
        });

        describe("#createBlankNode()", () => {
            it("... should number the blank nodes of the environment", () => {
                const rdf = new RDFModel.RDFEnvironment();

                const first = rdf.createBlankNode();
                const second = rdf.createBlankNode();

                expect(first).toEqual(new RDFModel.BlankNode(0));
                expect(second).toEqual(new RDFModel.BlankNode(1));
            });
        });

        describe("#createGraph()", () => {
            it("... should create an empty graph without triples", () => {
                const graph = new RDFModel.RDFEnvironment().createGraph();

                expect(graph).toEqual(new RDFModel.Graph());
            });

            it("... should create a graph of the triples, each once", () => {
                const triples = [triple("a p b"), triple("a p c"), triple("a p b")];

                const graph = new RDFModel.RDFEnvironment().createGraph(triples);

                expect(graph).toBeInstanceOf(RDFModel.Graph);
                expect(graph.triples).toEqual([triple("a p b"), triple("a p c")]);
            });
        });

        describe("#createLiteral()", () => {
            // args: value, language and datatype
            [
                {
                    name: "... should create a plain literal",
                    args: ["x"],
                    expected: new RDFModel.Literal("x"),
                },
                {
                    name: "... should create a literal with a language",
                    args: ["x", "en"],
                    expected: new RDFModel.Literal("x", "en"),
                },
                {
                    name: "... should create a literal with a datatype given as a string",
                    args: ["1", null, NS.xsd + "integer"],
                    expected: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                },
                {
                    name: "... should create a literal with a datatype given as a named node",
                    args: ["1", null, new RDFModel.NamedNode(NS.xsd + "integer")],
                    expected: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const created = new RDFModel.RDFEnvironment().createLiteral(...testCase.args);

                    expect(created).toEqual(testCase.expected);
                });
            });
        });

        describe("#createNamedNode()", () => {
            it("... should resolve a CURIE", () => {
                const created = new RDFModel.RDFEnvironment().createNamedNode("foaf:name");

                expect(created).toEqual(new RDFModel.NamedNode(NS.foaf + "name"));
            });

            it("... should keep an IRI", () => {
                const created = new RDFModel.RDFEnvironment().createNamedNode(NS.ex + "a");

                expect(created).toEqual(node("a"));
            });
        });

        describe("#createPrefixMap()", () => {
            it("... should copy the prefixes of the environment", () => {
                const rdf = new RDFModel.RDFEnvironment();

                const map = rdf.createPrefixMap();
                const copied = map.values();

                expect(map).toBeInstanceOf(RDFModel.UrisMap);
                expect(map).not.toBe(rdf.prefixes);
                expect(copied).toEqual(RDFModel.defaultContext);
            });

            it("... should create an empty map with empty", () => {
                const map = new RDFModel.RDFEnvironment().createPrefixMap(true);

                expect(map).toEqual(new RDFModel.UrisMap());
            });
        });

        // #createProfile() has no specs: it always throws (#554)

        describe("#createTermMap()", () => {
            it("... should copy the terms of the environment", () => {
                const rdf = new RDFModel.RDFEnvironment();
                rdf.setTerm("knows", NS.foaf + "knows");

                const map = rdf.createTermMap();
                const copied = map.values();

                expect(map).toBeInstanceOf(RDFModel.UrisMap);
                expect(map).not.toBe(rdf.terms);
                expect(copied).toEqual({ knows: NS.foaf + "knows" });
            });

            it("... should create an empty map with empty", () => {
                const rdf = new RDFModel.RDFEnvironment();
                rdf.setTerm("knows", NS.foaf + "knows");

                const map = rdf.createTermMap(true);

                expect(map).toEqual(new RDFModel.UrisMap());
            });
        });

        describe("#createTriple()", () => {
            it("... should create a triple of the nodes", () => {
                const created = new RDFModel.RDFEnvironment().createTriple(node("a"), node("p"), node("b"));

                expect(created).toEqual(triple("a p b"));
            });
        });
    });

    describe("RDFNode", () => {
        describe("#equals()", () => {
            // other: the node or JavaScript value the node is compared with
            describe("... should give true", () => {
                [
                    { name: "for a named node with the same IRI", node: node("a"), other: node("a") },
                    { name: "for the IRI of a named node", node: node("a"), other: NS.ex + "a" },
                    {
                        name: "for a blank node with the same label",
                        node: new RDFModel.BlankNode(1),
                        other: new RDFModel.BlankNode(1),
                    },
                    { name: "for the label of a blank node", node: new RDFModel.BlankNode(1), other: "_:1" },
                    {
                        name: "for a literal with the same value",
                        node: new RDFModel.Literal("x"),
                        other: new RDFModel.Literal("x"),
                    },
                    {
                        name: "for a literal whose language tag differs only in case",
                        node: new RDFModel.Literal("x", "en"),
                        other: new RDFModel.Literal("x", "EN"),
                    },
                    {
                        name: "for a plain literal and its xsd:string form",
                        node: new RDFModel.Literal("x"),
                        other: new RDFModel.Literal("x", null, NS.xsd + "string"),
                    },
                    {
                        name: "for a literal whose value is a number and one with the number as a string",
                        node: new RDFModel.Literal(1, null, NS.xsd + "integer"),
                        other: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                    },
                    {
                        name: "for the JavaScript value of a literal",
                        node: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                        other: 1,
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const result = testCase.node.equals(testCase.other);

                        expect(result).toBe(true);
                    });
                });
            });

            describe("... should give false", () => {
                [
                    { name: "for a named node with another IRI", node: node("a"), other: node("b") },
                    { name: "for another IRI", node: node("a"), other: NS.ex + "b" },
                    {
                        name: "for a blank node with another label",
                        node: new RDFModel.BlankNode(1),
                        other: new RDFModel.BlankNode(2),
                    },
                    {
                        name: "for a literal with another value",
                        node: new RDFModel.Literal("x"),
                        other: new RDFModel.Literal("y"),
                    },
                    {
                        name: "for a literal with another language",
                        node: new RDFModel.Literal("x", "en"),
                        other: new RDFModel.Literal("x", "de"),
                    },
                    {
                        name: "for a literal with another datatype",
                        node: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                        other: new RDFModel.Literal("1", null, NS.xsd + "string"),
                    },
                    {
                        name: "for a literal with another lexical form of the same number",
                        node: new RDFModel.Literal("1", null, NS.xsd + "integer"),
                        other: new RDFModel.Literal("01", null, NS.xsd + "integer"),
                    },
                    {
                        name: "for a literal with a language and one without",
                        node: new RDFModel.Literal("x", "en"),
                        other: new RDFModel.Literal("x"),
                    },
                    {
                        name: "for a named node whose IRI is the label of the blank node",
                        node: new RDFModel.BlankNode(0),
                        other: new RDFModel.NamedNode("_:0"),
                    },
                    {
                        name: "for a literal whose value is the IRI of the named node",
                        node: node("a"),
                        other: new RDFModel.Literal(NS.ex + "a"),
                    },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const result = testCase.node.equals(testCase.other);

                        expect(result).toBe(false);
                    });
                });
            });
        });
    });

    describe("Triple", () => {
        it("... should keep its nodes", () => {
            const created = new RDFModel.Triple(node("a"), node("p"), node("b"));

            expect(created.subject).toEqual(node("a"));
            expect(created.predicate).toEqual(node("p"));
            expect(created.object).toEqual(node("b"));
        });

        describe("#equals()", () => {
            it("... should give true for a triple with equal nodes", () => {
                const result = triple("a p b").equals(triple("a p b"));

                expect(result).toBe(true);
            });

            describe("... should give false", () => {
                [
                    { name: "for another subject", other: "x p b" },
                    { name: "for another predicate", other: "a x b" },
                    { name: "for another object", other: "a p x" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const result = triple("a p b").equals(triple(testCase.other));

                        expect(result).toBe(false);
                    });
                });
            });
        });

        describe("#toString()", () => {
            it("... should give the triple as a line of N-Triples", () => {
                const text = triple("a p b").toString();

                expect(text).toBe("<http://example/a> <http://example/p> <http://example/b> . \r\n");
            });
        });
    });

    describe("UrisMap", () => {
        // a map of the prefixes, e.g. mapOf({ ex: NS.ex })
        const mapOf = (prefixes) => new RDFModel.UrisMap().addAll(prefixes);

        describe("#addAll()", () => {
            // override: the second argument; values: the prefixes of the map after the call
            [
                {
                    name: "... should add new prefixes and keep those it has",
                    override: undefined,
                    values: { ex: NS.ex, foaf: NS.foaf },
                },
                {
                    name: "... should replace the prefixes it has with override",
                    override: true,
                    values: { ex: "http://example/new/", foaf: NS.foaf },
                },
            ].forEach((testCase) => {
                it(testCase.name, () => {
                    const map = mapOf({ ex: NS.ex });
                    const added = mapOf({ ex: "http://example/new/", foaf: NS.foaf });

                    const result = map.addAll(added, testCase.override);
                    const values = map.values();

                    expect(result).toBe(map);
                    expect(values).toEqual(testCase.values);
                });
            });
        });

        describe("#get()", () => {
            it("... should give the IRI of a prefix", () => {
                const value = mapOf({ ex: NS.ex }).get("ex");

                expect(value).toBe(NS.ex);
            });

            it("... should give undefined for an unknown prefix", () => {
                const value = mapOf({ ex: NS.ex }).get("foaf");

                expect(value).toBe(undefined);
            });

            it("... should throw for a prefix with a space", () => {
                const get = () => mapOf({}).get("e x");

                expect(get).toThrowError("Prefix must not contain any whitespaces");
            });
        });

        describe("#remove()", () => {
            it("... should remove the prefix and give null", () => {
                const map = mapOf({ ex: NS.ex, foaf: NS.foaf });

                const result = map.remove("ex");
                const values = map.values();

                expect(result).toBe(null);
                expect(values).toEqual({ foaf: NS.foaf });
            });

            it("... should throw for a prefix with a space", () => {
                const remove = () => mapOf({}).remove("e x");

                expect(remove).toThrowError("Prefix must not contain any whitespaces");
            });
        });

        describe("#resolve()", () => {
            it("... should resolve a CURIE with its prefix", () => {
                const resolved = mapOf({ ex: NS.ex, foaf: NS.foaf }).resolve("foaf:name");

                expect(resolved).toBe("http://xmlns.com/foaf/0.1/name");
            });

            it("... should resolve the empty prefix with the default namespace", () => {
                const map = mapOf({});
                map.setDefault(NS.ex);

                const resolved = map.resolve(":a");

                expect(resolved).toBe("http://example/a");
            });

            it("... should give null for the empty prefix if the default namespace is null", () => {
                const map = mapOf({});
                map.setDefault(null);

                const resolved = map.resolve(":a");

                expect(resolved).toBe(null);
            });

            it("... should give null for an unknown prefix", () => {
                const resolved = mapOf({ ex: NS.ex }).resolve("foaf:name");

                expect(resolved).toBe(null);
            });
        });

        describe("#set()", () => {
            it("... should set a new prefix", () => {
                const map = mapOf({ ex: NS.ex });

                map.set("foaf", NS.foaf);

                const values = map.values();

                expect(values).toEqual({ ex: NS.ex, foaf: NS.foaf });
            });

            it("... should replace the IRI of a prefix", () => {
                const map = mapOf({ ex: NS.ex });

                map.set("ex", "http://example/new/");

                const values = map.values();

                expect(values).toEqual({ ex: "http://example/new/" });
            });

            it("... should throw for a prefix with a space", () => {
                const set = () => mapOf({}).set("e x", NS.ex);

                expect(set).toThrowError("Prefix must not contain any whitespaces");
            });
        });

        describe("#setDefault()", () => {
            it("... should set the default namespace", () => {
                const map = mapOf({});

                map.setDefault(NS.ex);

                const resolved = map.resolve(":a");

                expect(resolved).toBe("http://example/a");
            });
        });

        describe("#shrink()", () => {
            it("... should shorten an IRI with its prefix", () => {
                const shrunk = mapOf({ ex: NS.ex, foaf: NS.foaf }).shrink(NS.foaf + "name");

                expect(shrunk).toBe("foaf:name");
            });

            describe("... should give the IRI unchanged", () => {
                // defaultNs: the default namespace of the map
                [
                    { name: "for an IRI without a prefix", prefixes: { foaf: NS.foaf }, defaultNs: "" },
                    { name: "for an IRI in the default namespace", prefixes: {}, defaultNs: NS.ex },
                    { name: "for a prefix with an empty IRI", prefixes: { empty: "" }, defaultNs: "" },
                ].forEach((testCase) => {
                    it(testCase.name, () => {
                        const map = mapOf(testCase.prefixes);
                        map.setDefault(testCase.defaultNs);

                        const shrunk = map.shrink(NS.ex + "a");

                        expect(shrunk).toBe("http://example/a");
                    });
                });
            });
        });

        describe("#values()", () => {
            it("... should give the prefixes without the default namespace", () => {
                const map = mapOf({ ex: NS.ex, foaf: NS.foaf });
                map.setDefault(NS.xsd);

                const values = map.values();

                expect(values).toEqual({ ex: NS.ex, foaf: NS.foaf });
            });
        });
    });
});
