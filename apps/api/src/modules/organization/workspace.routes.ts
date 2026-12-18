import { Router } from "express";
import path from "node:path";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import {
  isEligiblePlatformSuperadmin,
  shouldAutoApproveSelfRequest,
} from "../../lib/approval-policy.js";
import { countActiveOrgAdmins } from "../../lib/employee-offboard.js";
import { isValidIsoDate, JOINING_DATE_REQUIRED_MESSAGE } from "../../lib/date-only.js";
import { hasValidPhoneDigits } from "../../lib/phone.js";
import { notifyOrgAdmins } from "../notifications/in-app.js";
import { notifyDocumentUploaded } from "../notifications/events/documents.js";
import { notifyProfileChangeSubmitted } from "../notifications/events/profile-changes.js";
import identityDocumentsRouter from "../employees/identity-documents.routes.js";
import { buildMeDashboard } from "./me-dashboard.js";
import { browserBrandLogoUrl } from "../../lib/storage/logo-keys.js";
import { isMissingStorageObject } from "../../lib/storage/create-blob-storage.js";
import {
  isEmployeeProfileComplete,
  isEmployeeSelfProfileComplete,
  missingEmployeeProfileFieldLabels,
} from "../../lib/profile-completion.js";
import { seedOrgRoles, type Permission } from "../../lib/permissions.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  loadCustomFieldLayout,
  normalizeCustomValue,
  placementsForSelfSection,
} from "../../lib/custom-field-placement.js";
import { rejectEntityStructureWrite } from "../../lib/structure-catalog-guard.js";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { parseLogoUpload, type LogoUploadRequest } from "../../middleware/parse-logo-upload.js";
import { saveOrgLogoBuffer, saveUserAvatarBuffer } from "../../lib/uploads.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { EMPLOYEE_LOCKED_MODULE_IDS, getModuleCatalog } from "../registry.js";
import { ensureOrgModules } from "../payroll/ensure-org-modules.js";
import { currentAccess } from "./access.routes.js";
import { serializeJobRole } from "./serialize-job-role.js";
import { salaryGradeSnapshot, serializeSalaryGrade } from "./serialize-salary-grade.js";
import { syncPrimaryCompanyFromOrgProfile } from "./company.provision.js";
import {
  loadCustomFieldValues,
  loadFieldPolicies,
  readFieldValue,
} from "../../lib/field-sensitivity.js";
import {
  deleteEmployeeDocumentFile,
  EMPLOYEE_DOCUMENT_TYPES,
  documentTypeHasExpiry,
  documentTypeKeys,
  findMatchingQuickSlotDocument,
  handleDocumentWriteError,
  isRequiredDocumentType,
  normalizeDocumentMeta,
  readEmployeeDocumentFile,
  employeeDocumentContentType,
  replaceEmployeeDocumentFile,
  resolveDocumentBackupOnApprove,
  saveCommittedDocumentBackupIfNeeded,
  saveEmployeeDocument,
  serializeEmployeeDocument,
  supersedeEmployeeDocument,
} from "../../lib/employee-documents.js";
import { verificationResetsForNumberChange } from "../../lib/profile-verification.js";
import { loadCurrentMemberCenters } from "../centers/member-centers.js";
import {
  parseDocumentUpload,
  type DocumentUploadRequest,
} from "../../middleware/parse-document-upload.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import {
  employedMembershipFilter,
  markMembershipEmployed,
  resolveIsEmployed,
} from "../../lib/membership-employment.js";
import { permissionsForRole } from "../employees/provision.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import {
  applyPendingCustomFieldOverlay,
  applyPendingProfileOverlay,
  loadProfileSectionStatuses,
  memberInclude,
  mergeProfileDocumentDecisionStatuses,
  profileTabSectionForSection,
  sectionsForProfileTab,
  SELF_PROFILE_MASK_KEYS,
  serializeMember,
} from "../employees/serialize-member.js";
import { reindexRequestSource, reindexRequestSources } from "../employees/request-index.js";
import { attachProfileEventsStream, emitProfileUpdated } from "../../lib/profile-events.js";

const workspaceRouter = Router();
const member = [requireAuth, requireOrgMember] as const;
/** Job section needs people.edit; other sections need profile.edit — see handler. */
const selfProfileEdit = [
  requireAuth,
  requireOrgMember,
  requireAnyPermission("profile.edit", "people.edit"),
] as const;
const selfDocumentsManage = [requireAuth, requireOrgMember] as const;
const grants = (req: AuthedRequest, permission: Permission) =>
  (req.permissions || []).includes(permission);

/** Organization Superadmin acts inside an entity without a membership, so has no personal profile. */
const rejectWithoutMembership = (
  req: AuthedRequest,
  res: { status: (code: number) => { json: (body: unknown) => void } },
) => {
  if (req.membershipId) return false;
  res.status(404).json({
    success: false,
    message: "You do not have an employee profile in this entity.",
  });
  return true;
};

const rejectUnlessEmployed = async (
  req: AuthedRequest,
  res: { status: (code: number) => { json: (body: unknown) => void } },
) => {
  if (rejectWithoutMembership(req, res)) return false;
  const membership = await prisma.membership.findUnique({
    where: { id: req.membershipId },
    select: { isEmployed: true },
  });
  if (!membership?.isEmployed) {
    res.status(403).json({
      success: false,
      message: "Onboard as an employee before using personal HR features.",
    });
    return false;
  }
  return true;
};

const companyAdmin = [requireAuth, requirePermission("company.manage")] as const;
const modulesAdmin = [requireAuth, requirePermission("company.manage")] as const;
const structureAdmin = [
  requireAuth,
  requirePermission("structure.manage"),
  rejectEntityStructureWrite,
] as const;
const structureRead = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
] as const;

const optionalText = z.string().trim().max(191).optional().nullable();

const profileSchema = z.object({
  legalName: optionalText,
  industry: optionalText,
  website: optionalText,
  phone: optionalText,
  timezone: optionalText,
  currency: z.string().trim().max(8).optional().nullable(),
  country: optionalText,
  operatingCountry: optionalText,
  city: optionalText,
  addressLine1: optionalText,
  addressLine2: optionalText,
  postalCode: z.string().trim().max(32).optional().nullable(),
  taxId: optionalText,
  registrationNumber: optionalText,
  cin: optionalText,
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional().nullable(),
  onboardingComplete: z.boolean().optional(),
});

const publicOrg = <
  T extends { id: string; logoUrl: string | null; googleClientSecret?: string | null },
>(
  organization: T,
) => {
  const { googleClientSecret: _secret, ...safe } = organization;
  return { ...safe, logoUrl: browserBrandLogoUrl(organization.id, organization.logoUrl) };
};

const withCatalog = (
  rows: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
) => {
  const map = new Map(rows.map((row) => [row.moduleId, row]));
  const timeLeaveRow = map.get("time_leave");
  const attendanceRow = map.get("attendance");
  const leaveRow = map.get("leave");

  const effectiveTimeLeave =
    timeLeaveRow !== undefined
      ? timeLeaveRow.enabled && (leaveRow === undefined || leaveRow.enabled)
      : attendanceRow !== undefined || leaveRow !== undefined
        ? Boolean(attendanceRow?.enabled || leaveRow?.enabled)
        : true;

  const baseCatalog = getModuleCatalog()
    .filter((module) => {
      if (module.id === "time_leave") {
        return effectiveTimeLeave;
      }
      const entry = map.get(module.id);
      return entry ? entry.enabled : module.core || module.defaultEnabled;
    })
    .map((module) => {
      const entry = map.get(module.id);
      return {
        ...module,
        employeeAccess: entry ? entry.employeeAccess : module.employeeDefault,
        employeeLocked: EMPLOYEE_LOCKED_MODULE_IDS.has(module.id),
      };
    });

  return [
    ...baseCatalog,
    {
      id: "attendance",
      name: "Attendance",
      description: "Attendance tracking, holidays, and work shifts",
      core: false,
      defaultEnabled: true,
      employeeDefault: true,
      enabled: attendanceRow !== undefined ? attendanceRow.enabled : effectiveTimeLeave,
      employeeAccess: attendanceRow?.employeeAccess ?? true,
      employeeLocked: false,
    },
    {
      id: "leave",
      name: "Leave",
      description: "Leave types, balances, and requests",
      core: false,
      defaultEnabled: true,
      employeeDefault: true,
      enabled: leaveRow !== undefined ? leaveRow.enabled : effectiveTimeLeave,
      employeeAccess: leaveRow?.employeeAccess ?? true,
      employeeLocked: false,
    },
  ];
};

