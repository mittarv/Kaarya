import { evaluateFormula, formulaReferences, formulaVarsFromAmounts } from "./formula-eval.js";

export const COMPONENT_TYPES = ["earning", "deduction", "employer_contribution"] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

/** Where a component is used. Payroll-only items (PT, TDS) never enter CTC templates. */
export const COMPONENT_APPLIES_IN = ["structure", "payroll"] as const;
export type ComponentAppliesIn = (typeof COMPONENT_APPLIES_IN)[number];

export const CALCULATION_METHODS = [
  "fixed",
  "percent_of_ctc",
  "percent_of_component",
  "remaining_of_ctc",
  "remaining_of_gross",
  "custom_formula",
] as const;
export type CalculationMethod = (typeof CALCULATION_METHODS)[number];

/** How often a component is paid out. Amounts are always stored per year. */
export const PAY_FREQUENCIES = ["monthly", "quarterly", "half_yearly", "yearly", "once"] as const;
export type PayFrequency = (typeof PAY_FREQUENCIES)[number];

export const asPayFrequency = (value: string | null | undefined): PayFrequency =>
  (PAY_FREQUENCIES as readonly string[]).includes(value ?? "")
    ? (value as PayFrequency)
    : "monthly";

export const asAppliesIn = (value: string | null | undefined): ComponentAppliesIn =>
  value === "payroll" ? "payroll" : "structure";

export type CalcLineInput = {
  componentId: string;
  componentName: string;
  componentType: ComponentType;
  calculationMethod: CalculationMethod;
  percent?: number | null;
  amount?: number | null;
  referenceComponentId?: string | null;
  /** Safe expression for custom_formula, e.g. min(BASIC * 0.12, 36000). */
  formula?: string | null;
  /** Optional short code used as a formula variable. */
  code?: string | null;
  taxable: boolean;
  payFrequency?: PayFrequency;
  sortOrder: number;
};

export type CalcLineResult = CalcLineInput & {
  annualAmount: number;
};

export type CalcSuccess = {
  ok: true;
  lines: CalcLineResult[];
  earningsTotal: number;
  employerTotal: number;
  deductionsTotal: number;
  allocationTotal: number;
  /** CTC − employer contributions (the monthly-gross pool, annualised). */
  grossTotal: number;
};

export type CalcFailure = {
  ok: false;
  code: string;
  message: string;
};

export type CalcResult = CalcSuccess | CalcFailure;

const TOLERANCE = 0.01;

const REMAINING_METHODS = new Set<CalculationMethod>(["remaining_of_ctc", "remaining_of_gross"]);

/** Half-up to 2 decimal places. */
export const roundMoney = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

