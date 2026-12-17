/**
 * Safe salary-formula evaluator. No JS eval — only numbers, + - * /,
 * parentheses, min/max, and named variables (CTC, GROSS, component codes/ids).
 */

export type FormulaFailure = { ok: false; code: string; message: string };
export type FormulaSuccess = { ok: true; value: number };
export type FormulaResult = FormulaSuccess | FormulaFailure;

const TOKEN =
  /\s*([0-9]*\.?[0-9]+(?:[eE][-+]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z0-9_-]+\}|[+\-*/(),])/y;

type Tok = { kind: "num" | "id" | "op"; value: string };

const tokenize = (source: string): FormulaFailure | Tok[] => {
  const tokens: Tok[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const match = TOKEN.exec(source);
    if (!match) {
      return {
        ok: false,
        code: "formula_syntax",
        message: `Unexpected character near "${source.slice(TOKEN.lastIndex, TOKEN.lastIndex + 8)}".`,
      };
    }
    const raw = match[1]!;
    if (/^[+\-*/(),]$/.test(raw)) tokens.push({ kind: "op", value: raw });
    else if (/^\{.+\}$/.test(raw) || /^[A-Za-z_]/.test(raw))
      tokens.push({ kind: "id", value: raw });
    else tokens.push({ kind: "num", value: raw });
  }
  return tokens;
};

