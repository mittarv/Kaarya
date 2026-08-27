import type { Prisma } from "./prisma.js";

export const AUDIT_ACTIONS = [
  "CREATE",
  "UPDATE",
  "DELETE",
  "ENABLE",
  "DISABLE",
  "APPROVE",
  "REJECT",
  "SUBMIT",
  "CANCEL",
  "EXPORT",
  "IMPORT",
  "ASSIGN",
  "UNASSIGN",
  "REVEAL",
  "LOGIN",
  "LOGOUT",
  "CONFIGURATION_CHANGE",
  "BALANCE_ADJUSTMENT",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number] | (string & {});

export const AUDIT_STATUSES = ["SUCCESS", "FAILED"] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const SENSITIVE_AUDIT_KEYS = new Set([
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "clientSecret",
  "googleClientSecret",
  "smtpPassword",
  "authorization",
]);

export const sanitizeAuditValues = (value: Record<string, unknown> | null | undefined) => {
  if (!value) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_AUDIT_KEYS.has(key) || /password|secret|token/i.test(key)) {
      out[key] = "[redacted]";
      continue;
    }
    out[key] = entry;
  }
  return out;
};

type AuditInput = {
  organizationId: string;
  actorUserId?: string | null;
  actorName?: string | null;
  actorType?: string;
  action: string;
  entityType: string;
  entityId: string;
  module?: string;
  feature?: string;
  description?: string | null;
  status?: AuditStatus;
  source?: string;
  changedFields?: string[];
  previousValues?: Record<string, unknown> | null;
  updatedValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
};

export const humanAuditDescription = (input: {
  action: string;
  entityType: string;
  changedFields?: string[];
  description?: string | null;
}) => {
  if (input.description?.trim()) {
    return input.description.trim();
  }
  const fields = input.changedFields?.length ? ` (${input.changedFields.join(", ")})` : "";
  return `${input.action.replaceAll("_", " ").toLowerCase()} ${input.entityType.replaceAll("_", " ")}${fields}`;
};

const moduleForEntity = (entityType: string) => {
  if (entityType === "company" || entityType === "audit_settings" || entityType === "audit_log") {
    return "administration";
  }
  if (entityType === "access_role") {
    return "administration";
  }
  return "operations";
};

const featureForEntity = (entityType: string) => {
  switch (entityType) {
    case "company":
      return "company_profile";
    case "department":
    case "job_position":
    case "job_role":
      return "org_structure";
    case "access_role":
      return "access_permissions";
    case "audit_settings":
    case "audit_log":
      return "audit_trail";
    case "membership":
    case "invite":
      return "employee_records";
    default:
      return "general";
  }
};

/** Shared audit logging service — call from any feature instead of writing your own logger. */
export const writeAuditLog = async (
  db: Pick<Prisma.TransactionClient, "auditLog">,
  input: AuditInput,
) => {
  const changedFields = input.changedFields ?? [];
  if (!changedFields.length && !input.description) {
    return null;
  }
  const module = input.module || moduleForEntity(input.entityType);
  const feature = input.feature || featureForEntity(input.entityType);
  const description =
    input.description?.trim() ||
    humanAuditDescription({
      action: input.action,
      entityType: input.entityType,
      changedFields,
    });
  return db.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName || "Unknown",
      actorType: input.actorType || "USER",
      action: input.action,
      module,
      feature,
      description,
      resourceType: input.entityType,
      resourceId: input.entityId,
      status: input.status || "SUCCESS",
      source: input.source || "WEB",
      changedFields,
      previousValues: sanitizeAuditValues(input.previousValues) as Prisma.InputJsonValue,
      updatedValues: sanitizeAuditValues(input.updatedValues) as Prisma.InputJsonValue,
      metadata: input.metadata
        ? (sanitizeAuditValues(input.metadata) as Prisma.InputJsonValue)
        : undefined,
    },
  });
};

/** Preferred contract name for feature teams. */
export const recordAuditEvent = writeAuditLog;

export const actorDisplayName = (
  user?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null,
) => `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email || null;

export const snapshotDiff = (before: Record<string, unknown>, after: Record<string, unknown>) => {
  const changedFields: string[] = [];
  const previousValues: Record<string, unknown> = {};
  const updatedValues: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (SENSITIVE_AUDIT_KEYS.has(key) || /password|secret|token/i.test(key)) {
      continue;
    }
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) {
      continue;
    }
    changedFields.push(key);
    previousValues[key] = before[key] ?? null;
    updatedValues[key] = after[key] ?? null;
  }
  return { changedFields, previousValues, updatedValues };
};
