/** Client-side CTC preview mirroring apps/api calculation-engine (UX only). */

import { evaluateFormula, formulaReferences, formulaVarsFromAmounts } from "./formula-eval";

export type PreviewComponentType = "earning" | "deduction" | "employer_contribution";
export type PreviewCalcMethod =
  | "fixed"
  | "percent_of_ctc"
  | "percent_of_component"
  | "remaining_of_ctc"
  | "remaining_of_gross"
  | "custom_formula";

export type PreviewLineInput = {
  componentId: string;
  componentName: string;
  componentType: PreviewComponentType;
  calculationMethod: PreviewCalcMethod;
  percent?: number | null;
  amount?: number | null;
  formula?: string | null;
  code?: string | null;
  referenceComponentId?: string | null;
  payFrequency?: string;
  sortOrder: number;
};

export type PreviewLineResult = PreviewLineInput & { annualAmount: number };

export type PreviewSuccess = {
  ok: true;
  lines: PreviewLineResult[];
  earningsTotal: number;
  employerTotal: number;
  deductionsTotal: number;
  allocationTotal: number;
  grossTotal: number;
  gap: number;
  allocatedPct: number;
  status: "balanced" | "under" | "over" | "error";
};

export type PreviewFailure = {
  ok: false;
  code: string;
  message: string;
};

export type PreviewResult = PreviewSuccess | PreviewFailure;

const TOLERANCE = 0.01;
const REMAINING = new Set(["remaining_of_ctc", "remaining_of_gross"]);

export const roundMoney = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

