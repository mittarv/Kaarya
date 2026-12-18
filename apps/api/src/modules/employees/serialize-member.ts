import {
  applyFieldMasking,
  maskValue,
  type ResolvedFieldPolicy,
} from "../../lib/field-sensitivity.js";
import { resolveMemberTools } from "../../lib/member-tools.js";
import { roleLabel } from "./provision.js";

export const fromDate = (value: Date | string | null | undefined) => {
  if (!value) return null;
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, 10) : null;
};

export type SerializedEmployeeProfile = {
  dateOfBirth: string | null;
  gender: string | null;
  nationality: string | null;
  maritalStatus: string | null;
  personalEmail: string | null;
  bloodGroup: string | null;
  preferredName: string | null;
  alternatePhone: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  emergencyContactAddress: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  permanentAddressLine1: string | null;
  permanentAddressLine2: string | null;
  permanentCity: string | null;
  permanentState: string | null;
  permanentPostalCode: string | null;
  permanentCountry: string | null;
  identityDocumentType: string | null;
  identityIssuingCountry: string | null;
  identityExpiresOn: string | null;
  identityVerificationStatus: string | null;
  bankAccountHolderName: string | null;
  bankName: string | null;
  bankCode: string | null;
  bankBranch: string | null;
  bankAccountType: string | null;
  bankVerificationStatus: string | null;
  bankAccountNumber: string | null;
  governmentId: string | null;
  taxIdentifier: string | null;
  uan: string | null;
  pfNumber: string | null;
  esicNumber: string | null;
};

export type EmployeeProfileRow = {
  dateOfBirth: Date | string | null;
  gender: string | null;
  nationality: string | null;
  maritalStatus: string | null;
  personalEmail: string | null;
  bloodGroup: string | null;
  preferredName?: string | null;
  alternatePhone?: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  emergencyContactAddress?: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  permanentAddressLine1?: string | null;
  permanentAddressLine2?: string | null;
  permanentCity?: string | null;
  permanentState?: string | null;
  permanentPostalCode?: string | null;
  permanentCountry?: string | null;
  identityDocumentType?: string | null;
  identityIssuingCountry?: string | null;
  identityExpiresOn?: Date | string | null;
  identityVerificationStatus?: string | null;
  bankAccountHolderName?: string | null;
  bankName?: string | null;
  bankCode?: string | null;
  bankBranch?: string | null;
  bankAccountType?: string | null;
  bankVerificationStatus?: string | null;
  bankAccountNumber: string | null;
  governmentId: string | null;
  taxIdentifier: string | null;
  uan?: string | null;
  pfNumber?: string | null;
  esicNumber?: string | null;
};

export const emptyProfile: SerializedEmployeeProfile = {
  dateOfBirth: null,
  gender: null,
  nationality: null,
  maritalStatus: null,
  personalEmail: null,
  bloodGroup: null,
  preferredName: null,
  alternatePhone: null,
  emergencyContactName: null,
  emergencyContactPhone: null,
  emergencyContactRelation: null,
  emergencyContactAddress: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  permanentAddressLine1: null,
  permanentAddressLine2: null,
  permanentCity: null,
  permanentState: null,
  permanentPostalCode: null,
  permanentCountry: null,
  identityDocumentType: null,
  identityIssuingCountry: null,
  identityExpiresOn: null,
  identityVerificationStatus: null,
  bankAccountHolderName: null,
  bankName: null,
  bankCode: null,
  bankBranch: null,
  bankAccountType: null,
  bankVerificationStatus: null,
  bankAccountNumber: null,
  governmentId: null,
  taxIdentifier: null,
  uan: null,
  pfNumber: null,
  esicNumber: null,
};

