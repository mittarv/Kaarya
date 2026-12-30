import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { createInviteToken, hashInviteToken } from "../../lib/crypto.js";
import { resolveMemberTools } from "../../lib/member-tools.js";
import {
  calculateProfileCompletionPercent,
  isEmployeeProfileComplete,
  isEmployeeSelfProfileComplete,
  PROFILE_COMPLETION_SELECT,
} from "../../lib/profile-completion.js";
import { EMPLOYEE_LOCKED_MODULE_IDS } from "../registry.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { wouldLeaveNoAccessManager } from "../../lib/access-managers.js";
import {
  eligibleReportingManagerIds,
  isEligibleReportingManager,
  REPORTING_MANAGER_INELIGIBLE_MESSAGE,
} from "../../lib/reporting-managers.js";
import {
  actorDisplayName,
  logSensitiveRead,
  snapshotDiff,
  writeAuditLog,
} from "../../lib/audit.js";
import { canSelfDecideRequest, shouldExcludeOwnFromQueue } from "../../lib/approval-policy.js";
import {
  isValidIsoDate,
  JOINING_DATE_REQUIRED_MESSAGE,
  normalizeEmployeeUpdateBody,
} from "../../lib/date-only.js";
import { hasValidPhoneDigits } from "../../lib/phone.js";
import {
  ensureMemberAccessible,
  loadDirectoryViewer,
  memberInDirectoryScope,
  wouldCreateReportsToCycle,
} from "../../lib/employee-access.js";
import {
  EMPLOYEE_NUMBER_TAKEN_MESSAGE,
  employeeNumberTaken,
  setEmployeeNumber,
} from "../../lib/employee-number.js";
import { loadPendingInvitePage } from "../../lib/pending-invite-page.js";
import {
  directoryOrderBy,
  directoryPageBounds,
  isDirectorySortField,
  membershipSearchFilter,
  orgAdminExclusion,
  parseDirectoryRoster,
  rosterMembershipFilter,
} from "../../lib/people-directory-query.js";
import {
  isOperatorOnlyAdmin,
  markMembershipEmployed,
  resolveIsEmployed,
} from "../../lib/membership-employment.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import {
  applyFieldMasking,
  loadCustomFieldValues,
  loadFieldPolicies,
  readFieldValue,
  seesSensitiveValuesPlain,
  type ResolvedFieldPolicy,
} from "../../lib/field-sensitivity.js";
import {
  activeEmploymentFilter,
  DEACTIVATED_EMPLOYMENT_STATUS,
  loadOffboardCheck,
  noOpenExitCaseFilter,
  openExitCaseFilter,
} from "../../lib/employee-offboard.js";
import {
  assignableRoleSlugs,
  DEFAULT_ACCESS_ROLE_SLUG,
  seedOrgRoles,
} from "../../lib/permissions.js";
import {
  DOCUMENT_VERIFICATION_STATUSES,
  EMPLOYEE_DOCUMENT_TYPES,
} from "../../lib/employee-documents.js";
import { ACCESS_MESSAGES } from "../organization/access.validation.js";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { loadEarlierEmployment, loadMovedTo } from "../../lib/employment-history.js";
import { prisma, Prisma } from "../../lib/prisma.js";
import { loadCustomFieldLayout, normalizeCustomValue } from "../../lib/custom-field-placement.js";
import { HttpError } from "../../lib/http.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { sendMail, missingSmtpMessage } from "../notifications/mailer.js";
import { notifyUser } from "../notifications/in-app.js";
import { notifyProfileChangeDecided } from "../notifications/events/profile-changes.js";
import {
  DRAFT_PROFILE_TEXT_KEYS,
  nextEmployeeNumber,
  parseDraft,
  provisionMembership,
  roleLabel,
  type InviteDraft,
} from "./provision.js";
import employeeDocumentsRouter from "./employee-documents.routes.js";
import identityDocumentsRouter from "./identity-documents.routes.js";
import assignmentRouter from "../centers/assignment.routes.js";
import legalEntityAssignmentRouter from "../statutory/legal-entity-assignment.routes.js";
import { bulkOnboardRouter } from "./bulk-onboard.routes.js";
import moveRouter from "./move.routes.js";
import typeChangeRouter from "./type-change.routes.js";
import { replacesType, TYPE_LOCKED_MESSAGE } from "./type-change.rules.js";
import { loadCurrentMemberCenters } from "../centers/member-centers.js";
import { loadCurrentLegalEntity } from "../statutory/statutory.shared.js";
import {
  applyPendingCustomFieldOverlay,
  applyPendingProfileOverlay,
  buildReviewSectionProfile,
  emptyProfile,
  groupPendingChangesByMembership,
  loadProfileSectionStatuses,
  memberInclude,
  sanitizeReviewPayload,
  serializeMember,
} from "./serialize-member.js";
import { verificationResetsForNumberChange } from "../../lib/profile-verification.js";
import { reindexRequestSource } from "./request-index.js";
import { attachProfileEventsStream, emitProfileUpdated } from "../../lib/profile-events.js";

const employeesRouter = Router();
employeesRouter.use(requireAuth, requireOrgMember, requireModuleEnabled("employees"));

/**
 * Fields an approved profile change may write, per request section. A payload
 * key outside its section is ignored, so a mismatched payload cannot touch
 * unrelated sensitive fields.
 */
const PROFILE_CHANGE_SECTION_FIELDS: Record<
  string,
  { phone?: true; userText?: readonly string[]; dates: readonly string[]; text: readonly string[] }
