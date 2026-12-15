import { formatDmy } from "./dates";

const titleCase = (value: string) =>
  value
    .trim()
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());

/** Minimal action verbs — match API `humanAuditDescription` verbs; entity lives in description. */
const ACTION_LABELS: Record<string, string> = {
  CREATE: "Created",
  CREATED: "Created",
  UPDATE: "Updated",
  UPDATED: "Updated",
  DELETE: "Deleted",
  DELETED: "Deleted",
  EXPORT: "Exported",
  REVEAL: "Revealed",
  REVEAL_DENIED: "Reveal denied",
  INVITE: "Invited",
  INVITED: "Invited",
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

const FEATURE_LABELS: Record<string, string> = {
  company_profile: "Company profile",
  org_structure: "Entity structure",
  access_permissions: "Access permissions",
  audit_trail: "Activity log",
  employee_records: "People",
  my_profile: "Profile",
  general: "General",
};

const MODULE_LABELS: Record<string, string> = {
  administration: "Administration",
  operations: "Operations",
  my_space: "Dashboard",
};

const ENTITY_LABELS: Record<string, string> = {
  company: "Company",
  department: "Department",
  job_role: "Job title",
  job_position: "Job title",
  access_role: "Access role",
  audit_settings: "Activity log settings",
  audit_log: "Activity log",
  membership: "Employee",
  invite: "Invite",
  employee_profile: "Profile",
  employee_field: "Sensitive field",
  employee_document: "Document",
};

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  phone: "Phone",
  departmentId: "Department",
  designationId: "Job title",
  retentionYears: "Retention period",
  firstName: "First name",
  lastName: "Last name",
  employeeNumber: "Employee ID",
  isActive: "Active",
  governmentId: "Government ID",
  uan: "UAN",
  pfNumber: "PF number",
  esicNumber: "ESIC number",
  annualCtc: "Annual CTC",
};

const formatValue = (value: unknown) => {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  if (value === "[redacted]") {
    return "Hidden";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

export const formatAuditValue = formatValue;

export const labelAuditAction = (action: string) =>
  ACTION_LABELS[action] || titleCase(action.replace(/_/g, " "));

export const labelAuditFeature = (feature: string) =>
  FEATURE_LABELS[feature] || titleCase(feature.replace(/_/g, " "));

export const labelAuditModule = (module: string) =>
  MODULE_LABELS[module] || titleCase(module.replace(/_/g, " "));

export const labelAuditEntity = (entityType: string) =>
  ENTITY_LABELS[entityType] || titleCase(entityType.replace(/_/g, " "));

export const labelAuditField = (field: string) => {
  // Sensitive-field keys look like profile.addressLine1 or custom.passport_number.
  const leaf = field.split(".").pop() || field;
  const known = FIELD_LABELS[field] || FIELD_LABELS[leaf];
  if (known) return known;
  const label = titleCase(leaf.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/_/g, " "));
  return label.charAt(0) + label.slice(1).toLowerCase();
};

export const labelAuditStatus = (status: string) => titleCase(status.replace(/_/g, " "));

/** Product timestamps are 30 Sep 2026, 16:50:51. */
export const formatAuditTimestamp = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return `${formatDmy(date)}, ${time}`;
};
