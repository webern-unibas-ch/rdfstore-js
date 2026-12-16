const RDFModel = require("../src/rdf_model");
const { createEngine, execute } = require("./helpers/engine_helper");

describe("RDFModel", () => {
    it("should give each node and the environment its own non-enumerable constructor", () => {
        // an own environment, so the blank node it creates doesn't shift the labels of other specs
        const rdf = new RDFModel.RDFEnvironment();
        const instances = [
            { instance: rdf, own: RDFModel.RDFEnvironment, parent: RDFModel.Profile },
            { instance: rdf.createBlankNode(), own: RDFModel.BlankNode, parent: RDFModel.RDFNode },
            { instance: rdf.createLiteral("alice"), own: RDFModel.Literal, parent: RDFModel.RDFNode },
            {
                instance: rdf.createNamedNode("http://example.org/alice"),
                own: RDFModel.NamedNode,
                parent: RDFModel.RDFNode,
            },
        ];
        instances.forEach(({ instance, own, parent }) => {
            expect(instance.constructor).toBe(own);
            expect(instance instanceof parent).toBe(true);
            expect(Object.getOwnPropertyDescriptor(own.prototype, "constructor").enumerable).toBe(false);
        });
    });

    describe("Graph", () => {
        describe("#addAction()", () => {
            it("should add actions to a graph", () => {
                const rdf = RDFModel.rdf;
                const graph = rdf.createGraph();
                graph.addAction(
                    rdf.createAction(rdf.filters.p(rdf.resolve("foaf:name")), (triple) => {
                        let name = triple.object.valueOf();
                        name = name.slice(0, 1).toUpperCase() + name.slice(1, name.length);
                        triple.object = rdf.createNamedNode(name);
                        return triple;
                    }),
                );

                rdf.setPrefix("ex", "http://example.org/people/");
                graph.add(
                    rdf.createTriple(
                        rdf.createNamedNode(rdf.resolve("ex:Alice")),
                        rdf.createNamedNode(rdf.resolve("foaf:name")),
                        rdf.createLiteral("alice"),
                    ),
                );

                graph.add(
                    rdf.createTriple(
                        rdf.createNamedNode(rdf.resolve("ex:Alice")),
                        rdf.createNamedNode(rdf.resolve("foaf:knows")),
                        rdf.createNamedNode(rdf.resolve("ex:Bob")),
                    ),
                );

                expect(graph.length).toBe(2);
                let triples = graph.match(null, rdf.createNamedNode(rdf.resolve("foaf:name")), null).toArray();
                expect(triples.length).toBe(1);
                expect(triples[0].object.valueOf()).toBe("Alice");

                triples = graph.match(null, rdf.createNamedNode(rdf.resolve("foaf:knows")), null).toArray();

                expect(triples.length).toBe(1);
                expect(triples[0].object.valueOf()).toBe("http://example.org/people/Bob");
            });
        });

        describe("#filter()", () => {
            describe("via a query", () => {
                it("should filter graphs", async () => {
                    const engine = await createEngine();

                    const query =
                        'PREFIX foaf: <http://xmlns.com/foaf/0.1/>\
                         PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>\
                         PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>\
                         PREFIX : <http://example.org/people/>\
                         INSERT DATA {\
                         :alice\
                             rdf:type        foaf:Person ;\
                             foaf:name       "Alice" ;\
                             foaf:mbox       <mailto:alice@work> ;\
                             foaf:knows      :bob \
                             .\
                         :bob\
                             rdf:type        foaf:Person ;\
                             foaf:name       "Bob" ; \
                             foaf:knows      :alice ;\
                             foaf:mbox       <mailto:bob@work> ;\
                             foaf:mbox       <mailto:bob@home> \
                             .\
                         }';
                    await execute(engine, query);

                    const graph = await execute(
                        engine,
                        "PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>\
                                PREFIX  foaf:       <http://xmlns.com/foaf/0.1/>\
                                CONSTRUCT { ?s ?p ?o . }\
                                WHERE {\
                                  ?s ?p ?o .\
                                }",
                    );
                    expect(graph.length).toBe(9);

                    const rdf = RDFModel.rdf;

                    let results = graph.filter(rdf.filters.describes("http://example.org/people/alice"));

                    const resultsCount = results.toArray().length;

                    const resultsSubject = results.filter(rdf.filters.s("http://example.org/people/alice"));
                    const resultsObject = results.filter(rdf.filters.o("http://example.org/people/alice"));

                    expect(resultsObject.toArray().length).toBe(1);
                    expect(resultsObject.toArray().length + resultsSubject.toArray().length).toBe(resultsCount);

                    // filter the graph to find all subjects with an "rdf:type" of "foaf:Person"
                    const filter = rdf.filters.type(rdf.resolve("foaf:Person"));
                    results = graph.filter(filter);
                    const people = [];
                    results.forEach((t) => {
                        // iterate over the results, creating a filtered graph for each subject found
                        // and pass that graph to a display function
                        people.push(graph.filter(rdf.filters.s(t.subject)));
                    });

                    expect(people.length).toBe(2);
                });
            });
        });

        describe("#toNT()", () => {
            it("should serialize a graph to N-Triples", () => {
                // an own environment: the blank node label and the prefixes don't depend on other specs
                const rdf = new RDFModel.RDFEnvironment();
                const graph = new rdf.createGraph();

                rdf.setPrefix("earl", "http://www.w3.org/ns/earl#");
                rdf.setDefaultPrefix("http://www.w3.org/ns/earl#");
                rdf.setPrefix("rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#");

                graph.add(
                    rdf.createTriple(
                        rdf.createBlankNode(),
                        rdf.createNamedNode("rdf:type"),
                        rdf.createNamedNode("http://test.com/MyClass"),
                    ),
                );

                graph.add(
                    rdf.createTriple(
                        rdf.createNamedNode("earl:test"),
                        rdf.createNamedNode("rdf:type"),
                        rdf.createNamedNode("http://test.com/MyClass"),
                    ),
                );

                graph.add(
                    rdf.createTriple(
                        rdf.createNamedNode("earl:test"),
                        rdf.createNamedNode(":test"),
                        rdf.createLiteral("alice"),
                    ),
                );

                const parts = graph.toNT().split("\r\n");

                expect(parts[0]).toBe(
                    "_:0 <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <http://test.com/MyClass> . ",
                );
                expect(parts[1]).toBe(
                    "<http://www.w3.org/ns/earl#test> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <http://test.com/MyClass> . ",
                );
                expect(parts[2]).toBe('<http://www.w3.org/ns/earl#test> <http://www.w3.org/ns/earl#test> "alice" . ');
                expect(parts[3]).toBe("");
            });
        });
    });

    describe("Literal", () => {
        describe("#toString()", () => {
            it("should serialize a literal", () => {
                const rdf = RDFModel.rdf;
                const literal = rdf.createLiteral("alice", null, "http://www.w3.org/2001/XMLSchema#string");
                expect(literal.toString()).toBe('"alice"^^<http://www.w3.org/2001/XMLSchema#string>');
            });
        });

        describe("#valueOf()", () => {
            it("should give the value of an xsd:boolean literal, ignoring whitespace around it", () => {
                const rdf = RDFModel.rdf;
                const boolean = "http://www.w3.org/2001/XMLSchema#boolean";

                expect(rdf.createLiteral(" true ", null, boolean).valueOf()).toBe(true);
                expect(rdf.createLiteral("0", null, boolean).valueOf()).toBe(false);
                expect(rdf.createLiteral("maybe", null, boolean).valueOf()).toBe(undefined);
            });
        });
    });

    describe("NamedNode", () => {
        describe("#toString()", () => {
            it("should serialize a named node", () => {
                const node = RDFModel.rdf.createNamedNode("http://www.w3.org/People/Berners-Lee/card#i");
                expect(node.toString()).toBe("http://www.w3.org/People/Berners-Lee/card#i");
            });
        });
    });

    describe("UrisMap", () => {
        describe("#resolve()", () => {
            it("should resolve URIs with the default namespace", () => {
                const rdf = RDFModel.rdf;
                rdf.prefixes.defaultNs = undefined;
                expect(rdf.prefixes.defaultNs).toBe(undefined);
                expect(rdf.prefixes.resolve(":test")).toBe(null);
                expect(rdf.prefixes.shrink("http://something.com/vocab/test")).toBe("http://something.com/vocab/test");
                rdf.prefixes.setDefault("http://something.com/vocab/");
                expect(rdf.prefixes.shrink("http://something.com/vocab/test")).toBe("http://something.com/vocab/test");
                expect(rdf.prefixes.resolve(":test")).toBe("http://something.com/vocab/test");
            });
        });
    });
});