> = {
  personal: {
    phone: true,
    userText: ["firstName", "lastName"],
    dates: ["dateOfBirth"],
    text: [
      "gender",
      "nationality",
      "maritalStatus",
      "personalEmail",
      "bloodGroup",
      "preferredName",
      "alternatePhone",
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
  },
  identity: {
    dates: ["identityExpiresOn"],
    text: ["identityDocumentType", "identityIssuingCountry", "governmentId"],
  },
  bank: {
    dates: [],
    text: [
      "bankAccountHolderName",
      "bankName",
      "bankCode",
      "bankBranch",
      "bankAccountType",
      "bankAccountNumber",
      "taxIdentifier",
      "uan",
      "pfNumber",
      "esicNumber",
    ],
  },
  statutory: {
    dates: [],
    text: ["taxIdentifier", "uan", "pfNumber", "esicNumber"],
  },
};

/** Sensitivity policies to apply, or none when this viewer may see the subject in full. */
const sensitivityForViewer = (
  req: AuthedRequest,
  subjectUserId: string,
  policies: ResolvedFieldPolicy[],
) =>
  seesSensitiveValuesPlain({
    viewerUserId: req.user?.id,
    subjectUserId,
    membershipRole: req.membershipRole,
    platformEntityAccess: req.platformEntityAccessActive,
  })
    ? undefined
    : { policies };
employeesRouter.use(assignmentRouter);
employeesRouter.use(legalEntityAssignmentRouter);
employeesRouter.use("/bulk-onboard", bulkOnboardRouter);
employeesRouter.use(moveRouter);
employeesRouter.use(typeChangeRouter);
const optionalText = z.string().trim().max(191).optional().nullable();

/** Empty stays unset. A provided type must be one configured for this entity. */
const configuredEmploymentType = async (
  organizationId: string,
  value: string | null | undefined,
): Promise<{ ok: true; employmentType: string | null } | { ok: false; message: string }> => {
  const employmentType = value?.trim() || null;
  if (!employmentType) return { ok: true, employmentType: null };
  const match = await prisma.employeeType.findFirst({
    where: { organizationId, name: employmentType },
    select: { id: true },
  });
  if (!match) {
    return {
      ok: false,
      message: "Select an employee type configured for this entity.",
    };
  }
  return { ok: true, employmentType };
};
const verificationStatus = z.enum(DOCUMENT_VERIFICATION_STATUSES).optional().nullable();

const loadDepartmentTools = async (departmentId: string | null | undefined) => {
  if (!departmentId) return null;
  const rows = await prisma.departmentModule.findMany({ where: { departmentId } });
  return rows.length ? rows : null;
};
const resolveAssignableRole = async (
  req: AuthedRequest,
  res: Response,
  currentSlug: string,
  nextSlug: string | undefined,
  holder: { membershipId?: string; inviteId?: string },
) => {
  if (!nextSlug || nextSlug === currentSlug) {
    return currentSlug;
  }
  const granted = req.permissions || [];
  if (
    (currentSlug === "org_admin" || nextSlug === "org_admin") &&
    !granted.includes("roles.manage")
  ) {
    res.status(403).json({ success: false, message: "You cannot assign that role." });
    return null;
  }
  const allowed = assignableRoleSlugs(granted);
  if (!allowed.includes(nextSlug)) {
    res.status(403).json({ success: false, message: "You cannot assign that role." });
    return null;
  }
  if (
    await wouldLeaveNoAccessManager(prisma, req.organizationId!, {
      treatMembershipAs: holder.membershipId
        ? { id: holder.membershipId, roleSlug: nextSlug }
        : undefined,
      treatInviteAs: holder.inviteId ? { id: holder.inviteId, roleSlug: nextSlug } : undefined,
    })
  ) {
    res.status(400).json({ success: false, message: ACCESS_MESSAGES.lockout });
    return null;
  }
  return nextSlug;
};
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.")
  .optional()
  .nullable();

const updateSchema = z.object({
  firstName: z.string().trim().max(191).optional(),
  lastName: z.string().trim().max(191).optional(),
  phone: optionalText,
  employeeNumber: optionalText,
  roleSlug: z.string().optional(),
  departmentId: z.string().optional().nullable(),
  designationId: z.string().optional().nullable(),
  salaryGradeId: z.string().optional().nullable(),
  businessUnitId: z.string().trim().optional().nullable(),
  businessUnitCustom: z.string().trim().max(191).optional().nullable(),
  shiftTypeId: z.string().optional().nullable(),
  reportsToMembershipId: z.string().optional().nullable(),
  employmentType: optionalText,
  employmentStatus: z.enum(["active", "on_leave", "exited"]).optional(),
  joinedOn: dateOnly,
  workLocation: optionalText,
  workType: z
    .enum(["onsite", "offsite"], { error: "Select a valid work type." })
    .optional()
    .nullable(),
  primaryWorkLocation: optionalText,
  secondaryWorkLocation: optionalText,
  confirmedOn: dateOnly,
  dateOfBirth: dateOnly,
  gender: optionalText,
  nationality: optionalText,
  maritalStatus: optionalText,
  personalEmail: optionalText,
  bloodGroup: optionalText,
  preferredName: optionalText,
  alternatePhone: optionalText,
  emergencyContactName: optionalText,
  emergencyContactPhone: optionalText,
  emergencyContactRelation: optionalText,
  emergencyContactAddress: optionalText,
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
  identityExpiresOn: dateOnly,
  identityVerificationStatus: verificationStatus,
  bankAccountHolderName: optionalText,
  bankName: optionalText,
  bankCode: optionalText,
  bankBranch: optionalText,
  bankAccountType: optionalText,
  bankVerificationStatus: verificationStatus,
  bankAccountNumber: optionalText,
  governmentId: optionalText,
  taxIdentifier: optionalText,
  uan: optionalText,
  pfNumber: optionalText,
  esicNumber: optionalText,
  customFields: z.record(z.string(), z.string().trim().max(2000)).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});

const toDate = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;

const optionalTextField = (value: string | null | undefined, create: boolean) =>
  value === undefined ? (create ? null : undefined) : value;
const optionalDateField = (value: string | null | undefined, create: boolean) =>
  value === undefined ? (create ? null : undefined) : toDate(value);

const employeeProfileWrite = (data: z.infer<typeof updateSchema>, create: boolean) => ({
  dateOfBirth: optionalDateField(data.dateOfBirth, create),
  gender: optionalTextField(data.gender, create),
  nationality: optionalTextField(data.nationality, create),
  maritalStatus: optionalTextField(data.maritalStatus, create),
  personalEmail: optionalTextField(data.personalEmail, create),
  bloodGroup: optionalTextField(data.bloodGroup, create),
  preferredName: optionalTextField(data.preferredName, create),
  alternatePhone: optionalTextField(data.alternatePhone, create),
  emergencyContactName: optionalTextField(data.emergencyContactName, create),
  emergencyContactPhone: optionalTextField(data.emergencyContactPhone, create),
  emergencyContactRelation: optionalTextField(data.emergencyContactRelation, create),
  emergencyContactAddress: optionalTextField(data.emergencyContactAddress, create),
  addressLine1: optionalTextField(data.addressLine1, create),
  addressLine2: optionalTextField(data.addressLine2, create),
  city: optionalTextField(data.city, create),
  state: optionalTextField(data.state, create),
  postalCode: optionalTextField(data.postalCode, create),
  country: optionalTextField(data.country, create),
  permanentAddressLine1: optionalTextField(data.permanentAddressLine1, create),
  permanentAddressLine2: optionalTextField(data.permanentAddressLine2, create),
  permanentCity: optionalTextField(data.permanentCity, create),
  permanentState: optionalTextField(data.permanentState, create),
  permanentPostalCode: optionalTextField(data.permanentPostalCode, create),
  permanentCountry: optionalTextField(data.permanentCountry, create),
  identityDocumentType: optionalTextField(data.identityDocumentType, create),
  identityIssuingCountry: optionalTextField(data.identityIssuingCountry, create),
  identityExpiresOn: optionalDateField(data.identityExpiresOn, create),
  identityVerificationStatus: optionalTextField(data.identityVerificationStatus, create),
  bankAccountHolderName: optionalTextField(data.bankAccountHolderName, create),
  bankName: optionalTextField(data.bankName, create),
  bankCode: optionalTextField(data.bankCode, create),
  bankBranch: optionalTextField(data.bankBranch, create),
  bankAccountType: optionalTextField(data.bankAccountType, create),
  bankVerificationStatus: optionalTextField(data.bankVerificationStatus, create),
  bankAccountNumber: optionalTextField(data.bankAccountNumber, create),
  governmentId: optionalTextField(data.governmentId, create),
  taxIdentifier: optionalTextField(data.taxIdentifier, create),
  uan: optionalTextField(data.uan, create),
  pfNumber: optionalTextField(data.pfNumber, create),
  esicNumber: optionalTextField(data.esicNumber, create),
});
const serializeInvite = async (
  invite: { id: string; email: string; roleSlug: string; draft: unknown; expiresAt: Date },
  organizationId: string,
  orgModules: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
) => {
  const draft = parseDraft(invite.draft);
  const [department, designation, salaryGrade, shiftType] = await Promise.all([
    draft.departmentId
      ? prisma.department.findFirst({ where: { id: draft.departmentId, organizationId } })
      : null,
    draft.designationId
      ? prisma.designation.findFirst({
          where: { id: draft.designationId, organizationId, deletedAt: null },
        })
      : null,
    draft.salaryGradeId
      ? prisma.salaryGrade.findFirst({ where: { id: draft.salaryGradeId, organizationId } })
      : null,
    draft.shiftTypeId
      ? prisma.shiftType.findFirst({
          where: { id: draft.shiftTypeId, organizationId, status: "active" },
          select: { id: true, name: true, code: true, startTime: true, endTime: true },
        })
      : null,
  ]);
  const departmentTools = await loadDepartmentTools(draft.departmentId);
  const tools = resolveMemberTools({
    roleSlug: invite.roleSlug,
    orgModules,
    membershipOverrides: draft.tools
      ? Object.entries(draft.tools).map(([moduleId, allowed]) => ({ moduleId, allowed }))
      : [],
    departmentTools,
  });
  return {
    id: invite.id,
    membershipId: invite.id,
    pending: true,
    email: invite.email,
    firstName: draft.firstName || "",
    lastName: draft.lastName || "",
    phone: draft.phone || null,
    roleSlug: invite.roleSlug,
    roleName: designation?.name || roleLabel(invite.roleSlug),
    employeeNumber: draft.employeeNumber || null,
    departmentId: draft.departmentId || null,
    designationId: draft.designationId || null,
    salaryGradeId: draft.salaryGradeId || null,
    shiftTypeId: draft.shiftTypeId || null,
    shift: shiftType,
    shiftType,
    department: department ? { id: department.id, name: department.name } : null,
    designation: designation ? { id: designation.id, name: designation.name } : null,
    salaryGrade: salaryGrade ? { id: salaryGrade.id, name: salaryGrade.name } : null,
    employmentType: draft.employmentType || null,
    employmentStatus: draft.employmentStatus || "active",
    joinedOn: draft.joinedOn || null,
    confirmedOn: null,
    workLocation: draft.workLocation || null,
    profileComplete: false,
    profile: { ...emptyProfile, ...draft.profile },
    tools,
    expiresAt: invite.expiresAt,
  };
};

const loadOpenInvite = async (organizationId: string, id: string) =>
  prisma.invite.findFirst({
    where: { id, organizationId, acceptedAt: null, kind: "EMPLOYEE" },
  });

const revealFieldSchema = z.object({
  fieldKey: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

const PEOPLE_DIRECTORY_PERMISSIONS = [
  "people.read",
  "people.invite",
  "people.edit",
  "people.reveal_sensitive",
] as const;

employeesRouter.get(
  "/",
  requireAuth,
  requireAnyPermission(...PEOPLE_DIRECTORY_PERMISSIONS),
  async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const departmentId =
      typeof req.query.departmentId === "string" ? req.query.departmentId.trim() : "";
    const designationId =
      typeof req.query.designationId === "string" ? req.query.designationId.trim() : "";
    const employmentStatus =
      typeof req.query.employmentStatus === "string" ? req.query.employmentStatus.trim() : "";
    const employmentType =
      typeof req.query.employmentType === "string" ? req.query.employmentType.trim() : "";
    const membershipId =
      typeof req.query.membershipId === "string" ? req.query.membershipId.trim() : "";
    const sortByRaw = typeof req.query.sortBy === "string" ? req.query.sortBy.trim() : "name";
    const sortBy = isDirectorySortField(sortByRaw) ? sortByRaw : "name";
    const sortOrder = req.query.sortOrder === "desc" ? "desc" : "asc";
    const roster = parseDirectoryRoster(
      typeof req.query.roster === "string" ? req.query.roster.trim() : undefined,
    );
    const { page, perPage, skip, take } = directoryPageBounds(
      Number.parseInt(String(req.query.page ?? "1"), 10),
      Number.parseInt(String(req.query.perPage ?? "20"), 10),
    );

    const viewer = await loadDirectoryViewer(req);
    if (!viewer) {
      res.status(403).json({ success: false, message: "You do not have access to this entity." });
      return;
    }
    const scopePermission = (req.permissions || []).includes("people.read")
      ? "people.read"
      : (req.permissions || []).includes("people.invite")
        ? "people.invite"
        : (req.permissions || []).includes("people.edit")
          ? "people.edit"
          : "people.reveal_sensitive";
    const directoryScope = await resolvePermissionScope(
      req.organizationId!,
      viewer,
      scopePermission,
    );
    const scopeFilter = await directoryScopeFilter(req.organizationId!, directoryScope, viewer);
    const canRevealSensitive = (req.permissions || []).includes("people.reveal_sensitive");
    const directoryPlain = seesSensitiveValuesPlain({
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    });
    const operatorExclusion = orgAdminExclusion();

    const where: Prisma.MembershipWhereInput = scopeFilter
      ? { organizationId: req.organizationId!, ...scopeFilter, ...operatorExclusion }
      : { organizationId: req.organizationId!, ...operatorExclusion };
    if (departmentId) where.departmentId = departmentId;
    if (designationId) where.designationId = designationId;
    Object.assign(where, rosterMembershipFilter(roster, employmentStatus));
    if (employmentType && roster !== "onboarding") where.employmentType = employmentType;
    if (membershipId && roster !== "onboarding") where.id = membershipId;
    const searchFilter = membershipSearchFilter(search, {
      includePhone: canRevealSensitive || directoryPlain,
    });
    if (searchFilter) {
      const currentAnd = where.AND;
      const andList = Array.isArray(currentAnd) ? currentAnd : currentAnd ? [currentAnd] : [];
      where.AND = [...andList, searchFilter];
    }

    const countBase: Prisma.MembershipWhereInput = scopeFilter
      ? { organizationId: req.organizationId!, ...scopeFilter, ...operatorExclusion }
      : { organizationId: req.organizationId!, ...operatorExclusion };

    const orderBy = directoryOrderBy(sortBy, sortOrder);
    const canSeePending =
      directoryScope === "ORGANIZATION" || (req.permissions || []).includes("people.invite");
    const listMembers = roster !== "onboarding";
    const listOnboarding = roster === "onboarding" && canSeePending;

    const [
      total,
      members,
      invitePage,
      pendingInviteTotal,
      policies,
      activeTotal,
      deactivatedTotal,
      onboardedTotal,
      offboardingTotal,
    ] = await Promise.all([
      listMembers ? prisma.membership.count({ where }) : Promise.resolve(0),
      listMembers
        ? prisma.membership.findMany({
            where,
            include: {
              user: true,
              department: true,
              designation: true,
              reportsTo: { include: { user: true } },
              profile: { select: PROFILE_COMPLETION_SELECT },
              _count: { select: { documents: true } },
              exitCasesAsEmployee: {
                where: { status: { not: "closed" } },
                select: { id: true, exitType: true, status: true },
                orderBy: { createdAt: "desc" },
                take: 1,
              },
            },
            orderBy,
            skip,
            take,
          })
        : Promise.resolve([]),
      listOnboarding
        ? loadPendingInvitePage({
            organizationId: req.organizationId!,
            search,
            departmentId,
            designationId,
            sortBy,
            sortOrder,
            skip,
            take,
          })
        : Promise.resolve({ total: 0, invites: [] }),
      prisma.invite.count({
        where: { organizationId: req.organizationId, acceptedAt: null, kind: "EMPLOYEE" },
      }),
      loadFieldPolicies(req.organizationId!),
      prisma.membership.count({
        where: { ...countBase, ...activeEmploymentFilter() },
      }),
      prisma.membership.count({
        where: { ...countBase, employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS },
      }),
      prisma.membership.count({
        where: { ...countBase, ...activeEmploymentFilter(), ...noOpenExitCaseFilter() },
      }),
      prisma.membership.count({
        where: { ...countBase, ...activeEmploymentFilter(), ...openExitCaseFilter() },
      }),
    ]);
    const departmentIds = [
      ...new Set(
        invitePage.invites
          .map((invite) => parseDraft(invite.draft).departmentId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const departments = departmentIds.length
      ? await prisma.department.findMany({
          where: { id: { in: departmentIds }, organizationId: req.organizationId },
          select: { id: true, name: true },
        })
      : [];
    const departmentNames = new Map(departments.map((row) => [row.id, row.name]));
    const pendingInvites = invitePage.invites.map((invite) => {
      const draft = parseDraft(invite.draft);
      return {
        id: invite.id,
        email: invite.email,
        firstName: draft.firstName || null,
        lastName: draft.lastName || null,
        roleSlug: invite.roleSlug,
        roleName: roleLabel(invite.roleSlug),
        employeeNumber: draft.employeeNumber || null,
        department: (draft.departmentId && departmentNames.get(draft.departmentId)) || null,
        profileCompletion: calculateProfileCompletionPercent({
          employeeNumber: draft.employeeNumber,
          departmentId: draft.departmentId,
          department:
            draft.departmentId && departmentNames.get(draft.departmentId)
              ? { name: departmentNames.get(draft.departmentId)! }
              : null,
          designationId: draft.designationId,
          roleName: roleLabel(invite.roleSlug),
          employmentType: draft.employmentType,
          user: { phone: draft.phone },
          profile: draft.profile,
          documentsCount: 0,
        }),
        expiresAt: invite.expiresAt,
      };
    });
    const listTotal = roster === "onboarding" ? invitePage.total : total;

    const pendingRows = members.length
      ? await prisma.profileChangeRequest.findMany({
          where: {
            organizationId: req.organizationId!,
            membershipId: { in: members.map((member) => member.id) },
            status: "pending",
          },
          select: { membershipId: true, payload: true },
          orderBy: { createdAt: "asc" },
        })
      : [];
    const pendingByMember = groupPendingChangesByMembership(pendingRows);
    const movedTo = await loadMovedTo(prisma, req.organizationId!, members);

    const directoryMembers = members.map((membership) => {
      const openExit =
        "exitCasesAsEmployee" in membership ? membership.exitCasesAsEmployee[0] : null;
      const memberPending = pendingByMember.get(membership.id) ?? [];
      const overlaid = applyPendingProfileOverlay(
        {
          user: membership.user,
          profile: (membership.profile as Record<string, unknown> | null) ?? null,
        },
        memberPending,
      );
      const row = {
        id: membership.user.id,
        membershipId: membership.id,
        email: membership.user.email,
        firstName: overlaid.user.firstName,
        lastName: overlaid.user.lastName,
        phone: overlaid.user.phone,
        avatarUrl: membership.user.avatarUrl,
        roleSlug: membership.roleSlug,
        roleName: membership.designation?.name || roleLabel(membership.roleSlug),
        isEmployed: membership.isEmployed,
        employeeNumber: membership.employeeNumber,
        department: membership.department?.name ?? null,
        departmentId: membership.departmentId,
        designation: membership.designation?.name ?? null,
        employmentType: membership.employmentType,
        employmentStatus: membership.employmentStatus,
        joinedOn: membership.joinedOn ? membership.joinedOn.toISOString().slice(0, 10) : null,
        // Birth year stays off the roster. Masking only covers profile.dateOfBirth;
        // upcoming birthdays are month and day on GET /birthdays.
        reportsTo: membership.reportsTo
          ? {
              userId: membership.reportsTo.user.id,
              name: [membership.reportsTo.user.firstName, membership.reportsTo.user.lastName]
                .filter(Boolean)
                .join(" "),
            }
          : null,
        openExitCase: openExit
          ? { id: openExit.id, exitType: openExit.exitType, status: openExit.status }
          : null,
        movedTo: movedTo.get(membership.id) ?? null,
        profileCompletion: calculateProfileCompletionPercent({
          employeeNumber: membership.employeeNumber,
          departmentId: membership.departmentId,
          department: membership.department,
          designationId: membership.designationId,
          designation: membership.designation,
          roleName: membership.designation?.name || roleLabel(membership.roleSlug),
          employmentType: membership.employmentType,
          user: overlaid.user,
          profile: overlaid.profile,
          documentsCount: membership._count?.documents ?? 0,
        }),
      };
      const plain = seesSensitiveValuesPlain({
        viewerUserId: req.user?.id,
        subjectUserId: membership.user.id,
        membershipRole: req.membershipRole,
        platformEntityAccess: req.platformEntityAccessActive,
      });
      const maskedFields = plain ? [] : applyFieldMasking(row as Record<string, unknown>, policies);
      return { ...row, maskedFields };
    });
    const openedMembershipIds = directoryPlain
      ? members
          .filter((membership) => membership.user.id !== req.user?.id)
          .map((membership) => membership.id)
      : [];
    if (openedMembershipIds.length && req.user) {
      await logSensitiveRead(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user.id,
        actorName: actorDisplayName(req.user),
        viewerUserId: req.user.id,
        source: "directory",
        entityType: "employee_directory",
        entityId: req.organizationId!,
        fieldKeys: policies.filter((policy) => policy.sensitive).map((policy) => policy.key),
        membershipIds: openedMembershipIds,
        description: `Opened sensitive fields for ${openedMembershipIds.length} ${openedMembershipIds.length === 1 ? "person" : "people"} in the directory.`,
        module: "people",
        feature: "employee_records",
      });
    }

    res.json({
      success: true,
      data: {
        members: directoryMembers,
        pendingInvites,
        pagination: {
          page,
          perPage,
          total: listTotal,
          totalPages: Math.max(1, Math.ceil(listTotal / perPage)),
        },
        roster,
        activeTotal,
        deactivatedTotal,
        onboardedTotal,
        onboardingTotal: canSeePending ? pendingInviteTotal : 0,
        offboardingTotal,
        offboardedTotal: deactivatedTotal,
        directoryScope,
        canRevealSensitive,
      },
    });
  },
);

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const upcomingBirthdayLabel = (date: Date) =>
  `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]}`;

const daysUntilNextBirthday = (dateOfBirth: Date, today: Date) => {
  const month = dateOfBirth.getUTCMonth();
  const day = dateOfBirth.getUTCDate();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let next = Date.UTC(today.getUTCFullYear(), month, day);
  if (next < start) next = Date.UTC(today.getUTCFullYear() + 1, month, day);
  return Math.round((next - start) / 86_400_000);
};

const serializeUpcomingBirthday = (row: {
  membershipId: string;
  name: string;
  department: string | null;
  when: string;
  daysUntil: number;
}) => ({
  membershipId: row.membershipId,
  name: row.name,
  department: row.department,
  when: row.when,
  daysUntil: row.daysUntil,
});

/** GET /api/org/employees/birthdays — month and day only, never the birth year. */
employeesRouter.get(
  "/birthdays",
  requireAuth,
  requireAnyPermission("people.read", "knowledge.view", "announcements.view"),
  async (req: AuthedRequest, res) => {
    const rows = await prisma.membership.findMany({
      where: {
        organizationId: req.organizationId!,
        isEmployed: true,
        ...activeEmploymentFilter(),
        profile: { is: { dateOfBirth: { not: null } } },
      },
      select: {
        id: true,
        department: { select: { name: true } },
        user: { select: { firstName: true, lastName: true } },
        profile: { select: { dateOfBirth: true } },
      },
    });
    const today = new Date();
    const data = rows
      .flatMap((row) => {
        const dateOfBirth = row.profile?.dateOfBirth;
        if (!dateOfBirth) return [];
        const daysUntil = daysUntilNextBirthday(dateOfBirth, today);
        if (daysUntil > 30) return [];
        const name =
          [row.user.firstName, row.user.lastName].filter(Boolean).join(" ") || "Employee";
        return [
          serializeUpcomingBirthday({
            membershipId: row.id,
            name,
            department: row.department?.name ?? null,
            when: upcomingBirthdayLabel(dateOfBirth),
            daysUntil,
          }),
        ];
      })
      .sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name));
    res.json({ success: true, data });
  },
);

const employeeDepartments = (organizationId: string) =>
  prisma.department.findMany({
    where: { organizationId, status: "active" },
    select: {
      id: true,
      name: true,
      code: true,
      description: true,
    },
    orderBy: { name: "asc" },
  });

const employeeJobTitles = (organizationId: string) =>
  prisma.designation.findMany({
    where: {
      organizationId,
      deletedAt: null,
      isActive: true,
      department: { status: "active" },
    },
    select: {
      id: true,
      name: true,
      departmentId: true,
      description: true,
      department: { select: { id: true, name: true } },
    },
    orderBy: [{ department: { name: "asc" } }, { name: "asc" }],
  });

employeesRouter.get(
  "/filter-options",
  requireAuth,
  requireAnyPermission(...PEOPLE_DIRECTORY_PERMISSIONS),
  async (req: AuthedRequest, res) => {
    const organizationId = req.organizationId!;
    const [departments, designations] = await Promise.all([
      employeeDepartments(organizationId),
      employeeJobTitles(organizationId),
    ]);
    res.json({
      success: true,
      data: {
        departments: departments.map(({ id, name, code, description }) => ({
          id,
          name,
          code,
          description,
        })),
        designations: designations.map(({ id, name, departmentId, description, department }) => ({
          id,
          name,
          departmentId,
          description,
          department: department ? { id: department.id, name: department.name } : null,
        })),
      },
    });
  },
);

employeesRouter.get(
  "/options",
  requireAuth,
  requireAnyPermission("people.read", "people.invite", "people.edit"),
  async (req: AuthedRequest, res) => {
    const [
      departments,
      designations,
      salaryGrades,
      employeeTypes,
      managers,
      companies,
      costCenters,
      revenueCenters,
      legalEntities,
      shiftTypes,
      businessUnits,
      eligibleManagerIds,
    ] = await Promise.all([
      employeeDepartments(req.organizationId!),
      employeeJobTitles(req.organizationId!),
      prisma.salaryGrade.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      }),
      prisma.employeeType.findMany({
        where: {
          organizationId: req.organizationId,
          NOT: {
            name: { in: ["User", "user", "Employee", "employee"] },
          },
        },
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      }),
      prisma.membership.findMany({
        where: { organizationId: req.organizationId, employmentStatus: "active", isEmployed: true },
        select: {
          id: true,
          employeeNumber: true,
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
      }),
      prisma.company.findMany({
        where: { organizationId: req.organizationId, status: "ACTIVE" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.costCenter.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        select: { id: true, name: true, code: true, status: true },
        orderBy: { name: "asc" },
      }),
      prisma.revenueCenter.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        select: { id: true, name: true, code: true, status: true },
        orderBy: { name: "asc" },
      }),
      prisma.legalEntity.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        select: { id: true, name: true, country: true, currency: true, status: true },
        orderBy: { name: "asc" },
      }),
      prisma.shiftType.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        select: { id: true, name: true, code: true, startTime: true, endTime: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.businessUnit.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      eligibleReportingManagerIds(req.organizationId!),
    ]);
    res.json({
      success: true,
      data: {
        departments,
        designations,
        salaryGrades,
        shiftTypes,
        employeeTypes,
        companies,
        costCenters,
        revenueCenters,
        legalEntities,
        businessUnits,
        managers: managers
          .filter((row) => eligibleManagerIds.has(row.id))
          .map((row) => ({
            membershipId: row.id,
            userId: row.user.id,
            employeeNumber: row.employeeNumber,
            name:
              [row.user.firstName, row.user.lastName].filter(Boolean).join(" ") || row.user.email,
            email: row.user.email,
          })),
      },
    });
  },
);

