/** Pure statutory calculation + eligibility (payroll-agnostic). HRMS-50. */

export type CalculationConfig = {
  /** Percent of calculation base (0–100). */
  employeeRate?: number | null;
  employerRate?: number | null;
  /** Absolute amount when rate is not used. */
  employeeFixed?: number | null;
  employerFixed?: number | null;
  /** Wage ceiling applied before percentage. */
  wageCeiling?: number | null;
  /** Component key used as base — opaque to this engine. */
  calculationBase?: string | null;
};

export type EligibilityRule = {
  /** Minimum wage base to contribute. */
  minWage?: number | null;
  /** Maximum wage base to contribute (exclusive upper bound when set). */
  maxWage?: number | null;
  /** Employment types that qualify; empty/omit = all. */
  employmentTypes?: string[] | null;
};

export type SchemeEvalInput = {
  schemeType: string;
  calculationConfig: CalculationConfig;
  eligibilityRule?: EligibilityRule | null;
  wageBase: number;
  employmentType?: string | null;
};

export type SchemeEvalResult = {
  eligible: boolean;
  employeeAmount: number;
  employerAmount: number;
  appliedBase: number;
  reason?: string;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

const clampBase = (wageBase: number, ceiling?: number | null) => {
  if (ceiling === null || ceiling === undefined || !Number.isFinite(ceiling) || ceiling <= 0) {
    return Math.max(0, wageBase);
  }
  return Math.max(0, Math.min(wageBase, ceiling));
};

export const isEligible = (
  rule: EligibilityRule | null | undefined,
  wageBase: number,
  employmentType?: string | null,
): { ok: true } | { ok: false; reason: string } => {
  if (!rule) return { ok: true };
  if (rule.minWage !== null && rule.minWage !== undefined && wageBase < rule.minWage) {
    return { ok: false, reason: "Below minimum wage threshold." };
  }
  if (rule.maxWage !== null && rule.maxWage !== undefined && wageBase >= rule.maxWage) {
    return { ok: false, reason: "Above maximum wage threshold." };
  }
  const types = rule.employmentTypes?.filter(Boolean) ?? [];
  if (types.length && (!employmentType || !types.includes(employmentType))) {
    return { ok: false, reason: "Employment type not eligible." };
  }
  return { ok: true };
};

/**
 * Evaluate one scheme version for a payroll period.
 * Filing-only schemes never produce a deduction amount.
 */
export const evaluateScheme = (input: SchemeEvalInput): SchemeEvalResult => {
  const eligibility = isEligible(input.eligibilityRule, input.wageBase, input.employmentType);
  if (!eligibility.ok) {
    return {
      eligible: false,
      employeeAmount: 0,
      employerAmount: 0,
      appliedBase: 0,
      reason: eligibility.reason,
    };
  }

  if (input.schemeType === "filing_only") {
    return {
      eligible: true,
      employeeAmount: 0,
      employerAmount: 0,
      appliedBase: 0,
      reason: "Filing-only scheme.",
    };
  }

  const cfg = input.calculationConfig ?? {};
  const appliedBase = clampBase(input.wageBase, cfg.wageCeiling);

  let employeeAmount = 0;
  let employerAmount = 0;

  if (
    cfg.employeeFixed !== null &&
    cfg.employeeFixed !== undefined &&
    Number.isFinite(cfg.employeeFixed)
  ) {
    employeeAmount = cfg.employeeFixed;
  } else if (
    cfg.employeeRate !== null &&
    cfg.employeeRate !== undefined &&
    Number.isFinite(cfg.employeeRate)
  ) {
    employeeAmount = (appliedBase * cfg.employeeRate) / 100;
  }

  if (
    cfg.employerFixed !== null &&
    cfg.employerFixed !== undefined &&
    Number.isFinite(cfg.employerFixed)
  ) {
    employerAmount = cfg.employerFixed;
  } else if (
    cfg.employerRate !== null &&
    cfg.employerRate !== undefined &&
    Number.isFinite(cfg.employerRate)
  ) {
    employerAmount = (appliedBase * cfg.employerRate) / 100;
  }

  return {
    eligible: true,
    employeeAmount: roundMoney(employeeAmount),
    employerAmount: roundMoney(employerAmount),
    appliedBase: roundMoney(appliedBase),
  };
};

/** Pick the version whose effective window covers `asOf` (inclusive). */
export const pickVersionForDate = <T extends { effectiveFrom: Date; effectiveTo: Date | null }>(
  versions: T[],
  asOf: Date,
): T | null => {
  const day = asOf.getTime();
  const matches = versions.filter((row) => {
    const from = row.effectiveFrom.getTime();
    const to = row.effectiveTo ? row.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
    return from <= day && day <= to;
  });
  if (!matches.length) return null;
  matches.sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  return matches[0] ?? null;
};