export const serializeEmployeeProfile = (
  profile: EmployeeProfileRow | null | undefined,
): SerializedEmployeeProfile => ({
  dateOfBirth: fromDate(profile?.dateOfBirth),
  gender: profile?.gender ?? null,
  nationality: profile?.nationality ?? null,
  maritalStatus: profile?.maritalStatus ?? null,
  personalEmail: profile?.personalEmail ?? null,
  bloodGroup: profile?.bloodGroup ?? null,
  preferredName: profile?.preferredName ?? null,
  alternatePhone: profile?.alternatePhone ?? null,
  emergencyContactName: profile?.emergencyContactName ?? null,
  emergencyContactPhone: profile?.emergencyContactPhone ?? null,
  emergencyContactRelation: profile?.emergencyContactRelation ?? null,
  emergencyContactAddress: profile?.emergencyContactAddress ?? null,
  addressLine1: profile?.addressLine1 ?? null,
  addressLine2: profile?.addressLine2 ?? null,
  city: profile?.city ?? null,
  state: profile?.state ?? null,
  postalCode: profile?.postalCode ?? null,
  country: profile?.country ?? null,
  permanentAddressLine1: profile?.permanentAddressLine1 ?? null,
  permanentAddressLine2: profile?.permanentAddressLine2 ?? null,
  permanentCity: profile?.permanentCity ?? null,
  permanentState: profile?.permanentState ?? null,
  permanentPostalCode: profile?.permanentPostalCode ?? null,
  permanentCountry: profile?.permanentCountry ?? null,
  identityDocumentType: profile?.identityDocumentType ?? null,
  identityIssuingCountry: profile?.identityIssuingCountry ?? null,
  identityExpiresOn: fromDate(profile?.identityExpiresOn),
  identityVerificationStatus: profile?.identityVerificationStatus ?? null,
  bankAccountHolderName: profile?.bankAccountHolderName ?? null,
  bankName: profile?.bankName ?? null,
  bankCode: profile?.bankCode ?? null,
  bankBranch: profile?.bankBranch ?? null,
  bankAccountType: profile?.bankAccountType ?? null,
  bankVerificationStatus: profile?.bankVerificationStatus ?? null,
  bankAccountNumber: profile?.bankAccountNumber ?? null,
  governmentId: profile?.governmentId ?? null,
  taxIdentifier: profile?.taxIdentifier ?? null,
  uan: profile?.uan ?? null,
  pfNumber: profile?.pfNumber ?? null,
  esicNumber: profile?.esicNumber ?? null,
});

/** Legacy allowlist for POST /me/profile/reveal-field. My Profile no longer masks these. */
export const SELF_PROFILE_MASK_KEYS = new Set([
  "profile.bankAccountNumber",
  "profile.bankCode",
  "profile.governmentId",
  "profile.taxIdentifier",
  "profile.uan",
  "profile.pfNumber",
  "profile.esicNumber",
]);

export const memberInclude = {
  user: true,
  department: true,
  designation: true,
  salaryGrade: true,
  businessUnit: { select: { id: true, name: true, status: true } },
  shiftType: true,
  profile: true,
  moduleAccess: true,
  reportsTo: {
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
  },
} as const;