employeesRouter.post(
  "/invite",
  requireAuth,
  requirePermission("people.invite"),
  async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        firstName: z.string().trim().min(1).max(191),
        lastName: z.string().trim().max(191).optional().default(""),
        employeeNumber: z.string().trim().min(1).max(64),
        departmentId: z.string().trim().min(1),
        designationId: z.string().trim().min(1),
        employmentType: z.string().trim().optional().nullable(),
        salaryGradeId: z.string().trim().optional().nullable(),
        businessUnitId: z.string().trim().optional().nullable(),
        businessUnitCustom: z.string().trim().max(191).optional().nullable(),
        shiftTypeId: z.string().trim().optional().nullable(),
        reportsToMembershipId: z.string().trim().optional().nullable(),
        joinedOn: z.string().trim().refine(isValidIsoDate),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const hasBusinessUnitCustomError = parsed.error.issues.some(
        (issue) => issue.path[0] === "businessUnitCustom",
      );
      res.status(400).json({
        success: false,
        message: parsed.error.issues.some((issue) => issue.path[0] === "joinedOn")
          ? JOINING_DATE_REQUIRED_MESSAGE
          : hasBusinessUnitCustomError
            ? "Custom business unit name must be 191 characters or fewer."
            : "Email, first name, employee ID, department, and job title are required.",
      });
      return;
    }
    const joinedOn = parsed.data.joinedOn;

    const rawBusinessUnitId = parsed.data.businessUnitId?.trim() || "";
    const hasCustomField =
      parsed.data.businessUnitCustom !== undefined && parsed.data.businessUnitCustom !== null;
    const rawBusinessUnitCustom = parsed.data.businessUnitCustom?.trim() || "";
    if (hasCustomField && !rawBusinessUnitCustom && !rawBusinessUnitId) {
      res.status(400).json({ success: false, message: "Enter a custom business unit name." });
      return;
    }
    if (!rawBusinessUnitId && !rawBusinessUnitCustom) {
      res.status(400).json({ success: false, message: "Business unit is required." });
      return;
    }
    if (rawBusinessUnitId && rawBusinessUnitCustom) {
      res.status(400).json({
        success: false,
        message: "Select a business unit or enter a custom one, not both.",
      });
      return;
    }

    let businessUnitId: string | null = null;
    let businessUnitCustom: string | null = null;
    if (rawBusinessUnitId) {
      const unit = await prisma.businessUnit.findFirst({
        where: { id: rawBusinessUnitId, organizationId: req.organizationId, status: "active" },
        select: { id: true },
      });
      if (!unit) {
        res.status(400).json({ success: false, message: "Select a valid active business unit." });
        return;
      }
      businessUnitId = unit.id;
    } else {
      businessUnitCustom = rawBusinessUnitCustom;
    }

    const shiftTypeId = parsed.data.shiftTypeId?.trim() || null;
    if (shiftTypeId) {
      const shift = await prisma.shiftType.findFirst({
        where: { id: shiftTypeId, organizationId: req.organizationId, status: "active" },
      });
      if (!shift) {
        res.status(400).json({ success: false, message: "Select a valid shift." });
        return;
      }
    }

    const allowed = assignableRoleSlugs(req.permissions || []);
    void allowed;
    const roleSlug = DEFAULT_ACCESS_ROLE_SLUG;
    const email = parsed.data.email.toLowerCase().trim();
    const employeeNumber = parsed.data.employeeNumber.trim();
    const departmentId = parsed.data.departmentId.trim();
    const designationId = parsed.data.designationId.trim();
    const organization = await prisma.organization.findUnique({
      where: { id: req.organizationId },
    });
    if (!organization) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    const department = await prisma.department.findFirst({
      where: { id: departmentId, organizationId: req.organizationId, status: "active" },
    });
    if (!department) {
      res.status(400).json({ success: false, message: "Select a valid department." });
      return;
    }

    const designation = await prisma.designation.findFirst({
      where: {
        id: designationId,
        organizationId: req.organizationId,
        deletedAt: null,
        isActive: true,
      },
      select: { id: true, name: true, departmentId: true },
    });
    if (!designation || (designation.departmentId && designation.departmentId !== department.id)) {
      res
        .status(400)
        .json({ success: false, message: "Select a valid job title in that department." });
      return;
    }

    const existingMember = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, user: { email } },
      include: { user: true },
    });
    if (existingMember && !isOperatorOnlyAdmin(existingMember)) {
      res.status(409).json({ success: false, message: "That person is already in this entity." });
      return;
    }

    if (
      await employeeNumberTaken(
        prisma,
        req.organizationId!,
        employeeNumber,
        existingMember?.id ?? null,
      )
    ) {
      res.status(409).json({ success: false, message: EMPLOYEE_NUMBER_TAKEN_MESSAGE });
      return;
    }

    const reportsToMembershipId = parsed.data.reportsToMembershipId?.trim() || null;
    if (reportsToMembershipId) {
      if (existingMember && reportsToMembershipId === existingMember.id) {
        res
          .status(400)
          .json({ success: false, message: "An employee cannot report to themselves." });
        return;
      }
      const manager = await prisma.membership.findFirst({
        where: {
          id: reportsToMembershipId,
          organizationId: req.organizationId,
          isEmployed: true,
        },
        select: { id: true },
      });
      if (!manager) {
        res.status(400).json({ success: false, message: "Reporting manager not found." });
        return;
      }
      if (!(await isEligibleReportingManager(req.organizationId!, manager.id))) {
        res.status(400).json({ success: false, message: REPORTING_MANAGER_INELIGIBLE_MESSAGE });
        return;
      }
    }

    const employmentTypeResult = await configuredEmploymentType(
      req.organizationId!,
      parsed.data.employmentType,
    );
    if (!employmentTypeResult.ok) {
      res.status(400).json({ success: false, message: employmentTypeResult.message });
      return;
    }
    const employmentType = employmentTypeResult.employmentType;

    if (existingMember) {
      const structure = await resolveOrgStructureIds(prisma, req.organizationId!, {
        departmentId,
        designationId,
        salaryGradeId: parsed.data.salaryGradeId,
      });
      if (!structure.ok) {
        res.status(400).json({ success: false, message: structure.message });
        return;
      }
      if (!structure.designationId) {
        res.status(400).json({
          success: false,
          message: "Select a valid job title in that department.",
        });
        return;
      }

      try {
        const updated = await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: existingMember.userId },
            data: {
              firstName: parsed.data.firstName.trim(),
              lastName: parsed.data.lastName.trim(),
            },
          });
          return markMembershipEmployed(tx, existingMember, {
            departmentId,
            designationId: structure.designationId,
            salaryGradeId: structure.salaryGradeId ?? null,
            businessUnitId,
            businessUnitCustom,
            employmentType,
            employeeNumber,
            reportsToMembershipId,
            shiftTypeId,
            joinedOn: toDate(joinedOn),
          });
        });
        await writeAuditLog(prisma, {
          organizationId: req.organizationId!,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          action: "UPDATE",
          entityType: "membership",
          entityId: existingMember.id,
          module: "people_structure",
          feature: "people_directory",
          description: `Onboarded entity admin ${email} onto the employee roster.`,
          changedFields: ["isEmployed", "employeeNumber", "designationId", "departmentId"],
          previousValues: {
            isEmployed: false,
            employeeNumber: existingMember.employeeNumber,
            designationId: existingMember.designationId,
            departmentId: existingMember.departmentId,
          },
          updatedValues: {
            isEmployed: true,
            employeeNumber: updated.employeeNumber,
            designationId: updated.designationId,
            departmentId: updated.departmentId,
          },
        });
        res.status(200).json({
          success: true,
          message: `${parsed.data.firstName.trim()} is now on the employee roster. They should complete personal details in Profile — same fields as any new employee.`,
          data: {
            mode: "employed" as const,
            membershipId: updated.id,
            userId: existingMember.userId,
            employeeNumber: updated.employeeNumber,
            profileComplete: updated.profileComplete,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Could not onboard this administrator as an employee.";
        res.status(err instanceof HttpError ? err.status : 400).json({ success: false, message });
      }
      return;
    }

    const structure = await resolveOrgStructureIds(prisma, req.organizationId!, {
      departmentId,
      designationId,
      salaryGradeId: parsed.data.salaryGradeId,
    });
    if (!structure.ok) {
      res.status(400).json({ success: false, message: structure.message });
      return;
    }

    const draft: InviteDraft = {
      firstName: parsed.data.firstName.trim(),
      lastName: parsed.data.lastName.trim(),
      employeeNumber,
      departmentId,
      designationId,
      employmentType,
      salaryGradeId: structure.salaryGradeId ?? null,
      businessUnitId,
      businessUnitCustom,
      reportsToMembershipId,
      shiftTypeId,
      joinedOn,
    };

    const colorScheme = await getInstanceColorScheme();
    const existingRoles = await prisma.orgRole.count({
      where: { organizationId: organization.id },
    });
    if (existingRoles === 0) {
      await seedOrgRoles(prisma, organization.id);
    }
    const created = await prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { email } });
      const account =
        current ??
        (await tx.user.create({
          data: {
            email,
            passwordHash: null,
            firstName: draft.firstName!,
            lastName: draft.lastName!,
            colorScheme: colorScheme as Prisma.InputJsonValue,
          },
        }));
      if (current) {
        await tx.user.update({
          where: { id: current.id },
          data: { firstName: draft.firstName!, lastName: draft.lastName! },
        });
      }
      const membership = await provisionMembership(tx, {
        userId: account.id,
        organizationId: organization.id,
        roleSlug,
        draft,
      });
      return {
        userId: account.id,
        membershipId: membership.id,
        isEmployed: membership.isEmployed,
      };
    });

    const smtpError = await missingSmtpMessage();
    if (!smtpError) {
      void sendMail(
        email,
        "employeeAdded",
        { orgName: organization.name, firstName: draft.firstName!, appUrl: env.appUrl },
        { organizationId: organization.id },
      ).catch(() => undefined);
    }

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "membership",
      entityId: created.membershipId,
      module: "people_structure",
      feature: "people_directory",
      description: `Added ${email} to the employee roster.`,
    });

    if (created.isEmployed) {
      await notifyUser({
        organizationId: organization.id,
        userId: created.userId,
        title: `Welcome to ${organization.name}!`,
        body: "Welcome to the team! We are glad to have you on board.",
      });
    }

    res.status(201).json({
      success: true,
      message: smtpError
        ? `${draft.firstName} is on the employee roster. They sign in with Google or a one-time code.`
        : `${draft.firstName} is on the employee roster. A welcome email is being sent to ${email}. They sign in with Google or a one-time code.`,
      data: {
        mode: "employed" as const,
        membershipId: created.membershipId,
        userId: created.userId,
      },
    });
    return;
  },
);

