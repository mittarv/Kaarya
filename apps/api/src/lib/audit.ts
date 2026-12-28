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
  "passwordhash",
  "otp",
  "codehash",
  "token",
  "accesstoken",
  "refreshtoken",
  "secret",
  "clientsecret",
  "googleclientsecret",
  "smtppassword",
  "authorization",
  "jwt",
  "apikey",
  "databaseurl",
  "cookie",
  "governmentid",
  "bankaccountnumber",
  "bankcode",
  "taxidentifier",
  "uan",
  "pfnumber",
  "esicnumber",
  "annualctc",
  "ctc",
  "salary",
  "annualamount",
  "defaultamount",
  "tdsownpay",
  "tdsowntax",
  "tdspreviouspay",
  "tdsprevioustax",
]);

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|apikey|cookie|jwt|databaseurl|\botp\b/i;

const normalizeAuditKey = (key: string) => key.trim().toLowerCase().replaceAll("_", "");

export const isSensitiveAuditKey = (key: string) => {
  const normalized = normalizeAuditKey(key);
  return SENSITIVE_AUDIT_KEYS.has(normalized) || SENSITIVE_KEY_PATTERN.test(normalized);
};

export const sanitizeAuditValue = (value: unknown): unknown => {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeAuditValue(entry));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveAuditKey(key) ? "[redacted]" : sanitizeAuditValue(entry);
    }
    return out;
  }
  return value;
};

export const sanitizeAuditValues = (value: Record<string, unknown> | null | undefined) => {
  if (!value) {
    return {};
  }
  return sanitizeAuditValue(value) as Record<string, unknown>;
};

/**
 * Leaves routine rows out of the activity log. Some are still written because the profile pages
 * read them; the others are older rows from before the log kept only important actions.
 */
export const importantAuditWhere = {
  NOT: [
    {
      resourceType: {
        in: ["profile_change_ack", "employee_document_backup", "employee_document_backup_resolved"],
      },
    },
    { action: "EXPORT", feature: { in: ["my_profile", "my_payslips"] } },
    { action: "EXPORT", resourceType: "employee_import_batch" },
    {
      action: "EXPORT",
      resourceType: "tax_document",
      description: { startsWith: "Downloaded own " },
    },
  ],
} satisfies Prisma.AuditLogWhereInput;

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
  const entityLabels: Record<string, string> = {
    company: "company",
    department: "department",
    job_role: "job title",
    job_position: "job title",
    access_role: "access role",
    audit_settings: "activity log settings",
    audit_log: "activity log",
    membership: "employee",
    invite: "invite",
    employee_profile: "profile",
    employee_field: "sensitive field",
    employee_document: "document",
  };
  const actionLabels: Record<string, string> = {
    CREATE: "Created",
    UPDATE: "Updated",
    DELETE: "Deleted",
    EXPORT: "Exported",
    CONFIGURATION_CHANGE: "Updated",
    JOB_ROLE_CREATED: "Created",
    JOB_ROLE_UPDATED: "Updated",
    JOB_ROLE_DELETED: "Deleted",
    DEPARTMENT_CREATED: "Created",
    DEPARTMENT_UPDATED: "Updated",
    DEPARTMENT_DELETED: "Deleted",
    MEMBERSHIP_UPDATED: "Updated",
    INVITE_CREATED: "Sent",
    INVITE_REVOKED: "Cancelled",
  };
  const entity = entityLabels[input.entityType] || input.entityType.replaceAll("_", " ");
  const verb =
    actionLabels[input.action] ||
    input.action
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase());
  const fields = input.changedFields?.length
    ? ` (${input.changedFields.map((field) => field.replaceAll("_", " ")).join(", ")})`
    : "";
  return `${verb} ${entity}${fields}`;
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
    case "employee_profile":
      return "my_profile";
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
  const action = input.action.toUpperCase();
  const isUpdate =
    action === "UPDATE" || action === "CONFIGURATION_CHANGE" || action.endsWith("_UPDATED");
  // A caller that compared the values and found no change is noise. One that sent no comparison is
  // reporting an event, such as an approval, and must be kept.
  if (isUpdate && input.changedFields?.length === 0) {
    return null;
  }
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

/** Actor label when the Organization Superadmin is acting inside an entity. */
export const ORGANIZATION_SUPERADMIN_ACTOR = "Organization Superadmin";

export const actorDisplayName = (
  user?: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    /** Set on the request user while platform entity access is active. */
    auditAsOrganizationSuperadmin?: boolean;
    /** Set while an employee sign-in carries Organization Superadmin powers. */
    auditWithOrganizationSuperadminPowers?: boolean;
  } | null,
) => {
  if (user?.auditAsOrganizationSuperadmin) {
    return ORGANIZATION_SUPERADMIN_ACTOR;
  }
  const name = `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email || null;
  if (user?.auditWithOrganizationSuperadminPowers) {
    return `${name ?? "Someone"} (as ${ORGANIZATION_SUPERADMIN_ACTOR})`;
  }
  return name;
};

export const snapshotDiff = (before: Record<string, unknown>, after: Record<string, unknown>) => {
  const changedFields: string[] = [];
  const previousValues: Record<string, unknown> = {};
  const updatedValues: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (isSensitiveAuditKey(key)) {
      if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
        changedFields.push(key);
        previousValues[key] = "[redacted]";
        updatedValues[key] = "[redacted]";
      }
      continue;
    }
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) {
      continue;
    }
    changedFields.push(key);
    previousValues[key] = sanitizeAuditValue(before[key] ?? null);
    updatedValues[key] = sanitizeAuditValue(after[key] ?? null);
  }
  return { changedFields, previousValues, updatedValues };
};

/**
 * Records that someone other than the subject read sensitive values.
 * The log stores field keys, never the values. An owner reading their own record is skipped.
 */
export const logSensitiveRead = (
  db: Pick<Prisma.TransactionClient, "auditLog">,
  input: {
    organizationId: string;
    actorUserId: string;
    actorName?: string | null;
    viewerUserId?: string | null;
    subjectUserId?: string | null;
    viewerMembershipId?: string | null;
    subjectMembershipId?: string | null;
    source: "directory" | "profile" | "reveal" | "compensation" | "payslip";
    entityType: string;
    entityId: string;
    fieldKeys: string[];
    membershipIds?: string[];
    reason?: string | null;
    action?: string;
    description: string;
    module?: string;
    feature?: string;
  },
) => {
  const ownUser =
    Boolean(input.viewerUserId) &&
    Boolean(input.subjectUserId) &&
    input.viewerUserId === input.subjectUserId;
  const ownMembership =
    Boolean(input.viewerMembershipId) &&
    Boolean(input.subjectMembershipId) &&
    input.viewerMembershipId === input.subjectMembershipId;
  if (ownUser || ownMembership) {
    return Promise.resolve(null);
  }
  return writeAuditLog(db, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    actorName: input.actorName,
    action: input.action ?? "REVEAL",
    entityType: input.entityType,
    entityId: input.entityId,
    module: input.module,
    feature: input.feature,
    description: input.description,
    changedFields: input.fieldKeys,
    metadata: {
      source: input.source,
      fieldKeys: input.fieldKeys,
      membershipIds: input.membershipIds ?? null,
      reason: input.reason ?? null,
    },
  });
};
