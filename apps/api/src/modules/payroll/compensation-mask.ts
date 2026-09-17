import { maskValue, type MaskPattern } from "../../lib/field-sensitivity.js";

type MaskPolicy = {
  key: string;
  sensitive: boolean;
  maskPattern: MaskPattern;
  maskFirstN?: number | null;
};

export type MaskableCompensation = {
  annualCtc: string | null;
  lines?: Array<{ annualAmount: string | null }>;
  maskedFields?: string[];
};

/** Employees always see their own CTC. Ops viewers see amounts only with reveal permission. */
export const maskCompensationAmounts = <T extends MaskableCompensation>(
  record: T,
  policies: MaskPolicy[],
  options: { self: boolean; reveal: boolean },
): T & { maskedFields: string[] } => {
  if (options.self || options.reveal) {
    return { ...record, maskedFields: [] };
  }

  const ctcPolicy = policies.find((row) => row.key === "compensation.annualCtc");
  const amountPolicy = policies.find((row) => row.key === "compensation.componentAmount");
  const maskedFields: string[] = [];
  let annualCtc = record.annualCtc;
  if (ctcPolicy?.sensitive && annualCtc) {
    annualCtc = maskValue(annualCtc, ctcPolicy.maskPattern, ctcPolicy.maskFirstN);
    maskedFields.push("compensation.annualCtc");
  }

  const lines = record.lines?.map((line) => {
    if (!amountPolicy?.sensitive || !line.annualAmount) return line;
    if (!maskedFields.includes("compensation.componentAmount")) {
      maskedFields.push("compensation.componentAmount");
    }
    return {
      ...line,
      annualAmount: maskValue(line.annualAmount, amountPolicy.maskPattern, amountPolicy.maskFirstN),
    };
  });

  return { ...record, annualCtc, lines, maskedFields };
};
