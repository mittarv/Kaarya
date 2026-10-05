import { applyFieldMasking, type ResolvedFieldPolicy } from "../../lib/field-sensitivity.js";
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

/** Identity, bank, and statutory numbers — masked on My Space Profile even for the owner. */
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
    lastWorkingDay?: Date | null;
    offboardNote?: string | null;
    workLocation: string | null;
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
    shift: membership.shiftType
      ? {
          id: membership.shiftType.id,
          name: membership.shiftType.name,
          code: membership.shiftType.code,
          startTime: membership.shiftType.startTime,
          endTime: membership.shiftType.endTime,
        }
      : null,
    shiftType: membership.shiftType
      ? {
          id: membership.shiftType.id,
          name: membership.shiftType.name,
          code: membership.shiftType.code,
          startTime: membership.shiftType.startTime,
          endTime: membership.shiftType.endTime,
        }
      : null,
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
        : "Full-time",
    employmentStatus: membership.employmentStatus,
    joinedOn: fromDate(membership.joinedOn),
    confirmedOn: fromDate(membership.confirmedOn),
    lastWorkingDay: fromDate(membership.lastWorkingDay),
    offboardNote: membership.offboardNote ?? null,
    workLocation: membership.workLocation,
    profileComplete: membership.profileComplete,
    profile: serializeEmployeeProfile(membership.profile),
    customFields: customFields ?? {},
    tools,
  };
  if (sensitivity?.policies.length) {
    const maskedFields = applyFieldMasking(result as Record<string, unknown>, sensitivity.policies);
    const revealRequiresReasonFields = sensitivity.policies
      .filter((policy) => policy.sensitive && policy.revealRequiresReason)
      .map((policy) => policy.key);
    return {
      ...result,
      updatedAt: membership.updatedAt?.toISOString() ?? null,
      maskedFields,
      revealRequiresReasonFields,
    };
  }
  return { ...result, updatedAt: membership.updatedAt?.toISOString() ?? null };
};
