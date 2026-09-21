import type {
  ExitCaseRecord,
  ExitFieldDefinitionRecord,
  ExitFieldValueRecord,
} from "./exit.types.js";

const personName = (user?: { firstName: string; lastName: string; email: string } | null) =>
  user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;

export const serializeFieldDefinition = (def: ExitFieldDefinitionRecord) => ({
  id: def.id,
  organizationId: def.organizationId,
  key: def.key,
  label: def.label,
  fieldType: def.fieldType,
  appliesTo: def.appliesTo,
  required: def.required,
  options: (def.optionsJson as string[] | null) ?? [],
  visibility: def.visibility,
  isLocked: def.isLocked,
  isActive: def.isActive,
  displayOrder: def.displayOrder,
  version: def.version,
  createdAt: def.createdAt.toISOString(),
  updatedAt: def.updatedAt.toISOString(),
});

export const serializeFieldValue = (val: ExitFieldValueRecord) => {
  let resolvedValue: unknown = val.valueText;
  if (val.valueNumber !== null && val.valueNumber !== undefined) {
    resolvedValue = Number(val.valueNumber);
  } else if (val.valueDate !== null && val.valueDate !== undefined) {
    resolvedValue =
      val.valueDate instanceof Date
        ? val.valueDate.toISOString().slice(0, 10)
        : String(val.valueDate);
  } else if (val.valueBool !== null && val.valueBool !== undefined) {
    resolvedValue = val.valueBool;
  }

  return {
    id: val.id,
    fieldDefinitionId: val.fieldDefinitionId,
    key: val.definition?.key ?? "",
    label: val.definition?.label ?? "",
    fieldType: val.definition?.fieldType ?? "text",
    visibility: val.definition?.visibility ?? "operations",
    value: resolvedValue,
    documentId: val.documentId,
    document: val.document
      ? {
          id: val.document.id,
          title: val.document.title,
          fileName: val.document.fileName,
          fileSize: val.document.fileSize,
          mimeType: val.document.mimeType,
        }
      : null,
  };
};

export const serializeExitCase = (
  exitCase: ExitCaseRecord,
  options: { callerIsOps: boolean } = { callerIsOps: false },
) => {
  const visibleValues = (exitCase.fieldValues || [])
    .filter((v) => {
      if (options.callerIsOps) return true;
      const vis = v.definition?.visibility ?? "operations";
      return vis === "employee" || vis === "both";
    })
    .map(serializeFieldValue);

  return {
    id: exitCase.id,
    organizationId: exitCase.organizationId,
    membershipId: exitCase.membershipId,
    employee: exitCase.membership
      ? {
          id: exitCase.membership.id,
          name: personName(exitCase.membership.user) ?? "Unknown",
          email: exitCase.membership.user.email,
          employeeNumber: exitCase.membership.employeeNumber,
          employmentStatus: exitCase.membership.employmentStatus,
          department: exitCase.membership.department?.name ?? null,
          designation: exitCase.membership.designation?.name ?? null,
        }
      : null,
    exitType: exitCase.exitType,
    status: exitCase.status,
    lastWorkingDay: exitCase.lastWorkingDay
      ? exitCase.lastWorkingDay.toISOString().slice(0, 10)
      : null,
    noticeApplicable: exitCase.noticeApplicable,
    noticeDays: exitCase.noticeDays,
    fieldConfigVersion: exitCase.fieldConfigVersion,
    initiatedBy: {
      id: exitCase.initiatedByMembershipId,
      name: personName(exitCase.initiatedBy?.user),
    },
    acknowledgedBy: exitCase.acknowledgedByMembershipId
      ? {
          id: exitCase.acknowledgedByMembershipId,
          name: personName(exitCase.acknowledgedBy?.user),
        }
      : null,
    acknowledgedAt: exitCase.acknowledgedAt?.toISOString() ?? null,
    closedBy: exitCase.closedByMembershipId
      ? {
          id: exitCase.closedByMembershipId,
          name: personName(exitCase.closedBy?.user),
        }
      : null,
    closedAt: exitCase.closedAt?.toISOString() ?? null,
    fieldValues: visibleValues,
    clearanceSummary: exitCase.clearanceRun
      ? {
          id: exitCase.clearanceRun.id,
          status: exitCase.clearanceRun.status,
          totalItems: exitCase.clearanceRun.items.length,
          completedItems: exitCase.clearanceRun.items.filter(
            (i) => i.status === "done" || i.status === "waived",
          ).length,
          pendingRequired: exitCase.clearanceRun.items.filter(
            (i) => i.required && i.status === "pending",
          ).length,
        }
      : null,
    settlementSummary: exitCase.settlementCase
      ? {
          id: exitCase.settlementCase.id,
          status: exitCase.settlementCase.status,
        }
      : null,
    createdAt: exitCase.createdAt.toISOString(),
    updatedAt: exitCase.updatedAt.toISOString(),
  };
};
