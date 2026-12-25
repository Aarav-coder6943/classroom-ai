import { describe, expect, it } from "vitest";
import {
  EXIT_DURATION_MS,
  ExpressionError,
  REVEAL_MAX_MS,
  REVEAL_MIN_MS,
  autoYRange,
  compileExpression,
  parseWhiteboardCommand,
  revealDurationMs,
  sampleFunction,
  shapeTiming,
  shouldAnimate,
  type ContentCommand,
} from "./index";

describe("expression compiler", () => {
  it("evaluates python-style polynomials", () => {
    const f = compileExpression("x**2 - 4*x + 3");
    expect(f(0)).toBe(3);
    expect(f(2)).toBe(-1);
    expect(f(4)).toBe(3);
  });

  it("evaluates caret powers", () => {
    expect(compileExpression("2^3")(0)).toBe(8);
  });

  it("supports implicit multiplication", () => {
    expect(compileExpression("2x + 1")(3)).toBe(7);
    expect(compileExpression("3(x + 1)")(1)).toBe(6); // 3 * (1 + 1)
    expect(compileExpression("3(x + 1)")(2)).toBe(9); // 3 * (2 + 1)
  });

  it("supports constants and trigonometry", () => {
    expect(compileExpression("sin(pi / 2)")(0)).toBeCloseTo(1);
    expect(compileExpression("cos(0)")(0)).toBe(1);
    expect(compileExpression("pi")(0)).toBeCloseTo(Math.PI);
  });

  it("supports unary minus and nested functions", () => {
    expect(compileExpression("-sqrt(abs(-9))")(0)).toBe(-3);
    expect(compileExpression("ln(e)")(0)).toBeCloseTo(1);
    expect(compileExpression("log10(1000)")(0)).toBeCloseTo(3);
  });

  it("rejects malformed expressions with a helpful error", () => {
    expect(() => compileExpression("x +")).toThrow(ExpressionError);
    expect(() => compileExpression("")).toThrow(ExpressionError);
    expect(() => compileExpression("banana(x)")).toThrow(/unknown symbol/);
    expect(() => compileExpression("x @ 2")).toThrow(/unexpected character/);
  });
});

describe("sampling", () => {
  it("samples a parabola including its roots", () => {
    const points = sampleFunction("x**2 - 4*x + 3", 0, 4, 8);
    expect(points).toHaveLength(9);
    const nearRoot = points.find((p) => p.y !== null && Math.abs(p.y) < 0.01);
    expect(nearRoot).toBeTruthy(); // root at x=1 or x=3
  });

  it("breaks the path at vertical asymptotes", () => {
    const points = sampleFunction("1 / (x - 1)", -4, 4, 400);
    expect(points.some((p) => p.y === null)).toBe(true); // x=1 undefined
    expect(points.some((p) => p.y !== null)).toBe(true);
  });

  it("auto y-range pads the sampled data", () => {
    const points = sampleFunction("x", -5, 5, 20);
    const [min, max] = autoYRange(points);
    expect(min).toBeLessThan(-5);
    expect(max).toBeGreaterThan(5);
  });

  it("rejects inverted x ranges", () => {
    expect(() => sampleFunction("x", 5, -5)).toThrow(ExpressionError);
  });
});