export const serializeMember = (
  membership: {
    id: string;
    roleSlug: string;
    isEmployed?: boolean;
    employeeNumber: string | null;
    departmentId: string | null;
    designationId: string | null;
    salaryGradeId: string | null;
    businessUnitId?: string | null;
    businessUnitCustom?: string | null;
    shiftTypeId?: string | null;
    employmentType: string | null;
    employmentStatus: string;
    joinedOn: Date | null;
    rejoinedOn?: Date | null;
    lastWorkingDay?: Date | null;
    offboardNote?: string | null;
    workLocation: string | null;
    workType?: string | null;
    primaryWorkLocation?: string | null;
    secondaryWorkLocation?: string | null;
    confirmedOn?: Date | null;
    profileComplete: boolean;
    updatedAt?: Date;
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      phone: string | null;
      avatarUrl: string | null;
    };
    department: {
      id: string;
      name: string;
    } | null;
    designation: { id: string; name: string } | null;
    salaryGrade: { id: string; name: string } | null;
    businessUnit?: { id: string; name: string; status: string } | null;
    shiftType?: {
      id: string;
      name: string;
      code: string;
      startTime: string;
      endTime: string;
      workingDays?: unknown;
    } | null;
    profile: EmployeeProfileRow | null;
    moduleAccess: Array<{ moduleId: string; allowed: boolean }>;
    reportsToMembershipId?: string | null;
    reportsTo?: {
      id: string;
      user: { id: string; firstName: string; lastName: string; email: string };
    } | null;
  },
  orgModules: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
  departmentTools?: Array<{ moduleId: string; allowed: boolean }> | null,
  sensitivity?: { policies: ResolvedFieldPolicy[] },
  customFields?: Record<string, string>,
) => {
  const tools = resolveMemberTools({
    roleSlug: membership.roleSlug,
    orgModules,
    membershipOverrides: membership.moduleAccess,
    departmentTools,
  });

  const manager = membership.reportsTo
    ? {
        membershipId: membership.reportsTo.id,
        userId: membership.reportsTo.user.id,
        name: [membership.reportsTo.user.firstName, membership.reportsTo.user.lastName]
          .filter(Boolean)
          .join(" "),
        email: membership.reportsTo.user.email,
      }
    : null;
  const workingDays = Array.isArray(membership.shiftType?.workingDays)
    ? membership.shiftType.workingDays.filter(
        (day): day is number => typeof day === "number" && day >= 0 && day <= 6,
      )
    : [];
  const shift = membership.shiftType
    ? {
        id: membership.shiftType.id,
        name: membership.shiftType.name,
        code: membership.shiftType.code,
        startTime: membership.shiftType.startTime,
        endTime: membership.shiftType.endTime,
        workingDays,
      }
    : null;
  const result = {
    id: membership.user.id,
    membershipId: membership.id,
    email: membership.user.email,
    firstName: membership.user.firstName,
    lastName: membership.user.lastName,
    phone: membership.user.phone,
    avatarUrl: membership.user.avatarUrl,
    roleSlug: membership.roleSlug,
    roleName:
      membership.designation?.name ||
      (membership.roleSlug === "org_admin"
        ? roleLabel(membership.roleSlug)
        : roleLabel(membership.roleSlug)),
    isEmployed: membership.isEmployed !== false,
    employeeNumber: membership.employeeNumber,
    departmentId: membership.departmentId,
    designationId: membership.designationId,
    salaryGradeId: membership.salaryGradeId,
    businessUnitId: membership.businessUnitId ?? null,
    businessUnitCustom: membership.businessUnitCustom ?? null,
    shiftTypeId: membership.shiftTypeId ?? null,
    shift,
    shiftType: shift,
    reportsToMembershipId: membership.reportsToMembershipId ?? null,
    reportsTo: manager,
    department: membership.department
      ? { id: membership.department.id, name: membership.department.name }
      : null,
    company: null as { id: string; name: string } | null,
    designation: membership.designation,
    salaryGrade: membership.salaryGrade,
    businessUnit: membership.businessUnit
      ? {
          id: membership.businessUnit.id,
          name: membership.businessUnit.name,
          status: membership.businessUnit.status,
        }
      : null,
    employmentType:
      membership.employmentType &&
      !["user", "employee"].includes(membership.employmentType.trim().toLowerCase())
        ? membership.employmentType
        : null,
    employmentStatus: membership.employmentStatus,
    joinedOn: fromDate(membership.joinedOn),
    rejoinedOn: fromDate(membership.rejoinedOn),
    confirmedOn: fromDate(membership.confirmedOn),
    lastWorkingDay: fromDate(membership.lastWorkingDay),
    offboardNote: membership.offboardNote ?? null,
    workLocation: membership.primaryWorkLocation || membership.workLocation,
    workType: membership.workType ?? null,
    primaryWorkLocation: membership.primaryWorkLocation ?? membership.workLocation,
    secondaryWorkLocation: membership.secondaryWorkLocation ?? null,
    profileComplete: membership.profileComplete,
    profile: serializeEmployeeProfile(membership.profile),
    customFields: customFields ?? {},
    tools,
  };
  if (sensitivity?.policies.length) {
    const maskedFields = applyFieldMasking(result as Record<string, unknown>, sensitivity.policies);
    return {
      ...result,
      updatedAt: membership.updatedAt?.toISOString() ?? null,
      maskedFields,
    };
  }
  return { ...result, updatedAt: membership.updatedAt?.toISOString() ?? null };
};