workspaceRouter.get("/workspace", ...member, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  await seedOrgRoles(prisma, organizationId);
  await ensureOrgModules(prisma, organizationId);
  const [
    organization,
    modules,
    departmentCount,
    gradeCount,
    designationCount,
    peopleCount,
    membership,
    primaryCompany,
    reimbursementCategoryCount,
  ] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId } }),
    prisma.organizationModule.findMany({ where: { organizationId } }),
    prisma.department.count({ where: { organizationId } }),
    prisma.salaryGrade.count({ where: { organizationId } }),
    prisma.designation.count({ where: { organizationId } }),
    prisma.membership.count({
      where: { organizationId, ...employedMembershipFilter() },
    }),
    req.membershipId
      ? prisma.membership.findUnique({
          where: { id: req.membershipId },
          include: { profile: true, user: { select: { phone: true } } },
        })
      : Promise.resolve(null),
    prisma.company.findFirst({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: { name: true, logoUrl: true },
    }),
    prisma.reimbursementCategory.count({
      where: { entityId: organizationId, status: "active" },
    }),
  ]);
  if (!organization) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  // Only a job title promotes an operator. Leftover department, number, or dates do not.
  if (
    membership &&
    !membership.isEmployed &&
    resolveIsEmployed({
      roleSlug: membership.roleSlug,
      existingIsEmployed: false,
      designationId: membership.designationId,
      departmentId: membership.departmentId,
      employeeNumber: membership.employeeNumber,
      joinedOn: membership.joinedOn,
      employmentType: membership.employmentType,
      employmentStatus: membership.employmentStatus,
    })
  ) {
    await prisma.membership.update({
      where: { id: membership.id },
      data: { isEmployed: true },
    });
    membership.isEmployed = true;
  }

  const permissions = req.platformEntityAccessActive
    ? [...(req.permissions || [])]
    : await permissionsForRole(organizationId, {
        roleSlug: membership?.roleSlug || req.membershipRole || "member",
        designationId: membership?.designationId ?? null,
      });

  const catalog = withCatalog(modules);
  const access = await currentAccess(req);
  const isEmployed = membership
    ? membership.isEmployed !== false
    : req.platformEntityAccessActive
      ? false
      : true;
  const profileComplete =
    (req.membershipRole === "org_admin" && !isEmployed) ||
    Boolean(membership?.profileComplete) ||
    (req.platformEntityAccessActive && !membership);
  const personalProfileFields = membership
    ? {
        phone: membership.user.phone,
        dateOfBirth: membership.profile?.dateOfBirth,
        gender: membership.profile?.gender,
        addressLine1: membership.profile?.addressLine1,
        city: membership.profile?.city,
        country: membership.profile?.country,
        emergencyContactName: membership.profile?.emergencyContactName,
        emergencyContactPhone: membership.profile?.emergencyContactPhone,
      }
    : null;
  const personalProfileComplete =
    !isEmployed ||
    (personalProfileFields ? isEmployeeProfileComplete(personalProfileFields) : true);
  const missingProfileFields =
    !isEmployed || personalProfileComplete
      ? []
      : missingEmployeeProfileFieldLabels(personalProfileFields!);
  const safeOrg = publicOrg(organization);
  const colorScheme = await getInstanceColorScheme();
  res.json({
    success: true,
    data: {
      role: req.membershipRole,
      isEmployed,
      permissions,
      organization: {
        ...safeOrg,
        colorScheme,
        name: organization.name || primaryCompany?.name || safeOrg.name,
        logoUrl:
          safeOrg.logoUrl ?? browserBrandLogoUrl(organizationId, primaryCompany?.logoUrl ?? null),
      },
      modules: catalog,
      catalog,
      access,
      profileComplete,
      personalProfileComplete,
      missingProfileFields,
      stats: {
        departments: departmentCount,
        salaryGrades: gradeCount,
        designations: designationCount,
        people: peopleCount,
        reimbursementCategories: reimbursementCategoryCount,
      },
    },
  });
});

workspaceRouter.get("/me/access", ...member, async (req: AuthedRequest, res) => {
  res.json({ success: true, data: await currentAccess(req) });
});

const employmentOnboardSchema = z.object({
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1),
  salaryGradeId: z.string().trim().min(1).nullable().optional(),
  employmentType: z.string().trim().min(1).max(64).nullable().optional(),
  joinedOn: z.string().trim().refine(isValidIsoDate),
  workLocation: z.string().trim().max(191).nullable().optional(),
  employeeNumber: z.string().trim().min(1).max(64).nullable().optional(),
});

workspaceRouter.post("/me/employment", ...member, async (req: AuthedRequest, res) => {
  const parsed = employmentOnboardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues.some((issue) => issue.path[0] === "joinedOn")
        ? JOINING_DATE_REQUIRED_MESSAGE
        : "Select a job title to onboard as an employee.",
    });
    return;
  }
  const membership = req.membershipId
    ? await prisma.membership.findUnique({
        where: { id: req.membershipId },
      })
    : null;
  if (!membership || membership.organizationId !== req.organizationId) {
    if (rejectWithoutMembership(req, res)) return;
    res.status(404).json({ success: false, message: "Membership not found." });
    return;
  }
  if (membership.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
    res.status(403).json({
      success: false,
      message: "This membership has ended and cannot be onboarded.",
    });
    return;
  }
  if (membership.isEmployed) {
    res.status(409).json({ success: false, message: "You are already onboarded as an employee." });
    return;
  }
  const structure = await resolveOrgStructureIds(prisma, req.organizationId!, parsed.data);
  if (!structure.ok) {
    res.status(400).json({ success: false, message: structure.message });
    return;
  }
  if (!structure.designationId) {
    res.status(400).json({
      success: false,
      message: "Select a job title to onboard as an employee.",
    });
    return;
  }
  const toDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
  try {
    const updated = await markMembershipEmployed(prisma, membership, {
      departmentId: structure.departmentId,
      designationId: structure.designationId,
      salaryGradeId: structure.salaryGradeId,
      employmentType: parsed.data.employmentType ?? null,
      joinedOn: toDate(parsed.data.joinedOn),
      workLocation: parsed.data.workLocation ?? null,
      employeeNumber: parsed.data.employeeNumber ?? null,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "membership",
      entityId: membership.id,
      module: "people_structure",
      feature: "people_directory",
      description: "Onboarded as an employee while retaining entity admin access.",
      changedFields: ["isEmployed", "employeeNumber", "designationId"],
      previousValues: { isEmployed: false },
      updatedValues: {
        isEmployed: true,
        employeeNumber: updated.employeeNumber,
        designationId: updated.designationId,
      },
    });
    res.json({
      success: true,
      message: "You are now onboarded as an employee.",
      data: {
        isEmployed: true,
        employeeNumber: updated.employeeNumber,
        designationId: updated.designationId,
        departmentId: updated.departmentId,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not complete employee onboarding.";
    res.status(400).json({ success: false, message });
  }
});

const loadDepartmentTools = async (departmentId: string | null | undefined) => {
  if (!departmentId) return null;
  const rows = await prisma.departmentModule.findMany({ where: { departmentId } });
  return rows.length ? rows : null;
};

export const selfProfileSnapshot = (input: {
  firstName: string;
  lastName: string;
  phone: string | null;
  profile: {
    dateOfBirth: Date | string | null | undefined;
    gender: string | null | undefined;
    nationality: string | null | undefined;
    maritalStatus: string | null | undefined;
    personalEmail: string | null | undefined;
    bloodGroup: string | null | undefined;
    preferredName: string | null | undefined;
    alternatePhone: string | null | undefined;
    emergencyContactName: string | null | undefined;
    emergencyContactPhone: string | null | undefined;
    emergencyContactRelation: string | null | undefined;
    addressLine1: string | null | undefined;
    addressLine2: string | null | undefined;
    city: string | null | undefined;
    state: string | null | undefined;
    postalCode: string | null | undefined;
    country: string | null | undefined;
    permanentAddressLine1?: string | null | undefined;
    permanentAddressLine2?: string | null | undefined;
    permanentCity?: string | null | undefined;
    permanentState?: string | null | undefined;
    permanentPostalCode?: string | null | undefined;
    permanentCountry?: string | null | undefined;
    identityDocumentType: string | null | undefined;
    identityIssuingCountry: string | null | undefined;
    identityExpiresOn: Date | string | null | undefined;
    identityVerificationStatus: string | null | undefined;
    governmentId: string | null | undefined;
    bankAccountHolderName: string | null | undefined;
    bankName: string | null | undefined;
    bankCode: string | null | undefined;
    bankBranch: string | null | undefined;
    bankAccountType: string | null | undefined;
    bankVerificationStatus: string | null | undefined;
    bankAccountNumber: string | null | undefined;
    taxIdentifier: string | null | undefined;
    uan: string | null | undefined;
    pfNumber: string | null | undefined;
    esicNumber: string | null | undefined;
  } | null;
}) => {
  const dateOnly = (value: Date | string | null | undefined) =>
    value instanceof Date ? value.toISOString().slice(0, 10) : (value ?? null);
  return {
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone,
    preferredName: input.profile?.preferredName ?? null,
    alternatePhone: input.profile?.alternatePhone ?? null,
    dateOfBirth: dateOnly(input.profile?.dateOfBirth),
    gender: input.profile?.gender ?? null,
    nationality: input.profile?.nationality ?? null,
    maritalStatus: input.profile?.maritalStatus ?? null,
    personalEmail: input.profile?.personalEmail ?? null,
    bloodGroup: input.profile?.bloodGroup ?? null,
    emergencyContactName: input.profile?.emergencyContactName ?? null,
    emergencyContactPhone: input.profile?.emergencyContactPhone ?? null,
    emergencyContactRelation: input.profile?.emergencyContactRelation ?? null,
    addressLine1: input.profile?.addressLine1 ?? null,
    addressLine2: input.profile?.addressLine2 ?? null,
    city: input.profile?.city ?? null,
    state: input.profile?.state ?? null,
    postalCode: input.profile?.postalCode ?? null,
    country: input.profile?.country ?? null,
    permanentAddressLine1: input.profile?.permanentAddressLine1 ?? null,
    permanentAddressLine2: input.profile?.permanentAddressLine2 ?? null,
    permanentCity: input.profile?.permanentCity ?? null,
    permanentState: input.profile?.permanentState ?? null,
    permanentPostalCode: input.profile?.permanentPostalCode ?? null,
    permanentCountry: input.profile?.permanentCountry ?? null,
    identityDocumentType: input.profile?.identityDocumentType ?? null,
    identityIssuingCountry: input.profile?.identityIssuingCountry ?? null,
    identityExpiresOn: dateOnly(input.profile?.identityExpiresOn),
    identityVerificationStatus: input.profile?.identityVerificationStatus ?? null,
    governmentId: input.profile?.governmentId ?? null,
    bankAccountHolderName: input.profile?.bankAccountHolderName ?? null,
    bankName: input.profile?.bankName ?? null,
    bankCode: input.profile?.bankCode ?? null,
    bankBranch: input.profile?.bankBranch ?? null,
    bankAccountType: input.profile?.bankAccountType ?? null,
    bankVerificationStatus: input.profile?.bankVerificationStatus ?? null,
    bankAccountNumber: input.profile?.bankAccountNumber ?? null,
    taxIdentifier: input.profile?.taxIdentifier ?? null,
    uan: input.profile?.uan ?? null,
    pfNumber: input.profile?.pfNumber ?? null,
    esicNumber: input.profile?.esicNumber ?? null,
  };
};

export const changedSelfProfileFields = (
  before: Record<string, unknown>,
  update: Record<string, unknown>,
): Record<string, unknown> => {
  const rawUpdate = JSON.parse(JSON.stringify(update)) as Record<string, unknown>;
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawUpdate)) {
    if (key === "identityVerificationStatus" || key === "bankVerificationStatus") continue;
    const oldValue = before[key];
    let previous = oldValue === undefined || oldValue === null ? "" : String(oldValue).trim();
    let next = value === undefined || value === null ? "" : String(value).trim();
    if (key === "dateOfBirth" || key === "identityExpiresOn") {
      if (previous.includes("T")) previous = previous.slice(0, 10);
      if (next.includes("T")) next = next.slice(0, 10);
    }
    if (previous !== next) changed[key] = value;
  }
  return changed;
};