describe("command parsing", () => {
  it("parses every command kind the server can send", () => {
    expect(parseWhiteboardCommand({ kind: "write_equation", id: "a", latex: "E=mc^2" })?.kind)
      .toBe("write_equation");
    expect(
      parseWhiteboardCommand({ kind: "plot_graph", id: "b", expression: "x**2", x_min: -1, x_max: 1 }),
    ).toBeTruthy();
    expect(
      parseWhiteboardCommand({
        kind: "draw_diagram",
        id: "c",
        shapes: [{ type: "arrow", x: 0, y: 0, x2: 10, y2: 10 }],
      }),
    ).toBeTruthy();
    expect(parseWhiteboardCommand({ kind: "clear", id: "d" })?.kind).toBe("clear");
    expect(parseWhiteboardCommand({ kind: "highlight", id: "e", note: "look" })).toBeTruthy();
    expect(parseWhiteboardCommand({ kind: "erase", id: "f" })).toBeTruthy();
  });

  it("rejects invalid commands", () => {
    expect(parseWhiteboardCommand({ kind: "write_equation" })).toBeNull(); // no latex
    expect(parseWhiteboardCommand({ kind: "write_equation", latex: "" })).toBeNull();
    expect(parseWhiteboardCommand({ kind: "launch_missiles" })).toBeNull();
    expect(parseWhiteboardCommand(null)).toBeNull();
  });

  it("fills defaults identically to the Python models", () => {
    const cmd = parseWhiteboardCommand({ kind: "write_equation", latex: "x=1" });
    expect(cmd?.kind).toBe("write_equation");
    if (cmd?.kind === "write_equation") {
      expect(cmd.animate).toBe(true);
      expect(cmd.id).toBeTruthy(); // server normally provides; default exists
    }
    const graph = parseWhiteboardCommand({
      kind: "plot_graph", expression: "x", x_min: 0, x_max: 1,
    });
    expect(graph?.kind).toBe("plot_graph");
    if (graph?.kind === "plot_graph") {
      expect(graph.y_min).toBeNull();
      expect(graph.animate).toBe(true);
    }
    const diagram = parseWhiteboardCommand({
      kind: "draw_diagram",
      shapes: [{ type: "line", x: 0, y: 0, x2: 5, y2: 5 }],
    });
    expect(diagram?.kind).toBe("draw_diagram");
    if (diagram?.kind === "draw_diagram") {
      expect(diagram.animate).toBe(true);
    }
  });

  it("keeps an explicit animate=false on every content command", () => {
    const equation = parseWhiteboardCommand({
      kind: "write_equation", latex: "x=1", animate: false,
    });
    const graph = parseWhiteboardCommand({
      kind: "plot_graph", expression: "x", x_min: 0, x_max: 1, animate: false,
    });
    const diagram = parseWhiteboardCommand({
      kind: "draw_diagram",
      shapes: [{ type: "line", x: 0, y: 0, x2: 5, y2: 5 }],
      animate: false,
    });
    for (const cmd of [equation, graph, diagram]) {
      expect(cmd).toBeTruthy();
      expect(cmd && "animate" in cmd ? cmd.animate : null).toBe(false);
    }
  });
});

describe("command motion", () => {
  const equation = (latex: string, animate = true): ContentCommand => ({
    kind: "write_equation",
    id: "eq",
    latex,
    label: null,
    animate,
    position: { x: 0, y: 0 },
  });
  const graph = (animate = true): ContentCommand => ({
    kind: "plot_graph",
    id: "g",
    expression: "x**2",
    x_min: -2,
    x_max: 2,
    y_min: null,
    y_max: null,
    label: null,
    animate,
  });
  const diagram = (count: number, animate = true): ContentCommand => ({
    kind: "draw_diagram",
    id: "d",
    description: "shapes",
    shapes: Array.from({ length: count }, () => ({
      type: "line" as const,
      x: 0,
      y: 0,
      x2: 10,
      y2: 10,
    })),
    position: { x: 0, y: 0 },
    animate,
  });

  it("honours animate=false and the reduced-motion preference", () => {
    expect(shouldAnimate({ animate: true }, false)).toBe(true);
    expect(shouldAnimate({}, false)).toBe(true); // omitted defaults to animated
    expect(shouldAnimate({ animate: false }, false)).toBe(false);
    expect(shouldAnimate({ animate: true }, true)).toBe(false);
    expect(revealDurationMs(equation("x=1", false), false)).toBe(0);
    expect(revealDurationMs(equation("x=1"), true)).toBe(0);
    expect(revealDurationMs(graph(false), false)).toBe(0);
    expect(revealDurationMs(diagram(4, false), false)).toBe(0);
  });

  it("scales equation reveal with length inside readable bounds", () => {
    const short = revealDurationMs(equation("x=1"), false);
    const long = revealDurationMs(equation("x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}"), false);
    expect(short).toBeGreaterThanOrEqual(REVEAL_MIN_MS);
    expect(long).toBeGreaterThan(short);
    expect(revealDurationMs(equation("y".repeat(400)), false)).toBe(REVEAL_MAX_MS);
  });

  it("gives graphs a draw time and diagrams a staggered reveal", () => {
    expect(revealDurationMs(graph(), false)).toBeGreaterThanOrEqual(REVEAL_MIN_MS);
    const small = revealDurationMs(diagram(2), false);
    const large = revealDurationMs(diagram(12), false);
    expect(large).toBeGreaterThan(small);
    expect(revealDurationMs(diagram(80), false)).toBe(REVEAL_MAX_MS);

    const first = shapeTiming(0, 4, 800);
    const last = shapeTiming(3, 4, 800);
    expect(first.delayMs).toBe(0);
    expect(last.delayMs).toBeGreaterThan(first.delayMs);
    expect(last.delayMs + last.durationMs).toBeLessThanOrEqual(800 + 120);
    expect(shapeTiming(0, 4, 0)).toEqual({ delayMs: 0, durationMs: 0 });
    expect(shapeTiming(9, 4, 800)).toEqual(shapeTiming(3, 4, 800)); // clamped
  });

  it("reserves a positive exit window for erased items", () => {
    expect(EXIT_DURATION_MS).toBeGreaterThan(0);
    expect(EXIT_DURATION_MS).toBeLessThanOrEqual(400);
  });
});
