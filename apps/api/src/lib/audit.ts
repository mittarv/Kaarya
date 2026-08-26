import type { Prisma } from "./prisma.js";

type AuditInput = {
  organizationId: string;
  actorUserId?: string | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  changedFields: string[];
  previousValues?: Record<string, unknown> | null;
  updatedValues?: Record<string, unknown> | null;
};

export const writeAuditLog = async (
  db: Pick<Prisma.TransactionClient, "auditLog">,
  input: AuditInput,
) => {
  if (!input.changedFields.length) {
    return;
  }
  await db.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName || "Unknown",
      action: input.action,
      resourceType: input.entityType,
      resourceId: input.entityId,
      changedFields: input.changedFields,
      previousValues: (input.previousValues ?? {}) as Prisma.InputJsonValue,
      updatedValues: (input.updatedValues ?? {}) as Prisma.InputJsonValue,
    },
  });
};

export const actorDisplayName = (
  user?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null,
) => `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email || null;

export const snapshotDiff = (before: Record<string, unknown>, after: Record<string, unknown>) => {
  const changedFields: string[] = [];
  const previousValues: Record<string, unknown> = {};
  const updatedValues: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) {
      continue;
    }
    changedFields.push(key);
    previousValues[key] = before[key] ?? null;
    updatedValues[key] = after[key] ?? null;
  }
  return { changedFields, previousValues, updatedValues };
};
