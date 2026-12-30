import { maskValue, type ResolvedFieldPolicy } from "../../lib/field-sensitivity.js";
import { hasAutomaticEmployeePf, isEmployeePf } from "./employee-pf.js";
import { filterPayslipNotes } from "./payslip-notes.js";
import { decimalToNumber, toDateOnly } from "./payroll.helpers.js";
import { storedLineChanges } from "./payslip-calc.js";
import type { TdsWorking } from "./salary-tds.js";
import {
  isFinalSettlement,
  maskAccountNumber,
  periodKey,
  periodLabel,
} from "./payroll-run.rules.js";

type Money = { toString(): string } | number | null;
const money = (value: Money) => decimalToNumber(value) ?? 0;
const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

export type RunStatusCounts = {
  draft: number;
  finalized: number;
  published: number;
  skipped: number;
};

export type RunCurrencyTotals = {
  currency: string;
  grossEarnings: number;
  totalDeductions: number;
  reimbursementTotal: number;
  employerContributions: number;
  netPay: number;
};

/**
 * `employees` is everyone on the payroll who is not skipped; `paid` counts only
 * published payslips. Money is kept per currency because salaries can differ.
 */
export type RunTotals = {
  employees: number;
  paid: number;
  byCurrency: RunCurrencyTotals[];
};

/** Payroll is complete once nobody is left in draft or finalized and someone was paid. */
export const runStage = (counts: RunStatusCounts) => {
  if (counts.draft + counts.finalized + counts.published + counts.skipped === 0) return "empty";
  if (counts.draft > 0) return "in_progress";
  if (counts.finalized > 0) return "ready_to_publish";
  return counts.published > 0 ? "published" : "in_progress";
};

export const serializeMissingMonth = (row: { year: number; month: number; closed: boolean }) => ({
  month: periodKey(row.year, row.month),
  label: periodLabel(row.year, row.month),
  closed: row.closed,
});

export const serializeRun = (
  run: {
    id: string;
    periodYear: number;
    periodMonth: number;
    periodStart: Date;
    periodEnd: Date;
    currency: string;
    excluded: unknown;
    calculatedAt: Date;
    createdAt: Date;
  },
  counts: RunStatusCounts,
  totals: RunTotals,
) => ({
  id: run.id,
  year: run.periodYear,
  month: run.periodMonth,
  label: periodLabel(run.periodYear, run.periodMonth),
  periodStart: toDateOnly(run.periodStart),
  periodEnd: toDateOnly(run.periodEnd),
  currency: run.currency,
  stage: runStage(counts),
  counts,
  totals,
  excluded: Array.isArray(run.excluded) ? run.excluded : [],
  calculatedAt: iso(run.calculatedAt),
  createdAt: iso(run.createdAt),
});

type PayslipRow = {
  id: string;
  runId: string;
  membershipId: string;
  status: string;
  currency: string;
  daysInPeriod: number;
  employedDays: Money;
  unpaidLeaveDays: Money;
  manualLopDays: Money;
  extraDays?: Money;
  excludedComponentIds?: unknown;
  unassignedDays: Money;
  paidDays: Money;
  monthlyCtc: Money;
  grossEarnings: Money;
  totalDeductions: Money;
  reimbursementTotal: Money;
  employerContributions: Money;
  lopAmount: Money;
  netPay: Money;
  employee: unknown;
  notes: unknown;
  skipReason: string | null;
  calculatedAt: Date;
  finalizedAt: Date | null;
  publishedAt: Date | null;
};

export type PayslipEmployee = {
  name: string;
  email: string | null;
  employeeNumber: string | null;
  department: string | null;
  designation: string | null;
  employmentType: string | null;
  workLocation: string | null;
  joinedOn: string | null;
  lastWorkingDay: string | null;
  /** The last working day is a move to another entity, saved when the payslip was calculated. */
  moved?: boolean;
};

const EMPLOYEE_FIELDS = [
  "name",
  "email",
  "employeeNumber",
  "department",
  "designation",
  "employmentType",
  "workLocation",
  "joinedOn",
  "lastWorkingDay",
] as const;

/** Only the display fields; the frozen tax and bank ids never leave through here. */
export const payslipEmployee = (value: unknown): PayslipEmployee => {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof source[key] === "string" ? (source[key] as string) : null);
  const employee = Object.fromEntries(EMPLOYEE_FIELDS.map((key) => [key, text(key)]));
  return {
    ...employee,
    name: text("name") ?? "",
    ...(source.moved === true ? { moved: true } : {}),
  } as PayslipEmployee;
};

