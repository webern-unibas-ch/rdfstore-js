const propertyPaths = require("../../src/query_engine/property_paths");

const {
    engineWith,
    patternInput,
    queryResults,
    queryRows,
    solutionRows,
    tripleRows,
} = require("../helpers/engine_helper");
const { blankOids, resolveUri } = require("../helpers/lexicon_helper");
const { moduleNames } = require("../helpers/module_helper");
const { rejection, settle } = require("../helpers/promises_helper");
const { blank, iri, literal, NS, variable } = require("../helpers/term_helper");

const { PropertyPaths } = propertyPaths;

// paths as AbstractQueryTree.normalizePath gives them; link("p") is the predicate :p
const alt = (...paths) => ({ type: "alt", paths: paths });
const inverse = (path) => ({ type: "inverse", path: path });
const link = (name) => ({ type: "link", iri: iri(NS.ex + name) });
const oneOrMore = (path) => ({ type: "oneOrMore", path: path });
const seq = (...paths) => ({ type: "seq", paths: paths });
const zeroOrMore = (path) => ({ type: "zeroOrMore", path: path });
const zeroOrOne = (path) => ({ type: "zeroOrOne", path: path });

// a path of :p from :x1 to :x4
const CHAIN = ":x1 :p :x2 . :x2 :p :x3 . :x3 :p :x4";

// the callback method as a promise: evaluates the pattern { subject, path, object[, graph] } over the dataset of the
// query (its FROM clauses, else the default graph)
const executePromise = async (engine, pattern, { candidates = {}, query = "SELECT * {}" } = {}) => {
    const { dataset, env } = await patternInput(engine, query);
    return new Promise((resolve, reject) => {
        PropertyPaths.execute(engine, dataset, { kind: "PATH", ...pattern }, env, candidates, settle(resolve, reject));
    });
};