workspaceRouter.get("/me/profile/events", ...member, (req: AuthedRequest, res) => {
  if (rejectWithoutMembership(req, res)) return;
  attachProfileEventsStream(req, res, req.organizationId!, req.membershipId!);
});

workspaceRouter.get("/me/profile", ...member, async (req: AuthedRequest, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (rejectWithoutMembership(req, res)) return;
  const membership = await prisma.membership.findUnique({
    where: { id: req.membershipId },
    include: memberInclude,
  });
  if (!membership || membership.organizationId !== req.organizationId) {
    res.status(404).json({ success: false, message: "Membership not found." });
    return;
  }
  const [
    modules,
    departmentTools,
    customFields,
    documents,
    centers,
    pendingRows,
    baseStatuses,
    customFieldLayout,
  ] = await Promise.all([
    prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
    loadDepartmentTools(membership.departmentId),
    loadCustomFieldValues(membership.id),
    prisma.employeeDocument.findMany({
      where: {
        organizationId: req.organizationId!,
        membershipId: membership.id,
        verificationStatus: { not: "rejected" },
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    loadCurrentMemberCenters(req.organizationId!, membership.id),
    prisma.profileChangeRequest.findMany({
      where: {
        organizationId: req.organizationId!,
        membershipId: membership.id,
        status: "pending",
      },
      select: { id: true, section: true, payload: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    loadProfileSectionStatuses(prisma, req.organizationId!, membership.id),
    loadCustomFieldLayout(req.organizationId!),
  ]);
  const profileChangeStatuses = await mergeProfileDocumentDecisionStatuses(
    prisma,
    req.organizationId!,
    membership.id,
    baseStatuses,
  );
  const overlaid = applyPendingProfileOverlay(
    {
      user: membership.user,
      profile: (membership.profile as Record<string, unknown> | null) ?? null,
    },
    pendingRows,
  );
  const record = serializeMember(
    {
      ...membership,
      user: overlaid.user,
      profile:
        membership.profile || pendingRows.length > 0
          ? (overlaid.profile as typeof membership.profile)
          : null,
    },
    modules,
    departmentTools,
    undefined,
    applyPendingCustomFieldOverlay(customFields, pendingRows),
  );
  const missingFields = missingEmployeeProfileFieldLabels({
    phone: overlaid.user.phone,
    dateOfBirth: record.profile.dateOfBirth,
    gender: record.profile.gender,
    addressLine1: record.profile.addressLine1,
    city: record.profile.city,
    country: record.profile.country,
    emergencyContactName: record.profile.emergencyContactName,
    emergencyContactPhone: record.profile.emergencyContactPhone,
  });
  const pendingProfileChanges = [...pendingRows]
    .reverse()
    .map(({ id, section, createdAt }) => ({ id, section, createdAt }));
  res.json({
    success: true,
    data: {
      ...record,
      pendingProfileChange: pendingProfileChanges[0] ?? null,
      pendingProfileChanges,
      profileChangeStatuses,
      ...centers,
      customFieldLayout,
      isEmployed: membership.isEmployed !== false,
      profile: {
        ...record.profile,
        phone: overlaid.user.phone,
      },
      profileComplete:
        membership.roleSlug === "org_admin" && membership.isEmployed === false
          ? true
          : membership.profileComplete,
      missingFields: membership.isEmployed === false ? [] : missingFields,
      maskedFields: [],
      canRevealSensitive: true,
      documents: documents.map(serializeEmployeeDocument),
      documentTypes: EMPLOYEE_DOCUMENT_TYPES,
      permissions: {
        canEditJob: false,
        canEditPersonal: grants(req, "profile.edit"),
        canEditIdentity: grants(req, "profile.edit"),
        canEditBank: grants(req, "profile.edit"),
        canEditStatutory: grants(req, "profile.edit"),
        canManageDocuments: true,
        canRevealSensitive: true,
      },
    },
  });
});

const requiredPersonal = z.string().trim().min(1).max(191);
export const employeeSelfProfileSchema = z
  .object({
    section: z.enum(["personal", "identity", "bank", "statutory", "job"]).optional(),
    firstName: z.string().trim().min(1).max(191).optional(),
    lastName: z.string().trim().min(1).max(191).optional(),
    phone: z.string().trim().min(1).max(191).optional(),
    dateOfBirth: z.string().trim().min(1).optional(),
    gender: z
      .string()
      .trim()
      .max(64)
      .optional()
      .nullable()
      .transform((value) => (value ? value : null)),
    nationality: optionalText,
    maritalStatus: optionalText,
    personalEmail: optionalText,
    bloodGroup: optionalText,
    preferredName: optionalText,
    alternatePhone: optionalText,
    emergencyContactName: z.string().trim().min(1).max(191).optional(),
    emergencyContactPhone: z.string().trim().min(1).max(191).optional(),
    emergencyContactRelation: optionalText,
    addressLine1: optionalText,
    addressLine2: optionalText,
    city: optionalText,
    state: optionalText,
    postalCode: optionalText,
    country: optionalText,
    permanentAddressLine1: optionalText,
    permanentAddressLine2: optionalText,
    permanentCity: optionalText,
    permanentState: optionalText,
    permanentPostalCode: optionalText,
    permanentCountry: optionalText,
    identityDocumentType: optionalText,
    identityIssuingCountry: optionalText,
    identityExpiresOn: optionalText,
    governmentId: optionalText,
    bankAccountHolderName: optionalText,
    bankName: optionalText,
    bankCode: optionalText,
    bankBranch: optionalText,
    bankAccountType: optionalText,
    bankAccountNumber: optionalText,
    taxIdentifier: optionalText.transform((value) =>
      value === undefined ? undefined : value ? value : null,
    ),
    uan: optionalText,
    pfNumber: optionalText,
    esicNumber: optionalText,
    workLocation: optionalText,
    employmentType: optionalText,
    customFields: z.record(z.string(), z.string().max(2000)).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.section === "statutory" || data.section === "identity") return;
    if (data.section === "bank") {
      if (data.bankAccountHolderName !== undefined && !data.bankAccountHolderName?.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["bankAccountHolderName"],
          message: "Account holder name is required.",
        });
      }
      if (data.bankAccountNumber !== undefined && !data.bankAccountNumber?.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["bankAccountNumber"],
          message: "Account number is required.",
        });
      }
      return;
    }
    if ((data.section ?? "personal") !== "personal") {
      return;
    }
    const required = [
      "phone",
      "dateOfBirth",
      "emergencyContactName",
      "emergencyContactPhone",
    ] as const;
    for (const field of required) {
      const value = data[field];
      if (typeof value !== "string" || !requiredPersonal.safeParse(value).success) {
        ctx.addIssue({ code: "custom", path: [field], message: "Required" });
        continue;
      }
      if ((field === "phone" || field === "emergencyContactPhone") && !hasValidPhoneDigits(value)) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: "Enter a valid phone number (8–15 digits including country code).",
        });
      }
    }
  });