export const SECTION_FIELD_KEYS: Record<string, string[]> = {
  personal: [
    "firstName",
    "lastName",
    "phone",
    "preferredName",
    "alternatePhone",
    "dateOfBirth",
    "gender",
    "nationality",
    "maritalStatus",
    "personalEmail",
    "bloodGroup",
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "emergencyContactAddress",
    "addressLine1",
    "addressLine2",
    "city",
    "state",
    "postalCode",
    "country",
    "permanentAddressLine1",
    "permanentAddressLine2",
    "permanentCity",
    "permanentState",
    "permanentPostalCode",
    "permanentCountry",
  ],
  identity: [
    "identityDocumentType",
    "identityIssuingCountry",
    "identityExpiresOn",
    "identityVerificationStatus",
    "governmentId",
  ],
  bank: [
    "bankAccountHolderName",
    "bankName",
    "bankCode",
    "bankBranch",
    "bankAccountType",
    "bankVerificationStatus",
    "bankAccountNumber",
    "taxIdentifier",
    "uan",
    "pfNumber",
    "esicNumber",
  ],
  statutory: ["taxIdentifier", "uan", "pfNumber", "esicNumber"],
};

export const SENSITIVE_PROFILE_KEYS = new Set([
  "governmentId",
  "bankAccountNumber",
  "bankCode",
  "taxIdentifier",
  "uan",
  "pfNumber",
  "esicNumber",
]);

export const buildReviewSectionProfile = (
  member: {
    user: { firstName: string; lastName: string; phone?: string | null; email: string };
    profile?: Record<string, unknown> | null;
  },
  section: string,
  canRevealSensitive: boolean,
): Record<string, unknown> => {
  const allowedKeys = SECTION_FIELD_KEYS[section] || SECTION_FIELD_KEYS.personal;
  const result: Record<string, unknown> = {};
  const fullProfile: Record<string, unknown> = {
    firstName: member.user.firstName,
    lastName: member.user.lastName,
    phone: member.user.phone ?? null,
    ...member.profile,
  };
  if (fullProfile.dateOfBirth instanceof Date) {
    fullProfile.dateOfBirth = fullProfile.dateOfBirth.toISOString().slice(0, 10);
  }
  if (fullProfile.identityExpiresOn instanceof Date) {
    fullProfile.identityExpiresOn = fullProfile.identityExpiresOn.toISOString().slice(0, 10);
  }

  for (const key of allowedKeys) {
    const val = fullProfile[key] ?? null;
    if (val === null || val === undefined) {
      result[key] = null;
      continue;
    }
    if (!canRevealSensitive && SENSITIVE_PROFILE_KEYS.has(key)) {
      result[key] = maskValue(String(val), "last4");
    } else {
      result[key] = val;
    }
  }
  return result;
};

export const sanitizeReviewPayload = (
  payload: Record<string, unknown> | null | undefined,
  canRevealSensitive: boolean,
): Record<string, unknown> => {
  if (!payload || typeof payload !== "object") return {};
  if (canRevealSensitive) return payload;
  const sanitized: Record<string, unknown> = { ...payload };
  for (const key of Object.keys(sanitized)) {
    // shortcut: custom values are always masked here (no policy lookup); use field policies if HR asks to see non-sensitive ones.
    if (SENSITIVE_PROFILE_KEYS.has(key) || key.startsWith("custom.")) {
      const val = sanitized[key];
      if (val !== null && val !== undefined) {
        sanitized[key] = maskValue(String(val), "last4");
      }
    }
  }
  return sanitized;
};

