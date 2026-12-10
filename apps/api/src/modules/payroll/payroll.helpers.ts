import type { Prisma } from "../../lib/prisma.js";
import {
  CALCULATION_METHODS,
  COMPONENT_TYPES,
  type CalculationMethod,
  type ComponentType,
} from "./calculation-engine.js";

export { CALCULATION_METHODS, COMPONENT_TYPES };
export type { CalculationMethod, ComponentType };

export const COMPONENT_STATUSES = ["active", "inactive"] as const;
export const TEMPLATE_STATUSES = ["draft", "active", "inactive"] as const;
export const DELETED_TEMPLATE_STATUS = "deleted";
export const COMPENSATION_TIMELINE_STATUSES = ["current", "scheduled", "historical"] as const;
export const COMPENSATION_STATUSES = ["scheduled", "current", "historical"] as const;

export const templateAssignmentsOn = (today: Date): Prisma.EmployeeCompensationWhereInput => ({
  status: { in: ["current", "scheduled"] },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
});

export const lockSalaryTemplate = (
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  entityId: string,
  templateId: string,
) =>
  tx.$queryRawUnsafe(
    "SELECT id FROM hrms_ce_salary_templates WHERE entityId = ? AND id = ? FOR UPDATE",
    entityId,
    templateId,
  );

export const decimalToString = (
  value: { toString(): string } | number | string | null | undefined,
) => {
  if (value === null || value === undefined) return null;
  return String(value);
};

const decimalText = (value: { toString(): string } | string) => {
  const text = String(value).trim().replace(/,/g, "");
  if (!text || text === "[object Object]") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

export const decimalToNumber = (
  value: { toString(): string } | number | string | null | undefined,
): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  // Decimal values can implement valueOf() with a number that is not the
  // displayed amount. The text form is what was stored and what people compare.
  return decimalText(value);
};

export const toDateOnly = (value: Date | string) => {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
};

export const parseDateOnly = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date;
};

/** Same window as GET /compensations/for-period: version overlaps [from, to]. */
export const compensationOverlapsPeriod = (
  effectiveFrom: string,
  effectiveTo: string | null,
  from: string,
  to: string,
) => effectiveFrom <= to && (effectiveTo === null || effectiveTo >= from);

export const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
};

export const isComponentType = (value: string): value is ComponentType =>
  (COMPONENT_TYPES as readonly string[]).includes(value);

export const isCalculationMethod = (value: string): value is CalculationMethod =>
  (CALCULATION_METHODS as readonly string[]).includes(value);