workspaceRouter.patch("/me/profile", ...selfProfileEdit, async (req: AuthedRequest, res) => {
  if (!(await rejectUnlessEmployed(req, res))) {
    return;
  }
  const parsed = employeeSelfProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Please complete all required personal details.",
      fields: Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0] || "form"), issue.message]),
      ),
    });
    return;
  }

  const membership = await prisma.membership.findUnique({
    where: { id: req.membershipId },
    include: { profile: true, user: true },
  });
  if (!membership || membership.organizationId !== req.organizationId) {
    res.status(404).json({ success: false, message: "Membership not found." });
    return;
  }

  const values = parsed.data;
  const section = values.section ?? "personal";

  if (section === "job") {
    if (!grants(req, "people.edit")) {
      res.status(403).json({ success: false, message: "You cannot edit job details." });
      return;
    }
    const isSuperadminSelf =
      isEligiblePlatformSuperadmin(req) && req.user!.id === membership.userId;
    if (
      !isSuperadminSelf &&
      membership.roleSlug === "org_admin" &&
      (await countActiveOrgAdmins(prisma, req.organizationId!)) >= 2
    ) {
      res.status(403).json({
        success: false,
        message:
          "In an entity with multiple administrators, ask another administrator to update your job details.",
      });
      return;
    }
    const before = {
      workLocation: membership.workLocation,
      employmentType: membership.employmentType,
    };
    const updated = await prisma.membership.update({
      where: { id: membership.id },
      data: {
        ...(values.workLocation !== undefined ? { workLocation: values.workLocation } : {}),
        ...(values.employmentType !== undefined ? { employmentType: values.employmentType } : {}),
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "membership",
      entityId: membership.id,
      module: "my_space",
      feature: "my_profile",
      source: "profile",
      description: "Updated job details from Profile.",
      ...snapshotDiff(before, {
        workLocation: updated.workLocation,
        employmentType: updated.employmentType,
      }),
    });
    res.json({
      success: true,
      message: "Job details saved.",
      data: {
        profileComplete: membership.profileComplete,
        firstName: membership.user.firstName,
        lastName: membership.user.lastName,
        email: membership.user.email,
        phone: membership.user.phone,
        avatarUrl: membership.user.avatarUrl ?? null,
        workLocation: updated.workLocation,
        employmentType: updated.employmentType,
      },
    });
    return;
  }

  if (!grants(req, "profile.edit")) {
    res.status(403).json({ success: false, message: "You cannot edit profile details." });
    return;
  }

  const current = membership.profile;
  let dateOfBirth: Date | null | undefined;
  if (section === "personal") {
    dateOfBirth = new Date(`${values.dateOfBirth}T00:00:00.000Z`);
    if (Number.isNaN(dateOfBirth.getTime())) {
      res.status(400).json({ success: false, message: "Enter a valid date of birth." });
      return;
    }
  }

  const identityExpiresOn =
    values.identityExpiresOn === undefined
      ? undefined
      : values.identityExpiresOn
        ? new Date(`${values.identityExpiresOn}T00:00:00.000Z`)
        : null;
  if (identityExpiresOn && Number.isNaN(identityExpiresOn.getTime())) {
    res.status(400).json({ success: false, message: "Enter a valid identity expiry date." });
    return;
  }

  const verificationResets = verificationResetsForNumberChange({
    current,
    next: values,
  });

  const definedFields = <T extends Record<string, unknown>>(row: T) =>
    Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as T;

  const personalUpdate = {
    dateOfBirth,
    gender: values.gender ?? null,
    nationality: values.nationality ?? null,
    maritalStatus: values.maritalStatus ?? null,
    personalEmail: values.personalEmail ?? null,
    bloodGroup: values.bloodGroup ?? null,
    ...(values.preferredName !== undefined ? { preferredName: values.preferredName } : {}),
    alternatePhone: values.alternatePhone ?? null,
    emergencyContactName: values.emergencyContactName,
    emergencyContactPhone: values.emergencyContactPhone,
    emergencyContactRelation: values.emergencyContactRelation ?? null,
    addressLine1: values.addressLine1 ?? null,
    addressLine2: values.addressLine2 ?? null,
    city: values.city ?? null,
    state: values.state ?? null,
    postalCode: values.postalCode ?? null,
    country: values.country ?? null,
    permanentAddressLine1: values.permanentAddressLine1 ?? null,
    permanentAddressLine2: values.permanentAddressLine2 ?? null,
    permanentCity: values.permanentCity ?? null,
    permanentState: values.permanentState ?? null,
    permanentPostalCode: values.permanentPostalCode ?? null,
    permanentCountry: values.permanentCountry ?? null,
  };
  const identityUpdate = definedFields({
    identityDocumentType: values.identityDocumentType,
    identityIssuingCountry: values.identityIssuingCountry,
    identityExpiresOn,
    governmentId: values.governmentId,
    ...verificationResets,
  });
  const bankUpdate = definedFields({
    bankAccountHolderName: values.bankAccountHolderName,
    bankName: values.bankName,
    bankCode: values.bankCode,
    bankBranch: values.bankBranch,
    bankAccountType: values.bankAccountType,
    bankAccountNumber: values.bankAccountNumber,
    ...verificationResets,
  });
  const statutoryUpdate = definedFields({
    taxIdentifier: values.taxIdentifier,
    uan: values.uan,
    pfNumber: values.pfNumber,
    esicNumber: values.esicNumber,
  });
  const sectionUpdate =
    section === "identity"
      ? identityUpdate
      : section === "bank"
        ? { ...bankUpdate, ...statutoryUpdate }
        : section === "statutory"
          ? statutoryUpdate
          : personalUpdate;

  const before = selfProfileSnapshot({
    firstName: membership.user.firstName,
    lastName: membership.user.lastName,
    phone: membership.user.phone,
    profile: membership.profile,
  });
  // Custom fields placed in this tab: type-checked, then saved directly or queued for HR per field.
  const customDirect: Array<{ definitionId: string; value: string }> = [];
  const customQueued: Record<string, string | null> = {};
  const customBefore: Record<string, unknown> = {};
  const customAfter: Record<string, unknown> = {};
  if (values.customFields && Object.keys(values.customFields).length > 0) {
    const [definitions, currentValues] = await Promise.all([
      prisma.employeeCustomFieldDefinition.findMany({
        where: {
          organizationId: req.organizationId!,
          section: { in: [...placementsForSelfSection(section)] },
        },
      }),
      loadCustomFieldValues(membership.id),
    ]);
    for (const [fieldKey, raw] of Object.entries(values.customFields)) {
      const definition = definitions.find((row) => row.fieldKey === fieldKey);
      if (!definition || !definition.employeeEditable) {
        res.status(403).json({ success: false, message: "You cannot edit one of these fields." });
        return;
      }
      const checked = normalizeCustomValue(definition, raw);
      if ("error" in checked) {
        res.status(400).json({ success: false, message: checked.error });
        return;
      }
      if ((currentValues[fieldKey] ?? "") === checked.value) continue;
      if (definition.requiresApproval && membership.roleSlug !== "org_admin") {
        customQueued[`custom.${fieldKey}`] = checked.value || null;
        continue;
      }
      customDirect.push({ definitionId: definition.id, value: checked.value });
      customBefore[`custom.${fieldKey}`] = currentValues[fieldKey] ?? null;
      customAfter[`custom.${fieldKey}`] = checked.value || null;
    }
  }
  const writeDirectCustom = async (db: Prisma.TransactionClient) => {
    for (const row of customDirect) {
      await db.employeeCustomFieldValue.upsert({
        where: {
          membershipId_definitionId: {
            membershipId: membership.id,
            definitionId: row.definitionId,
          },
        },
        create: { membershipId: membership.id, definitionId: row.definitionId, value: row.value },
        update: { value: row.value },
      });
    }
  };

  const personalProfileAlreadyComplete = isEmployeeProfileComplete({
    phone: membership.user.phone,
    dateOfBirth: current?.dateOfBirth,
    gender: current?.gender,
    addressLine1: current?.addressLine1,
    city: current?.city,
    country: current?.country,
    emergencyContactName: current?.emergencyContactName,
    emergencyContactPhone: current?.emergencyContactPhone,
  });

  const queueProfileChange = async (changeSection: string, payload: Prisma.InputJsonValue) => {
    const sectionsToReplace = changeSection === "bank" ? ["bank", "statutory"] : [changeSection];
    const existingPendingRows = await prisma.profileChangeRequest.findMany({
      where: {
        organizationId: req.organizationId!,
        membershipId: membership.id,
        section: { in: sectionsToReplace },
        status: "pending",
      },
      select: { id: true },
    });
    const created = await prisma.$transaction(async (tx) => {
      await tx.profileChangeRequest.updateMany({
        where: {
          organizationId: req.organizationId!,
          membershipId: membership.id,
          section: { in: sectionsToReplace },
          status: "pending",
        },
        data: { status: "cancelled", decidedAt: new Date() },
      });
      return tx.profileChangeRequest.create({
        data: {
          organizationId: req.organizationId!,
          membershipId: membership.id,
          section: changeSection,
          payload,
        },
        select: { id: true, createdAt: true },
      });
    });
    void reindexRequestSources(req.organizationId!, "profile_change", [
      created.id,
      ...existingPendingRows.map((row) => row.id),
    ]);
    const employeeName =
      `${membership.user.firstName} ${membership.user.lastName}`.trim() || membership.user.email;
    notifyProfileChangeSubmitted(
      {
        id: created.id,
        organizationId: req.organizationId!,
        membershipId: membership.id,
        section: changeSection,
        employeeName,
        createdAt: created.createdAt,
      },
      { membershipId: membership.id, name: employeeName },
    );
  };

  const isSuperadminSelf = isEligiblePlatformSuperadmin(req) && req.user!.id === membership.userId;
  const needsAdminApproval = isSuperadminSelf
    ? false
    : membership.roleSlug === "org_admin"
      ? (await countActiveOrgAdmins(prisma, req.organizationId!)) >= 2
      : true;

  if (
    needsAdminApproval &&
    ((section === "personal" && personalProfileAlreadyComplete) ||
      section === "identity" ||
      section === "bank" ||
      section === "statutory")
  ) {
    const reviewUpdate = {
      ...sectionUpdate,
      ...(section === "personal"
        ? { firstName: values.firstName, lastName: values.lastName, phone: values.phone }
        : {}),
    };
    const onlyChanged = { ...changedSelfProfileFields(before, reviewUpdate), ...customQueued };
    if (customDirect.length > 0) {
      await writeDirectCustom(prisma);
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "employee_profile",
        entityId: membership.id,
        module: "my_space",
        feature: "my_profile",
        source: "profile",
        description: "Updated custom fields from Profile.",
        ...snapshotDiff(customBefore, customAfter),
      });
    }
    if (Object.keys(onlyChanged).length === 0) {
      const sectionsToClear = section === "bank" ? ["bank", "statutory"] : [section];
      const existing = await prisma.profileChangeRequest.findMany({
        where: {
          organizationId: req.organizationId!,
          membershipId: membership.id,
          section: { in: sectionsToClear },
          status: "pending",
        },
        select: { id: true },
      });
      if (existing.length > 0) {
        await prisma.profileChangeRequest.updateMany({
          where: {
            organizationId: req.organizationId!,
            id: { in: existing.map((row) => row.id) },
          },
          data: { status: "cancelled", decidedAt: new Date() },
        });
        void reindexRequestSources(
          req.organizationId!,
          "profile_change",
          existing.map((row) => row.id),
        );
        emitProfileUpdated({
          organizationId: req.organizationId!,
          membershipId: membership.id,
          kind: "profile_change",
        });
        res.json({
          success: true,
          message: "Pending changes cancelled. Your profile matches the saved values.",
          data: { pendingCancelled: true },
        });
        return;
      }
      res.json({
        success: true,
        message: customDirect.length > 0 ? "Profile saved." : "No profile changes detected.",
        data: {
          profileComplete: membership.profileComplete,
          firstName: membership.user.firstName,
          lastName: membership.user.lastName,
          email: membership.user.email,
          phone: membership.user.phone,
          avatarUrl: membership.user.avatarUrl ?? null,
        },
      });
      return;
    }
    await queueProfileChange(section, onlyChanged as Prisma.InputJsonValue);
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      kind: "profile_change",
    });
    res.json({
      success: true,
      message: "Submitted for admin approval. Your current profile is unchanged.",
      data: { pendingApproval: true },
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    if (section === "personal") {
      await tx.user.update({
        where: { id: membership.userId },
        data: {
          phone: values.phone,
          ...(values.firstName ? { firstName: values.firstName } : {}),
          ...(values.lastName ? { lastName: values.lastName } : {}),
        },
      });
    }
    const directSectionUpdate = { ...sectionUpdate } as Record<string, unknown>;
    if (section === "identity" && (values.governmentId || values.identityDocumentType)) {
      directSectionUpdate.identityVerificationStatus = "verified";
    }
    if (
      section === "bank" &&
      (values.bankAccountNumber ||
        values.bankAccountHolderName ||
        values.bankName ||
        values.bankCode)
    ) {
      directSectionUpdate.bankVerificationStatus = "verified";
    }
    await tx.employeeProfile.upsert({
      where: { membershipId: membership.id },
      create: {
        membershipId: membership.id,
        ...directSectionUpdate,
      },
      update: directSectionUpdate,
    });
    await writeDirectCustom(tx);
    const profileRow = await tx.employeeProfile.findUnique({
      where: { membershipId: membership.id },
    });
    const userRow = await tx.user.findUnique({ where: { id: membership.userId } });
    const identityCount = await tx.employeeIdentityDocument.count({
      where: { membershipId: membership.id },
    });
    const profileComplete =
      membership.roleSlug === "org_admin" ||
      isEmployeeSelfProfileComplete({
        phone: userRow?.phone,
        dateOfBirth: profileRow?.dateOfBirth,
        gender: profileRow?.gender,
        addressLine1: profileRow?.addressLine1,
        city: profileRow?.city,
        country: profileRow?.country,
        emergencyContactName: profileRow?.emergencyContactName,
        emergencyContactPhone: profileRow?.emergencyContactPhone,
        taxIdentifier: profileRow?.taxIdentifier,
        identityDocumentType: profileRow?.identityDocumentType,
        governmentId: profileRow?.governmentId,
        identityDocumentCount: identityCount,
      });
    await tx.membership.update({
      where: { id: membership.id },
      data: { profileComplete },
    });
  });

  const fresh = await prisma.membership.findUnique({
    where: { id: membership.id },
    include: { profile: true, user: true },
  });
  const after = selfProfileSnapshot({
    firstName: fresh?.user.firstName || values.firstName || membership.user.firstName,
    lastName: fresh?.user.lastName || values.lastName || membership.user.lastName,
    phone: fresh?.user.phone ?? values.phone ?? membership.user.phone,
    profile: fresh?.profile ?? membership.profile,
  });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
    action: "UPDATE",
    entityType: "employee_profile",
    entityId: membership.id,
    module: "my_space",
    feature: "my_profile",
    source: "profile",
    description: "Updated personal details from Profile.",
    ...snapshotDiff({ ...before, ...customBefore }, { ...after, ...customAfter }),
  });
  const queuedCustom = Object.keys(customQueued).length > 0;
  if (queuedCustom) {
    await queueProfileChange(section, customQueued as Prisma.InputJsonValue);
  }

  emitProfileUpdated({
    organizationId: req.organizationId!,
    membershipId: membership.id,
    kind: "profile",
  });
  res.json({
    success: true,
    message: queuedCustom
      ? "Profile saved. Some changes were sent for admin approval."
      : "Profile saved.",
    data: {
      profileComplete: fresh?.profileComplete ?? membership.profileComplete,
      firstName: fresh?.user.firstName,
      lastName: fresh?.user.lastName,
      email: fresh?.user.email,
      phone: fresh?.user.phone,
      avatarUrl: fresh?.user.avatarUrl ?? null,
    },
  });
});

