export const COMPONENT_TYPES = ["earning", "deduction", "employer_contribution"] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

export const CALCULATION_METHODS = [
  "fixed",
  "percent_of_ctc",
  "percent_of_component",
  "remaining_of_ctc",
] as const;
export type CalculationMethod = (typeof CALCULATION_METHODS)[number];

/** How often a component is paid out. Amounts are always stored per year. */
export const PAY_FREQUENCIES = ["monthly", "quarterly", "half_yearly", "yearly"] as const;
export type PayFrequency = (typeof PAY_FREQUENCIES)[number];

export const asPayFrequency = (value: string | null | undefined): PayFrequency =>
  (PAY_FREQUENCIES as readonly string[]).includes(value ?? "")
    ? (value as PayFrequency)
    : "monthly";

export type CalcLineInput = {
  componentId: string;
  componentName: string;
  componentType: ComponentType;
  calculationMethod: CalculationMethod;
  percent?: number | null;
  amount?: number | null;
  referenceComponentId?: string | null;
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
};

export type CalcFailure = {
  ok: false;
  code: string;
  message: string;
};

export type CalcResult = CalcSuccess | CalcFailure;

const TOLERANCE = 0.01;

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

/**
 * Resolve annual component amounts from CTC + template lines.
 * Allocation (CTC check) uses earnings + employer contributions; deductions are excluded.
 * remaining_of_ctc = CTC − all other non-deduction resolved lines (one earning line max).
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

  const remainingLines = lines.filter((l) => l.calculationMethod === "remaining_of_ctc");
  if (remainingLines.length > 1) {
    return {
      ok: false,
      code: "template_multiple_remaining",
      message: "Only one remaining-of-CTC line is allowed.",
    };
  }
  if (remainingLines.some((l) => l.componentType !== "earning")) {
    return {
      ok: false,
      code: "template_remaining_not_earning",
      message: "Remaining-of-CTC is only allowed on an earning component.",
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
  }

  // Topo order for percent_of_component edges
  const dependents = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const line of lines) {
    indegree.set(line.componentId, indegree.get(line.componentId) ?? 0);
    if (line.calculationMethod === "percent_of_component" && line.referenceComponentId) {
      const list = dependents.get(line.referenceComponentId) ?? [];
      list.push(line.componentId);
      dependents.set(line.referenceComponentId, list);
      indegree.set(line.componentId, (indegree.get(line.componentId) ?? 0) + 1);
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
      message: "Component percentage references form a cycle.",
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
    // remaining resolved later
    return null;
  };

  for (const id of topo) {
    const line = byId.get(id)!;
    if (line.calculationMethod === "remaining_of_ctc") continue;
    const err = resolveOne(line);
    if (err) return err;
  }

  if (remainingLines[0]) {
    const remainingLine = remainingLines[0];
    let used = 0;
    for (const line of lines) {
      if (line.componentId === remainingLine.componentId) continue;
      if (line.componentType === "deduction") continue;
      used += amounts.get(line.componentId) ?? 0;
    }
    const remaining = roundMoney(annualCtc - used);
    if (remaining < -TOLERANCE) {
      return {
        ok: false,
        code: "template_remaining_negative",
        message: "Remaining CTC would be negative with the current rules.",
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
    if (line.componentType === "earning")
      earningsTotal = roundMoney(earningsTotal + line.annualAmount);
    else if (line.componentType === "employer_contribution")
      employerTotal = roundMoney(employerTotal + line.annualAmount);
    else deductionsTotal = roundMoney(deductionsTotal + line.annualAmount);
  }

  const allocationTotal = roundMoney(earningsTotal + employerTotal);

  return {
    ok: true,
    lines: results,
    earningsTotal,
    employerTotal,
    deductionsTotal,
    allocationTotal,
  };
};

export const allocationMatchesCtc = (allocationTotal: number, annualCtc: number) =>
  Math.abs(roundMoney(allocationTotal) - roundMoney(annualCtc)) <= TOLERANCE;