const USER_OVERLAY_KEYS = new Set(["firstName", "lastName", "phone"]);
const PROFILE_OVERLAY_DATE_KEYS = new Set(["dateOfBirth", "identityExpiresOn"]);

export const mergePendingProfilePayloads = (
  pendingRequests: ReadonlyArray<{ payload?: unknown }>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = {};
  for (const request of pendingRequests) {
    if (!request.payload || typeof request.payload !== "object" || Array.isArray(request.payload)) {
      continue;
    }
    Object.assign(merged, request.payload);
  }
  return merged;
};

/**
 * Overlays pending ProfileChangeRequest payloads onto a committed member's user/profile objects
 * for display and completion checks without mutating persisted database rows prior to approval.
 */
/** Pending `custom.<key>` values from queued change requests, laid over saved custom field values. */
export const applyPendingCustomFieldOverlay = (
  values: Record<string, string>,
  pendingRequests: ReadonlyArray<{ payload?: unknown }>,
): Record<string, string> => {
  const next = { ...values };
  for (const [key, value] of Object.entries(mergePendingProfilePayloads(pendingRequests))) {
    if (key.startsWith("custom.") && typeof value === "string") {
      next[key.slice("custom.".length)] = value;
    }
  }
  return next;
};

export const applyPendingProfileOverlay = <
  TUser extends { firstName?: string | null; lastName?: string | null; phone?: string | null },
  TProfile extends Record<string, unknown>,
>(
  input: { user: TUser; profile: TProfile | null | undefined },
  pendingRequests: ReadonlyArray<{ payload?: unknown }>,
): { user: TUser; profile: TProfile } => {
  const merged = mergePendingProfilePayloads(pendingRequests);
  const nextUser = { ...input.user };
  const nextProfile = { ...input.profile } as Record<string, unknown>;
  if (Object.keys(merged).length === 0) {
    return { user: nextUser, profile: nextProfile as TProfile };
  }
  for (const [key, value] of Object.entries(merged)) {
    // Custom field values live in their own table; see applyPendingCustomFieldOverlay.
    if (key.startsWith("custom.")) {
      continue;
    }
    if (USER_OVERLAY_KEYS.has(key)) {
      if (key === "phone" && (typeof value === "string" || value === null)) {
        nextUser.phone = value;
      } else if (
        (key === "firstName" || key === "lastName") &&
        typeof value === "string" &&
        value.trim()
      ) {
        nextUser[key] = value.trim();
      }
      continue;
    }
    if (PROFILE_OVERLAY_DATE_KEYS.has(key)) {
      if (value === null) {
        nextProfile[key] = null;
      } else if (typeof value === "string" && value.trim()) {
        nextProfile[key] = value.includes("T") ? value.slice(0, 10) : value.trim();
      }
      continue;
    }
    if (typeof value === "string" || value === null) {
      nextProfile[key] = value;
    }
  }
  if (
    ["identityDocumentType", "identityIssuingCountry", "identityExpiresOn", "governmentId"].some(
      (key) => Object.prototype.hasOwnProperty.call(merged, key),
    )
  ) {
    nextProfile.identityVerificationStatus = "pending";
  }
  if (
    [
      "bankAccountHolderName",
      "bankName",
      "bankCode",
      "bankBranch",
      "bankAccountType",
      "bankAccountNumber",
    ].some((key) => Object.prototype.hasOwnProperty.call(merged, key))
  ) {
    nextProfile.bankVerificationStatus = "pending";
  }
  return { user: nextUser, profile: nextProfile as TProfile };
};

export const groupPendingChangesByMembership = <T extends { membershipId: string }>(
  rows: ReadonlyArray<T>,
): Map<string, T[]> => {
  const byMembership = new Map<string, T[]>();
  for (const row of rows) {
    const list = byMembership.get(row.membershipId);
    if (list) list.push(row);
    else byMembership.set(row.membershipId, [row]);
  }
  return byMembership;
};