const asNumber = (value: number | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const isRemaining = (method: CalculationMethod) => REMAINING_METHODS.has(method);

/** Monthly Gross / Gross is a container for % parts — never add it again with those parts. */
const isGrossContainerName = (name: string | undefined) =>
  /\b((monthly|annual)\s+)?gross\b/i.test(String(name ?? "").trim());

/**
 * When other earnings split a base via % of that base, the base must not also
 * count toward CTC (Gross + Basic + HRA would double-count).
 *
 * - Any *Gross* container with at least one % dependent is reference-only.
 * - Other bases (e.g. Basic) only when dependents sum to ~100% of them.
 *   HRA at 40% of Basic still leaves Basic counting toward CTC.
 */
export const isReferenceOnlyBase = (
  line: Pick<CalcLineInput, "componentId" | "componentType" | "componentName">,
  lines: Array<
    Pick<
      CalcLineInput,
      | "componentId"
      | "componentType"
      | "componentName"
      | "calculationMethod"
      | "referenceComponentId"
      | "percent"
    >
  >,
): boolean => {
  if (line.componentType !== "earning") return false;
  const dependents = lines.filter(
    (other) =>
      other.componentId !== line.componentId &&
      other.componentType === "earning" &&
      other.calculationMethod === "percent_of_component" &&
      other.referenceComponentId === line.componentId,
  );
  if (!dependents.length) return false;
  if (isGrossContainerName(line.componentName)) return true;
  const pctSum = dependents.reduce((sum, d) => sum + (Number(d.percent) || 0), 0);
  return Math.abs(pctSum - 100) <= 0.05;
};

const lineDependsOn = (line: CalcLineInput): string[] => {
  if (line.calculationMethod === "percent_of_component" && line.referenceComponentId) {
    return [line.referenceComponentId];
  }
  if (line.calculationMethod === "custom_formula" && line.formula) {
    const refs = formulaReferences(line.formula);
    const deps: string[] = [];
    for (const ref of refs) {
      if (ref === "CTC" || ref === "GROSS" || ref === "ctc" || ref === "gross") continue;
      deps.push(ref);
    }
    if (line.referenceComponentId) deps.push(line.referenceComponentId);
    return deps;
  }
  return [];
};

const refNameKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

/** Resolve a formula name (component id, code or name) to a line's componentId. */
export const lineRefResolver = (
  lines: Array<Pick<CalcLineInput, "componentId" | "componentName" | "code">>,
) => {
  const ids = new Set(lines.map((line) => line.componentId));
  const byCode = new Map<string, string>();
  const byNameKey = new Map<string, string>();
  for (const line of lines) {
    if (line.code) byCode.set(line.code.toLowerCase(), line.componentId);
    byNameKey.set(refNameKey(line.componentName), line.componentId);
  }
  return (ref: string): string | null => {
    if (ids.has(ref)) return ref;
    const lower = ref.toLowerCase();
    if (byCode.has(lower)) return byCode.get(lower)!;
    return byNameKey.get(refNameKey(lower)) ?? null;
  };
};

/**
 * Drop optional components the employee does not get. A balance line cannot be
 * optional, and a line another kept line is based on cannot be left out.
 */
export const selectOptionalLines = (
  lines: CalcLineInput[],
  optionalIds: ReadonlySet<string>,
  chosenIds: ReadonlySet<string>,
): { ok: true; lines: CalcLineInput[] } | CalcFailure => {
  const balance = lines.find(
    (line) => optionalIds.has(line.componentId) && isRemaining(line.calculationMethod),
  );
  if (balance) {
    return {
      ok: false,
      code: "optional_component_is_balance",
      message: `${balance.componentName} is the balance line, so it cannot be optional.`,
    };
  }
  const dropped = new Set(
    lines
      .filter((line) => optionalIds.has(line.componentId) && !chosenIds.has(line.componentId))
      .map((line) => line.componentId),
  );
  const kept = lines.filter((line) => !dropped.has(line.componentId));
  const resolve = lineRefResolver(lines);
  for (const line of kept) {
    const refs = [
      ...(line.referenceComponentId ? [line.referenceComponentId] : []),
      ...(line.calculationMethod === "custom_formula" && line.formula
        ? formulaReferences(line.formula).map(resolve)
        : []),
    ];
    const missing = refs.find((ref) => ref && dropped.has(ref));
    if (missing) {
      const name = lines.find((l) => l.componentId === missing)?.componentName ?? "It";
      return {
        ok: false,
        code: "optional_component_referenced",
        message: `${name} is needed by ${line.componentName}, so it cannot be left out.`,
      };
    }
  }
  return { ok: true, lines: kept };
};

/**
 * Resolve annual component amounts from CTC + template lines.
 * Allocation (CTC check) uses earnings + employer contributions; deductions are excluded.
 * remaining_of_ctc / remaining_of_gross = balancing earning (one max).
 * custom_formula = safe expression over CTC, GROSS, and other component amounts.
 */
export const calculateCompensation = (annualCtc: number, lines: CalcLineInput[]): CalcResult => {
  if (!Number.isFinite(annualCtc) || annualCtc < 0) {
    return { ok: false, code: "invalid_ctc", message: "Annual CTC must be a non-negative number." };
  }

  const byId = new Map(lines.map((line) => [line.componentId, line]));
  if (byId.size !== lines.length) {
    return {
      ok: false,
      code: "duplicate_component",
      message: "Template cannot include the same component twice.",
    };
  }

  const resolveRefToId = lineRefResolver(lines);

  const remainingLines = lines.filter((l) => isRemaining(l.calculationMethod));
  if (remainingLines.length > 1) {
    return {
      ok: false,
      code: "template_multiple_remaining",
      message: "Only one balance / remaining line is allowed.",
    };
  }
  if (remainingLines.some((l) => l.componentType !== "earning")) {
    return {
      ok: false,
      code: "template_remaining_not_earning",
      message: "Balance of CTC/gross is only allowed on an earning component.",
    };
  }

  for (const line of lines) {
    if (line.calculationMethod === "percent_of_component") {
      if (!line.referenceComponentId || !byId.has(line.referenceComponentId)) {
        return {
          ok: false,
          code: "template_missing_reference",
          message: `Missing reference component for ${line.componentName}.`,
        };
      }
      if (line.referenceComponentId === line.componentId) {
        return {
          ok: false,
          code: "template_circular_reference",
          message: `${line.componentName} cannot reference itself.`,
        };
      }
    }
    if (line.calculationMethod === "custom_formula") {
      if (!line.formula?.trim()) {
        return {
          ok: false,
          code: "formula_empty",
          message: `Enter a formula for ${line.componentName}.`,
        };
      }
      const balanceId = remainingLines[0]?.componentId;
      const usesGross = /\bgross\b/i.test(line.formula);
      if (usesGross && line.componentType === "employer_contribution") {
        return {
          ok: false,
          code: "formula_gross_circular",
          message: `${line.componentName} is an employer contribution, so it cannot use GROSS.`,
        };
      }
      for (const ref of formulaReferences(line.formula)) {
        if (ref.toLowerCase() === "ctc" || ref.toLowerCase() === "gross") continue;
        if (resolveRefToId(ref) === line.componentId) {
          return {
            ok: false,
            code: "template_circular_reference",
            message: `${line.componentName} cannot use itself in its formula.`,
          };
        }
        if (balanceId && resolveRefToId(ref) === balanceId) {
          return {
            ok: false,
            code: "formula_balance_ref",
            message: `${line.componentName} cannot use the balance component. Use GROSS after employer contributions are known.`,
          };
        }
      }
    }
  }

  // Topo order for percent_of_component + custom_formula edges.
  // GROSS is CTC minus every employer contribution, so a formula that reads
  // GROSS waits until those employer amounts exist.
  const dependents = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const line of lines) {
    indegree.set(line.componentId, indegree.get(line.componentId) ?? 0);
  }
  const addEdge = (fromId: string, toId: string) => {
    if (!byId.has(fromId) || fromId === toId) return;
    const list = dependents.get(fromId) ?? [];
    if (list.includes(toId)) return;
    list.push(toId);
    dependents.set(fromId, list);
    indegree.set(toId, (indegree.get(toId) ?? 0) + 1);
  };
  for (const line of lines) {
    if (isRemaining(line.calculationMethod)) continue;
    for (const rawRef of lineDependsOn(line)) {
      const refId = resolveRefToId(rawRef);
      if (!refId) continue;
      addEdge(refId, line.componentId);
    }
    if (
      line.calculationMethod === "custom_formula" &&
      line.formula &&
      /\bgross\b/i.test(line.formula)
    ) {
      for (const other of lines) {
        if (other.componentType !== "employer_contribution") continue;
        if (isRemaining(other.calculationMethod)) continue;
        addEdge(other.componentId, line.componentId);
      }
    }
  }

  const queue = [...indegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  const topo: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    topo.push(id);
    for (const child of dependents.get(id) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (topo.length !== lines.length) {
    return {
      ok: false,
      code: "template_circular_reference",
      message: "Component percentage/formula references form a cycle.",
    };
  }

  const amounts = new Map<string, number>();

  const resolveOne = (line: CalcLineInput): CalcFailure | null => {
    if (line.calculationMethod === "fixed") {
      const amount = asNumber(line.amount);
      if (amount === null || amount < 0) {
        return {
          ok: false,
          code: "template_amount_invalid",
          message: `Fixed amount is required for ${line.componentName}.`,
        };
      }
      amounts.set(line.componentId, roundMoney(amount));
      return null;
    }
    if (line.calculationMethod === "percent_of_ctc") {
      const percent = asNumber(line.percent);
      if (percent === null || percent < 0 || percent > 100) {
        return {
          ok: false,
          code: "template_percent_invalid",
          message: `Percent must be between 0 and 100 for ${line.componentName}.`,
        };
      }
      amounts.set(line.componentId, roundMoney((annualCtc * percent) / 100));
      return null;
    }
    if (line.calculationMethod === "percent_of_component") {
      const percent = asNumber(line.percent);
      if (percent === null || percent < 0 || percent > 100) {
        return {
          ok: false,
          code: "template_percent_invalid",
          message: `Percent must be between 0 and 100 for ${line.componentName}.`,
        };
      }
      const base = amounts.get(line.referenceComponentId!);
      if (base === undefined) {
        return {
          ok: false,
          code: "template_missing_reference",
          message: `Reference amount not resolved for ${line.componentName}.`,
        };
      }
      amounts.set(line.componentId, roundMoney((base * percent) / 100));
      return null;
    }
    if (line.calculationMethod === "custom_formula") {
      const vars = formulaVarsFromAmounts(
        annualCtc,
        lines.map((l) => ({
          componentId: l.componentId,
          componentName: l.componentName,
          componentType: l.componentType,
          code: l.code,
          annualAmount: amounts.get(l.componentId) ?? 0,
        })),
        amounts,
      );
      if (line.referenceComponentId && amounts.has(line.referenceComponentId)) {
        vars.ref = amounts.get(line.referenceComponentId)!;
        vars.REF = vars.ref;
      }
      const evaluated = evaluateFormula(line.formula!, vars);
      if (!evaluated.ok) {
        return {
          ok: false,
          code: evaluated.code,
          message: `${line.componentName}: ${evaluated.message}`,
        };
      }
      if (evaluated.value < -TOLERANCE) {
        return {
          ok: false,
          code: "formula_negative",
          message: `${line.componentName} formula produced a negative amount.`,
        };
      }
      amounts.set(line.componentId, roundMoney(Math.max(0, evaluated.value)));
      return null;
    }
    // remaining resolved later
    return null;
  };

  for (const id of topo) {
    const line = byId.get(id)!;
    if (isRemaining(line.calculationMethod)) continue;
    const err = resolveOne(line);
    if (err) return err;
  }

  if (remainingLines[0]) {
    const remainingLine = remainingLines[0];
    let employerUsed = 0;
    let earningsUsed = 0;
    let allUsed = 0;
    for (const line of lines) {
      if (line.componentId === remainingLine.componentId) continue;
      if (line.componentType === "deduction") continue;
      if (isReferenceOnlyBase(line, lines)) continue;
      const amount = amounts.get(line.componentId) ?? 0;
      allUsed += amount;
      if (line.componentType === "employer_contribution") employerUsed += amount;
      if (line.componentType === "earning") earningsUsed += amount;
    }

    let remaining: number;
    if (remainingLine.calculationMethod === "remaining_of_gross") {
      // Monthly gross pool = CTC − employer contributions; special allowance fills it.
      const grossPool = roundMoney(annualCtc - employerUsed);
      remaining = roundMoney(grossPool - earningsUsed);
    } else {
      remaining = roundMoney(annualCtc - allUsed);
    }

    if (remaining < -TOLERANCE) {
      return {
        ok: false,
        code: "template_remaining_negative",
        message:
          remainingLine.calculationMethod === "remaining_of_gross"
            ? "Remaining gross would be negative with the current rules."
            : "Remaining CTC would be negative with the current rules.",
      };
    }
    amounts.set(remainingLine.componentId, Math.max(0, remaining));
  }

  const results: CalcLineResult[] = [...lines]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.componentName.localeCompare(b.componentName))
    .map((line) => ({
      ...line,
      annualAmount: amounts.get(line.componentId) ?? 0,
    }));

  let earningsTotal = 0;
  let employerTotal = 0;
  let deductionsTotal = 0;
  for (const line of results) {
    if (isReferenceOnlyBase(line, results)) continue;
    if (line.componentType === "earning")
      earningsTotal = roundMoney(earningsTotal + line.annualAmount);
    else if (line.componentType === "employer_contribution")
      employerTotal = roundMoney(employerTotal + line.annualAmount);
    else deductionsTotal = roundMoney(deductionsTotal + line.annualAmount);
  }

  const allocationTotal = roundMoney(earningsTotal + employerTotal);
  const grossTotal = roundMoney(earningsTotal);

  return {
    ok: true,
    lines: results,
    earningsTotal,
    employerTotal,
    deductionsTotal,
    allocationTotal,
    grossTotal,
  };
};

export const allocationMatchesCtc = (allocationTotal: number, annualCtc: number) =>
  Math.abs(roundMoney(allocationTotal) - roundMoney(annualCtc)) <= TOLERANCE;

/** Evaluate a single payroll-only deduction against a month's structure lines. */
export const evaluatePayrollDeduction = (input: {
  annualCtc: number;
  componentName: string;
  calculationMethod: CalculationMethod;
  percent?: number | null;
  amount?: number | null;
  formula?: string | null;
  referenceComponentId?: string | null;
  structureLines: Array<{
    componentId: string;
    componentName: string;
    componentType: ComponentType;
    code?: string | null;
    annualAmount: number;
  }>;
}): CalcFailure | { ok: true; annualAmount: number } => {
  const amounts = new Map(input.structureLines.map((l) => [l.componentId, l.annualAmount]));

  if (input.calculationMethod === "fixed") {
    const amount = asNumber(input.amount);
    if (amount === null || amount < 0) {
      return {
        ok: false,
        code: "template_amount_invalid",
        message: `Fixed amount is required for ${input.componentName}.`,
      };
    }
    return { ok: true, annualAmount: roundMoney(amount) };
  }

  if (input.calculationMethod === "percent_of_ctc") {
    const percent = asNumber(input.percent);
    if (percent === null || percent < 0 || percent > 100) {
      return {
        ok: false,
        code: "template_percent_invalid",
        message: `Percent must be between 0 and 100 for ${input.componentName}.`,
      };
    }
    return { ok: true, annualAmount: roundMoney((input.annualCtc * percent) / 100) };
  }

  if (input.calculationMethod === "percent_of_component") {
    const percent = asNumber(input.percent);
    if (percent === null || percent < 0 || percent > 100) {
      return {
        ok: false,
        code: "template_percent_invalid",
        message: `Percent must be between 0 and 100 for ${input.componentName}.`,
      };
    }
    if (!input.referenceComponentId || !amounts.has(input.referenceComponentId)) {
      return {
        ok: false,
        code: "template_missing_reference",
        message: `Missing reference component for ${input.componentName}.`,
      };
    }
    return {
      ok: true,
      annualAmount: roundMoney((amounts.get(input.referenceComponentId)! * percent) / 100),
    };
  }

  if (input.calculationMethod === "custom_formula") {
    if (!input.formula?.trim()) {
      return {
        ok: false,
        code: "formula_empty",
        message: `Enter a formula for ${input.componentName}.`,
      };
    }
    const vars = formulaVarsFromAmounts(input.annualCtc, input.structureLines, amounts);
    const evaluated = evaluateFormula(input.formula, vars);
    if (!evaluated.ok) {
      return {
        ok: false,
        code: evaluated.code,
        message: `${input.componentName}: ${evaluated.message}`,
      };
    }
    return { ok: true, annualAmount: roundMoney(Math.max(0, evaluated.value)) };
  }

  return {
    ok: false,
    code: "payroll_method_unsupported",
    message: `${input.componentName} cannot use ${input.calculationMethod} for payroll-only deductions.`,
  };
};