workspaceRouter.post(
  "/me/profile/changes/:requestId/acknowledge",
  ...member,
  async (req: AuthedRequest, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (rejectWithoutMembership(req, res)) return;
    const requestId = String(req.params.requestId ?? "").trim();
    if (!requestId) {
      res.status(400).json({ success: false, message: "Request id is required." });
      return;
    }
    let targetSection: string | null = null;
    if (requestId.startsWith("docdec:")) {
      const rawAuditId = requestId.slice("docdec:".length);
      let parsedAuditId: bigint | null = null;
      try {
        parsedAuditId = BigInt(rawAuditId);
      } catch {
        parsedAuditId = null;
      }
      if (parsedAuditId === null) {
        res.status(404).json({ success: false, message: "Profile update decision not found." });
        return;
      }
      const docAudit = await prisma.auditLog.findFirst({
        where: {
          id: parsedAuditId,
          organizationId: req.organizationId!,
          resourceType: "profile_doc_decision",
          resourceId: { startsWith: `${req.membershipId!}:` },
        },
        select: { metadata: true },
      });
      if (!docAudit) {
        res.status(404).json({ success: false, message: "Profile update decision not found." });
        return;
      }
      const docTab = (docAudit.metadata as { tabSection?: unknown } | null)?.tabSection;
      targetSection = typeof docTab === "string" ? docTab : "bank";
    } else {
      const changeRequest = await prisma.profileChangeRequest.findFirst({
        where: {
          id: requestId,
          organizationId: req.organizationId!,
          membershipId: req.membershipId!,
          status: { in: ["approved", "rejected"] },
        },
        select: { id: true, section: true, status: true },
      });
      if (!changeRequest) {
        res.status(404).json({ success: false, message: "Profile update decision not found." });
        return;
      }
      targetSection = changeRequest.section;
    }
    const tabSections = sectionsForProfileTab(targetSection);
    const [decidedInTab, docDecisionsInTab] = await Promise.all([
      prisma.profileChangeRequest.findMany({
        where: {
          organizationId: req.organizationId!,
          membershipId: req.membershipId!,
          section: { in: tabSections.length ? tabSections : [targetSection] },
          status: { in: ["approved", "rejected"] },
        },
        select: { id: true, section: true, status: true },
      }),
      prisma.auditLog.findMany({
        where: {
          organizationId: req.organizationId!,
          resourceType: "profile_doc_decision",
          resourceId: {
            startsWith: `${req.membershipId!}:${profileTabSectionForSection(targetSection) ?? tabSections[0] ?? targetSection}:`,
          },
        },
        orderBy: [{ id: "desc" }],
        take: 25,
        select: { id: true, action: true },
      }),
    ]);
    const uniqueTargetIds = [
      ...new Set([
        ...decidedInTab.map((row) => row.id),
        ...docDecisionsInTab.map((row) => `docdec:${String(row.id)}`),
        requestId,
      ]),
    ];
    const existingAcks = uniqueTargetIds.length
      ? await prisma.auditLog.findMany({
          where: {
            organizationId: req.organizationId!,
            resourceType: "profile_change_ack",
            resourceId: { in: uniqueTargetIds },
          },
          select: { resourceId: true },
        })
      : [];
    const existingSet = new Set(existingAcks.map((row) => row.resourceId));
    await Promise.all([
      ...decidedInTab
        .filter((item) => !existingSet.has(item.id))
        .map((item) =>
          writeAuditLog(prisma, {
            organizationId: req.organizationId!,
            actorUserId: req.user!.id,
            actorName: actorDisplayName(req.user),
            action: "ACKNOWLEDGE",
            entityType: "profile_change_ack",
            entityId: item.id,
            module: "my_space",
            feature: "my_profile",
            source: "profile",
            description: `Acknowledged ${item.status} ${item.section} profile changes.`,
          }),
        ),
      ...docDecisionsInTab
        .filter((item) => !existingSet.has(`docdec:${String(item.id)}`))
        .map((item) =>
          writeAuditLog(prisma, {
            organizationId: req.organizationId!,
            actorUserId: req.user!.id,
            actorName: actorDisplayName(req.user),
            action: "ACKNOWLEDGE",
            entityType: "profile_change_ack",
            entityId: `docdec:${String(item.id)}`,
            module: "my_space",
            feature: "my_profile",
            source: "profile",
            description: `Acknowledged document decision in ${targetSection}.`,
          }),
        ),
    ]);
    const baseStatuses = await loadProfileSectionStatuses(
      prisma,
      req.organizationId!,
      req.membershipId!,
    );
    const profileChangeStatuses = await mergeProfileDocumentDecisionStatuses(
      prisma,
      req.organizationId!,
      req.membershipId!,
      baseStatuses,
    );
    res.json({
      success: true,
      data: { profileChangeStatuses },
    });
  },
);

const revealFieldSchema = z.object({
  fieldKey: z.string().trim().min(1),
});

workspaceRouter.post("/me/profile/reveal-field", ...member, async (req: AuthedRequest, res) => {
  const parsed = revealFieldSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Choose a field to show." });
    return;
  }
  if (!SELF_PROFILE_MASK_KEYS.has(parsed.data.fieldKey)) {
    res.status(400).json({ success: false, message: "That field cannot be revealed here." });
    return;
  }
  if (rejectWithoutMembership(req, res)) return;
  const membership = await prisma.membership.findUnique({
    where: { id: req.membershipId },
    include: memberInclude,
  });
  if (!membership || membership.organizationId !== req.organizationId) {
    res.status(404).json({ success: false, message: "Membership not found." });
    return;
  }
  const policies = await loadFieldPolicies(req.organizationId!);
  const policy = policies.find((row) => row.key === parsed.data.fieldKey);
  if (!policy?.sensitive) {
    res.status(400).json({ success: false, message: "That field is not marked sensitive." });
    return;
  }
  const [modules, departmentTools, customFields] = await Promise.all([
    prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
    loadDepartmentTools(membership.departmentId),
    loadCustomFieldValues(membership.id),
  ]);
  const record = serializeMember(
    membership,
    modules,
    departmentTools,
    undefined,
    customFields,
  ) as Record<string, unknown>;
  const value = readFieldValue(record, parsed.data.fieldKey);
  res.json({
    success: true,
    message: "Field revealed.",
    data: { fieldKey: parsed.data.fieldKey, value },
  });
});