export type ProfileTabSectionId = "job" | "personal" | "identity" | "bank";

export type ProfileSectionChangeStatus = {
  id: string;
  section: string;
  tabSection: ProfileTabSectionId;
  status: "pending" | "approved" | "rejected";
  modifiedFields: string[];
  acknowledged: boolean;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
};

const TAB_SECTION_BY_REQUEST_SECTION: Record<string, ProfileTabSectionId> = {
  job: "job",
  personal: "personal",
  identity: "identity",
  bank: "bank",
  statutory: "bank",
};

export const profileTabSectionForSection = (section: string): ProfileTabSectionId | null =>
  TAB_SECTION_BY_REQUEST_SECTION[section.trim()] ?? null;

/** Returns every ProfileChangeRequest section belonging to the same profile tab. */
export const sectionsForProfileTab = (section: string): string[] => {
  const normalized = section.trim();
  const tabSection = TAB_SECTION_BY_REQUEST_SECTION[normalized];
  if (!tabSection) return normalized ? [normalized] : [];
  return Object.entries(TAB_SECTION_BY_REQUEST_SECTION)
    .filter(([, mapped]) => mapped === tabSection)
    .map(([key]) => key);
};

const TAB_SECTION_ORDER: readonly ProfileTabSectionId[] = ["job", "personal", "identity", "bank"];

const extractModifiedFieldKeys = (payload: unknown): string[] => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  return Object.keys(payload as Record<string, unknown>);
};

type RawProfileChangeRow = {
  id: string;
  section: string;
  status: string;
  payload: unknown;
  decisionReason: string | null;
  createdAt: Date | string;
  decidedAt: Date | string | null;
};

const toIsoString = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return String(value);
};

const timestampMs = (row: RawProfileChangeRow) => {
  const decided = row.decidedAt ? new Date(row.decidedAt).getTime() : 0;
  const created = new Date(row.createdAt).getTime();
  return decided || created || 0;
};

/**
 * Computes one canonical approval status summary per profile tab section
 * (`job`, `personal`, `identity`, `bank`), preferring any active pending
 * request over the most recent decided (`approved` or `rejected`) request.
 */
export const summarizeProfileChangeStatuses = (
  rows: ReadonlyArray<RawProfileChangeRow>,
  acknowledgedIds: ReadonlySet<string> = new Set(),
): ProfileSectionChangeStatus[] => {
  const result: ProfileSectionChangeStatus[] = [];

  for (const tabSection of TAB_SECTION_ORDER) {
    const sectionRows = rows.filter(
      (row) => TAB_SECTION_BY_REQUEST_SECTION[row.section.trim()] === tabSection,
    );
    if (sectionRows.length === 0) continue;

    const pendingRows = sectionRows.filter((row) => row.status === "pending");
    if (pendingRows.length > 0) {
      const sortedPending = [...pendingRows].toSorted(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
          b.id.localeCompare(a.id),
      );
      const latest = sortedPending[0]!;
      const fieldSet = new Set<string>();
      for (const item of pendingRows) {
        for (const key of extractModifiedFieldKeys(item.payload)) {
          fieldSet.add(key);
        }
      }
      result.push({
        id: latest.id,
        section: latest.section,
        tabSection,
        status: "pending",
        modifiedFields: [...fieldSet],
        acknowledged: false,
        decisionReason: null,
        createdAt: toIsoString(latest.createdAt) ?? new Date().toISOString(),
        decidedAt: null,
      });
      continue;
    }

    const decidedRows = sectionRows
      .filter((row) => row.status === "approved" || row.status === "rejected")
      .toSorted(
        (a, b) =>
          timestampMs(b) - timestampMs(a) ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
          b.id.localeCompare(a.id),
      );
    const latestDecided = decidedRows[0];
    if (!latestDecided) continue;

    const acknowledged = acknowledgedIds.has(latestDecided.id);

    if (latestDecided.status === "approved") {
      result.push({
        id: latestDecided.id,
        section: latestDecided.section,
        tabSection,
        status: "approved",
        modifiedFields: extractModifiedFieldKeys(latestDecided.payload),
        acknowledged,
        decisionReason: null,
        createdAt: toIsoString(latestDecided.createdAt) ?? new Date().toISOString(),
        decidedAt: toIsoString(latestDecided.decidedAt),
      });
      continue;
    }

    result.push({
      id: latestDecided.id,
      section: latestDecided.section,
      tabSection,
      status: "rejected",
      modifiedFields: extractModifiedFieldKeys(latestDecided.payload),
      acknowledged,
      decisionReason: latestDecided.decisionReason ?? null,
      createdAt: toIsoString(latestDecided.createdAt) ?? new Date().toISOString(),
      decidedAt: toIsoString(latestDecided.decidedAt),
    });
  }

  return result;
};

