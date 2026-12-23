import { createHash } from "node:crypto";
import { z } from "zod";

// Stable UUIDv8 per organization. Custom deductions with similar names retain their behavior.
export const salaryTdsId = (organizationId: string) => {
  const hex = createHash("sha256")
    .update("hrms:india-salary-tds:" + organizationId)
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
};

export const tdsDeclaration = z.object({
  rate: z.number().min(0).max(100),
  cess: z.number().min(0).max(100),
  previousSalary: z.number().min(0).max(1e12),
  previousTax: z.number().min(0).max(1e12),
});

export type SalaryTds = z.infer<typeof tdsDeclaration>;
export const indianTaxYear = (year: number, month: number) => (month < 4 ? year - 1 : year);

export function salaryTdsInstalment(
  profile: SalaryTds,
  income: number,
  withheld: number,
  periods: number,
) {
  const liability = Math.round(
    (((income + profile.previousSalary) * profile.rate) / 100) * (1 + profile.cess / 100),
  );
  return Math.max(0, Math.round((liability - withheld - profile.previousTax) / periods));
}
