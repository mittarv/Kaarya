import { humanAuditDescription } from "../../lib/audit.js";
import { maskValue, type ResolvedFieldPolicy } from "../../lib/field-sensitivity.js";

type AuditRecord = {
  id: bigint | number | string;
  organizationId: string;
  actorUserId: string | null;
  actorName: string;
  actorType: string;
  action: string;
  module: string;
  feature: string;
  description: string | null;
  resourceType: string;
  resourceId: string;
  status: string;
  source: string;
  changedFields: unknown;
  previousValues: unknown;
  updatedValues: unknown;
  metadata: unknown;
  createdAt: Date;
};

const asStringArray = (value: unknown) =>
  Array.isArray(value) ? value.map((entry) => String(entry)) : [];

const asRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Activity values for fields the entity marks sensitive are masked for every viewer.
 * Reveal stays on the people screens, where each reveal is logged.
 */
const maskSensitiveValues = (
  values: Record<string, unknown>,
  policies: ResolvedFieldPolicy[],
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const policy = policies.find(
      (entry) => entry.sensitive && (entry.key === key || entry.key === `profile.${key}`),
    );
    if (!policy || value === null || value === undefined || value === "[redacted]") {
      out[key] = value;
      continue;
    }
    out[key] = maskValue(String(value), policy.maskPattern, policy.maskFirstN) ?? "[redacted]";
  }
  return out;
};

export const serializeAuditLog = (row: AuditRecord, policies: ResolvedFieldPolicy[]) => {
  const changedFields = asStringArray(row.changedFields);
  const previousValues = maskSensitiveValues(asRecord(row.previousValues), policies);
  const updatedValues = maskSensitiveValues(asRecord(row.updatedValues), policies);
  return {
    id: String(row.id),
    organizationId: row.organizationId,
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    actorType: row.actorType,
    action: row.action,
    module: row.module,
    feature: row.feature,
    description:
      row.description ||
      humanAuditDescription({
        action: row.action,
        entityType: row.resourceType,
        changedFields,
      }),
    entityType: row.resourceType,
    entityId: row.resourceId,
    status: row.status,
    source: row.source,
    changedFields,
    previousValues,
    updatedValues,
    metadata: asRecord(row.metadata),
    createdAt: row.createdAt.toISOString(),
  };
};

export const auditCsvHeader = [
  "id",
  "createdAt",
  "actorName",
  "module",
  "feature",
  "action",
  "entityType",
  "entityId",
  "description",
  "status",
] as const;

export const auditCsvRow = (row: {
  id: string;
  createdAt: string;
  actorName: string;
  module: string;
  feature: string;
  action: string;
  entityType: string;
  entityId: string;
  description: string;
  status: string;
}) =>
  [
    row.id,
    row.createdAt,
    row.actorName,
    row.module,
    row.feature,
    row.action,
    row.entityType,
    row.entityId,
    row.description,
    row.status,
  ]
    .map((value) => {
      let text = String(value ?? "");
      if (/^[=+\-@]/.test(text)) {
        text = `'${text}`;
      }
      return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    })
    .join(",");