employeesRouter.get(
  "/invites/:id",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const invite = await loadOpenInvite(req.organizationId!, String(req.params.id));
    if (!invite) {
      res.status(404).json({ success: false, message: "Pending invite not found." });
      return;
    }
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    res.json({ success: true, data: await serializeInvite(invite, req.organizationId!, modules) });
  },
);

employeesRouter.patch(
  "/invites/:id",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = updateSchema
      .extend({ email: z.string().email().optional() })
      .safeParse(normalizeEmployeeUpdateBody(req.body));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid invite details.",
      });
      return;
    }
    const invite = await loadOpenInvite(req.organizationId!, String(req.params.id));
    if (!invite) {
      res.status(404).json({ success: false, message: "Pending invite not found." });
      return;
    }
    if (parsed.data.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
      res.status(400).json({
        success: false,
        message: "Someone who has not joined yet cannot be marked as exited. Revoke the invite.",
      });
      return;
    }

    let roleSlug = invite.roleSlug;
    if (parsed.data.roleSlug && parsed.data.roleSlug !== invite.roleSlug) {
      const nextRole = await resolveAssignableRole(
        req,
        res,
        invite.roleSlug,
        parsed.data.roleSlug,
        { inviteId: invite.id },
      );
      if (!nextRole) {
        return;
      }
      roleSlug = nextRole;
    }

    let email = invite.email;
    if (parsed.data.email) {
      email = parsed.data.email.toLowerCase().trim();
      // Check if the user already belongs to this entity
      const taken = await prisma.membership.findFirst({
        where: { organizationId: req.organizationId, user: { email } },
      });
      if (taken) {
        res.status(409).json({ success: false, message: "That person is already in this entity." });
        return;
      }
    }

    const current = parseDraft(invite.draft);
    const structureInput = {
      departmentId:
        parsed.data.departmentId === undefined ? current.departmentId : parsed.data.departmentId,
      designationId:
        parsed.data.designationId === undefined ? current.designationId : parsed.data.designationId,
      salaryGradeId:
        parsed.data.salaryGradeId === undefined ? current.salaryGradeId : parsed.data.salaryGradeId,
    };
    const structure = await resolveOrgStructureIds(prisma, req.organizationId!, structureInput, {
      departmentId: current.departmentId,
      designationId: current.designationId,
    });
    if (!structure.ok) {
      res.status(400).json({ success: false, message: structure.message });
      return;
    }
    const nextProfile: NonNullable<InviteDraft["profile"]> = { ...current.profile };
    for (const key of DRAFT_PROFILE_TEXT_KEYS) {
      const value = parsed.data[key];
      if (value !== undefined) {
        nextProfile[key] = value;
      }
    }
    const next: InviteDraft = {
      ...current,
      firstName: parsed.data.firstName === undefined ? current.firstName : parsed.data.firstName,
      lastName: parsed.data.lastName === undefined ? current.lastName : parsed.data.lastName,
      phone: parsed.data.phone === undefined ? current.phone : parsed.data.phone,
      employeeNumber:
        parsed.data.employeeNumber === undefined
          ? current.employeeNumber
          : parsed.data.employeeNumber,
      departmentId:
        structure.departmentId === undefined ? current.departmentId : structure.departmentId,
      designationId:
        structure.designationId === undefined ? current.designationId : structure.designationId,
      salaryGradeId:
        structure.salaryGradeId === undefined ? current.salaryGradeId : structure.salaryGradeId,
      shiftTypeId:
        parsed.data.shiftTypeId === undefined
          ? current.shiftTypeId
          : parsed.data.shiftTypeId || null,
      employmentType:
        parsed.data.employmentType === undefined
          ? current.employmentType
          : parsed.data.employmentType,
      employmentStatus:
        parsed.data.employmentStatus === undefined
          ? current.employmentStatus
          : parsed.data.employmentStatus,
      joinedOn: parsed.data.joinedOn === undefined ? current.joinedOn : parsed.data.joinedOn,
      workLocation:
        parsed.data.workLocation === undefined ? current.workLocation : parsed.data.workLocation,
      profile: nextProfile,
      tools: current.tools,
    };

    const updated = await prisma.invite.update({
      where: { id: invite.id },
      data: { email, roleSlug, draft: JSON.parse(JSON.stringify(next)) },
    });
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    res.json({
      success: true,
      message: "Pending invite updated. These details apply when they join.",
      data: await serializeInvite(updated, req.organizationId!, modules),
    });
  },
);

