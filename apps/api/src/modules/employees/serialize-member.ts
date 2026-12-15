import {
  applyFieldMasking,
  maskValue,
  type ResolvedFieldPolicy,
} from "../../lib/field-sensitivity.js";
import { resolveMemberTools } from "../../lib/member-tools.js";
import { roleLabel } from "./provision.js";

export const fromDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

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
  dateOfBirth: Date | null;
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
  identityExpiresOn?: Date | null;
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
