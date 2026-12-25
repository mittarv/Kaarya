import { currentTaxYear, salaryTdsId, taxYearLabel, tdsSettingsFor } from "./salary-tds.js";
import {
  professionalTaxId,
  professionalTaxSlabsFor,
  professionalTaxStateFor,
} from "./professional-tax.js";
import { isEmployeePf } from "./employee-pf.js";
import { decimalToString, toDateOnly } from "./payroll.helpers.js";

export const serializeAdjustmentComponent = (row: { name: string; componentType: string }) => ({
  name: row.name,
  componentType: row.componentType,
  employeePf: row.componentType === "deduction" && isEmployeePf(row.name),
});

/** This tax year's TDS settings and the next one's, which Finance can prepare early. */
const tdsYears = (stored: unknown) =>
  [currentTaxYear(), currentTaxYear() + 1].map((year) => ({
    year,
    label: taxYearLabel(year),
    ...tdsSettingsFor(stored, year),
  }));

export const serializeSalaryComponent = (row: {
  entityId?: string;
  tdsSettings?: unknown;
  id: string;
  name: string;
  code: string | null;
  componentType: string;
  calculationMethod: string;
  defaultPercent: { toString(): string } | null;
  defaultAmount: { toString(): string } | null;
  defaultFormula?: string | null;
  appliesIn?: string | null;
  appliesToAll?: boolean;
  variablePay?: boolean;
  prorate?: boolean;
  referenceComponentId?: string | null;
  taxable: boolean;
  payFrequency: string;
  status: string;
  sortOrder: number;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: row.id,
  ...(row.entityId && row.id === salaryTdsId(row.entityId)
    ? { isSalaryTds: true, tdsYears: tdsYears(row.tdsSettings) }
    : { isSalaryTds: false }),
  ...(row.entityId && row.id === professionalTaxId(row.entityId)
    ? {
        professionalTaxSlabs: professionalTaxSlabsFor(row.tdsSettings),
        professionalTaxState: professionalTaxStateFor(row.tdsSettings),
      }
    : {}),
  name: row.name,
  code: row.code,
  componentType: row.componentType,
  calculationMethod: row.calculationMethod,
  defaultPercent: decimalToString(row.defaultPercent),
  defaultAmount: decimalToString(row.defaultAmount),
  defaultFormula: row.defaultFormula ?? null,
  appliesIn: row.appliesIn === "payroll" ? "payroll" : "structure",
  appliesToAll: row.appliesToAll ?? true,
  variablePay: row.variablePay ?? false,
  prorate: row.prorate ?? true,
  referenceComponentId: row.referenceComponentId ?? null,
  taxable: row.taxable,
  payFrequency: row.payFrequency,
  status: row.status,
  sortOrder: row.sortOrder,
  description: row.description,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const serializeTemplateLine = (row: {
  id: string;
  componentId: string;
  calculationMethod: string;
  percent: { toString(): string } | null;
  amount: { toString(): string } | null;
  formula?: string | null;
  referenceComponentId: string | null;
  sortOrder: number;
  component?: {
    id: string;
    name: string;
    code?: string | null;
    componentType: string;
    status: string;
    taxable: boolean;
    payFrequency?: string;
    appliesIn?: string | null;
  };
}) => ({
  id: row.id,
  componentId: row.componentId,
  calculationMethod: row.calculationMethod,
  percent: decimalToString(row.percent),
  amount: decimalToString(row.amount),
  formula: row.formula ?? null,
  referenceComponentId: row.referenceComponentId,
  sortOrder: row.sortOrder,
  component: row.component
    ? {
        id: row.component.id,
        name: row.component.name,
        code: row.component.code ?? null,
        componentType: row.component.componentType,
        status: row.component.status,
        taxable: row.component.taxable,
        payFrequency: row.component.payFrequency ?? "monthly",
        appliesIn: row.component.appliesIn === "payroll" ? "payroll" : "structure",
      }
    : undefined,
});

export const serializeSalaryTemplate = (
  row: {
    id: string;
    name: string;
    documentTitle: string | null;
    description: string | null;
    status: string;
    currency: string;
    salaryGradeId: string | null;
    version: number;
    createdAt: Date;
    updatedAt: Date;
    lines?: Array<Parameters<typeof serializeTemplateLine>[0]>;
  },
  extras?: { lineCount?: number },
) => ({
  id: row.id,
  name: row.name,
  documentTitle: row.documentTitle,
  description: row.description,
  status: row.status,
  currency: row.currency,
  salaryGradeId: row.salaryGradeId,
  version: row.version,
  lineCount: extras?.lineCount ?? row.lines?.length ?? 0,
  lines: row.lines?.map(serializeTemplateLine),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const serializeCompensationLine = (row: {
  id: string;
  componentId: string;
  componentNameSnapshot: string;
  componentType: string;
  calculationMethod: string;
  percent: { toString(): string } | null;
  formula?: string | null;
  referenceComponentId: string | null;
  annualAmount: { toString(): string };
  taxable: boolean;
  payFrequency?: string;
  sortOrder: number;
}) => ({
  id: row.id,
  componentId: row.componentId,
  componentName: row.componentNameSnapshot,
  componentType: row.componentType,
  calculationMethod: row.calculationMethod,
  percent: decimalToString(row.percent),
  formula: row.formula ?? null,
  referenceComponentId: row.referenceComponentId,
  annualAmount: decimalToString(row.annualAmount),
  taxable: row.taxable,
  payFrequency: row.payFrequency ?? "monthly",
  sortOrder: row.sortOrder,
});

/** Template version a compensation was calculated from, when the snapshot records it. */
const snapshotVersion = (snapshot: unknown): number | null => {
  if (!snapshot || typeof snapshot !== "object") return null;
  const version = (snapshot as { version?: unknown }).version;
  return typeof version === "number" ? version : null;
};

export const serializeCompensation = (row: {
  id: string;
  membershipId: string;
  templateId: string;
  templateNameSnapshot: string;
  templateSnapshot?: unknown;
  annualCtc: { toString(): string };
  currency: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  status: string;
  changeReason: string | null;
  createdByUserId: string;
  supersedesId: string | null;
  createdAt: Date;
  updatedAt: Date;
  optionalPayrollIds?: unknown;
  lines?: Array<Parameters<typeof serializeCompensationLine>[0]>;
  membership?: {
    id: string;
    user?: { firstName: string; lastName: string; email: string };
    employeeNumber?: string | null;
  };
}) => ({
  id: row.id,
  membershipId: row.membershipId,
  templateId: row.templateId,
  templateName: row.templateNameSnapshot,
  templateVersion: snapshotVersion(row.templateSnapshot),
  annualCtc: decimalToString(row.annualCtc),
  currency: row.currency,
  effectiveFrom: toDateOnly(row.effectiveFrom),
  effectiveTo: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
  status: row.status,
  changeReason: row.changeReason,
  createdByUserId: row.createdByUserId,
  supersedesId: row.supersedesId,
  optionalPayrollIds: Array.isArray(row.optionalPayrollIds) ? row.optionalPayrollIds : [],
  lines: row.lines?.map(serializeCompensationLine),
  employee: row.membership
    ? {
        membershipId: row.membership.id,
        employeeNumber: row.membership.employeeNumber ?? null,
        name: row.membership.user
          ? `${row.membership.user.firstName} ${row.membership.user.lastName}`.trim()
          : null,
        email: row.membership.user?.email ?? null,
      }
    : undefined,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