const ownDocument = async (req: AuthedRequest, documentId: string) =>
  req.membershipId
    ? prisma.employeeDocument.findFirst({
        where: {
          id: documentId,
          organizationId: req.organizationId!,
          membershipId: req.membershipId,
        },
        include: {
          uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      })
    : null;

workspaceRouter.use("/me/profile/identity-documents", identityDocumentsRouter);

workspaceRouter.get("/me/profile/documents", ...member, async (req: AuthedRequest, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (rejectWithoutMembership(req, res)) return;
  const rows = await prisma.employeeDocument.findMany({
    where: {
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      verificationStatus: { not: "rejected" },
    },
    include: {
      uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({
    success: true,
    data: rows.map(serializeEmployeeDocument),
    documentTypes: EMPLOYEE_DOCUMENT_TYPES,
    canManage: (req.permissions || []).includes("profile.documents_manage"),
  });
});

workspaceRouter.post(
  "/me/profile/documents",
  ...selfDocumentsManage,
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    if (!(await rejectUnlessEmployed(req, res))) {
      return;
    }
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    const meta = normalizeDocumentMeta({
      documentType: upload.documentType,
      title: upload.title,
    });
    if (!meta.ok) {
      res.status(400).json({ success: false, message: meta.message });
      return;
    }
    const expiresOn =
      documentTypeHasExpiry(meta.documentType) &&
      upload.expiresOn &&
      /^\d{4}-\d{2}-\d{2}$/.test(upload.expiresOn)
        ? new Date(`${upload.expiresOn}T00:00:00.000Z`)
        : null;
    const isRequiredType = isRequiredDocumentType(meta.documentType);
    const existingRequired = isRequiredType
      ? await prisma.employeeDocument.findFirst({
          where: {
            organizationId: req.organizationId!,
            membershipId: req.membershipId!,
            documentType: meta.documentType,
          },
          orderBy: { createdAt: "desc" },
        })
      : null;

    if (existingRequired && existingRequired.verificationStatus !== "rejected") {
      res.status(400).json({
        success: false,
        message: "Only rejected required documents can be replaced.",
      });
      return;
    }

    const existingQuickSlot = existingRequired
      ? null
      : await findMatchingQuickSlotDocument({
          organizationId: req.organizationId!,
          membershipId: req.membershipId!,
          documentType: meta.documentType,
          title: meta.title,
        });
    const existingTarget = existingRequired ?? existingQuickSlot;

    const autoVerify = await shouldAutoApproveSelfRequest(prisma, req, req.membershipId);
    const targetVerificationStatus = autoVerify ? "verified" : "pending";
    try {
      const preserveOldFile =
        existingTarget && !autoVerify
          ? await saveCommittedDocumentBackupIfNeeded({
              organizationId: req.organizationId!,
              actorUserId: req.user!.id,
              actorName: actorDisplayName(req.user),
              document: existingTarget,
            })
          : false;
      const row = existingTarget
        ? await supersedeEmployeeDocument({
            existingDocumentId: existingTarget.id,
            organizationId: req.organizationId!,
            membershipId: req.membershipId!,
            uploadedByUserId: req.user!.id,
            oldStorageKey: existingTarget.storageKey,
            title: meta.title,
            fileName: upload.fileName,
            mimeType: upload.mime,
            buffer: upload.buffer,
            expiresOn,
            verificationStatus: targetVerificationStatus,
            preserveOldFile,
          })
        : await saveEmployeeDocument({
            organizationId: req.organizationId!,
            membershipId: req.membershipId!,
            uploadedByUserId: req.user!.id,
            documentType: meta.documentType,
            title: meta.title,
            fileName: upload.fileName,
            mimeType: upload.mime,
            buffer: upload.buffer,
            expiresOn,
            verificationStatus: targetVerificationStatus,
          });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: existingTarget ? "UPDATE" : "CREATE",
        entityType: "employee_document",
        entityId: row.id,
        module: "my_space",
        feature: "my_profile",
        source: "profile",
        description: existingTarget
          ? `Replaced document ${meta.title} from Profile.`
          : `Uploaded document ${meta.title} from Profile.`,
        metadata: {
          membershipId: req.membershipId,
          documentType: meta.documentType,
          title: meta.title,
          verificationStatus: row.verificationStatus,
          superseded: Boolean(existingTarget),
        },
      });
      if (!autoVerify) {
        await notifyDocumentUploaded(row, {
          membershipId: req.membershipId!,
          name: actorDisplayName(req.user),
        });
      }
      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: req.membershipId!,
        kind: "document",
      });
      res.status(existingTarget ? 200 : 201).json({
        success: true,
        message: existingTarget ? "Document replaced." : "Document uploaded.",
        data: serializeEmployeeDocument(row),
      });
    } catch (err) {
      if (handleDocumentWriteError(res, err)) {
        return;
      }
      throw err;
    }
  },
);

workspaceRouter.get(
  "/me/profile/documents/:documentId/download",
  ...member,
  async (req: AuthedRequest, res) => {
    const row = await ownDocument(req, String(req.params.documentId));
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    let buffer: Buffer;
    try {
      buffer = await readEmployeeDocumentFile({
        organizationId: req.organizationId!,
        membershipId: row.membershipId,
        storageKey: row.storageKey,
      });
    } catch (err: unknown) {
      if (isMissingStorageObject(err)) {
        res.status(404).json({ success: false, message: "Document file not found on storage." });
        return;
      }
      throw err;
    }
    const inline =
      String(req.query.inline || "") === "1" || String(req.query.preview || "") === "1";
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "EXPORT",
      entityType: "employee_document",
      entityId: row.id,
      module: "my_space",
      feature: "my_profile",
      source: "profile",
      description: `${inline ? "Previewed" : "Downloaded"} document ${row.title} from Profile.`,
      metadata: {
        membershipId: row.membershipId,
        title: row.title,
        documentType: row.documentType,
      },
    });
    const safeTitle = row.title.replace(/[^\w\s.-]/g, "").trim() || "document";
    const ext = path.extname(row.fileName) || "";
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", employeeDocumentContentType(row));
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${safeTitle.replace(/"/g, "")}${ext}"`,
    );
    res.send(buffer);
  },
);

workspaceRouter.patch(
  "/me/profile/documents/:documentId",
  ...selfDocumentsManage,
  async (req: AuthedRequest, res) => {
    if (!(await rejectUnlessEmployed(req, res))) {
      return;
    }
    const row = await ownDocument(req, String(req.params.documentId));
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    const canManageAll = (req.permissions || []).includes("people.edit");
    if (!canManageAll && row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only edit documents you uploaded.",
      });
      return;
    }
    const hasTitle = req.body?.title !== undefined;
    const hasDocType = req.body?.documentType !== undefined;
    const hasExpiry = req.body?.expiresOn !== undefined;

    if (!hasTitle && !hasDocType && !hasExpiry) {
      res.json({
        success: true,
        message: "Document updated.",
        data: serializeEmployeeDocument(row),
      });
      return;
    }

    let newTitle: string | undefined;
    if (hasTitle) {
      if (typeof req.body.title !== "string" || req.body.title.trim().length < 2) {
        res
          .status(400)
          .json({ success: false, message: "Document name must be at least 2 characters." });
        return;
      }
      if (req.body.title.trim().length > 191) {
        res.status(400).json({ success: false, message: "Document name is too long." });
        return;
      }
      newTitle = req.body.title.trim();
    }

    let newDocType: string | undefined;
    if (hasDocType) {
      if (
        typeof req.body.documentType !== "string" ||
        !documentTypeKeys.has(req.body.documentType.trim())
      ) {
        res.status(400).json({ success: false, message: "Select a valid document type." });
        return;
      }
      newDocType = req.body.documentType.trim();
    }

    const effectiveDocType = newDocType ?? row.documentType;
    const needsExpiry = documentTypeHasExpiry(effectiveDocType);

    let newExpiresOn: Date | null | undefined;
    if (hasExpiry) {
      const raw = req.body.expiresOn;
      if (raw === null || raw === "") {
        if (needsExpiry) {
          res.status(400).json({
            success: false,
            message: "Expiry date is required for this document type.",
          });
          return;
        }
        newExpiresOn = null;
      } else if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
        const parsed = new Date(`${raw.trim()}T00:00:00.000Z`);
        if (Number.isNaN(parsed.getTime())) {
          res.status(400).json({ success: false, message: "Enter a valid expiry date." });
          return;
        }
        newExpiresOn = parsed;
      } else {
        res.status(400).json({ success: false, message: "Enter a valid expiry date." });
        return;
      }
    } else if (hasDocType) {
      if (needsExpiry && !row.expiresOn) {
        res.status(400).json({
          success: false,
          message: "Expiry date is required for this document type.",
        });
        return;
      }
      if (!needsExpiry && row.expiresOn) {
        newExpiresOn = null;
      }
    }

    const selfEdit = true;
    const reentersReview =
      selfEdit && (row.verificationStatus === "verified" || row.verificationStatus === "rejected");

    const data: {
      title?: string;
      documentType?: string;
      expiresOn?: Date | null;
      verificationStatus?: string;
      rejectionReason?: string | null;
    } = {};
    if (newTitle !== undefined) data.title = newTitle;
    if (newDocType !== undefined) data.documentType = newDocType;
    if (newExpiresOn !== undefined) data.expiresOn = newExpiresOn;
    if (reentersReview) {
      data.verificationStatus = "pending";
      data.rejectionReason = null;
    }

    const updated = await prisma.employeeDocument.update({
      where: { id: row.id },
      data,
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    void reindexRequestSource(req.organizationId!, "document", updated.id);

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "employee_document",
      entityId: row.id,
      module: "my_space",
      feature: "my_profile",
      source: "profile",
      description: `Updated document ${updated.title} from Profile.`,
      metadata: {
        membershipId: row.membershipId,
        title: updated.title,
        documentType: updated.documentType,
        verificationStatus: updated.verificationStatus,
      },
    });

    if (reentersReview) {
      const employeeName =
        `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
        req.user?.email ||
        "An employee";
      const org = await prisma.organization.findUnique({
        where: { id: req.organizationId },
        select: { name: true },
      });
      await notifyOrgAdmins({
        organizationId: req.organizationId!,
        title: "Document waiting for approval",
        body: `${employeeName} updated ${updated.title}. It stays pending until an administrator reviews it.`,
        mail: {
          name: "profileChangePending",
          vars: {
            orgName: org?.name ?? "your entity",
            employeeName,
            section: "document",
          },
        },
      });
    }

    res.json({
      success: true,
      message: "Document updated.",
      data: serializeEmployeeDocument(updated),
    });
  },
);