const normalizeKey = (value: string) =>
  value
    .replace(/^\{|\}$/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

const BUILT_IN_NAMES = new Set(["min", "max", "ctc", "gross", "ref"]);

/** Pull component / brace refs out of a formula so the calc engine can order deps. */
export const formulaReferences = (formula: string): string[] => {
  const refs = new Set<string>();
  for (const match of formula.matchAll(/\{([A-Za-z0-9_-]+)\}/g)) {
    refs.add(match[1]!);
  }
  // Braced names are taken whole above, so their parts are not read again as names.
  const bare = formula.replace(/\{[A-Za-z0-9_-]+\}/g, " ");
  for (const match of bare.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const name = match[1]!;
    if (BUILT_IN_NAMES.has(name.toLowerCase())) continue;
    refs.add(name);
  }
  return [...refs];
};

/**
 * Check a formula before it is saved: syntax, and every name must be CTC, GROSS, REF
 * or one of `knownNames` (component codes or names). Returns a sample value.
 */
export const checkFormula = (formula: string, knownNames: string[]): FormulaResult => {
  const vars: Record<string, number> = { CTC: 1_200_000, GROSS: 1_200_000, REF: 1_000 };
  for (const name of knownNames) {
    vars[name] = 1_000;
    vars[normalizeKey(name)] = 1_000;
  }
  return evaluateFormula(formula, vars);
};

export const evaluateFormula = (formula: string, vars: Record<string, number>): FormulaResult => {
  const trimmed = formula.trim();
  if (!trimmed) {
    return { ok: false, code: "formula_empty", message: "Enter a formula." };
  }
  if (trimmed.length > 500) {
    return { ok: false, code: "formula_too_long", message: "Formula is too long." };
  }

  const tokens = tokenize(trimmed);
  if (!Array.isArray(tokens)) return tokens;
  if (tokens.length === 0) {
    return { ok: false, code: "formula_empty", message: "Enter a formula." };
  }

  const lookup = new Map<string, number>();
  for (const [key, value] of Object.entries(vars)) {
    if (!Number.isFinite(value)) continue;
    lookup.set(normalizeKey(key), value);
    lookup.set(key.toLowerCase(), value);
  }

  let i = 0;
  const peek = () => tokens[i] ?? null;
  const take = () => tokens[i++] ?? null;

  const fail = (message: string): FormulaFailure => ({
    ok: false,
    code: "formula_syntax",
    message,
  });

  const resolveId = (raw: string): FormulaResult => {
    const key = normalizeKey(raw);
    const upper = raw.replace(/^\{|\}$/g, "");
    if (lookup.has(key)) return { ok: true, value: lookup.get(key)! };
    if (lookup.has(upper.toLowerCase()))
      return { ok: true, value: lookup.get(upper.toLowerCase())! };
    return {
      ok: false,
      code: "formula_unknown_ref",
      message: `Unknown value "${upper}". Use CTC, GROSS, or a component code/name.`,
    };
  };

  const parseExpression = (): FormulaResult => {
    let left = parseTerm();
    if (!left.ok) return left;
    while (peek()?.kind === "op" && (peek()?.value === "+" || peek()?.value === "-")) {
      const op = take()!.value;
      const right = parseTerm();
      if (!right.ok) return right;
      left = { ok: true, value: op === "+" ? left.value + right.value : left.value - right.value };
    }
    return left;
  };

  const parseTerm = (): FormulaResult => {
    let left = parseUnary();
    if (!left.ok) return left;
    while (peek()?.kind === "op" && (peek()?.value === "*" || peek()?.value === "/")) {
      const op = take()!.value;
      const right = parseUnary();
      if (!right.ok) return right;
      if (op === "/" && right.value === 0) {
        return { ok: false, code: "formula_div_zero", message: "Division by zero in formula." };
      }
      left = { ok: true, value: op === "*" ? left.value * right.value : left.value / right.value };
    }
    return left;
  };

  const parseUnary = (): FormulaResult => {
    if (peek()?.kind === "op" && peek()?.value === "+") {
      take();
      return parseUnary();
    }
    if (peek()?.kind === "op" && peek()?.value === "-") {
      take();
      const inner = parseUnary();
      if (!inner.ok) return inner;
      return { ok: true, value: -inner.value };
    }
    return parsePrimary();
  };

  const parsePrimary = (): FormulaResult => {
    const tok = peek();
    if (!tok) return fail("Formula ended unexpectedly.");

    if (tok.kind === "num") {
      take();
      return { ok: true, value: Number(tok.value) };
    }

    if (tok.kind === "id" && (tok.value === "min" || tok.value === "max")) {
      const fn = take()!.value;
      if (take()?.value !== "(") return fail(`${fn}(…) needs an opening parenthesis.`);
      const first = parseExpression();
      if (!first.ok) return first;
      if (take()?.value !== ",") return fail(`${fn}(…) needs two arguments separated by a comma.`);
      const second = parseExpression();
      if (!second.ok) return second;
      if (take()?.value !== ")") return fail(`${fn}(…) needs a closing parenthesis.`);
      return {
        ok: true,
        value:
          fn === "min" ? Math.min(first.value, second.value) : Math.max(first.value, second.value),
      };
    }

    if (tok.kind === "id") {
      take();
      return resolveId(tok.value);
    }

    if (tok.kind === "op" && tok.value === "(") {
      take();
      const inner = parseExpression();
      if (!inner.ok) return inner;
      if (take()?.value !== ")") return fail("Missing closing parenthesis.");
      return inner;
    }

    return fail(`Unexpected token "${tok.value}".`);
  };

  const result = parseExpression();
  if (!result.ok) return result;
  if (i < tokens.length) return fail(`Unexpected token "${tokens[i]!.value}".`);
  if (!Number.isFinite(result.value)) {
    return { ok: false, code: "formula_invalid", message: "Formula did not produce a number." };
  }
  return result;
};

/** Build the variable map used by structure / payroll formula evaluation. */
export const formulaVarsFromAmounts = (
  annualCtc: number,
  lines: Array<{
    componentId: string;
    componentName: string;
    componentType: string;
    code?: string | null;
    annualAmount: number;
  }>,
  amounts: Map<string, number>,
): Record<string, number> => {
  const vars: Record<string, number> = { CTC: annualCtc, ctc: annualCtc };
  let employer = 0;
  let earnings = 0;
  for (const line of lines) {
    const amount = amounts.get(line.componentId) ?? line.annualAmount;
    vars[line.componentId] = amount;
    vars[normalizeKey(line.componentName)] = amount;
    vars[line.componentName] = amount;
    if (line.code) {
      vars[normalizeKey(line.code)] = amount;
      vars[line.code] = amount;
    }
    if (line.componentType === "employer_contribution") employer += amount;
    if (line.componentType === "earning") earnings += amount;
  }
  const gross = Number.isFinite(annualCtc) ? Math.max(0, annualCtc - employer) : earnings;
  vars.GROSS = gross;
  vars.gross = gross;
  return vars;
};
