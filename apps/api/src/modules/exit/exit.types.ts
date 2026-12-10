export type ExitType = "voluntary" | "offboarding";

export type ExitCaseStatus =
  "draft" | "acknowledged" | "notice" | "clearance" | "settlement" | "closed";

export function normalizeExitCaseStatus<T extends string>(status: T): T | "notice" {
  return status.toLowerCase() === "notice_period" ? "notice" : status;
}

export type ExitFieldType =
  "text" | "textarea" | "date" | "dropdown" | "file" | "checkbox" | "number" | "system_readonly";

export type ExitFieldAppliesTo = "voluntary" | "offboarding" | "both";

export type ExitFieldVisibility = "employee" | "operations" | "both";

export type ExitFieldDefinitionRecord = {
  id: string;
  organizationId: string;
  key: string;
  label: string;
  fieldType: ExitFieldType;
  appliesTo: ExitFieldAppliesTo;
  required: boolean;
  optionsJson: string[] | null;
  visibility: ExitFieldVisibility;
  isLocked: boolean;
  isActive: boolean;
  displayOrder: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

export type ExitFieldValueRecord = {
  id: string;
  exitCaseId: string;
  fieldDefinitionId: string;
  valueText: string | null;
  valueNumber: unknown;
  valueDate: Date | null;
  valueBool: boolean | null;
  documentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  definition?: ExitFieldDefinitionRecord;
  document?: {
    id: string;
    title: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
};

export type ExitCaseRecord = {
  id: string;
  organizationId: string;
  membershipId: string;
  exitType: ExitType;
  status: ExitCaseStatus;
  lastWorkingDay: Date | null;
  noticeStartsOn?: Date | null;
  noticeApplicable: boolean;
  noticeDays: number | null;
  initiatedByMembershipId: string | null;
  acknowledgedByMembershipId: string | null;
  acknowledgedAt: Date | null;
  closedByMembershipId: string | null;
  closedAt: Date | null;
  bypassedStages?: ExitCaseStatus[] | null;
  fieldConfigVersion: number;
  createdAt: Date;
  updatedAt: Date;
  membership?: {
    id: string;
    employeeNumber: string | null;
    employmentStatus: string;
    department?: { id: string; name: string } | null;
    designation?: { id: string; name: string } | null;
    user: { firstName: string; lastName: string; email: string };
  };
  initiatedBy?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
  acknowledgedBy?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
  closedBy?: {
    id: string;
    user: { firstName: string; lastName: string; email: string };
  } | null;
  fieldValues?: ExitFieldValueRecord[];
  clearanceRun?: {
    id: string;
    exitCaseId?: string;
    status: string;
    completedAt?: Date | null;
    completedByMembershipId?: string | null;
    items: Array<{
      id: string;
      runId?: string;
      title: string;
      description?: string | null;
      required: boolean;
      status: string;
      actorMembershipId?: string | null;
      actionNote?: string | null;
      createdAt?: Date;
      updatedAt?: Date;
      actor?: {
        id: string;
        user: { firstName: string; lastName: string; email: string };
      } | null;
    }>;
    completedBy?: {
      id: string;
      user: { firstName: string; lastName: string; email: string };
    } | null;
  } | null;
  settlementCase?: {
    id: string;
    exitCaseId?: string;
    status: string;
    notes?: string | null;
    amountsJson?: Record<string, unknown> | null;
    completedAt?: Date | null;
    completedByMembershipId?: string | null;
    documentId?: string | null;
    createdAt?: Date;
    updatedAt?: Date;
    completedBy?: {
      id: string;
      user: { firstName: string; lastName: string; email: string };
    } | null;
    document?: {
      id: string;
      title: string;
      fileName: string;
      fileSize: number;
      mimeType: string;
    } | null;
  } | null;
};