employeesRouter.post(
  "/invites/:id/resend",
  requireAuth,
  requireAnyPermission("people.invite", "people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ email: z.string().email().optional() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Enter a valid email address." });
      return;
    }
    const invite = await loadOpenInvite(req.organizationId!, String(req.params.id));
    if (!invite) {
      res.status(404).json({ success: false, message: "Pending invite not found." });
      return;
    }

    let email = invite.email;
    if (parsed.data.email) {
      email = parsed.data.email.toLowerCase().trim();
      const taken = await prisma.membership.findFirst({
        where: { organizationId: req.organizationId, user: { email } },
      });
      if (taken) {
        res.status(409).json({ success: false, message: "That person is already in this entity." });
        return;
      }
      const duplicate = await prisma.invite.findFirst({
        where: {
          organizationId: req.organizationId,
          email,
          acceptedAt: null,
          kind: "EMPLOYEE",
          NOT: { id: invite.id },
        },
      });
      if (duplicate) {
        res.status(409).json({
          success: false,
          message: "An open invite already exists for that email.",
        });
        return;
      }
    }

    const smtpError = await missingSmtpMessage();
    if (smtpError) {
      res.status(503).json({ success: false, message: smtpError });
      return;
    }

    const token = createInviteToken();
    const updated = await prisma.invite.update({
      where: { id: invite.id },
      data: {
        email,
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    const organization = await prisma.organization.findUnique({
      where: { id: req.organizationId },
      select: { name: true },
    });
    const inviteUrl = `${env.appUrl}/invite/${token}`;
    await sendMail(
      email,
      "employeeInvite",
      {
        orgName: organization?.name || "your organization",
        inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
        inviteUrl,
        inviteCode: token.slice(-8),
      },
      { organizationId: req.organizationId },
    );
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "invite",
      entityId: invite.id,
      feature: "people_directory",
      description: `Resent an employee invitation to ${email}.`,
    });
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    res.json({
      success: true,
      message: `Invitation sent to ${email}.`,
      data: await serializeInvite(updated, req.organizationId!, modules),
    });
  },
);

employeesRouter.delete(
  "/invites/:id",
  requireAuth,
  requireAnyPermission("people.invite", "people.edit"),
  async (req: AuthedRequest, res) => {
    const invite = await loadOpenInvite(req.organizationId!, String(req.params.id));
    if (!invite) {
      res.status(404).json({ success: false, message: "Pending invite not found." });
      return;
    }
    await prisma.invite.delete({ where: { id: invite.id } });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DELETE",
      entityType: "invite",
      entityId: invite.id,
      feature: "people_directory",
      description: `Cancelled the pending invitation for ${invite.email}.`,
    });
    res.json({ success: true, message: "Invitation cancelled." });
  },
);

employeesRouter.patch(
  "/invites/:id/tools",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ access: z.record(z.string(), z.boolean()) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid tool access." });
      return;
    }
    const invite = await loadOpenInvite(req.organizationId!, String(req.params.id));
    if (!invite) {
      res.status(404).json({ success: false, message: "Pending invite not found." });
      return;
    }
    const current = parseDraft(invite.draft);
    const updated = await prisma.invite.update({
      where: { id: invite.id },
      data: { draft: JSON.parse(JSON.stringify({ ...current, tools: parsed.data.access })) },
    });
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    res.json({
      success: true,
      message: "Tool access saved on the invite.",
      data: await serializeInvite(updated, req.organizationId!, modules),
    });
  },
);

employeesRouter.get(
  "/document-types",
  requireAuth,
  requirePermission("people.read"),
  (_req: AuthedRequest, res) => {
    res.json({ success: true, data: EMPLOYEE_DOCUMENT_TYPES });
  },
);

employeesRouter.use("/:userId/documents", employeeDocumentsRouter);
employeesRouter.use("/:userId/identity-documents", identityDocumentsRouter);

const offboardBodySchema = z.object({
  lastWorkingDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.")
    .optional(),
  note: z.string().trim().max(500).optional(),
});

employeesRouter.get(
  "/:id/offboard-check",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId: String(req.params.id) },
      select: {
        id: true,
        userId: true,
        departmentId: true,
        reportsToMembershipId: true,
      },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }
    const check = await loadOffboardCheck(prisma, req.organizationId!, membership.id);
    if (!check) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    res.json({ success: true, data: check });
  },
);

employeesRouter.post(
  "/:id/offboard",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = offboardBodySchema.safeParse(normalizeEmployeeUpdateBody(req.body ?? {}));
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
      return;
    }

    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId: String(req.params.id) },
      include: memberInclude,
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }

    res.status(409).json({
      success: false,
      code: "offboard_use_exit_case",
      message:
        "Direct deactivation is disabled. Initiate offboarding from Exit Management and close the exit case to mark the employee as exited.",
    });
  },
);

employeesRouter.post(
  "/:id/reactivate",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId: String(req.params.id) },
      include: memberInclude,
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    if (membership.employmentStatus !== DEACTIVATED_EMPLOYMENT_STATUS) {
      res
        .status(400)
        .json({ success: false, message: "Only deactivated employees can be reactivated." });
      return;
    }

    const rejoinedOnRaw =
      req.body && typeof req.body === "object"
        ? (req.body as { rejoinedOn?: unknown }).rejoinedOn
        : null;
    const rejoinedOnIso = typeof rejoinedOnRaw === "string" ? rejoinedOnRaw.trim() : "";
    if (!isValidIsoDate(rejoinedOnIso)) {
      res.status(400).json({
        success: false,
        message: "Enter the date they rejoin. Pay starts from this date.",
      });
      return;
    }
    const previousLastDay = membership.lastWorkingDay
      ? membership.lastWorkingDay.toISOString().slice(0, 10)
      : null;
    if (!previousLastDay) {
      res.status(409).json({
        success: false,
        message:
          "Record their last working day in Exit Management first, so the months they worked before leaving still pay correctly.",
      });
      return;
    }
    if (rejoinedOnIso <= previousLastDay) {
      res.status(400).json({
        success: false,
        message: `The rejoining date must be after their last working day (${previousLastDay}).`,
      });
      return;
    }
    const rejoinedOn = toDate(rejoinedOnIso);

    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }
    // Someone who moved away and still works there would be paid by both entities.
    const movedAway = await prisma.membership.findFirst({
      where: {
        userId: membership.userId,
        employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
        movesIn: { some: { effectiveOn: { gt: membership.lastWorkingDay! } } },
      },
      select: { id: true },
    });
    if (movedAway) {
      res.status(409).json({
        success: false,
        message: "They moved to another entity and still work there. Move them back from there.",
      });
      return;
    }

    const before = {
      employmentStatus: membership.employmentStatus,
      lastWorkingDay: membership.lastWorkingDay,
      offboardNote: membership.offboardNote,
      rejoinedOn: membership.rejoinedOn,
    };
    const reactivated = await prisma.$transaction(async (tx) => {
      const updated = await tx.membership.updateMany({
        where: {
          id: membership.id,
          employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
          lastWorkingDay: membership.lastWorkingDay,
        },
        data: {
          employmentStatus: "active",
          lastWorkingDay: null,
          offboardNote: null,
          rejoinedOn,
        },
      });
      if (updated.count === 0) return false;
      await tx.employmentStint.create({
        data: {
          organizationId: req.organizationId!,
          membershipId: membership.id,
          startedOn: membership.rejoinedOn ?? membership.joinedOn,
          endedOn: membership.lastWorkingDay!,
        },
      });
      return true;
    });
    if (!reactivated) {
      res.status(409).json({
        success: false,
        message: "This person was just updated by someone else. Refresh and try again.",
      });
      return;
    }

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "EMPLOYEE_REACTIVATED",
      entityType: "membership",
      entityId: membership.id,
      feature: "employee_records",
      description: `Returned ${actorDisplayName(membership.user) || "an employee"} to the active roster.`,
      changedFields: ["employmentStatus", "lastWorkingDay", "offboardNote", "rejoinedOn"],
      previousValues: {
        employmentStatus: before.employmentStatus,
        lastWorkingDay: previousLastDay,
        offboardNote: before.offboardNote,
        rejoinedOn: before.rejoinedOn ? before.rejoinedOn.toISOString().slice(0, 10) : null,
      },
      updatedValues: {
        employmentStatus: "active",
        lastWorkingDay: null,
        offboardNote: null,
        rejoinedOn: rejoinedOnIso,
      },
    });

    const [modules, departmentTools, policies, customFields] = await Promise.all([
      prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
      loadDepartmentTools(membership.departmentId),
      loadFieldPolicies(req.organizationId!),
      loadCustomFieldValues(membership.id),
    ]);

    res.json({
      success: true,
      message: "Employee reactivated.",
      data: serializeMember(
        {
          ...membership,
          employmentStatus: "active",
          lastWorkingDay: null,
          offboardNote: null,
          rejoinedOn,
        },
        modules,
        departmentTools,
        sensitivityForViewer(req, membership.userId, policies),
        customFields,
      ),
    });
  },
);

