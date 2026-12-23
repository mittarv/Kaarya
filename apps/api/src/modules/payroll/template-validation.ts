import {
  allocationMatchesCtc,
  calculateCompensation,
  type CalcLineInput,
  type CalculationMethod,
  type ComponentType,
} from "./calculation-engine.js";

export type TemplateLineForValidation = {
  componentId: string;
  componentName: string;
  componentType: ComponentType;
  componentStatus: "active" | "inactive" | string;
  calculationMethod: CalculationMethod;
  percent?: number | null;
  amount?: number | null;
  formula?: string | null;
  code?: string | null;
  referenceComponentId?: string | null;
  referenceActive?: boolean;
  /** structure components only; payroll-only must never reach template validation. */
  appliesIn?: "structure" | "payroll" | string;
  taxable: boolean;
  sortOrder: number;
};

export type ValidationIssue = {
  code: string;
  message: string;
};

export type TemplateValidationResult = {
  ok: boolean;
  errors: ValidationIssue[];
  preview?: ReturnType<typeof calculateCompensation> & { ok: true };
};

const DEFAULT_SAMPLE_CTC = 100_000;

export const validateTemplateLines = (
  lines: TemplateLineForValidation[],
  options?: { tdsId?: string; sampleCtc?: number; requireActiveComponents?: boolean },
): TemplateValidationResult => {
  const errors: ValidationIssue[] = [];
  const sampleCtc = options?.sampleCtc ?? DEFAULT_SAMPLE_CTC;
  const requireActive = options?.requireActiveComponents ?? true;

  if (!lines.some((l) => l.componentType === "earning")) {
    errors.push({
      code: "template_missing_earnings",
      message: "At least one earning component is required.",
    });
  }

  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.componentId)) {
      errors.push({
        code: "duplicate_component",
        message: `Component ${line.componentName} is listed more than once.`,
      });
    }
    seen.add(line.componentId);
    if (
      line.componentId === options?.tdsId &&
      (line.calculationMethod !== "fixed" || line.amount !== 0)
    ) {
      errors.push({
        code: "tds_payroll_calculated",
        message:
          "Keep TDS at zero in the template. Payroll calculates the deduction for each employee.",
      });
    }

    if (requireActive && line.componentStatus !== "active") {
      errors.push({
        code: "template_component_inactive",
        message: `${line.componentName} is inactive and cannot be used in new template configuration.`,
      });
    }

    if (line.appliesIn === "payroll") {
      errors.push({
        code: "template_payroll_only_component",
        message: `${line.componentName} is payroll-only (PT/TDS style) and cannot be added to a salary template.`,
      });
    }

    if (
      line.calculationMethod === "percent_of_component" &&
      line.referenceComponentId &&
      line.referenceActive === false
    ) {
      errors.push({
        code: "template_component_inactive",
        message: `Referenced component for ${line.componentName} is inactive.`,
      });
    }
  }

  const calcInputs: CalcLineInput[] = lines.map((line) => ({
    componentId: line.componentId,
    componentName: line.componentName,
    componentType: line.componentType,
    calculationMethod: line.calculationMethod,
    percent: line.percent,
    amount: line.amount,
    formula: line.formula,
    code: line.code,
    referenceComponentId: line.referenceComponentId,
    taxable: line.taxable,
    sortOrder: line.sortOrder,
  }));

  const calc = calculateCompensation(sampleCtc, calcInputs);
  if (!calc.ok) {
    errors.push({ code: calc.code, message: calc.message });
    return { ok: false, errors };
  }

  if (!allocationMatchesCtc(calc.allocationTotal, sampleCtc)) {
    // If there is no remaining line, unexplained gap/over-allocation is an error.
    const hasRemaining = lines.some(
      (l) =>
        l.calculationMethod === "remaining_of_ctc" || l.calculationMethod === "remaining_of_gross",
    );
    if (!hasRemaining) {
      errors.push({
        code: "template_allocation_invalid",
        message: `Earnings plus employer contributions (${calc.allocationTotal}) do not equal CTC (${sampleCtc}).`,
      });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    preview: calc,
  };
};
