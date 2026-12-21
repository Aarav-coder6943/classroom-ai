/**
 * A small, dependency-free math expression engine for whiteboard graphing.
 *
 * Grammar (whitespace-insensitive):
 *   expr    := additive
 *   additive:= multiplicative (('+' | '-') multiplicative)*
 *   multip  := unary (('*' | '/' | implicit) unary)*
 *   unary   := ('-' | '+')* power
 *   power   := primary (('**' | '^') unary)?          // right associative
 *   primary := number | constant | ident | ident '(' expr (',' expr)* ')' | '(' expr ')'
 *
 * Implicit multiplication is supported ("2x", "3(x+1)"), as are both
 * Python-style "**" and calculator-style "^" powers.
 *
 * Supported: + - * / ^ **, parentheses, x, pi, e,
 * functions: sin cos tan asin acos atan sqrt abs exp ln log floor ceil round
 *
 * Anything outside this grammar throws a descriptive error — the teacher's
 * graph tool simply cannot draw expressions the engine cannot evaluate.
 */

export type CompiledExpression = (x: number) => number;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

type FunctionName =
  | "sin" | "cos" | "tan" | "asin" | "acos" | "atan"
  | "sqrt" | "abs" | "exp" | "ln" | "log" | "floor" | "ceil" | "round";

const FUNCTIONS: Record<FunctionName, (n: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log, // natural log by convention here; "log10" handled below
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

type Token =
  | { kind: "number"; value: number }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

export class ExpressionError extends Error {}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const match = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i));
      if (!match) throw new ExpressionError(`invalid number at position ${i}`);
      tokens.push({ kind: "number", value: Number(match[0]) });
      i += match[0].length;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const match = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(src.slice(i))!;
      tokens.push({ kind: "ident", value: match[0].toLowerCase() });
      i += match[0].length;
      continue;
    }
    if (ch === "*" && src[i + 1] === "*") {
      tokens.push({ kind: "op", value: "**" });
      i += 2;
      continue;
    }
    if ("+-/^".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "*") {
      tokens.push({ kind: "op", value: "*" });
      i += 1;
      continue;
    }
    if (ch === "/") {
      tokens.push({ kind: "op", value: "/" });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i += 1;
      continue;
    }
    throw new ExpressionError(`unexpected character '${ch}' at position ${i}`);
  }
  return tokens;
}

class Parser {
  private pos = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly source: string,
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private expect(kind: Token["kind"]): Token {
    const tok = this.next();
    if (!tok || tok.kind !== kind) {
      throw new ExpressionError(`unexpected token in '${this.source}'`);
    }
    return tok;
  }

  parse(): CompiledExpression {
    const fn = this.parseAdditive();
    if (this.pos !== this.tokens.length) {
      throw new ExpressionError(`trailing input in '${this.source}'`);
    }
    return fn;
  }

  private parseAdditive(): CompiledExpression {
    let left = this.parseMultiplicative();
    for (;;) {
      const tok = this.peek();
      if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
        this.next();
        const right = this.parseMultiplicative();
        const op = tok.value;
        const l = left;
        left = (x) => (op === "+" ? l(x) + right(x) : l(x) - right(x));
      } else break;
    }
    return left;
  }

  private startsPrimary(tok: Token | undefined): boolean {
    return (
      tok?.kind === "number" || tok?.kind === "ident" || tok?.kind === "lparen"
    );
  }

  private parseMultiplicative(): CompiledExpression {
    let left = this.parseUnary();
    for (;;) {
      const tok = this.peek();
      if (tok?.kind === "op" && (tok.value === "*" || tok.value === "/")) {
        this.next();
        const right = this.parseUnary();
        const divide = tok.value === "/";
        const l = left;
        left = (x) => (divide ? l(x) / right(x) : l(x) * right(x));
      } else if (this.startsPrimary(tok)) {
        // implicit multiplication: 2x, 3(x+1), 2sin(x)
        const right = this.parseUnary();
        const l = left;
        left = (x) => l(x) * right(x);
      } else break;
    }
    return left;
  }

  private parseUnary(): CompiledExpression {
    const tok = this.peek();
    if (tok?.kind === "op" && (tok.value === "-" || tok.value === "+")) {
      this.next();
      const operand = this.parseUnary();
      return tok.value === "-" ? (x) => -operand(x) : operand;
    }
    return this.parsePower();
  }

  private parsePower(): CompiledExpression {
    const base = this.parsePrimary();
    const tok = this.peek();
    if (tok?.kind === "op" && (tok.value === "**" || tok.value === "^")) {
      this.next();
      const exponent = this.parseUnary(); // right associative
      return (x) => Math.pow(base(x), exponent(x));
    }
    return base;
  }

  private parsePrimary(): CompiledExpression {
    const tok = this.next();
    if (!tok) throw new ExpressionError(`unexpected end of '${this.source}'`);

    if (tok.kind === "number") {
      const value = tok.value;
      return () => value;
    }

    if (tok.kind === "lparen") {
      const inner = this.parseAdditive();
      this.expect("rparen");
      return inner;
    }

    if (tok.kind === "ident") {
      const name = tok.value;
      if (name === "log10") {
        this.expect("lparen");
        const arg = this.parseAdditive();
        this.expect("rparen");
        return (x) => Math.log10(arg(x));
      }
      if (name in CONSTANTS) {
        const value = CONSTANTS[name];
        return () => value;
      }
      if (name in FUNCTIONS) {
        this.expect("lparen");
        const arg = this.parseAdditive();
        this.expect("rparen");
        const impl = FUNCTIONS[name as FunctionName];
        return (x) => impl(arg(x));
      }
      if (name === "x") {
        return (x) => x;
      }
      throw new ExpressionError(
        `unknown symbol '${tok.value}' — supported: x, pi, e, ` +
          Object.keys(FUNCTIONS).join(", "),
      );
    }

    throw new ExpressionError(`unexpected token in '${this.source}'`);
  }
}

/** Compile a whiteboard graph expression. Throws `ExpressionError`. */
export function compileExpression(source: string): CompiledExpression {
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new ExpressionError("empty expression");
  return new Parser(tokens, source).parse();
}

export type SamplePoint = { x: number; y: number | null };

/** Sample a compiled expression; `y: null` marks discontinuities (asymptotes,
 * undefined regions) so the renderer can break the path. */
export function sampleFunction(
  expr: CompiledExpression | string,
  xMin: number,
  xMax: number,
  samples = 240,
): SamplePoint[] {
  const fn = typeof expr === "string" ? compileExpression(expr) : expr;
  if (!(xMax > xMin)) throw new ExpressionError("x_max must be greater than x_min");
  const points: SamplePoint[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = xMin + ((xMax - xMin) * i) / samples;
    let y: number | null;
    try {
      const raw = fn(x);
      y = Number.isFinite(raw) ? raw : null;
    } catch {
      y = null;
    }
    points.push({ x, y });
  }
  return points;
}

/** Sensible y bounds for the sampled data with 10% padding. */
export function autoYRange(
  points: SamplePoint[],
  fallback: [number, number] = [-10, 10],
): [number, number] {
  const ys = points.flatMap((p) => (p.y === null ? [] : [p.y]));
  if (ys.length === 0) return fallback;
  let min = Math.min(...ys);
  let max = Math.max(...ys);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const pad = (max - min) * 0.1;
  return [min - pad, max + pad];
}