employeesRouter.post(
  "/:id/reveal-field",
  requireAuth,
  requirePermission("people.reveal_sensitive"),
  async (req: AuthedRequest, res) => {
    const parsed = revealFieldSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
      return;
    }

    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId: String(req.params.id) },
      include: memberInclude,
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    const access = await ensureMemberAccessible(req, res, membership, "people.read");
    if (!access) {
      return;
    }
    res.setHeader?.("Cache-Control", "private, no-store");

    const policies = await loadFieldPolicies(req.organizationId!);
    const policy = policies.find((row) => row.key === parsed.data.fieldKey);
    if (!policy?.sensitive) {
      await logSensitiveRead(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        viewerUserId: req.user!.id,
        subjectUserId: membership.userId,
        source: "reveal",
        action: "REVEAL_DENIED",
        entityType: "employee_field",
        entityId: `${membership.id}:${parsed.data.fieldKey}`,
        fieldKeys: [parsed.data.fieldKey],
        membershipIds: [membership.id],
        reason: parsed.data.reason?.trim() ?? null,
        description: `Reveal denied for ${parsed.data.fieldKey} (not sensitive).`,
        feature: "employee_records",
      });
      res.status(400).json({ success: false, message: "That field is not marked sensitive." });
      return;
    }

    const [modules, departmentTools, customFields, pendingRows] = await Promise.all([
      prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
      loadDepartmentTools(membership.departmentId),
      loadCustomFieldValues(membership.id),
      prisma.profileChangeRequest.findMany({
        where: { membershipId: membership.id, status: "pending" },
        select: { payload: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);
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
      customFields,
    ) as Record<string, unknown>;
    const value = readFieldValue(record, parsed.data.fieldKey);

    await logSensitiveRead(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      viewerUserId: req.user!.id,
      subjectUserId: membership.userId,
      source: "reveal",
      entityType: "employee_field",
      entityId: `${membership.id}:${parsed.data.fieldKey}`,
      fieldKeys: [parsed.data.fieldKey],
      membershipIds: [membership.id],
      reason: parsed.data.reason?.trim() ?? null,
      description: `Revealed sensitive field ${parsed.data.fieldKey}.`,
      feature: "employee_records",
    });

    res.json({
      success: true,
      message: "Field revealed.",
      data: {
        fieldKey: parsed.data.fieldKey,
        value,
        salaryGradeId:
          parsed.data.fieldKey === "salaryGrade" && membership.salaryGradeId
            ? membership.salaryGradeId
            : null,
      },
    });
  },
);