workspaceRouter.post(
  "/me/profile/documents/:documentId/replace",
  ...selfDocumentsManage,
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    if (!(await rejectUnlessEmployed(req, res))) {
      return;
    }
    const row = await ownDocument(req, String(req.params.documentId));
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    const canManageAll = (req.permissions || []).includes("people.edit");
    if (!canManageAll && row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only edit documents you uploaded.",
      });
      return;
    }
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    const meta = normalizeDocumentMeta({
      documentType: upload.documentType || row.documentType,
      title: upload.title || row.title,
    });
    if (!meta.ok) {
      res.status(400).json({ success: false, message: meta.message });
      return;
    }
    const needsExpiry = documentTypeHasExpiry(meta.documentType);
    if (needsExpiry && !upload.expiresOn) {
      res
        .status(400)
        .json({ success: false, message: "Expiry date is required for this document type." });
      return;
    }
    if (upload.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(upload.expiresOn)) {
      res.status(400).json({ success: false, message: "Enter a valid expiry date." });
      return;
    }
    const expiresOn =
      needsExpiry && upload.expiresOn ? new Date(`${upload.expiresOn}T00:00:00.000Z`) : null;
    const autoVerify = await shouldAutoApproveSelfRequest(prisma, req, req.membershipId);
    const selfUpload = !autoVerify;
    const verificationStatus = autoVerify ? "verified" : "pending";

    try {
      const preserveOldFile = !autoVerify
        ? await saveCommittedDocumentBackupIfNeeded({
            organizationId: req.organizationId!,
            actorUserId: req.user!.id,
            actorName: actorDisplayName(req.user),
            document: row,
          })
        : false;
      const updated = await replaceEmployeeDocumentFile({
        organizationId: req.organizationId!,
        membershipId: row.membershipId,
        documentId: row.id,
        documentType: meta.documentType,
        title: meta.title,
        fileName: upload.fileName,
        mimeType: upload.mime,
        buffer: upload.buffer,
        expiresOn,
        verificationStatus,
        preserveOldFile,
      });

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "employee_document",
        entityId: row.id,
        module: "my_space",
        feature: "my_profile",
        source: "profile",
        description: `Replaced file for document ${meta.title} from Profile.`,
        metadata: {
          membershipId: row.membershipId,
          documentType: meta.documentType,
          title: meta.title,
          fileName: updated.fileName,
          verificationStatus: updated.verificationStatus,
        },
      });

      if (selfUpload) {
        const employeeName =
          `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
          req.user?.email ||
          "An employee";
        const org = await prisma.organization.findUnique({
          where: { id: req.organizationId },
          select: { name: true },
        });
        await notifyOrgAdmins({
          organizationId: req.organizationId!,
          title: "Document waiting for approval",
          body: `${employeeName} replaced ${meta.title}. It stays pending until an administrator reviews it.`,
          mail: {
            name: "profileChangePending",
            vars: {
              orgName: org?.name ?? "your entity",
              employeeName,
              section: "document",
            },
          },
        });
      }

      res.json({
        success: true,
        message: "Document file replaced successfully.",
        data: serializeEmployeeDocument(updated),
      });
    } catch (err) {
      if (handleDocumentWriteError(res, err)) {
        return;
      }
      throw err;
    }
  },
);

workspaceRouter.delete(
  "/me/profile/documents/:documentId",
  ...selfDocumentsManage,
  async (req: AuthedRequest, res) => {
    if (!(await rejectUnlessEmployed(req, res))) {
      return;
    }
    const row = await ownDocument(req, String(req.params.documentId));
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    if (row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only delete documents you uploaded.",
      });
      return;
    }
    await resolveDocumentBackupOnApprove({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      documentId: row.id,
      currentStorageKey: row.storageKey,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
    });
    await deleteEmployeeDocumentFile({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      storageKey: row.storageKey,
    });
    await prisma.employeeDocument.delete({ where: { id: row.id } });
    void reindexRequestSource(req.organizationId!, "document", row.id);
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "DELETE",
      entityType: "employee_document",
      entityId: row.id,
      module: "my_space",
      feature: "my_profile",
      source: "profile",
      description: `Deleted document ${row.title} from Profile.`,
      metadata: {
        membershipId: row.membershipId,
        title: row.title,
        documentType: row.documentType,
      },
    });
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      kind: "document",
    });
    res.json({ success: true, message: "Document deleted." });
  },
);

workspaceRouter.post(
  "/me/profile/avatar",
  ...member,
  parseLogoUpload,
  async (req: AuthedRequest & LogoUploadRequest, res) => {
    if (!(await rejectUnlessEmployed(req, res))) {
      return;
    }
    const upload = req.logoUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a photo." });
      return;
    }
    try {
      const avatarUrl = await saveUserAvatarBuffer(req.user!.id, upload.buffer, upload.mime);
      const user = await prisma.user.update({
        where: { id: req.user!.id },
        data: { avatarUrl },
        select: { avatarUrl: true },
      });
      res.json({
        success: true,
        message: "Photo saved.",
        data: { avatarUrl: user.avatarUrl },
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Could not save photo.",
      });
    }
  },
);

workspaceRouter.delete("/me/profile/avatar", ...member, async (req: AuthedRequest, res) => {
  if (!(await rejectUnlessEmployed(req, res))) {
    return;
  }
  await prisma.user.update({
    where: { id: req.user!.id },
    data: { avatarUrl: null },
  });
  res.json({ success: true, message: "Photo removed.", data: { avatarUrl: null } });
});

workspaceRouter.patch("/profile", ...companyAdmin, async (req: AuthedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid company profile.",
    });
    return;
  }

  const existing = await prisma.organization.findUnique({ where: { id: req.organizationId } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  const legalName =
    parsed.data.legalName === undefined ? existing.legalName : parsed.data.legalName;
  if (!legalName?.trim()) {
    res.status(400).json({
      success: false,
      code: "legal_name_required",
      message: parsed.data.onboardingComplete
        ? "Entity name is required to complete company details."
        : "Entity name is required.",
    });
    return;
  }
  const { onboardingComplete, ...profile } = parsed.data;
  const organization = await prisma.organization.update({
    where: { id: req.organizationId },
    data: {
      ...profile,
      ...(onboardingComplete === undefined ? {} : { onboardingComplete }),
    },
  });

  const merged = {
    legalName: organization.legalName,
    logoUrl: organization.logoUrl,
    addressLine1: organization.addressLine1,
    addressLine2: organization.addressLine2,
    city: organization.city,
    country: organization.country,
    postalCode: organization.postalCode,
  };
  if (onboardingComplete || (merged.country?.trim() && merged.addressLine1?.trim())) {
    await syncPrimaryCompanyFromOrgProfile(prisma, {
      organizationId: req.organizationId!,
      ...merged,
      userId: req.user!.id,
    });
  }

  res.json({ success: true, message: "Company profile saved.", data: publicOrg(organization) });
});

workspaceRouter.post(
  "/profile/logo",
  ...companyAdmin,
  parseLogoUpload,
  async (req: AuthedRequest & LogoUploadRequest, res) => {
    const upload = req.logoUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a logo image." });
      return;
    }
    try {
      const logoUrl = await saveOrgLogoBuffer(req.organizationId!, upload.buffer, upload.mime);
      const organization = await prisma.organization.update({
        where: { id: req.organizationId },
        data: { logoUrl },
      });
      const primaryCompany = await prisma.company.findFirst({
        where: { organizationId: req.organizationId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (primaryCompany) {
        await prisma.company.update({
          where: { id: primaryCompany.id },
          data: { logoUrl },
        });
      }
      res.json({ success: true, message: "Logo saved.", data: { logoUrl: organization.logoUrl } });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Could not save logo.",
      });
    }
  },
);

workspaceRouter.patch("/modules", ...modulesAdmin, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({ employeeAccess: z.record(z.string(), z.boolean()) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid tool access." });
    return;
  }
  const rows = await prisma.organizationModule.findMany({
    where: { organizationId: req.organizationId },
  });
  await prisma.$transaction(
    rows.map((row) =>
      prisma.organizationModule.update({
        where: { id: row.id },
        data: {
          employeeAccess: EMPLOYEE_LOCKED_MODULE_IDS.has(row.moduleId)
            ? false
            : Object.hasOwn(parsed.data.employeeAccess, row.moduleId)
              ? Boolean(parsed.data.employeeAccess[row.moduleId])
              : row.employeeAccess,
        },
      }),
    ),
  );
  const refreshed = await prisma.organizationModule.findMany({
    where: { organizationId: req.organizationId },
  });
  res.json({
    success: true,
    message: "Employee tool access updated.",
    data: withCatalog(refreshed),
  });
});

const normalizeLevelLabel = (value: string) => value.trim().replace(/\s+/g, " ");
const normalizeLevelKey = (value: string) => normalizeLevelLabel(value).toLowerCase();

const gradeSchema = z.object({
  name: z.string().trim().min(1).max(191),
  code: z.string().trim().min(1).max(64),
  rank: z.number().int().positive(),
  description: optionalText,
});

const loadLevel = (organizationId: string, id: string) =>
  prisma.salaryGrade.findFirst({
    where: { id, organizationId },
  });

const countActiveLevelDependencies = async (organizationId: string, levelId: string) => {
  const [employees, openInvites] = await Promise.all([
    prisma.membership.count({
      where: {
        organizationId,
        salaryGradeId: levelId,
        employmentStatus: { not: "exited" },
      },
    }),
    prisma.invite.findMany({
      where: {
        organizationId,
        acceptedAt: null,
        kind: "EMPLOYEE",
      },
      select: { draft: true },
    }),
  ]);
  const pendingInvites = openInvites.filter((invite) => {
    if (!invite.draft || typeof invite.draft !== "object" || Array.isArray(invite.draft)) {
      return false;
    }
    return (invite.draft as { salaryGradeId?: unknown }).salaryGradeId === levelId;
  }).length;
  return { employees, pendingInvites, total: employees + pendingInvites };
};

type LevelDb = Prisma.TransactionClient | typeof prisma;

const levelConflicts = async (
  db: LevelDb,
  input: {
    organizationId: string;
    nameKey?: string;
    codeKey?: string;
    rank?: number;
    active?: boolean;
    excludeId?: string;
  },
) => {
  const { organizationId, nameKey, codeKey, rank, active = true, excludeId } = input;
  const exclude = excludeId ? { id: { not: excludeId } } : {};
  const [nameConflict, codeConflict, rankConflict] = await Promise.all([
    nameKey
      ? db.salaryGrade.findFirst({
          where: { organizationId, nameKey, ...exclude },
          select: { id: true },
        })
      : null,
    codeKey
      ? db.salaryGrade.findFirst({
          where: { organizationId, codeKey, ...exclude },
          select: { id: true },
        })
      : null,
    active && rank !== undefined
      ? db.salaryGrade.findFirst({
          where: { organizationId, sortOrder: rank, status: "active", ...exclude },
          select: { id: true },
        })
      : null,
  ]);
  return {
    nameConflict: Boolean(nameConflict),
    codeConflict: Boolean(codeConflict),
    rankConflict: Boolean(rankConflict),
  };
};

/**
 * GET /api/org/levels (and /api/org/salary-grades)
 *
 * Retrieves all compensation levels / salary grades for the current organization.
 *
 * @access Authenticated, structure.view | structure.manage
 * @returns 200 { success: true, data: SalaryGrade[] }
 */
const getLevels = async (req: AuthedRequest, res: import("express").Response) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status =
    typeof req.query.status === "string" && ["active", "inactive", "all"].includes(req.query.status)
      ? req.query.status
      : "active";
  const rows = await prisma.salaryGrade.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(search
        ? {
            OR: [{ name: { contains: search } }, { code: { contains: search } }],
          }
        : {}),
    },
    include: {
      _count: {
        select: {
          memberships: {
            where: { employmentStatus: { not: "exited" } },
          },
        },
      },
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  res.json({ success: true, data: rows.map(serializeSalaryGrade) });
};
workspaceRouter.get("/salary-grades", ...structureRead, getLevels);
workspaceRouter.get("/levels", ...structureRead, getLevels);
workspaceRouter.get("/job-levels", ...structureRead, getLevels);

const serializeOrgBusinessUnit = (row: {
  id: string;
  name: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  _count: { memberships: number };
}) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  employeesCount: row._count.memberships,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

workspaceRouter.get("/business-units", ...structureRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status =
    typeof req.query.status === "string" && ["active", "inactive"].includes(req.query.status)
      ? req.query.status
      : "all";
  const rows = await prisma.businessUnit.findMany({
    where: {
      organizationId: req.organizationId!,
      ...(status === "all" ? {} : { status }),
      ...(search ? { name: { contains: search } } : {}),
    },
    include: {
      _count: {
        select: {
          memberships: {
            where: { employmentStatus: { not: "exited" } },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeOrgBusinessUnit) });
});

/**
 * POST /api/org/levels (and /api/org/salary-grades)
 *
 * Creates a new compensation level / salary grade for the current organization.
 *
 * @access Authenticated, structure.manage
 * @body { name: string, code?: string, minAmount?: number, maxAmount?: number, currency?: string, description?: string }
 * @returns 201 { success: true, message: string, data: SalaryGrade }
 * @returns 400 Validation error
 */
const postLevels = async (req: AuthedRequest, res: import("express").Response) => {
  const parsed = gradeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid level.",
    });
    return;
  }
  const name = normalizeLevelLabel(parsed.data.name);
  const code = parsed.data.code.trim();
  const description = parsed.data.description ? normalizeLevelLabel(parsed.data.description) : null;
  const nameKey = normalizeLevelKey(name);
  const codeKey = normalizeLevelKey(code);

  const saved = await prisma.$transaction(async (tx) => {
    const conflicts = await levelConflicts(tx, {
      organizationId: req.organizationId!,
      nameKey,
      codeKey,
      rank: parsed.data.rank,
    });
    if (conflicts.nameConflict || conflicts.codeConflict || conflicts.rankConflict) {
      return { ok: false as const, conflicts };
    }
    const row = await tx.salaryGrade.create({
      data: {
        organizationId: req.organizationId!,
        name,
        nameKey,
        code,
        codeKey,
        minAmount: null,
        maxAmount: null,
        currency: null,
        description,
        sortOrder: parsed.data.rank,
        status: "active",
      },
    });
    const serialized = serializeSalaryGrade(row);
    await writeAuditLog(tx, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "JOB_LEVEL_CREATED",
      entityType: "job_level",
      entityId: row.id,
      module: "administration",
      feature: "org_structure",
      description: `Created job level ${row.name}.`,
      ...snapshotDiff({}, salaryGradeSnapshot(serialized)),
    });
    return { ok: true as const, data: serialized };
  });
  if (!saved.ok) {
    if (saved.conflicts.nameConflict) {
      res
        .status(409)
        .json({ success: false, message: "A job level with this name already exists." });
      return;
    }
    if (saved.conflicts.codeConflict) {
      res.status(409).json({
        success: false,
        message: "A job level with this code already exists in this entity.",
      });
      return;
    }
    res.status(409).json({
      success: false,
      message: "An active job level with this rank already exists. Rank controls hierarchy order.",
    });
    return;
  }
  res.status(201).json({ success: true, message: "Level added.", data: saved.data });
};
workspaceRouter.post("/salary-grades", ...structureAdmin, postLevels);
workspaceRouter.post("/levels", ...structureAdmin, postLevels);
workspaceRouter.post("/job-levels", ...structureAdmin, postLevels);

/**
 * PATCH /api/org/levels/:id (and /api/org/salary-grades/:id)
 *
 * Updates an existing compensation level / salary grade.
 *
 * @access Authenticated, structure.manage
 * @param id Level ID
 * @body Partial<{ name: string, code?: string, minAmount?: number, maxAmount?: number, currency?: string, description?: string }>
 * @returns 200 { success: true, message: string }
 * @returns 400 Validation error
 * @returns 404 Level not found
 */
const patchLevels = async (req: AuthedRequest, res: import("express").Response) => {
  const existing = await loadLevel(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: "Level not found." });
    return;
  }

  const parsed = gradeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid level." });
    return;
  }

  const name =
    parsed.data.name === undefined ? existing.name : normalizeLevelLabel(parsed.data.name);
  const existingCode = existing.code ?? "";
  const existingStatus =
    "status" in existing && typeof existing.status === "string" ? existing.status : "active";
  const code = parsed.data.code === undefined ? existingCode : parsed.data.code.trim();
  const rank = parsed.data.rank === undefined ? existing.sortOrder : parsed.data.rank;
  const description =
    parsed.data.description === undefined
      ? existing.description
      : parsed.data.description
        ? normalizeLevelLabel(parsed.data.description)
        : null;
  const conflicts = await levelConflicts(prisma, {
    organizationId: req.organizationId!,
    nameKey: normalizeLevelKey(name),
    codeKey: normalizeLevelKey(code),
    rank,
    active: existingStatus === "active",
    excludeId: existing.id,
  });
  if (conflicts.nameConflict) {
    res.status(409).json({ success: false, message: "A job level with this name already exists." });
    return;
  }
  if (conflicts.codeConflict) {
    res.status(409).json({
      success: false,
      message: "A job level with this code already exists in this entity.",
    });
    return;
  }
  if (conflicts.rankConflict) {
    res.status(409).json({
      success: false,
      message: "An active job level with this rank already exists. Rank controls hierarchy order.",
    });
    return;
  }

  const saved = await prisma.$transaction(async (tx) => {
    const raceConflicts = await levelConflicts(tx, {
      organizationId: req.organizationId!,
      nameKey: normalizeLevelKey(name),
      codeKey: normalizeLevelKey(code),
      rank,
      active: existingStatus === "active",
      excludeId: existing.id,
    });
    if (raceConflicts.nameConflict || raceConflicts.codeConflict || raceConflicts.rankConflict) {
      return { ok: false as const, conflicts: raceConflicts };
    }
    const row = await tx.salaryGrade.update({
      where: { id: existing.id },
      data: {
        name,
        nameKey: normalizeLevelKey(name),
        code,
        codeKey: normalizeLevelKey(code),
        sortOrder: rank,
        description,
      },
    });
    const serialized = serializeSalaryGrade(row);
    await writeAuditLog(tx, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "JOB_LEVEL_UPDATED",
      entityType: "job_level",
      entityId: row.id,
      module: "administration",
      feature: "org_structure",
      description: `Updated job level ${row.name}.`,
      ...snapshotDiff(
        salaryGradeSnapshot(serializeSalaryGrade(existing)),
        salaryGradeSnapshot(serialized),
      ),
    });
    return { ok: true as const, data: serialized };
  });
  if (!saved.ok) {
    if (saved.conflicts.nameConflict) {
      res
        .status(409)
        .json({ success: false, message: "A job level with this name already exists." });
      return;
    }
    if (saved.conflicts.codeConflict) {
      res.status(409).json({
        success: false,
        message: "A job level with this code already exists in this entity.",
      });
      return;
    }
    res.status(409).json({
      success: false,
      message: "An active job level with this rank already exists. Rank controls hierarchy order.",
    });
    return;
  }
  res.json({ success: true, message: "Level updated.", data: saved.data });
};
workspaceRouter.patch("/salary-grades/:id", ...structureAdmin, patchLevels);
workspaceRouter.patch("/levels/:id", ...structureAdmin, patchLevels);
workspaceRouter.put("/salary-grades/:id", ...structureAdmin, patchLevels);
workspaceRouter.put("/levels/:id", ...structureAdmin, patchLevels);
workspaceRouter.put("/job-levels/:id", ...structureAdmin, patchLevels);
workspaceRouter.patch("/job-levels/:id", ...structureAdmin, patchLevels);

/**
 * DELETE /api/org/levels/:id (and /api/org/salary-grades/:id)
 *
 * Deletes a compensation level / salary grade.
 *
 * @access Authenticated, structure.manage
 * @param id Level ID
 * @returns 200 { success: true, message: string }
 */
const deleteLevels = async (req: AuthedRequest, res: import("express").Response) => {
  const existing = await loadLevel(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: "Level not found." });
    return;
  }
  const existingStatus =
    "status" in existing && typeof existing.status === "string" ? existing.status : "active";
  if (existingStatus !== "active") {
    res.json({
      success: true,
      message: "Level already inactive.",
      data: serializeSalaryGrade(existing),
    });
    return;
  }

  const dependencies = await countActiveLevelDependencies(req.organizationId!, existing.id);
  if (dependencies.total > 0) {
    res.status(409).json({
      success: false,
      code: "job_level_in_use",
      message:
        dependencies.pendingInvites > 0 && dependencies.employees === 0
          ? "This job level cannot be deactivated because open invites still use it."
          : dependencies.pendingInvites > 0
            ? "This job level cannot be deactivated because active employees or open invites still use it."
            : "This job level cannot be deactivated because active employees still use it.",
      dependencies,
    });
    return;
  }

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.salaryGrade.update({
      where: { id: existing.id },
      data: { status: "inactive" },
    });
    const serialized = serializeSalaryGrade(row);
    await writeAuditLog(tx, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "JOB_LEVEL_DEACTIVATED",
      entityType: "job_level",
      entityId: row.id,
      module: "administration",
      feature: "org_structure",
      description: `Deactivated job level ${row.name}.`,
      ...snapshotDiff(
        salaryGradeSnapshot(serializeSalaryGrade(existing)),
        salaryGradeSnapshot(serialized),
      ),
    });
    return serialized;
  });
  res.json({ success: true, message: "Level deactivated.", data: saved });
};
workspaceRouter.delete("/salary-grades/:id", ...structureAdmin, deleteLevels);
workspaceRouter.delete("/levels/:id", ...structureAdmin, deleteLevels);
workspaceRouter.delete("/job-levels/:id", ...structureAdmin, deleteLevels);

workspaceRouter.get("/designations", ...structureRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.designation.findMany({
    where: { organizationId: req.organizationId, deletedAt: null },
    include: {
      department: { select: { id: true, name: true } },
    },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeJobRole(row)) });
});

workspaceRouter.get("/me/dashboard", ...member, async (req: AuthedRequest, res) => {
  const requestedMonth = Number(req.query.anniversaryMonth);
  const data = await buildMeDashboard(req.organizationId!, req.user!.id, {
    anniversaryMonth:
      Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12
        ? requestedMonth
        : undefined,
    permissions: req.permissions ?? [],
  });
  res.json({ success: true, data });
});

workspaceRouter.get("/me/notifications", ...member, async (req: AuthedRequest, res) => {
  const rows = await prisma.appNotification.findMany({
    where: { organizationId: req.organizationId, userId: req.user!.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  res.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  });
});

export default workspaceRouter;