describe("PropertyPaths", () => {
    it("... should provide its functions", () => {
        const names = moduleNames(propertyPaths);
        const pathNames = moduleNames(PropertyPaths);

        expect(names).toEqual({ exported: ["PropertyPaths"] });
        expect(pathNames).toEqual({ exported: ["execute"] });
    });

    describe("#execute()", () => {
        // the ends of a path :p; rows: the expected solutions, sorted
        describe("... should bind the variables at the ends", () => {
            [
                {
                    name: "for two variables",
                    data: ":a :p :b . :b :p :c",
                    subject: variable("s"),
                    object: variable("o"),
                    rows: ["s=a o=b", "s=b o=c"],
                },
                {
                    name: "for an IRI at the start",
                    data: ":a :p :b . :b :p :c",
                    subject: iri(NS.ex + "a"),
                    object: variable("o"),
                    rows: ["s=- o=b"],
                },
                {
                    name: "for an IRI at the end",
                    data: ":a :p :b . :b :p :c",
                    subject: variable("s"),
                    object: iri(NS.ex + "c"),
                    rows: ["s=b o=-"],
                },
                {
                    name: "for a literal at the end",
                    data: ":a :p 1 . :b :p 2",
                    subject: variable("s"),
                    object: literal("1", NS.xsd + "integer"),
                    rows: ["s=a o=-"],
                },
                {
                    name: "for the same variable at both ends",
                    data: ":a :p :a , :b",
                    subject: variable("s"),
                    object: variable("s"),
                    rows: ["s=a o=-"],
                },
                {
                    name: "for two IRIs with a path between them",
                    data: ":a :p :b",
                    subject: iri(NS.ex + "a"),
                    object: iri(NS.ex + "b"),
                    rows: ["s=- o=-"],
                },
                {
                    name: "for two IRIs without one",
                    data: ":a :p :b",
                    subject: iri(NS.ex + "b"),
                    object: iri(NS.ex + "a"),
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(testCase.data);
                    const pattern = { subject: testCase.subject, path: link("p"), object: testCase.object };

                    const solutions = await executePromise(engine, pattern);
                    const rows = await solutionRows(engine, solutions, ["s", "o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        it("... should bind a blank node of the query like a variable", async () => {
            const engine = await engineWith(":a :p :b");

            const solutions = await executePromise(engine, {
                subject: blank("x"),
                path: link("p"),
                object: variable("o"),
            });
            const rows = await solutionRows(engine, solutions, ["blank:x", "o"]);

            expect(rows).toEqual(["blank:x=a o=b"]);
        });

        // EXISTS puts the blank node of a solution into the pattern
        it("... should match a blank node of the store by its OID", async () => {
            const engine = await engineWith("_:n :p :b . :a :p :c");
            const [key] = await blankOids(engine.lexicon);
            const pattern = { subject: blank("n", Number(key)), path: link("p"), object: variable("o") };

            const solutions = await executePromise(engine, pattern);
            const rows = await solutionRows(engine, solutions, ["o"]);

            expect(rows).toEqual(["o=b"]);
        });

        // term: the start of the path :p*
        describe("... should reach a term that is not in the store by a path of no steps", () => {
            [
                { name: "for an IRI", term: iri(NS.ex + "nowhere") },
                { name: "for a literal", term: literal("lit") },
                { name: "for a literal with a datatype", term: literal("1", NS.xsd + "integer") },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b");
                    const pattern = {
                        subject: testCase.term,
                        path: zeroOrMore(link("p")),
                        object: variable("o"),
                    };

                    const solutions = await executePromise(engine, pattern);

                    expect(solutions).toEqual([{ o: testCase.term }]);
                });
            });

            it("for a blank node, without its OID -1", async () => {
                const engine = await engineWith(":a :p :b");
                const pattern = { subject: blank("n", -1), path: zeroOrMore(link("p")), object: variable("o") };

                const solutions = await executePromise(engine, pattern);

                expect(solutions).toEqual([{ o: blank("n") }]);
            });
        });

        // from, to and free: the expected solutions, sorted, of the path from a node (start), to a node (end) and between
        // two variables
        describe("kinds of paths", () => {
            const data = ":a :p :b ; :q :c . :b :p :c . :c :q :d";

            const paths = [
                {
                    name: "for an inverse path",
                    path: inverse(link("p")),
                    start: iri(NS.ex + "b"),
                    from: ["o=a"],
                    end: iri(NS.ex + "b"),
                    to: ["s=c"],
                    free: ["s=b o=a", "s=c o=b"],
                },
                {
                    name: "for an alternative",
                    path: alt(link("p"), link("q")),
                    start: iri(NS.ex + "a"),
                    from: ["o=b", "o=c"],
                    end: iri(NS.ex + "c"),
                    to: ["s=a", "s=b"],
                    free: ["s=a o=b", "s=a o=c", "s=b o=c", "s=c o=d"],
                },
                {
                    name: "for a sequence",
                    path: seq(link("p"), link("p"), link("q")),
                    start: iri(NS.ex + "a"),
                    from: ["o=d"],
                    end: iri(NS.ex + "d"),
                    to: ["s=a"],
                    free: ["s=a o=d"],
                },
                {
                    name: "for +",
                    path: oneOrMore(link("p")),
                    start: iri(NS.ex + "a"),
                    from: ["o=b", "o=c"],
                    end: iri(NS.ex + "c"),
                    to: ["s=a", "s=b"],
                    free: ["s=a o=b", "s=a o=c", "s=b o=c"],
                },
                {
                    name: "for *",
                    path: zeroOrMore(link("p")),
                    start: iri(NS.ex + "a"),
                    from: ["o=a", "o=b", "o=c"],
                    end: iri(NS.ex + "c"),
                    to: ["s=a", "s=b", "s=c"],
                    free: ["s=a o=a", "s=a o=b", "s=a o=c", "s=b o=b", "s=b o=c", "s=c o=c", "s=d o=d"],
                },
                {
                    name: "for ?",
                    path: zeroOrOne(link("p")),
                    start: iri(NS.ex + "a"),
                    from: ["o=a", "o=b"],
                    end: iri(NS.ex + "c"),
                    to: ["s=b", "s=c"],
                    free: ["s=a o=a", "s=a o=b", "s=b o=b", "s=b o=c", "s=c o=c", "s=d o=d"],
                },
                {
                    name: "for an inverse of a +",
                    path: inverse(oneOrMore(link("p"))),
                    start: iri(NS.ex + "c"),
                    from: ["o=a", "o=b"],
                    end: iri(NS.ex + "a"),
                    to: ["s=b", "s=c"],
                    free: ["s=b o=a", "s=c o=a", "s=c o=b"],
                },
                {
                    name: "for a sequence with a *",
                    path: seq(link("p"), zeroOrMore(link("q"))),
                    start: iri(NS.ex + "b"),
                    from: ["o=c", "o=d"],
                    end: iri(NS.ex + "d"),
                    to: ["s=b"],
                    free: ["s=a o=b", "s=b o=c", "s=b o=d"],
                },
                {
                    name: "for a sequence with a +",
                    path: seq(oneOrMore(link("p")), link("q")),
                    start: iri(NS.ex + "a"),
                    from: ["o=d"],
                    end: iri(NS.ex + "d"),
                    to: ["s=a", "s=b"],
                    free: ["s=a o=d", "s=b o=d"],
                },
                {
                    name: "for a + of a sequence with a ?",
                    path: oneOrMore(seq(zeroOrOne(link("p")), link("q"))),
                    start: iri(NS.ex + "a"),
                    from: ["o=c", "o=d"],
                    end: iri(NS.ex + "d"),
                    to: ["s=a", "s=b", "s=c"],
                    free: ["s=a o=c", "s=a o=d", "s=b o=d", "s=c o=d"],
                },
                {
                    // both parts give each node with itself; the second reuses the nodes of the graph
                    name: "for an alternative of two ?",
                    path: alt(zeroOrOne(link("p")), zeroOrOne(link("q"))),
                    start: iri(NS.ex + "a"),
                    from: ["o=a", "o=a", "o=b", "o=c"],
                    end: iri(NS.ex + "d"),
                    to: ["s=c", "s=d", "s=d"],
                    free: [
                        "s=a o=a",
                        "s=a o=a",
                        "s=a o=b",
                        "s=a o=c",
                        "s=b o=b",
                        "s=b o=b",
                        "s=b o=c",
                        "s=c o=c",
                        "s=c o=c",
                        "s=c o=d",
                        "s=d o=d",
                        "s=d o=d",
                    ],
                },
            ];

            describe("... should evaluate a path from a node", () => {
                paths.forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);
                        const pattern = { subject: testCase.start, path: testCase.path, object: variable("o") };

                        const solutions = await executePromise(engine, pattern);
                        const rows = await solutionRows(engine, solutions, ["o"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.from);
                    });
                });
            });

            describe("... should evaluate a path to a node", () => {
                paths.forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);
                        const pattern = { subject: variable("s"), path: testCase.path, object: testCase.end };

                        const solutions = await executePromise(engine, pattern);
                        const rows = await solutionRows(engine, solutions, ["s"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.to);
                    });
                });
            });

            describe("... should evaluate a path between two variables", () => {
                paths.forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(data);
                        const pattern = { subject: variable("s"), path: testCase.path, object: variable("o") };

                        const solutions = await executePromise(engine, pattern);
                        const rows = await solutionRows(engine, solutions, ["s", "o"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.free);
                    });
                });
            });
        });

        // only :b leads to :c by :q, so the + has to end at :b, not at :c
        it("... should evaluate a + before the last step of a sequence to a node", async () => {
            const engine = await engineWith(":a :p :b . :b :q :c");

            const solutions = await executePromise(engine, {
                subject: variable("s"),
                path: seq(oneOrMore(link("p")), link("q")),
                object: iri(NS.ex + "c"),
            });
            const rows = await solutionRows(engine, solutions, ["s"]);

            expect(rows).toEqual(["s=a"]);
        });

        // a path that gives a pair twice, or comes back to a node; rows: the expected solutions from :a, sorted
        describe("... should keep the duplicates of | and /, but none of +, * and ?", () => {
            [
                {
                    name: "for an alternative",
                    path: alt(link("p"), link("p")),
                    rows: ["o=a", "o=a", "o=b", "o=b"],
                },
                {
                    name: "for a sequence",
                    path: seq(alt(link("p"), link("p")), link("q")),
                    rows: ["o=c", "o=c"],
                },
                { name: "for +", path: oneOrMore(alt(link("p"), link("p"))), rows: ["o=a", "o=b"] },
                { name: "for *", path: zeroOrMore(alt(link("p"), link("p"))), rows: ["o=a", "o=b"] },
                { name: "for ?", path: zeroOrOne(alt(link("p"), link("p"))), rows: ["o=a", "o=b"] },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :a , :b . :b :q :c");

                    const solutions = await executePromise(engine, {
                        subject: iri(NS.ex + "a"),
                        path: testCase.path,
                        object: variable("o"),
                    });
                    const rows = await solutionRows(engine, solutions, ["o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        // | and / pass the ends of the path on to their parts; + evaluates its path for every node of the graph and the
        // constant ends
        describe("a path of no steps inside another path", () => {
            const paths = [
                { name: "for an alternative", path: alt(zeroOrOne(link("p")), link("q")) },
                { name: "for a sequence", path: seq(zeroOrOne(link("p")), zeroOrMore(link("q"))) },
                { name: "for +", path: oneOrMore(zeroOrOne(link("p"))) },
            ];

            describe("... should lead from a term that is not in the store to itself", () => {
                paths.forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b");
                        const pattern = { subject: iri(NS.ex + "nowhere"), path: testCase.path, object: variable("o") };

                        const solutions = await executePromise(engine, pattern);

                        expect(solutions).toEqual([{ o: iri(NS.ex + "nowhere") }]);
                    });
                });
            });

            describe("... should lead to a term that is not in the store from itself", () => {
                paths.forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b");
                        const pattern = { subject: variable("s"), path: testCase.path, object: iri(NS.ex + "nowhere") };

                        const solutions = await executePromise(engine, pattern);

                        expect(solutions).toEqual([{ s: iri(NS.ex + "nowhere") }]);
                    });
                });
            });
        });

        it("... should not connect two different terms that are not in the store", async () => {
            const engine = await engineWith(":a :p :b");
            const pattern = {
                subject: iri(NS.ex + "nowhere"),
                path: zeroOrMore(link("p")),
                object: iri(NS.ex + "elsewhere"),
            };

            const solutions = await executePromise(engine, pattern);

            expect(solutions).toEqual([]);
        });

        // end, node: the candidate, a node a join will keep at the starts or ends; rows: the expected solutions, sorted
        describe("... should start or end a closure only at the candidates", () => {
            [
                {
                    name: "for + from the candidates",
                    path: oneOrMore(link("p")),
                    end: "starts",
                    node: "a",
                    rows: ["s=a o=b", "s=a o=c"],
                },
                {
                    name: "for + to the candidates",
                    path: oneOrMore(link("p")),
                    end: "ends",
                    node: "c",
                    rows: ["s=a o=c", "s=b o=c"],
                },
                {
                    name: "for * from the candidates",
                    path: zeroOrMore(link("p")),
                    end: "starts",
                    node: "b",
                    rows: ["s=b o=b", "s=b o=c"],
                },
                {
                    name: "for * to the candidates",
                    path: zeroOrMore(link("p")),
                    end: "ends",
                    node: "b",
                    rows: ["s=a o=b", "s=b o=b"],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b . :b :p :c");
                    const oid = await resolveUri(engine.lexicon, NS.ex + testCase.node);
                    const pattern = { subject: variable("s"), path: testCase.path, object: variable("o") };

                    const solutions = await executePromise(engine, pattern, {
                        candidates: { [testCase.end]: [oid] },
                    });
                    const rows = await solutionRows(engine, solutions, ["s", "o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        // from: the FROM clauses; graph: the GRAPH of the path, if any; rows: the expected solutions, sorted
        describe("... should evaluate the path within the graphs of the dataset", () => {
            const G1 = "FROM NAMED <http://example/g1> ";
            const G2 = "FROM NAMED <http://example/g2> ";

            [
                {
                    name: "for several default graphs, each shared triple once",
                    from: "FROM <http://example/g1> FROM <http://example/g2>",
                    path: link("p"),
                    rows: ["g=- s=a o=b", "g=- s=b o=c"],
                },
                {
                    name: "for several default graphs and +, as one graph",
                    from: "FROM <http://example/g1> FROM <http://example/g3>",
                    path: oneOrMore(link("p")),
                    rows: ["g=- s=a o=b", "g=- s=a o=d", "g=- s=b o=d"],
                },
                {
                    name: "for GRAPH ?g and +, each graph on its own",
                    from: G1 + G2,
                    graph: variable("g"),
                    path: oneOrMore(link("p")),
                    rows: ["g=g1 s=a o=b", "g=g2 s=a o=b", "g=g2 s=a o=c", "g=g2 s=b o=c"],
                },
                {
                    name: "for GRAPH ?g and ?, the nodes of each graph",
                    from: G1 + G2,
                    graph: variable("g"),
                    path: zeroOrOne(link("q")),
                    rows: ["g=g1 s=a o=a", "g=g1 s=b o=b", "g=g2 s=a o=a", "g=g2 s=b o=b", "g=g2 s=c o=c"],
                },
                {
                    name: "for GRAPH ?g and a graph named twice",
                    from: G1 + G1,
                    graph: variable("g"),
                    path: link("p"),
                    rows: ["g=g1 s=a o=b"],
                },
                {
                    name: "for GRAPH ?g without named graphs",
                    from: "FROM <http://example/g1>",
                    graph: variable("g"),
                    path: link("p"),
                    rows: [],
                },
                {
                    name: "for GRAPH with an IRI",
                    from: G1 + G2,
                    graph: iri(NS.ex + "g1"),
                    path: link("p"),
                    rows: ["g=- s=a o=b"],
                },
                {
                    name: "for GRAPH with the IRI of a graph outside the dataset",
                    from: G1,
                    graph: iri(NS.ex + "g2"),
                    path: link("p"),
                    rows: [],
                },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(`
                        GRAPH :g1 { :a :p :b }
                        GRAPH :g2 { :a :p :b . :b :p :c }
                        GRAPH :g3 { :b :p :d }
                    `);
                    const pattern = {
                        subject: variable("s"),
                        path: testCase.path,
                        object: variable("o"),
                        graph: testCase.graph,
                    };

                    const solutions = await executePromise(engine, pattern, {
                        query: "SELECT * " + testCase.from + " {}",
                    });
                    const rows = await solutionRows(engine, solutions, ["g", "s", "o"]);
                    const sorted = [...rows].sort();

                    expect(sorted).toEqual(testCase.rows);
                });
            });
        });

        describe("... should pass on the error of an unknown kind of path", () => {
            [
                { name: "for the whole path", path: { type: "unknown" } },
                { name: "for a path inside an inverse", path: inverse({ type: "unknown" }) },
                { name: "for the first part of an alternative", path: alt({ type: "unknown" }, link("p")) },
                { name: "for the last part of an alternative", path: alt(link("p"), { type: "unknown" }) },
                { name: "for the first part of a sequence", path: seq({ type: "unknown" }, link("p")) },
                { name: "for the last part of a sequence", path: seq(link("p"), { type: "unknown" }) },
                { name: "for a path inside a +", path: oneOrMore({ type: "unknown" }) },
                { name: "for a path inside a *", path: zeroOrMore({ type: "unknown" }) },
                { name: "for a path inside a ?", path: zeroOrOne({ type: "unknown" }) },
            ].forEach((testCase) => {
                it(testCase.name, async () => {
                    const engine = await engineWith(":a :p :b");

                    const err = await rejection(
                        executePromise(engine, { subject: variable("s"), path: testCase.path, object: variable("o") }),
                    );

                    expect(err && err.message).toBe("Unknown property path: unknown");
                });
            });
        });

        // only paths with *, +, ? or | get here: the AbstractQueryTree turns the others into triple patterns
        describe("via a query", () => {
            // rows: the expected results, sorted
            describe("... should follow a path of one or more steps (+)", () => {
                [
                    {
                        name: "for two variables",
                        data: CHAIN,
                        query: "SELECT ?a ?b { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x2", "a=x1 b=x3", "a=x1 b=x4", "a=x2 b=x3", "a=x2 b=x4", "a=x3 b=x4"],
                    },
                    {
                        name: "for an IRI at the start",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p+ ?b }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for an IRI at the end",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p+ :x4 }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3"],
                    },
                    {
                        name: "for a sequence",
                        data: CHAIN + " . :x4 :p :x5",
                        query: "SELECT ?b { :x1 (:p/:p)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x3", "b=x5"],
                    },
                    {
                        name: "for an alternative with an inverse path",
                        data: CHAIN,
                        query: "SELECT ?b { :x3 (:p|^:p)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for a + inside brackets",
                        data: CHAIN,
                        query: "SELECT ?b { :x2 (:p+) ?b }",
                        variables: ["b"],
                        rows: ["b=x3", "b=x4"],
                    },
                    {
                        name: "for a * inside the +",
                        data: CHAIN,
                        query: "SELECT ?b { :x2 (:p*)+ ?b }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for a + before another step",
                        data: CHAIN + " . :x4 :q :end",
                        query: "SELECT ?b { :x2 (:p+)/:q ?b }",
                        variables: ["b"],
                        rows: ["b=end"],
                    },
                    {
                        name: "for an inverse path",
                        data: CHAIN,
                        query: "SELECT ?a { :x4 ^:p+ ?a }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3"],
                    },
                    {
                        name: "for a class and its superclasses",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other",
                        query: "SELECT ?c { ?c :subClassOf+ :Root }",
                        variables: ["c"],
                        rows: ["c=A", "c=B"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // the cycle :a, :b, :c with a shortcut from :a to :c; rows: the expected results, sorted
            describe("... should end on a cycle and give each pair once", () => {
                [
                    {
                        name: "for two variables",
                        query: "SELECT ?x ?y { ?x :next+ ?y }",
                        variables: ["x", "y"],
                        rows: [
                            "x=a y=a",
                            "x=a y=b",
                            "x=a y=c",
                            "x=b y=a",
                            "x=b y=b",
                            "x=b y=c",
                            "x=c y=a",
                            "x=c y=b",
                            "x=c y=c",
                        ],
                    },
                    {
                        name: "for an IRI at the start",
                        query: "SELECT ?y { :a :next+ ?y }",
                        variables: ["y"],
                        rows: ["y=a", "y=b", "y=c"],
                    },
                    {
                        name: "for the same variable at both ends",
                        query: "SELECT ?x { ?x :next+ ?x }",
                        variables: ["x"],
                        rows: ["x=a", "x=b", "x=c"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :next :b . :b :next :c . :c :next :a . :a :next :c");

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should include the node itself (* and ?)", () => {
                [
                    {
                        name: "for * from an IRI",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p* ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2", "b=x3", "b=x4"],
                    },
                    {
                        name: "for * to an IRI that nothing leads to",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p* :x1 }",
                        variables: ["a"],
                        rows: ["a=x1"],
                    },
                    {
                        name: "for ? from an IRI",
                        data: CHAIN,
                        query: "SELECT ?b { :x1 :p? ?b }",
                        variables: ["b"],
                        rows: ["b=x1", "b=x2"],
                    },
                    {
                        name: "for ? to an IRI",
                        data: CHAIN,
                        query: "SELECT ?a { ?a :p? :x3 }",
                        variables: ["a"],
                        rows: ["a=x2", "a=x3"],
                    },
                    {
                        name: "for * of an inverse path",
                        data: CHAIN,
                        query: "SELECT ?a { :x4 (^:p)* ?a }",
                        variables: ["a"],
                        rows: ["a=x1", "a=x2", "a=x3", "a=x4"],
                    },
                    {
                        name: "for * after another step, from an IRI",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other . :i a :B",
                        query: "SELECT ?c { :i a/:subClassOf* ?c }",
                        variables: ["c"],
                        rows: ["c=A", "c=B", "c=Root"],
                    },
                    {
                        name: "for * after another step, to an IRI",
                        data: ":A :subClassOf :Root . :B :subClassOf :A . :C :subClassOf :Other . :i a :B",
                        query: "SELECT ?i { ?i a/:subClassOf* :Root }",
                        variables: ["i"],
                        rows: ["i=i"],
                    },
                    {
                        name: "for * between two variables, every node of the graph",
                        data: ':x1 :p :x2 . :y :q "lit"',
                        query: "SELECT ?a ?b { ?a :p* ?b }",
                        variables: ["a", "b"],
                        rows: ["a=lit b=lit", "a=x1 b=x1", "a=x1 b=x2", "a=x2 b=x2", "a=y b=y"],
                    },
                    {
                        name: "for ? between two variables, every node of the graph",
                        data: ':x1 :p :x2 . :y :q "lit"',
                        query: "SELECT ?a ?b { ?a :p? ?b }",
                        variables: ["a", "b"],
                        rows: ["a=lit b=lit", "a=x1 b=x1", "a=x1 b=x2", "a=x2 b=x2", "a=y b=y"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(testCase.data);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // pattern: the path from or to the term, whose other end is ?x
            describe("... should reach a term that is not in the store by a path of no steps", () => {
                [
                    { name: "for * from an IRI", pattern: ":nowhere :p* ?x", term: iri(NS.ex + "nowhere") },
                    { name: "for * from a literal", pattern: '"lit" :p* ?x', term: literal("lit") },
                    {
                        name: "for a ? inside an alternative, from an IRI",
                        pattern: ":nowhere (:p?|:q) ?x",
                        term: iri(NS.ex + "nowhere"),
                    },
                    {
                        name: "for a ? inside an alternative, to an IRI",
                        pattern: "?x (:p?|:q) :nowhere",
                        term: iri(NS.ex + "nowhere"),
                    },
                    {
                        name: "for a sequence of ? and *",
                        pattern: ":nowhere :p?/:q* ?x",
                        term: iri(NS.ex + "nowhere"),
                    },
                    { name: "for a ? inside a +", pattern: ":nowhere (:p?)+ ?x", term: iri(NS.ex + "nowhere") },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(CHAIN);

                        const results = await queryResults(engine, "SELECT ?x { " + testCase.pattern + " }");

                        expect(results).toEqual([{ x: testCase.term }]);
                    });
                });
            });

            it("... should give no results for + from an IRI that is not in the store", async () => {
                const engine = await engineWith(CHAIN);

                const rows = await queryRows(engine, "SELECT ?b { :nowhere :p+ ?b }", ["b"]);

                expect(rows).toEqual([]);
            });

            // the path between two variables gives the nodes of the graph only, then joins with the BIND (W3C
            // property-path test values_and_path, with BIND for its VALUES)
            it("... should not reach a value bound before the path by a path of no steps", async () => {
                const engine = await engineWith(CHAIN);

                const results = await queryResults(engine, "SELECT * { BIND(1 AS ?v) ?v :p? ?v }");

                expect(results).toEqual([]);
            });

            // data: two ways from :a to :b; rows: the expected results, sorted
            describe("... should keep the duplicates of an alternative, but not of a closure", () => {
                [
                    { name: "for an alternative", query: "SELECT ?x { :a (:r|:s) ?x }", rows: ["x=b", "x=b"] },
                    {
                        name: "for a sequence after an alternative",
                        query: "SELECT ?x { :a (:r|:s)/:t ?x }",
                        rows: ["x=c", "x=c"],
                    },
                    { name: "for a + of an alternative", query: "SELECT ?x { :a (:r|:s)+ ?x }", rows: ["x=b"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :r :b . :a :s :b . :b :t :c");

                        const rows = await queryRows(engine, testCase.query, ["x"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should match a relation stored in one direction from both sides", () => {
                [
                    { name: "for a node at both ends", query: "SELECT ?x { :a (:p|^:p) ?x }", rows: ["x=b", "x=c"] },
                    { name: "for a node at one end", query: "SELECT ?x { :b (:p|^:p) ?x }", rows: ["x=a"] },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(":a :p :b . :c :p :a");

                        const rows = await queryRows(engine, testCase.query, ["x"]);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            describe("... should find a path between two IRIs", () => {
                [
                    { name: "for +", query: "ASK { :x1 :p+ :x4 }" },
                    { name: "for * from a node to itself", query: "ASK { :x2 :p* :x2 }" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(CHAIN);

                        const result = await queryResults(engine, testCase.query);

                        expect(result).toBe(true);
                    });
                });
            });

            describe("... should find no path between two IRIs", () => {
                [
                    { name: "for + against the direction", query: "ASK { :x4 :p+ :x1 }" },
                    { name: "for + from a node to itself", query: "ASK { :x1 :p+ :x1 }" },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(CHAIN);

                        const result = await queryResults(engine, testCase.query);

                        expect(result).toBe(false);
                    });
                });
            });

            // rows: the expected results, sorted
            describe("... should combine a path with the rest of the query", () => {
                const works = CHAIN + ' . :x1 a :Work . :x3 a :Work . :x4 :label "end"';

                [
                    {
                        name: "for a FILTER",
                        query: "SELECT ?b { :x1 :p+ ?b FILTER(?b != :x3) }",
                        variables: ["b"],
                        rows: ["b=x2", "b=x4"],
                    },
                    {
                        name: "for an OPTIONAL",
                        query: "SELECT ?w ?b { ?w a :Work OPTIONAL { ?w :p/:p+ ?b } }",
                        variables: ["w", "b"],
                        rows: ["w=x1 b=x3", "w=x1 b=x4", "w=x3 b=-"],
                    },
                    {
                        name: "for EXISTS",
                        query: "SELECT ?w { ?w a :Work FILTER EXISTS { ?w :p+ :x3 } }",
                        variables: ["w"],
                        rows: ["w=x1"],
                    },
                    {
                        name: "for NOT EXISTS",
                        query: "SELECT ?w { ?w a :Work FILTER NOT EXISTS { ?w :p+ :x3 } }",
                        variables: ["w"],
                        rows: ["w=x3"],
                    },
                    {
                        name: "for a UNION",
                        query: "SELECT ?w { ?w a :Work { ?w :p* :x1 } UNION { ?w :p :x4 } }",
                        variables: ["w"],
                        rows: ["w=x1", "w=x3"],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(works);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            it("... should give the solutions for a CONSTRUCT", async () => {
                const engine = await engineWith(":a :p :b . :b :p :c");

                const graph = await queryResults(engine, "CONSTRUCT { ?a :r ?b } WHERE { ?a :p+ ?b }");
                const triples = tripleRows(graph).sort();

                expect(triples).toEqual(["<a> <r> <b>", "<a> <r> <c>", "<b> <r> <c>"]);
            });

            it("... should give the solutions for an INSERT", async () => {
                const engine = await engineWith(CHAIN);

                await queryResults(engine, "INSERT { ?a :r ?b } WHERE { ?a :p+ ?b }");
                const rows = await queryRows(engine, "SELECT ?a ?b { ?a :r ?b }", ["a", "b"]);
                const sorted = [...rows].sort();

                expect(sorted).toEqual(["a=x1 b=x2", "a=x1 b=x3", "a=x1 b=x4", "a=x2 b=x3", "a=x2 b=x4", "a=x3 b=x4"]);
            });

            // the path :x1 :p :x2 :p :x3 over two named graphs; rows: the expected results, sorted
            describe("... should follow a path within the graphs of the query", () => {
                const graphs = "GRAPH :g1 { :x1 :p :x2 } GRAPH :g2 { :x2 :p :x3 }";

                [
                    {
                        name: "for the default graph, not in the named graphs",
                        query: "SELECT ?a ?b { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: [],
                    },
                    {
                        name: "for several default graphs, as one",
                        query: "SELECT ?a ?b FROM :g1 FROM :g2 { ?a :p+ ?b }",
                        variables: ["a", "b"],
                        rows: ["a=x1 b=x2", "a=x1 b=x3", "a=x2 b=x3"],
                    },
                    {
                        name: "for GRAPH ?g, each graph on its own",
                        query: "SELECT ?g ?a ?b FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { ?a :p+ ?b } }",
                        variables: ["g", "a", "b"],
                        rows: ["g=g1 a=x1 b=x2", "g=g2 a=x2 b=x3"],
                    },
                    {
                        name: "for GRAPH ?g and * from an IRI, also in a graph without it",
                        query: "SELECT ?g ?b FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { :x1 :p* ?b } }",
                        variables: ["g", "b"],
                        rows: ["g=g1 b=x1", "g=g1 b=x2", "g=g2 b=x1"],
                    },
                    {
                        name: "for GRAPH ?g and * from an IRI to itself",
                        query: "SELECT ?g FROM NAMED :g1 FROM NAMED :g2 { GRAPH ?g { :x1 :p* :x1 } }",
                        variables: ["g"],
                        rows: ["g=g1", "g=g2"],
                    },
                    {
                        name: "for GRAPH with an IRI",
                        query: "SELECT ?a { GRAPH :g2 { ?a :p* :x3 } }",
                        variables: ["a"],
                        rows: ["a=x2", "a=x3"],
                    },
                    {
                        name: "for GRAPH with the IRI of a graph that doesn't exist",
                        query: "SELECT ?b { GRAPH :g3 { :x1 :p* ?b } }",
                        variables: ["b"],
                        rows: [],
                    },
                    {
                        name: "for GRAPH ?g without a dataset, each graph of the store on its own",
                        query: "SELECT ?g ?a ?b { GRAPH ?g { ?a :p+ ?b } }",
                        variables: ["g", "a", "b"],
                        rows: ["g=g1 a=x1 b=x2", "g=g2 a=x2 b=x3"],
                    },
                    {
                        name: "for GRAPH with an IRI and FROM only, which gives no named graphs",
                        query: "SELECT ?a FROM :g1 { GRAPH :g2 { ?a :p* :x3 } }",
                        variables: ["a"],
                        rows: [],
                    },
                    {
                        name: "for GRAPH with the IRI of the store's default graph, which is no named graph",
                        query: "SELECT ?b { GRAPH <https://github.com/antoniogarrote/rdfstore-js#default_graph> { :x1 :p* ?b } }",
                        variables: ["b"],
                        rows: [],
                    },
                ].forEach((testCase) => {
                    it(testCase.name, async () => {
                        const engine = await engineWith(graphs);

                        const rows = await queryRows(engine, testCase.query, testCase.variables);
                        const sorted = [...rows].sort();

                        expect(sorted).toEqual(testCase.rows);
                    });
                });
            });

            // Several queries in one spec, as the chain takes most of its time. The joined paths start only at the values
            // the triple pattern binds; from every node they would take quadratic time in the length of the chain.
            it("... should follow a chain of 20000 steps without a stack overflow, also joined", async () => {
                const steps = Array.from({ length: 20000 }, (_, n) => ":n" + n + " :p :n" + (n + 1));
                const engine = await engineWith(":start :q :n0 . :i a :n0 . " + steps.join(" . "), { treeOrder: 15 });

                const backwards = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { ?a :p+ :n20000 }", ["n"]);
                expect(backwards).toEqual(["n=20000^^integer"]);

                const joined = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { :start :q ?s . ?s :p+ ?o }", ["n"]);
                expect(joined).toEqual(["n=20000^^integer"]);

                const fromInverse = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { ?o ^:p+ ?s . ?s ^:q :start }", [
                    "n",
                ]);
                expect(fromInverse).toEqual(["n=20000^^integer"]);

                const sequence = await queryRows(engine, "SELECT (COUNT(*) AS ?n) { :i a/:p* ?o }", ["n"]);
                expect(sequence).toEqual(["n=20001^^integer"]);
            }, 60000);
        });
    });
});