type ProfileStatusDb = {
  profileChangeRequest: {
    findMany: (args: {
      where: {
        organizationId: string;
        membershipId: string;
        status: { in: string[] };
      };
      select: {
        id: true;
        section: true;
        status: true;
        payload: true;
        decisionReason: true;
        createdAt: true;
        decidedAt: true;
      };
      orderBy: Array<{ createdAt: "desc" }>;
    }) => Promise<RawProfileChangeRow[]>;
  };
  auditLog: {
    findMany: (args: {
      where: {
        organizationId: string;
        resourceType: string;
        resourceId: { in: string[] };
      };
      select: { resourceId: true };
    }) => Promise<Array<{ resourceId: string }>>;
  };
};

export const loadProfileSectionStatuses = async (
  db: ProfileStatusDb,
  organizationId: string,
  membershipId: string,
): Promise<ProfileSectionChangeStatus[]> => {
  const rows = await db.profileChangeRequest.findMany({
    where: {
      organizationId,
      membershipId,
      status: { in: ["pending", "approved", "rejected"] },
    },
    select: {
      id: true,
      section: true,
      status: true,
      payload: true,
      decisionReason: true,
      createdAt: true,
      decidedAt: true,
    },
    orderBy: [{ createdAt: "desc" }],
  });
  const decidedIds = rows
    .filter((row) => row.status === "approved" || row.status === "rejected")
    .map((row) => row.id);
  const ackedRows = decidedIds.length
    ? await db.auditLog.findMany({
        where: {
          organizationId,
          resourceType: "profile_change_ack",
          resourceId: { in: decidedIds },
        },
        select: { resourceId: true },
      })
    : [];
  const acknowledgedIds = new Set(ackedRows.map((row) => row.resourceId));
  return summarizeProfileChangeStatuses(rows, acknowledgedIds);
};

export type DocDecisionAuditRow = {
  id: bigint | string;
  resourceId: string;
  action: string;
  metadata: unknown;
  createdAt: Date | string;
};

/**
 * Merges decided document-verification notices (`profile_doc_decision`) into profile section
 * status summaries so uploading/approving/rejecting a document triggers the same one-time
 * status badge and view-once dismissal as profile field requests.
 */