/**
 * Tax ids, bank details and the employer header as they were when the payslip
 * was finalized, so a later profile or company edit does not rewrite it.
 */
export type PayslipFrozen = {
  identity: NonNullable<PayslipIdentitySource>;
  company: Omit<PayslipCompany, "entityName" | "logoUrl"> &
    Partial<Pick<PayslipCompany, "entityName" | "logoUrl">>;
};

export const payslipFrozen = (employee: unknown): PayslipFrozen | null => {
  const frozen = (employee as { frozen?: unknown } | null)?.frozen;
  if (!frozen || typeof frozen !== "object") return null;
  const value = frozen as Partial<PayslipFrozen>;
  return value.identity && value.company ? (value as PayslipFrozen) : null;
};

const CONTRACTOR_TYPES = new Set([
  "contract",
  "contractor",
  "contractual",
  "contract employee",
  "independent contractor",
  "consultant",
]);

export const payslipDocumentKind = (employmentType: string | null) =>
  CONTRACTOR_TYPES.has(
    employmentType
      ?.trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, " ") ?? "",
  )
    ? ("payment_advice" as const)
    : ("payslip" as const);

export const serializePayslipSummary = (row: PayslipRow) => {
  const employee = payslipEmployee(row.employee);
  return {
    id: row.id,
    runId: row.runId,
    membershipId: row.membershipId,
    status: row.status,
    currency: row.currency,
    employee,
    documentKind: payslipDocumentKind(employee.employmentType),
    daysInPeriod: row.daysInPeriod,
    employedDays: money(row.employedDays),
    unpaidLeaveDays: money(row.unpaidLeaveDays),
    manualLopDays: money(row.manualLopDays),
    extraDays: money(row.extraDays ?? 0),
    excludedComponentIds: Array.isArray(row.excludedComponentIds)
      ? row.excludedComponentIds.filter((id): id is string => typeof id === "string")
      : [],
    unassignedDays: money(row.unassignedDays),
    paidDays: money(row.paidDays),
    monthlyCtc: money(row.monthlyCtc),
    grossEarnings: money(row.grossEarnings),
    totalDeductions: money(row.totalDeductions),
    reimbursementTotal: money(row.reimbursementTotal),
    employerContributions: money(row.employerContributions),
    lopAmount: money(row.lopAmount),
    netPay: money(row.netPay),
    notes: Array.isArray(row.notes) ? (row.notes as Array<{ code: string; message: string }>) : [],
    skipReason: row.skipReason,
    calculatedAt: iso(row.calculatedAt),
    finalizedAt: iso(row.finalizedAt),
    publishedAt: iso(row.publishedAt),
  };
};

export type PayslipIdentitySource = {
  taxIdentifier: string | null;
  uan: string | null;
  pfNumber: string | null;
  esicNumber: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankCode: string | null;
} | null;

const IDENTITY_POLICY_KEYS = {
  taxIdentifier: "profile.taxIdentifier",
  uan: "profile.uan",
  pfNumber: "profile.pfNumber",
  esicNumber: "profile.esicNumber",
  bankCode: "profile.bankCode",
} as const;

/**
 * Tax and bank ids are read live from the profile rather than stored on the payslip.
 * The employee sees their own; anyone else sees them masked unless they may reveal
 * sensitive fields. The account number is always shortened to its last four digits.
 */
export const payslipIdentity = (
  profile: PayslipIdentitySource,
  options: { policies: ResolvedFieldPolicy[]; reveal: boolean },
) => {
  const policyByKey = new Map(options.policies.map((policy) => [policy.key, policy]));
  const field = (key: keyof typeof IDENTITY_POLICY_KEYS) => {
    const value = profile?.[key]?.trim() || null;
    if (!value || options.reveal) return value;
    const policy = policyByKey.get(IDENTITY_POLICY_KEYS[key]);
    if (!policy?.sensitive) return value;
    return maskValue(value, policy.maskPattern, policy.maskFirstN);
  };
  return {
    taxIdentifier: field("taxIdentifier"),
    uan: field("uan"),
    pfNumber: field("pfNumber"),
    esicNumber: field("esicNumber"),
    bankCode: field("bankCode"),
    bankName: profile?.bankName?.trim() || null,
    bankAccount: maskAccountNumber(profile?.bankAccountNumber),
  };
};