employeesRouter.get(
  "/profile-changes",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const excludeOwn = await shouldExcludeOwnFromQueue(prisma, req);
    const rows = await prisma.profileChangeRequest.findMany({
      where: {
        organizationId: req.organizationId!,
        status: "pending",
        ...(excludeOwn && req.membershipId ? { membershipId: { not: req.membershipId } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const memberships = await prisma.membership.findMany({
      where: {
        id: { in: rows.map((row) => row.membershipId) },
        organizationId: req.organizationId!,
      },
      select: {
        id: true,
        employeeNumber: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        profile: true,
      },
    });
    const canRevealSensitive =
      (req.permissions || []).includes("people.reveal_sensitive") ||
      seesSensitiveValuesPlain({
        viewerUserId: req.user?.id,
        membershipRole: req.membershipRole,
        platformEntityAccess: req.platformEntityAccessActive,
      });
    const byId = new Map(memberships.map((row) => [row.id, row]));
    res.json({
      success: true,
      data: rows.map((row) => {
        const member = byId.get(row.membershipId);
        const name = member
          ? `${member.user.firstName} ${member.user.lastName}`.trim() || member.user.email
          : "Employee";
        const currentProfile = member
          ? buildReviewSectionProfile(
              {
                user: member.user,
                profile: member.profile as Record<string, unknown> | null,
              },
              row.section,
              canRevealSensitive,
            )
          : null;
        const payload = sanitizeReviewPayload(
          row.payload as Record<string, unknown>,
          canRevealSensitive,
        );
        return {
          id: row.id,
          membershipId: row.membershipId,
          userId: member?.user.id ?? null,
          employeeNumber: member?.employeeNumber ?? null,
          departmentName: member?.department?.name ?? null,
          designationName: member?.designation?.name ?? null,
          section: row.section,
          payload,
          currentProfile,
          status: row.status,
          name,
          email: member?.user.email ?? null,
          createdAt: row.createdAt.toISOString(),
        };
      }),
    });
  },
);

employeesRouter.get(
  "/:id/events",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const idParam = String(req.params.id);
    const membership = await prisma.membership.findFirst({
      where: {
        organizationId: req.organizationId,
        OR: [{ userId: idParam }, { id: idParam }],
      },
      select: {
        id: true,
        userId: true,
        organizationId: true,
        departmentId: true,
        reportsToMembershipId: true,
      },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    const access = await ensureMemberAccessible(req, res, membership, "people.read");
    if (!access) {
      return;
    }
    attachProfileEventsStream(req, res, req.organizationId!, membership.id);
  },
);

employeesRouter.get(
  "/:id",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const idParam = String(req.params.id);
    const membership = await prisma.membership.findFirst({
      where: {
        organizationId: req.organizationId,
        OR: [{ userId: idParam }, { id: idParam }],
      },
      include: memberInclude,
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    const access = await ensureMemberAccessible(req, res, membership, "people.read");
    if (!access) {
      return;
    }
    res.setHeader?.("Cache-Control", "private, no-store");

    const [
      modules,
      departmentTools,
      policies,
      customFields,
      centers,
      currentLegalEntity,
      customFieldLayout,
      pendingRows,
      profileChangeStatuses,
      movedTo,
      earlier,
    ] = await Promise.all([
      prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
      loadDepartmentTools(membership.departmentId),
      loadFieldPolicies(req.organizationId!),
      loadCustomFieldValues(membership.id),
      loadCurrentMemberCenters(req.organizationId!, membership.id),
      loadCurrentLegalEntity(req.organizationId!, membership.id),
      loadCustomFieldLayout(req.organizationId!),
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
      loadMovedTo(prisma, req.organizationId!, [membership]),
      loadEarlierEmployment(prisma, req.organizationId!, membership.id),
    ]);
    const overlaid = applyPendingProfileOverlay(
      {
        user: membership.user,
        profile: (membership.profile as Record<string, unknown> | null) ?? null,
      },
      pendingRows,
    );
    const pendingProfileChanges = [...pendingRows]
      .reverse()
      .map(({ id, section, createdAt }) => ({ id, section, createdAt }));
    const canRevealSensitive = (req.permissions || []).includes("people.reveal_sensitive");
    let canEditRecord = false;
    if ((req.permissions || []).includes("people.edit")) {
      const editScope = await resolvePermissionScope(
        req.organizationId!,
        access.viewer,
        "people.edit",
      );
      canEditRecord = await memberInDirectoryScope(req.organizationId!, editScope, access.viewer, {
        membershipId: membership.id,
        userId: membership.userId,
        departmentId: membership.departmentId,
        reportsToMembershipId: membership.reportsToMembershipId,
      });
    }
    const plain = seesSensitiveValuesPlain({
      viewerUserId: req.user?.id,
      subjectUserId: membership.userId,
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    });
    if (plain && req.user && req.user.id !== membership.userId) {
      await logSensitiveRead(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user.id,
        actorName: actorDisplayName(req.user),
        viewerUserId: req.user.id,
        subjectUserId: membership.userId,
        source: "profile",
        entityType: "employee",
        entityId: membership.id,
        fieldKeys: policies.filter((policy) => policy.sensitive).map((policy) => policy.key),
        membershipIds: [membership.id],
        description: "Opened sensitive fields on an employee profile.",
        module: "people",
        feature: "employee_records",
      });
    }
    res.json({
      success: true,
      data: {
        ...serializeMember(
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
          plain ? undefined : { policies },
          applyPendingCustomFieldOverlay(customFields, pendingRows),
        ),
        ...(plain ? { maskedFields: [] as string[] } : {}),
        pendingProfileChanges,
        profileChangeStatuses,
        ...centers,
        currentLegalEntity,
        customFieldLayout,
        canRevealSensitive,
        canEdit: canEditRecord,
        movedTo: movedTo.get(membership.id) ?? null,
        /** Entities they moved here from, whose records are part of their history. */
        earlierEntities: earlier.map((period) => period.organizationName),
      },
    });
  },
);

employeesRouter.patch(
  "/:id",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = updateSchema.safeParse(normalizeEmployeeUpdateBody(req.body));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid employee details.",
      });
      return;
    }

    if (
      parsed.data.phone !== undefined &&
      (parsed.data.phone === null || !hasValidPhoneDigits(parsed.data.phone))
    ) {
      res.status(400).json({
        success: false,
        message: "Enter a valid phone number (8–15 digits including country code).",
      });
      return;
    }
    if (
      parsed.data.emergencyContactPhone !== undefined &&
      parsed.data.emergencyContactPhone !== null &&
      parsed.data.emergencyContactPhone.trim() !== "" &&
      !hasValidPhoneDigits(parsed.data.emergencyContactPhone)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Enter a valid emergency contact phone number (8–15 digits including country code).",
      });
      return;
    }

    const idParam = String(req.params.id);
    const membership = await prisma.membership.findFirst({
      where: {
        organizationId: req.organizationId,
        OR: [{ userId: idParam }, { id: idParam }],
      },
      include: { profile: true },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    // Exits carry a last working day that payroll and access depend on, and
    // rehires need a rejoining date, so both go through their own flows.
    const statusChange = parsed.data.employmentStatus;
    if (statusChange !== undefined && statusChange !== membership.employmentStatus) {
      if (statusChange === DEACTIVATED_EMPLOYMENT_STATUS) {
        res.status(409).json({
          success: false,
          code: "offboard_use_exit_case",
          message: "Mark someone as exited from Exit Management so their last working day is set.",
        });
        return;
      }
      if (membership.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
        res.status(409).json({
          success: false,
          code: "reactivate_required",
          message: "Use Reactivate to bring back someone who has exited.",
        });
        return;
      }
    }

    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }

    if (
      parsed.data.expectedUpdatedAt &&
      membership.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt
    ) {
      res.status(409).json({
        success: false,
        message: "This record changed since you loaded it. Refresh and try again.",
        code: "stale_record",
      });
      return;
    }

    if (replacesType(membership.employmentType, parsed.data.employmentType)) {
      res.status(409).json({ success: false, message: TYPE_LOCKED_MESSAGE });
      return;
    }

    let nextRole = membership.roleSlug;
    if (parsed.data.roleSlug && parsed.data.roleSlug !== membership.roleSlug) {
      const resolved = await resolveAssignableRole(
        req,
        res,
        membership.roleSlug,
        parsed.data.roleSlug,
        { membershipId: membership.id },
      );
      if (!resolved) {
        return;
      }
      nextRole = resolved;
    }

    const structureInput = {
      departmentId:
        parsed.data.departmentId === undefined ? membership.departmentId : parsed.data.departmentId,
      designationId:
        parsed.data.designationId === undefined
          ? membership.designationId
          : parsed.data.designationId,
      salaryGradeId:
        parsed.data.salaryGradeId === undefined
          ? membership.salaryGradeId
          : parsed.data.salaryGradeId,
    };
    const structure = await resolveOrgStructureIds(prisma, req.organizationId!, structureInput, {
      departmentId: membership.departmentId,
      designationId: membership.designationId,
    });
    if (!structure.ok) {
      res.status(400).json({ success: false, message: structure.message });
      return;
    }

    if (nextRole !== "org_admin" && !structure.designationId) {
      res.status(400).json({
        success: false,
        message: "Select a job role so access can be applied.",
      });
      return;
    }
    // Only the job section sends departmentId; other sections must not be blocked by it.
    if (parsed.data.departmentId !== undefined && !structure.departmentId) {
      res.status(400).json({ success: false, message: "Select a department." });
      return;
    }

    let employeeNumber =
      parsed.data.employeeNumber === undefined
        ? membership.employeeNumber
        : parsed.data.employeeNumber;
    const nextJoinedOn =
      parsed.data.joinedOn === undefined ? membership.joinedOn : toDate(parsed.data.joinedOn);
    const nextEmploymentType =
      parsed.data.employmentType === undefined
        ? membership.employmentType
        : parsed.data.employmentType;
    const nextEmploymentStatus =
      parsed.data.employmentStatus === undefined
        ? membership.employmentStatus
        : parsed.data.employmentStatus;
    const nextIsEmployed = resolveIsEmployed({
      roleSlug: nextRole,
      existingIsEmployed: membership.isEmployed,
      designationId: structure.designationId,
      departmentId: structure.departmentId,
      employeeNumber,
      joinedOn: nextJoinedOn,
      employmentType: nextEmploymentType,
      employmentStatus: nextEmploymentStatus,
    });
    if (
      nextIsEmployed &&
      !nextJoinedOn &&
      (parsed.data.joinedOn === null || !membership.isEmployed)
    ) {
      res.status(400).json({ success: false, message: JOINING_DATE_REQUIRED_MESSAGE });
      return;
    }
    if (nextIsEmployed) {
      if (!employeeNumber) {
        employeeNumber = await nextEmployeeNumber(prisma, req.organizationId!);
      } else if (
        employeeNumber !== membership.employeeNumber &&
        (await employeeNumberTaken(prisma, req.organizationId!, employeeNumber, membership.id))
      ) {
        res.status(409).json({ success: false, message: EMPLOYEE_NUMBER_TAKEN_MESSAGE });
        return;
      }
    } else {
      employeeNumber = null;
    }

    const nextReportsToMembershipId =
      parsed.data.reportsToMembershipId === undefined
        ? membership.reportsToMembershipId
        : parsed.data.reportsToMembershipId;
    if (nextReportsToMembershipId === membership.id) {
      res.status(400).json({ success: false, message: "An employee cannot report to themselves." });
      return;
    }
    if (nextReportsToMembershipId) {
      const manager = await prisma.membership.findFirst({
        where: { id: nextReportsToMembershipId, organizationId: req.organizationId },
      });
      if (!manager) {
        res.status(400).json({ success: false, message: "Reporting manager not found." });
        return;
      }
      if (
        nextReportsToMembershipId !== membership.reportsToMembershipId &&
        !(await isEligibleReportingManager(req.organizationId!, manager.id))
      ) {
        res.status(400).json({ success: false, message: REPORTING_MANAGER_INELIGIBLE_MESSAGE });
        return;
      }
      if (
        await wouldCreateReportsToCycle(
          req.organizationId!,
          membership.id,
          nextReportsToMembershipId,
        )
      ) {
        res.status(400).json({
          success: false,
          message: "That reporting relationship would create a cycle.",
        });
        return;
      }
    }

    const nextShiftTypeId =
      parsed.data.shiftTypeId === undefined
        ? membership.shiftTypeId
        : parsed.data.shiftTypeId
          ? parsed.data.shiftTypeId.trim()
          : null;
    if (parsed.data.shiftTypeId) {
      const shift = await prisma.shiftType.findFirst({
        where: {
          id: parsed.data.shiftTypeId.trim(),
          organizationId: req.organizationId,
          status: "active",
        },
      });
      if (!shift) {
        res.status(400).json({ success: false, message: "Select a valid shift." });
        return;
      }
    }

    let nextBusinessUnitId: string | null | undefined;
    let nextBusinessUnitCustom: string | null | undefined;
    const buFieldTouched =
      parsed.data.businessUnitId !== undefined || parsed.data.businessUnitCustom !== undefined;
    if (buFieldTouched) {
      const rawBuId = parsed.data.businessUnitId?.trim() || "";
      const rawBuCustom = parsed.data.businessUnitCustom?.trim() || "";
      const customExplicitlyBlank =
        parsed.data.businessUnitCustom !== undefined &&
        parsed.data.businessUnitCustom !== null &&
        !rawBuCustom;

      if (rawBuId && rawBuCustom) {
        res.status(400).json({
          success: false,
          message: "Select a business unit or enter a custom one, not both.",
        });
        return;
      }
      if (customExplicitlyBlank && !rawBuId) {
        res.status(400).json({ success: false, message: "Enter a custom business unit name." });
        return;
      }
      if (rawBuId) {
        if (rawBuId !== membership.businessUnitId) {
          const unit = await prisma.businessUnit.findFirst({
            where: { id: rawBuId, organizationId: req.organizationId, status: "active" },
            select: { id: true },
          });
          if (!unit) {
            res.status(400).json({
              success: false,
              message: "Select a valid active business unit.",
            });
            return;
          }
        }
        nextBusinessUnitId = rawBuId;
        nextBusinessUnitCustom = null;
      } else if (rawBuCustom) {
        nextBusinessUnitId = null;
        nextBusinessUnitCustom = rawBuCustom;
      } else if (membership.businessUnitId || membership.businessUnitCustom) {
        res.status(400).json({ success: false, message: "Business unit is required." });
        return;
      } else {
        nextBusinessUnitId = null;
        nextBusinessUnitCustom = null;
      }
    }

    try {
      const before = {
        roleSlug: membership.roleSlug,
        employeeNumber: membership.employeeNumber,
        departmentId: membership.departmentId,
        designationId: membership.designationId,
        salaryGradeId: membership.salaryGradeId,
        businessUnitId: membership.businessUnitId,
        businessUnitCustom: membership.businessUnitCustom,
        shiftTypeId: membership.shiftTypeId,
        reportsToMembershipId: membership.reportsToMembershipId,
        employmentType: membership.employmentType,
        employmentStatus: membership.employmentStatus,
        workLocation: membership.workLocation,
        confirmedOn: membership.confirmedOn,
      };
      const customBefore = parsed.data.customFields
        ? await loadCustomFieldValues(membership.id)
        : {};
      const customAudit: { before: Record<string, unknown>; after: Record<string, unknown> } = {
        before: {},
        after: {},
      };
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: membership.userId },
          data: {
            firstName: parsed.data.firstName ?? undefined,
            lastName: parsed.data.lastName ?? undefined,
            phone: parsed.data.phone === undefined ? undefined : parsed.data.phone,
          },
        });
        // Left out when this edit does not change it, so it cannot undo someone else's change.
        if (employeeNumber !== membership.employeeNumber) {
          await setEmployeeNumber(tx, membership, employeeNumber);
        }
        await tx.membership.update({
          where: { id: membership.id },
          data: {
            roleSlug: nextRole,
            isEmployed: nextIsEmployed,
            departmentId: structure.departmentId,
            designationId: structure.designationId,
            salaryGradeId: structure.salaryGradeId,
            ...(nextBusinessUnitId !== undefined ? { businessUnitId: nextBusinessUnitId } : {}),
            ...(nextBusinessUnitCustom !== undefined
              ? { businessUnitCustom: nextBusinessUnitCustom }
              : {}),
            shiftTypeId: nextShiftTypeId,
            reportsToMembershipId: nextReportsToMembershipId,
            employmentType:
              parsed.data.employmentType === undefined ? undefined : parsed.data.employmentType,
            employmentStatus: parsed.data.employmentStatus ?? undefined,
            joinedOn: nextIsEmployed ? nextJoinedOn : null,
            confirmedOn:
              parsed.data.confirmedOn === undefined ? undefined : toDate(parsed.data.confirmedOn),
            workType: parsed.data.workType === undefined ? undefined : parsed.data.workType,
            primaryWorkLocation:
              parsed.data.primaryWorkLocation === undefined
                ? parsed.data.workLocation === undefined
                  ? undefined
                  : parsed.data.workLocation
                : parsed.data.primaryWorkLocation,
            secondaryWorkLocation:
              parsed.data.secondaryWorkLocation === undefined
                ? undefined
                : parsed.data.secondaryWorkLocation,
            workLocation:
              parsed.data.primaryWorkLocation !== undefined
                ? parsed.data.primaryWorkLocation
                : parsed.data.workLocation === undefined
                  ? undefined
                  : parsed.data.workLocation,
          },
        });
        await tx.employeeProfile.upsert({
          where: { membershipId: membership.id },
          create: {
            membershipId: membership.id,
            ...employeeProfileWrite(parsed.data, true),
            ...verificationResetsForNumberChange({
              current: membership.profile,
              next: parsed.data,
              explicitIdentityStatus: parsed.data.identityVerificationStatus,
              explicitBankStatus: parsed.data.bankVerificationStatus,
            }),
          },
          update: {
            ...employeeProfileWrite(parsed.data, false),
            ...verificationResetsForNumberChange({
              current: membership.profile,
              next: parsed.data,
              explicitIdentityStatus: parsed.data.identityVerificationStatus,
              explicitBankStatus: parsed.data.bankVerificationStatus,
            }),
          },
        });
        if (parsed.data.customFields) {
          const definitions = await tx.employeeCustomFieldDefinition.findMany({
            where: { organizationId: req.organizationId! },
          });
          for (const [fieldKey, raw] of Object.entries(parsed.data.customFields)) {
            const definition = definitions.find((row) => row.fieldKey === fieldKey);
            if (!definition) {
              continue;
            }
            const checked = normalizeCustomValue(definition, raw);
            if ("error" in checked) {
              throw new HttpError(400, checked.error);
            }
            const value = checked.value;
            if ((customBefore[fieldKey] ?? "") !== value) {
              customAudit.before[`custom.${fieldKey}`] = customBefore[fieldKey] ?? null;
              customAudit.after[`custom.${fieldKey}`] = value || null;
            }
            await tx.employeeCustomFieldValue.upsert({
              where: {
                membershipId_definitionId: {
                  membershipId: membership.id,
                  definitionId: definition.id,
                },
              },
              create: {
                membershipId: membership.id,
                definitionId: definition.id,
                value,
              },
              update: { value },
            });
          }
        }
        const profileRow = await tx.employeeProfile.findUnique({
          where: { membershipId: membership.id },
        });
        const userRow = await tx.user.findUnique({ where: { id: membership.userId } });
        const profileComplete =
          nextRole === "org_admin" ||
          isEmployeeProfileComplete({
            phone: userRow?.phone,
            dateOfBirth: profileRow?.dateOfBirth,
            gender: profileRow?.gender,
            addressLine1: profileRow?.addressLine1,
            city: profileRow?.city,
            country: profileRow?.country,
            emergencyContactName: profileRow?.emergencyContactName,
            emergencyContactPhone: profileRow?.emergencyContactPhone,
          });
        await tx.membership.update({
          where: { id: membership.id },
          data: { profileComplete },
        });
        const after = {
          roleSlug: nextRole,
          employeeNumber,
          departmentId: structure.departmentId ?? membership.departmentId,
          designationId: structure.designationId ?? membership.designationId,
          salaryGradeId: structure.salaryGradeId ?? membership.salaryGradeId,
          businessUnitId:
            nextBusinessUnitId !== undefined ? nextBusinessUnitId : membership.businessUnitId,
          businessUnitCustom:
            nextBusinessUnitCustom !== undefined
              ? nextBusinessUnitCustom
              : membership.businessUnitCustom,
          reportsToMembershipId: nextReportsToMembershipId,
          employmentType:
            parsed.data.employmentType === undefined
              ? membership.employmentType
              : parsed.data.employmentType,
          employmentStatus: parsed.data.employmentStatus ?? membership.employmentStatus,
          workLocation:
            parsed.data.workLocation === undefined
              ? membership.workLocation
              : parsed.data.workLocation,
          confirmedOn:
            parsed.data.confirmedOn === undefined
              ? membership.confirmedOn
              : toDate(parsed.data.confirmedOn),
        };
        await writeAuditLog(tx, {
          organizationId: req.organizationId!,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          action: "UPDATE",
          entityType: "membership",
          entityId: membership.id,
          module: "operations",
          feature: "employee_records",
          description: "Updated the employee record.",
          ...snapshotDiff({ ...before, ...customAudit.before }, { ...after, ...customAudit.after }),
        });
      });
    } catch (error) {
      const duplicate =
        typeof error === "object" && error && "code" in error && error.code === "P2002";
      res.status(duplicate ? 409 : error instanceof HttpError ? error.status : 400).json({
        success: false,
        message: duplicate
          ? EMPLOYEE_NUMBER_TAKEN_MESSAGE
          : error instanceof HttpError
            ? error.message
            : "Could not save employee details.",
      });
      return;
    }

    // Keep names on already-linked biometric users in sync after profile edits.
    // The device receives these commands on its next ADMS poll.
    if (
      parsed.data.firstName !== undefined ||
      parsed.data.lastName !== undefined ||
      parsed.data.preferredName !== undefined
    ) {
      try {
        const { queueMembershipDeviceNameSync } =
          await import("../attendance/biometric/biometric.service.js");
        await queueMembershipDeviceNameSync(req.organizationId!, membership.id);
      } catch {
        // Employee edits should succeed even if biometric command delivery is unavailable.
      }
    }

    const refreshed = await prisma.membership.findFirstOrThrow({
      where: { id: membership.id },
      include: memberInclude,
    });
    const [modules, departmentTools, policies, customFields, pendingRows, profileChangeStatuses] =
      await Promise.all([
        prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
        loadDepartmentTools(refreshed.departmentId),
        loadFieldPolicies(req.organizationId!),
        loadCustomFieldValues(refreshed.id),
        prisma.profileChangeRequest.findMany({
          where: {
            organizationId: req.organizationId!,
            membershipId: refreshed.id,
            status: "pending",
          },
          select: { id: true, section: true, payload: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
        loadProfileSectionStatuses(prisma, req.organizationId!, refreshed.id),
      ]);
    const overlaid = applyPendingProfileOverlay(
      {
        user: refreshed.user,
        profile: (refreshed.profile as Record<string, unknown> | null) ?? null,
      },
      pendingRows,
    );
    const pendingProfileChanges = [...pendingRows]
      .reverse()
      .map(({ id, section, createdAt }) => ({ id, section, createdAt }));
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: refreshed.id,
      kind: "profile",
    });
    res.json({
      success: true,
      message: "Employee saved.",
      data: {
        ...serializeMember(
          {
            ...refreshed,
            user: overlaid.user,
            profile:
              refreshed.profile || pendingRows.length > 0
                ? (overlaid.profile as typeof refreshed.profile)
                : null,
          },
          modules,
          departmentTools,
          sensitivityForViewer(req, refreshed.user.id, policies),
          customFields,
        ),
        pendingProfileChanges,
        profileChangeStatuses,
      },
    });
  },
);