export const mergeProfileDocumentDecisionStatuses = async (
  db: {
    auditLog: {
      findMany: (args: {
        where: {
          organizationId: string;
          resourceType: string;
          resourceId: { startsWith?: string; in?: string[] };
        };
        orderBy?: Array<{ id: "desc" }>;
        take?: number;
        select: {
          id?: boolean;
          resourceId: boolean;
          action?: boolean;
          metadata?: boolean;
          createdAt?: boolean;
        };
      }) => Promise<
        Array<{
          id?: bigint;
          resourceId: string;
          action?: string;
          metadata?: unknown;
          createdAt?: Date;
        }>
      >;
    };
  },
  organizationId: string,
  membershipId: string,
  baseStatuses: ProfileSectionChangeStatus[],
): Promise<ProfileSectionChangeStatus[]> => {
  const prefix = `${membershipId}:`;
  const decisionRows = await db.auditLog.findMany({
    where: {
      organizationId,
      resourceType: "profile_doc_decision",
      resourceId: { startsWith: prefix },
    },
    orderBy: [{ id: "desc" }],
    take: 25,
    select: { id: true, resourceId: true, action: true, metadata: true, createdAt: true },
  });
  if (!decisionRows.length) return baseStatuses;

  const docIds = decisionRows.map((row) => `docdec:${String(row.id)}`);
  const ackedRows = await db.auditLog.findMany({
    where: {
      organizationId,
      resourceType: "profile_change_ack",
      resourceId: { in: docIds },
    },
    select: { resourceId: true },
  });
  const ackSet = new Set(ackedRows.map((row) => row.resourceId));

  const statusesByTab = new Map<ProfileTabSectionId, ProfileSectionChangeStatus[]>();
  for (const item of baseStatuses) {
    const list = statusesByTab.get(item.tabSection);
    if (list) list.push(item);
    else statusesByTab.set(item.tabSection, [item]);
  }
  const seenDocTabs = new Set<ProfileTabSectionId>();

  for (const row of decisionRows) {
    const meta = (row.metadata ?? {}) as {
      tabSection?: unknown;
      decision?: unknown;
      reason?: unknown;
      documentId?: unknown;
    };
    const tabSection =
      meta.tabSection === "identity" || meta.tabSection === "bank" ? meta.tabSection : null;
    if (!tabSection || seenDocTabs.has(tabSection)) continue;
    seenDocTabs.add(tabSection);
    const decision =
      meta.decision === "approved" || meta.decision === "rejected"
        ? meta.decision
        : row.action === "APPROVE"
          ? "approved"
          : "rejected";
    const decidedAtIso = toIsoString(row.createdAt) ?? new Date().toISOString();
    const statusId = `docdec:${String(row.id)}`;
    const docAcknowledged = ackSet.has(statusId);
    const documentId =
      typeof meta.documentId === "string" && meta.documentId.trim() ? meta.documentId.trim() : null;
    const docEntry: ProfileSectionChangeStatus = {
      id: statusId,
      section: tabSection,
      tabSection,
      status: decision,
      modifiedFields: decision === "approved" && documentId ? [documentId] : [],
      acknowledged: docAcknowledged,
      decisionReason: typeof meta.reason === "string" ? meta.reason : null,
      createdAt: decidedAtIso,
      decidedAt: decidedAtIso,
    };

    const existingList = statusesByTab.get(tabSection) ?? [];
    const existing = existingList[0];
    if (!existing) {
      statusesByTab.set(tabSection, [docEntry]);
      continue;
    }
    if (existing.status === "pending") {
      // Keep the pending field pill AND surface an unacknowledged document rejection beside it
      // so rejecting an uploaded file while text fields remain pending is never swallowed.
      if (decision === "rejected" && !docAcknowledged) {
        statusesByTab.set(tabSection, [existing, docEntry]);
      }
      continue;
    }
    if (!existing.acknowledged && docAcknowledged) continue;
    if (existing.acknowledged && !docAcknowledged) {
      statusesByTab.set(tabSection, [docEntry]);
      continue;
    }
    if (!existing.acknowledged && !docAcknowledged && existing.status !== docEntry.status) {
      // Preserve both unacknowledged statuses (e.g. approved fields alongside a rejected document).
      statusesByTab.set(tabSection, [existing, docEntry]);
      continue;
    }
    const existingTime = new Date(existing.decidedAt ?? existing.createdAt).getTime() || 0;
    const docTime = new Date(decidedAtIso).getTime() || 0;
    if (existingTime >= docTime) continue;
    statusesByTab.set(tabSection, [docEntry]);
  }

  return TAB_SECTION_ORDER.flatMap((tab) => statusesByTab.get(tab) ?? []);
};