const asNumber = (value: number | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const isRemaining = (method: PreviewCalcMethod) => REMAINING.has(method);

const isGrossContainerName = (name: string | undefined) =>
  /\b((monthly|annual)\s+)?gross\b/i.test(String(name ?? "").trim());

/**
 * Mirror of calculation-engine: Gross containers / full % splits are not
 * double-counted toward CTC. Exported so summary helpers (breakupTotals) match.
 */
export const isReferenceOnlyBase = (
  line: Pick<PreviewLineInput, "componentId" | "componentType" | "componentName">,
  lines: Array<
    Pick<
      PreviewLineInput,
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

export const previewCompensation = (
  annualCtc: number,
  lines: PreviewLineInput[],
): PreviewResult => {
  if (!Number.isFinite(annualCtc) || annualCtc <= 0) {
    return { ok: false, code: "invalid_ctc", message: "Enter a positive sample annual CTC." };
  }
  if (!lines.length) {
    return { ok: false, code: "empty", message: "Add at least one component." };
  }

  const byId = new Map(lines.map((line) => [line.componentId, line]));
  if (byId.size !== lines.length) {
    return {
      ok: false,
      code: "duplicate_component",
      message: "The same component is listed more than once.",
    };
  }

  const byCode = new Map<string, string>();
  const byNameKey = new Map<string, string>();
  for (const line of lines) {
    if (line.code) byCode.set(line.code.toLowerCase(), line.componentId);
    byNameKey.set(
      line.componentName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, ""),
      line.componentId,
    );
  }
  const resolveRefToId = (ref: string): string | null => {
    if (byId.has(ref)) return ref;
    const lower = ref.toLowerCase();
    if (byCode.has(lower)) return byCode.get(lower)!;
    const nameKey = lower.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (byNameKey.has(nameKey)) return byNameKey.get(nameKey)!;
    return null;
  };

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
      message: "Balance of CTC/gross must be an earning (e.g. Special Allowance).",
    };
  }

  for (const line of lines) {
    if (line.calculationMethod === "percent_of_component") {
      if (!line.referenceComponentId || !byId.has(line.referenceComponentId)) {
        return {
          ok: false,
          code: "template_missing_reference",
          message: `Pick what ${line.componentName} is based on.`,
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
    if (line.calculationMethod === "custom_formula" && !line.formula?.trim()) {
      return {
        ok: false,
        code: "formula_empty",
        message: `Enter a formula for ${line.componentName}.`,
      };
    }
    if (line.calculationMethod === "custom_formula" && line.formula?.trim()) {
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
    const refs: string[] = [];
    if (line.calculationMethod === "percent_of_component" && line.referenceComponentId) {
      refs.push(line.referenceComponentId);
    }
    if (line.calculationMethod === "custom_formula" && line.formula) {
      for (const ref of formulaReferences(line.formula)) {
        if (ref.toLowerCase() === "ctc" || ref.toLowerCase() === "gross") continue;
        refs.push(ref);
      }
      if (line.referenceComponentId) refs.push(line.referenceComponentId);
    }
    for (const raw of refs) {
      const refId = resolveRefToId(raw);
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

  for (const id of topo) {
    const line = byId.get(id)!;
    if (isRemaining(line.calculationMethod)) continue;

    if (line.calculationMethod === "fixed") {
      const amount = asNumber(line.amount);
      if (amount === null || amount < 0) {
        return {
          ok: false,
          code: "template_amount_invalid",
          message: `Enter a fixed amount for ${line.componentName}.`,
        };
      }
      amounts.set(line.componentId, roundMoney(amount));
      continue;
    }

    if (line.calculationMethod === "percent_of_ctc") {
      const percent = asNumber(line.percent);
      if (percent === null || percent < 0 || percent > 100) {
        return {
          ok: false,
          code: "template_percent_invalid",
          message: `Percent for ${line.componentName} must be between 0 and 100.`,
        };
      }
      amounts.set(line.componentId, roundMoney((annualCtc * percent) / 100));
      continue;
    }

    if (line.calculationMethod === "percent_of_component") {
      const percent = asNumber(line.percent);
      if (percent === null || percent < 0 || percent > 100) {
        return {
          ok: false,
          code: "template_percent_invalid",
          message: `Percent for ${line.componentName} must be between 0 and 100.`,
        };
      }
      const base = amounts.get(line.referenceComponentId!);
      if (base === undefined) {
        return {
          ok: false,
          code: "template_missing_reference",
          message: `Could not resolve the base amount for ${line.componentName}.`,
        };
      }
      amounts.set(line.componentId, roundMoney((base * percent) / 100));
      continue;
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
      // Match API calculateCompensation: reject negatives instead of clamping to 0,
      // so the builder preview doesn't look saveable when activation would fail.
      if (evaluated.value < -TOLERANCE) {
        return {
          ok: false,
          code: "formula_negative",
          message: `${line.componentName} formula produced a negative amount.`,
        };
      }
      amounts.set(line.componentId, roundMoney(Math.max(0, evaluated.value)));
    }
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
    // Match API: remaining_of_gross rounds the gross pool, then the remainder.
    const remaining =
      remainingLine.calculationMethod === "remaining_of_gross"
        ? roundMoney(roundMoney(annualCtc - employerUsed) - earningsUsed)
        : roundMoney(annualCtc - allUsed);
    if (remaining < -TOLERANCE) {
      return {
        ok: false,
        code: "template_remaining_negative",
        message:
          "Other earnings and employer contributions already exceed this CTC. Lower their % or fixed amounts.",
      };
    }
    amounts.set(remainingLine.componentId, Math.max(0, remaining));
  }

  const results: PreviewLineResult[] = [...lines]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.componentName.localeCompare(b.componentName))
    .map((line) => ({
      ...line,
      annualAmount: amounts.get(line.componentId) ?? 0,
    }));

  let earningsTotal = 0;
  let employerTotal = 0;
  let deductionsTotal = 0;
  for (const line of results) {
    if (isReferenceOnlyBase(line, lines)) continue;
    if (line.componentType === "earning")
      earningsTotal = roundMoney(earningsTotal + line.annualAmount);
    else if (line.componentType === "employer_contribution")
      employerTotal = roundMoney(employerTotal + line.annualAmount);
    else deductionsTotal = roundMoney(deductionsTotal + line.annualAmount);
  }

  const allocationTotal = roundMoney(earningsTotal + employerTotal);
  const gap = roundMoney(annualCtc - allocationTotal);
  const allocatedPct = annualCtc > 0 ? roundMoney((allocationTotal / annualCtc) * 100) : 0;
  const balanced = Math.abs(gap) <= TOLERANCE;
  const status: PreviewSuccess["status"] = balanced ? "balanced" : gap > 0 ? "under" : "over";

  return {
    ok: true,
    lines: results,
    earningsTotal,
    employerTotal,
    deductionsTotal,
    allocationTotal,
    grossTotal: earningsTotal,
    gap,
    allocatedPct,
    status,
  };
};

export const DEFAULT_SAMPLE_CTC = "800000";

/**
 * The yearly CTC a template always adds up to when the same components produce
 * the same total at two different budgets. Null when a line scales with CTC
 * (a percent or remainder of CTC, or a formula that uses CTC or GROSS).
 */
export const fixedTemplateCtc = (lines: PreviewLineInput[]): number | null => {
  if (!lines.length) return null;
  const low = previewCompensation(100_000, lines);
  const high = previewCompensation(200_000, lines);
  if (!low.ok || !high.ok) return null;
  if (Math.abs(low.allocationTotal - high.allocationTotal) > TOLERANCE) return null;
  return low.allocationTotal > 0 ? low.allocationTotal : null;
};

/**
 * A CTC large enough that variable templates still preview. Fixed amounts can
 * exceed a small sample, which would otherwise report a negative remainder.
 */
export const representativeVariableCtc = (lines: PreviewLineInput[]): number | null => {
  if (!lines.length) return null;
  let floor = 0;
  for (const line of lines) {
    if (line.calculationMethod !== "fixed") continue;
    const amount = line.amount ?? 0;
    if (amount > 0) floor += amount;
  }
  let ctc = Math.max(roundMoney(floor), 1);
  for (let attempt = 0; attempt < 12; attempt++) {
    const preview = previewCompensation(ctc, lines);
    if (preview.ok) return ctc;
    if (preview.code !== "template_remaining_negative") return null;
    ctc = roundMoney(Math.max(ctc * 2, ctc + 1));
  }
  return null;
};
