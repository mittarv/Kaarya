import { readExitJsonArray } from "./exit-json.js";
import { normalizeExitCaseStatus } from "./exit.types.js";
import type {
  ExitCaseRecord,
  ExitFieldDefinitionRecord,
  ExitFieldValueRecord,
} from "./exit.types.js";
import { serializeClearanceRun } from "./serialize-clearance.js";
import { serializeSettlementCase } from "./serialize-settlement.js";
import type { ClearanceRunRecord } from "./clearance.types.js";
import type { SettlementCaseRecord } from "./settlement.types.js";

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
  options: readExitJsonArray(def.optionsJson).filter(
    (option): option is string => typeof option === "string",
  ),
  visibility: def.visibility,
  isLocked: def.isLocked,
  isActive: def.isActive,
  displayOrder: def.displayOrder,
  version: def.version,
  createdAt: def.createdAt.toISOString(),
  updatedAt: def.updatedAt.toISOString(),
});

export const serializeFieldValue = (val: ExitFieldValueRecord) => {
  const valueDate =
    val.valueDate !== null && val.valueDate !== undefined
      ? val.valueDate instanceof Date
        ? val.valueDate.toISOString().slice(0, 10)
        : String(val.valueDate)
      : null;

  return {
    id: val.id,
    fieldDefinitionId: val.fieldDefinitionId,
    key: val.definition?.key ?? "",
    label: val.definition?.label ?? "",
    fieldType: val.definition?.fieldType ?? "text",
    visibility: val.definition?.visibility ?? "operations",
    definition: val.definition
      ? serializeFieldDefinition(val.definition)
      : {
          id: val.fieldDefinitionId,
          organizationId: "",
          key: "",
          label: "",
          fieldType: "text",
          appliesTo: "both",
          required: false,
          options: [],
          visibility: "operations",
          isLocked: false,
          isActive: true,
          displayOrder: 0,
          version: 1,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
    valueText: val.valueText,
    valueNumber:
      val.valueNumber !== null && val.valueNumber !== undefined ? Number(val.valueNumber) : null,
    valueDate,
    valueBool: val.valueBool ?? null,
    value:
      val.valueNumber !== null && val.valueNumber !== undefined
        ? Number(val.valueNumber)
        : valueDate !== null
          ? valueDate
          : val.valueBool !== null && val.valueBool !== undefined
            ? val.valueBool
            : val.valueText,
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

const bypassableStages = new Set(["acknowledged", "notice", "clearance", "settlement"]);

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
    status: normalizeExitCaseStatus(exitCase.status),
    lastWorkingDay: exitCase.lastWorkingDay
      ? exitCase.lastWorkingDay.toISOString().slice(0, 10)
      : null,
    noticeStartsOn: exitCase.noticeStartsOn
      ? exitCase.noticeStartsOn.toISOString().slice(0, 10)
      : null,
    noticeApplicable: exitCase.noticeApplicable,
    noticeDays: exitCase.noticeDays,
    fieldConfigVersion: exitCase.fieldConfigVersion,
    initiatedBy: {
      id: exitCase.initiatedByMembershipId,
      name: exitCase.initiatedByMembershipId
        ? personName(exitCase.initiatedBy?.user)
        : "Organization Superadmin",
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
    bypassedStages: readExitJsonArray(exitCase.bypassedStages).filter(
      (stage): stage is string => typeof stage === "string" && bypassableStages.has(stage),
    ),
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
    // Full nested objects for Ops case detail (checklist + settlement form).
    clearanceRun: exitCase.clearanceRun
      ? serializeClearanceRun({
          id: exitCase.clearanceRun.id,
          exitCaseId: exitCase.clearanceRun.exitCaseId ?? exitCase.id,
          status: exitCase.clearanceRun.status as ClearanceRunRecord["status"],
          completedAt: exitCase.clearanceRun.completedAt ?? null,
          completedByMembershipId: exitCase.clearanceRun.completedByMembershipId ?? null,
          items: (exitCase.clearanceRun.items || []).map((item) => ({
            id: item.id,
            runId: item.runId ?? exitCase.clearanceRun!.id,
            title: item.title,
            description: item.description ?? null,
            required: item.required,
            status: item.status as "pending" | "done" | "waived",
            actorMembershipId: item.actorMembershipId ?? null,
            actionNote: item.actionNote ?? null,
            createdAt: item.createdAt ?? exitCase.createdAt,
            updatedAt: item.updatedAt ?? exitCase.updatedAt,
            actor: item.actor ?? null,
          })),
          completedBy: exitCase.clearanceRun.completedBy ?? null,
        })
      : null,
    settlementCase: exitCase.settlementCase
      ? serializeSettlementCase({
          id: exitCase.settlementCase.id,
          exitCaseId: exitCase.settlementCase.exitCaseId ?? exitCase.id,
          status: exitCase.settlementCase.status as SettlementCaseRecord["status"],
          notes: exitCase.settlementCase.notes ?? null,
          amountsJson:
            (exitCase.settlementCase.amountsJson as SettlementCaseRecord["amountsJson"]) ?? null,
          completedAt: exitCase.settlementCase.completedAt ?? null,
          completedByMembershipId: exitCase.settlementCase.completedByMembershipId ?? null,
          documentId: exitCase.settlementCase.documentId ?? null,
          createdAt: exitCase.settlementCase.createdAt ?? exitCase.createdAt,
          updatedAt: exitCase.settlementCase.updatedAt ?? exitCase.updatedAt,
          completedBy: exitCase.settlementCase.completedBy ?? null,
          document: exitCase.settlementCase.document ?? null,
        })
      : null,
    createdAt: exitCase.createdAt.toISOString(),
    updatedAt: exitCase.updatedAt.toISOString(),
  };
};
