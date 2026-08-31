import { humanAuditDescription } from "../../lib/audit.js";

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

export const serializeAuditLog = (row: AuditRecord) => {
  const changedFields = asStringArray(row.changedFields);
  const previousValues = asRecord(row.previousValues);
  const updatedValues = asRecord(row.updatedValues);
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