employeesRouter.patch(
  "/:id/tools",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ access: z.record(z.string(), z.boolean()) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid tool access." });
      return;
    }
    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId: String(req.params.id) },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }
    if (membership.roleSlug === "org_admin") {
      res.status(400).json({ success: false, message: "Admins already have every tool." });
      return;
    }

    const orgModules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    const enabled = new Set(orgModules.filter((row) => row.enabled).map((row) => row.moduleId));
    await prisma.$transaction(
      Object.entries(parsed.data.access)
        .filter(([moduleId]) => enabled.has(moduleId) && !EMPLOYEE_LOCKED_MODULE_IDS.has(moduleId))
        .map(([moduleId, allowed]) =>
          prisma.membershipModule.upsert({
            where: { membershipId_moduleId: { membershipId: membership.id, moduleId } },
            create: { membershipId: membership.id, moduleId, allowed },
            update: { allowed },
          }),
        ),
    );

    const refreshed = await prisma.membership.findFirstOrThrow({
      where: { id: membership.id },
      include: memberInclude,
    });
    const departmentTools = await loadDepartmentTools(refreshed.departmentId);
    res.json({
      success: true,
      message: "Tool access updated.",
      data: serializeMember(refreshed, orgModules, departmentTools),
    });
  },
);

employeesRouter.post(
  "/:id/profile-changes/:requestId/decision",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const decision = req.body?.decision === "rejected" ? "rejected" : "approved";
    const membership = await prisma.membership.findFirst({
      where: {
        organizationId: req.organizationId,
        OR: [{ userId: String(req.params.id) }, { id: String(req.params.id) }],
      },
      include: { user: true, profile: true },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }
    if (
      !(await canSelfDecideRequest(prisma, req, {
        membershipId: membership.id,
        userId: membership.userId,
      }))
    ) {
      res.status(403).json({
        success: false,
        message: "You cannot approve or reject your own profile change request.",
      });
      return;
    }
    const request = await prisma.profileChangeRequest.findFirst({
      where: {
        id: String(req.params.requestId),
        membershipId: membership.id,
        organizationId: req.organizationId,
        status: "pending",
      },
    });
    if (!request) {
      res.status(404).json({ success: false, message: "Pending profile change not found." });
      return;
    }
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    const fields = PROFILE_CHANGE_SECTION_FIELDS[request.section];
    const payload =
      decision === "approved" && fields && request.payload && typeof request.payload === "object"
        ? (request.payload as Record<string, unknown>)
        : null;
    const profileData: Record<string, unknown> = {};
    if (payload && fields) {
      for (const field of fields.dates) {
        if (payload[field] === null) {
          profileData[field] = null;
          continue;
        }
        if (!payload[field]) continue;
        const d = new Date(String(payload[field]));
        if (!Number.isNaN(d.getTime())) profileData[field] = d;
      }
      for (const field of fields.text) {
        if (typeof payload[field] === "string" || payload[field] === null) {
          profileData[field] = payload[field];
        }
      }
    }
    const customData = Object.entries(payload ?? {})
      .filter(
        ([key, value]) =>
          key.startsWith("custom.") && (typeof value === "string" || value === null),
      )
      .map(([key, value]) => ({
        fieldKey: key.slice("custom.".length),
        value: (value as string | null) ?? "",
      }));
    const phone =
      payload && fields?.phone && typeof payload.phone === "string" ? payload.phone : undefined;
    const userData: Record<string, string> = {};
    if (payload && fields?.userText) {
      for (const field of fields.userText) {
        if (typeof payload[field] === "string" && payload[field].trim()) {
          userData[field] = payload[field].trim();
        }
      }
    }
    const rawPayload =
      request.payload && typeof request.payload === "object"
        ? (request.payload as Record<string, unknown>)
        : null;
    if (rawPayload && request.section === "identity") {
      const touchesIdentity = [
        "identityDocumentType",
        "identityIssuingCountry",
        "identityExpiresOn",
        "governmentId",
      ].some((key) => Object.prototype.hasOwnProperty.call(rawPayload, key));
      const nextGovernmentId =
        "governmentId" in profileData ? profileData.governmentId : membership.profile?.governmentId;
      const nextIdentityType =
        "identityDocumentType" in profileData
          ? profileData.identityDocumentType
          : membership.profile?.identityDocumentType;
      if (touchesIdentity) {
        if (decision === "rejected") {
          profileData.identityVerificationStatus = "unverified";
        } else if (nextGovernmentId || nextIdentityType) {
          profileData.identityVerificationStatus = "verified";
        }
      }
    }
    if (rawPayload && request.section === "bank") {
      const touchesBank = [
        "bankAccountHolderName",
        "bankName",
        "bankCode",
        "bankBranch",
        "bankAccountType",
        "bankAccountNumber",
      ].some((key) => Object.prototype.hasOwnProperty.call(rawPayload, key));
      const nextBankNumber =
        "bankAccountNumber" in profileData
          ? profileData.bankAccountNumber
          : membership.profile?.bankAccountNumber;
      const nextHolder =
        "bankAccountHolderName" in profileData
          ? profileData.bankAccountHolderName
          : membership.profile?.bankAccountHolderName;
      const nextBankName =
        "bankName" in profileData ? profileData.bankName : membership.profile?.bankName;
      const nextBankCode =
        "bankCode" in profileData ? profileData.bankCode : membership.profile?.bankCode;
      if (touchesBank) {
        if (decision === "rejected") {
          profileData.bankVerificationStatus = "unverified";
        } else if (nextBankNumber || nextHolder || nextBankName || nextBankCode) {
          profileData.bankVerificationStatus = "verified";
        }
      }
    }
    const decided = await prisma.$transaction(async (tx) => {
      const claimed = await tx.profileChangeRequest.updateMany({
        where: { id: request.id, status: "pending" },
        data: { status: decision, decidedAt: new Date(), decisionReason: reason || null },
      });
      if (claimed.count === 0) return false;
      if (phone !== undefined || Object.keys(userData).length > 0) {
        await tx.user.update({
          where: { id: membership.userId },
          data: { ...(phone !== undefined ? { phone } : {}), ...userData },
        });
      }
      if (Object.keys(profileData).length > 0) {
        await tx.employeeProfile.upsert({
          where: { membershipId: membership.id },
          create: { membershipId: membership.id, ...profileData },
          update: profileData,
        });
      }
      if (customData.length > 0) {
        const definitions = await tx.employeeCustomFieldDefinition.findMany({
          where: {
            organizationId: req.organizationId!,
            fieldKey: { in: customData.map((row) => row.fieldKey) },
          },
        });
        for (const row of customData) {
          const definition = definitions.find((item) => item.fieldKey === row.fieldKey);
          // A field deleted while the request was pending is skipped.
          if (!definition) continue;
          await tx.employeeCustomFieldValue.upsert({
            where: {
              membershipId_definitionId: {
                membershipId: membership.id,
                definitionId: definition.id,
              },
            },
            create: { membershipId: membership.id, definitionId: definition.id, value: row.value },
            update: { value: row.value },
          });
        }
      }
      if (decision === "approved") {
        const [profileRow, userRow, identityCount] = await Promise.all([
          tx.employeeProfile.findUnique({ where: { membershipId: membership.id } }),
          tx.user.findUnique({ where: { id: membership.userId } }),
          tx.employeeIdentityDocument.count({ where: { membershipId: membership.id } }),
        ]);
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
      }
      return true;
    });
    if (!decided) {
      res.status(409).json({ success: false, message: "This request was already decided." });
      return;
    }
    void reindexRequestSource(req.organizationId!, "profile_change", request.id);
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "profile_change_request",
      entityId: request.id,
      module: "people_structure",
      feature: "profile_changes",
      description: `${decision === "approved" ? "Approved" : "Rejected"} ${request.section} change for ${
        `${membership.user.firstName} ${membership.user.lastName}`.trim() || membership.user.email
      }.`,
      changedFields: Object.keys(profileData).concat(
        phone !== undefined ? ["phone"] : [],
        Object.keys(userData),
        customData.map((row) => `custom.${row.fieldKey}`),
      ),
      metadata: { membershipId: membership.id, section: request.section, decision, reason },
    });
    notifyProfileChangeDecided(
      {
        id: request.id,
        organizationId: req.organizationId!,
        membershipId: membership.id,
        section: request.section,
        employeeName:
          `${membership.user.firstName} ${membership.user.lastName}`.trim() ||
          membership.user.email,
        createdAt: request.createdAt,
      },
      { membershipId: req.membershipId ?? null, name: actorDisplayName(req.user) },
      decision,
      reason || null,
    );
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      kind: "profile_change",
    });
    res.json({
      success: true,
      message: decision === "approved" ? "Profile change approved." : "Profile change rejected.",
    });
  },
);

export default employeesRouter;
