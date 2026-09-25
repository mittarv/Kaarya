import type { CalculationConfig, EligibilityRule } from "./statutory-calc.js";

const dateOnly = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;
const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

export const serializeLegalEntity = (row: {
  id: string;
  name: string;
  country: string;
  currency: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  _count?: { schemes?: number; assignments?: number };
}) => ({
  id: row.id,
  name: row.name,
  country: row.country,
  currency: row.currency,
  status: row.status,
  schemeCount: row._count?.schemes ?? undefined,
  assignmentCount: row._count?.assignments ?? undefined,
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

export const serializeSchemeVersion = (row: {
  id: string;
  schemeId: string;
  versionLabel: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  calculationConfig: unknown;
  createdAt: Date;
}) => ({
  id: row.id,
  schemeId: row.schemeId,
  versionLabel: row.versionLabel,
  effectiveFrom: dateOnly(row.effectiveFrom),
  effectiveTo: dateOnly(row.effectiveTo),
  calculationConfig: (row.calculationConfig ?? {}) as CalculationConfig,
  createdAt: iso(row.createdAt),
});

export const serializeScheme = (row: {
  id: string;
  legalEntityId: string;
  name: string;
  schemeType: string;
  calculationRule: unknown;
  eligibilityRule: unknown;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  legalEntity?: { id: string; name: string; country: string } | null;
  versions?: Array<{
    id: string;
    schemeId: string;
    versionLabel: string;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    calculationConfig: unknown;
    createdAt: Date;
  }>;
  filings?: Array<{ id: string; frequency: string; dueDay: string; status: string }>;
}) => ({
  id: row.id,
  legalEntityId: row.legalEntityId,
  legalEntity: row.legalEntity
    ? {
        id: row.legalEntity.id,
        name: row.legalEntity.name,
        country: row.legalEntity.country,
      }
    : null,
  name: row.name,
  schemeType: row.schemeType,
  calculationRule: (row.calculationRule ?? null) as CalculationConfig | null,
  eligibilityRule: (row.eligibilityRule ?? null) as EligibilityRule | null,
  status: row.status,
  versions: (row.versions ?? []).map(serializeSchemeVersion),
  filingRequirements: (row.filings ?? []).map((item) => ({
    id: item.id,
    frequency: item.frequency,
    dueDay: item.dueDay,
    status: item.status,
  })),
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

export const serializeFilingRequirement = (row: {
  id: string;
  schemeId: string;
  frequency: string;
  dueDay: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  scheme?: { id: string; name: string; legalEntityId: string } | null;
}) => ({
  id: row.id,
  schemeId: row.schemeId,
  scheme: row.scheme
    ? {
        id: row.scheme.id,
        name: row.scheme.name,
        legalEntityId: row.scheme.legalEntityId,
      }
    : null,
  frequency: row.frequency,
  dueDay: row.dueDay,
  status: row.status,
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

export const serializeFilingRecord = (row: {
  id: string;
  requirementId: string;
  periodStart: Date;
  periodEnd: Date;
  dueDate: Date;
  status: string;
  proofFileName: string | null;
  proofMimeType: string | null;
  proofFileSize: number | null;
  proofStorageKey: string | null;
  filedByUserId: string | null;
  filedAt: Date | null;
  notes: string | null;
  revisesRecordId: string | null;
  createdAt: Date;
  updatedAt: Date;
  requirement?: {
    id: string;
    frequency: string;
    scheme?: { id: string; name: string; legalEntity?: { id: string; name: string } | null } | null;
  } | null;
  filedBy?: { id: string; firstName: string; lastName: string; email: string } | null;
}) => ({
  id: row.id,
  requirementId: row.requirementId,
  periodStart: dateOnly(row.periodStart),
  periodEnd: dateOnly(row.periodEnd),
  dueDate: dateOnly(row.dueDate),
  status: row.status,
  hasProof: Boolean(row.proofStorageKey),
  proofFileName: row.proofFileName,
  proofMimeType: row.proofMimeType,
  proofFileSize: row.proofFileSize,
  filedByUserId: row.filedByUserId,
  filedBy: row.filedBy
    ? {
        id: row.filedBy.id,
        name:
          [row.filedBy.firstName, row.filedBy.lastName].filter(Boolean).join(" ") ||
          row.filedBy.email,
        email: row.filedBy.email,
      }
    : null,
  filedAt: iso(row.filedAt),
  notes: row.notes,
  revisesRecordId: row.revisesRecordId,
  schemeName: row.requirement?.scheme?.name ?? null,
  legalEntityName: row.requirement?.scheme?.legalEntity?.name ?? null,
  frequency: row.requirement?.frequency ?? null,
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

export const serializeLegalEntityAssignment = (row: {
  id: string;
  membershipId: string;
  legalEntityId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  legalEntity?: { id: string; name: string; country: string; currency: string } | null;
}) => ({
  id: row.id,
  membershipId: row.membershipId,
  legalEntityId: row.legalEntityId,
  effectiveFrom: dateOnly(row.effectiveFrom),
  effectiveTo: dateOnly(row.effectiveTo),
  legalEntity: row.legalEntity
    ? {
        id: row.legalEntity.id,
        name: row.legalEntity.name,
        country: row.legalEntity.country,
        currency: row.legalEntity.currency,
      }
    : null,
});

export const legalEntitySnapshot = (row: {
  name: string;
  country: string;
  currency: string;
  status: string;
}) => ({
  name: row.name,
  country: row.country,
  currency: row.currency,
  status: row.status,
});

export const schemeSnapshot = (row: {
  name: string;
  schemeType: string;
  status: string;
  calculationRule: unknown;
  eligibilityRule: unknown;
}) => ({
  name: row.name,
  schemeType: row.schemeType,
  status: row.status,
  calculationRule: row.calculationRule,
  eligibilityRule: row.eligibilityRule,
});