export type PayslipIdentity = ReturnType<typeof payslipIdentity>;

export type PayslipCompany = {
  entityName: string;
  logoUrl: string | null;
  name: string;
  addressLines: string[];
  taxId: string | null;
};

export const payslipCompany = (org: {
  name: string;
  logoUrl: string | null;
  legalName: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
  taxId: string | null;
}): PayslipCompany => {
  const cityLine = [org.city, org.postalCode].filter(Boolean).join(" ");
  return {
    entityName: org.name,
    logoUrl: org.logoUrl,
    name: org.legalName?.trim() || org.name,
    addressLines: [
      org.addressLine1,
      org.addressLine2,
      [cityLine, org.country].filter(Boolean).join(", "),
    ]
      .map((line) => line?.trim() ?? "")
      .filter(Boolean),
    taxId: org.taxId?.trim() || null,
  };
};

export const serializePayslipDetail = (
  row: PayslipRow & {
    entityId: string;
    documentTitle: string | null;
    lineChanges?: unknown;
    tds?: unknown;
    run: { periodYear: number; periodMonth: number; periodStart: Date; periodEnd: Date };
    items: Array<{
      id: string;
      section: string;
      source: string;
      label: string;
      componentId: string | null;
      sourceId: string | null;
      payFrequency: string | null;
      monthlyRate: Money;
      amount: Money;
      taxable: boolean;
      sortOrder: number;
    }>;
    adjustments: Array<{
      id: string;
      kind: string;
      label: string;
      amount: Money;
      taxable: boolean;
      note: string | null;
      arrearsFor: string | null;
      instalment?: number | null;
      instalments?: number | null;
      recurring?: { totalMonths: number } | null;
      createdAt: Date;
    }>;
  },
  extra: {
    identity: PayslipIdentity;
    company: PayslipCompany;
    authorizedBy: { name: string; designation: string | null } | null;
  },
) => {
  const summary = serializePayslipSummary(row);
  const lines = row.items.map((item) => ({ ...item, amount: money(item.amount) }));
  const start = toDateOnly(row.run.periodStart);
  const end = toDateOnly(row.run.periodEnd);
  return {
    ...summary,
    finalSettlement: isFinalSettlement(
      summary.employee.lastWorkingDay,
      { start, end },
      summary.employee.moved,
    ),
    notes: filterPayslipNotes(summary.notes, lines),
    tds: (row.tds ?? null) as TdsWorking | null,
    ...(row.status === "draft"
      ? {
          automaticEmployeePf: hasAutomaticEmployeePf(lines),
        }
      : {}),
    period: {
      year: row.run.periodYear,
      month: row.run.periodMonth,
      label: periodLabel(row.run.periodYear, row.run.periodMonth),
      start,
      end,
    },
    items: [...row.items]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((item) => ({
        id: item.id,
        section: item.section,
        source: item.source,
        label: item.label,
        componentId: item.componentId,
        sourceId: item.sourceId,
        payFrequency: item.payFrequency,
        monthlyRate: item.monthlyRate === null ? null : money(item.monthlyRate),
        amount: money(item.amount),
        taxable: item.taxable,
      })),
    lineChanges: storedLineChanges(row.lineChanges),
    // Removed arrears stay behind at zero so a recalculation does not add them back.
    adjustments: row.adjustments
      .filter((adjustment) => money(adjustment.amount) > 0)
      .map((adjustment) => ({
        id: adjustment.id,
        kind: adjustment.kind,
        label: adjustment.label,
        amount: money(adjustment.amount),
        taxable: adjustment.taxable,
        note: adjustment.note,
        arrearsFor: adjustment.arrearsFor,
        // Which instalments of a repeating line this is, for Finance's view.
        repeat: adjustment.recurring
          ? {
              instalment: adjustment.instalment ?? 1,
              instalments: adjustment.instalments ?? 1,
              totalMonths: adjustment.recurring.totalMonths,
            }
          : null,
        createdAt: iso(adjustment.createdAt),
        ...(row.status === "draft"
          ? { employeePf: adjustment.kind === "deduction" && isEmployeePf(adjustment.label) }
          : {}),
      })),
    identity: extra.identity,
    company: extra.company,
    documentTitle:
      row.documentTitle ??
      (summary.documentKind === "payment_advice" ? "Payment Advice" : "Payslip"),
    authorizedBy: extra.authorizedBy,
    entityId: row.entityId,
  };
};

export type PayslipDetail = ReturnType<typeof serializePayslipDetail>;
