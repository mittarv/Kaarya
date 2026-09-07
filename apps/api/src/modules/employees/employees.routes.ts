import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { createInviteToken, hashInviteToken } from "../../lib/crypto.js";
import { resolveMemberTools } from "../../lib/member-tools.js";
import { isEmployeeProfileComplete } from "../../lib/profile-completion.js";
import { EMPLOYEE_LOCKED_MODULE_IDS } from "../registry.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { wouldLeaveNoAccessManager } from "../../lib/access-managers.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { normalizeEmployeeUpdateBody } from "../../lib/date-only.js";
import {
  applyFieldMasking,
  loadCustomFieldValues,
  loadFieldPolicies,
  readFieldValue,
} from "../../lib/field-sensitivity.js";
import {
  activeEmploymentFilter,
  DEACTIVATED_EMPLOYMENT_STATUS,
  loadOffboardCheck,
} from "../../lib/employee-offboard.js";
import {
  directoryScopeFilter,
  ensureMemberAccessible,
  loadDirectoryViewer,
  resolvePermissionScope,
  wouldCreateReportsToCycle,
} from "../../lib/employee-access.js";
import {
  assignableRoleSlugs,
  DEFAULT_ACCESS_ROLE_SLUG,
  PROTECTED_ROLE_SLUG,
} from "../../lib/permissions.js";
import { EMPLOYEE_DOCUMENT_TYPES } from "../../lib/employee-documents.js";
import {
  loadOrgSetupSignals,
  setupPriorInviteStepsComplete,
} from "../../lib/org-setup-progress.js";
import { ACCESS_MESSAGES } from "../organization/access.validation.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { sendMail } from "../notifications/mailer.js";
import { nextEmployeeNumber, parseDraft, roleLabel, type InviteDraft } from "./provision.js";
import { ensureDefaultEmployeeTypes } from "../organization/employee-type.provision.js";
import employeeDocumentsRouter from "./employee-documents.routes.js";

const employeesRouter = Router();
const optionalText = z.string().trim().max(191).optional().nullable();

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
  jobPositionId: z.string().optional().nullable(),
  designationId: z.string().optional().nullable(),
  salaryGradeId: z.string().optional().nullable(),
  reportsToMembershipId: z.string().optional().nullable(),
  employmentType: optionalText,
  employmentStatus: z.enum(["active", "on_leave", "exited"]).optional(),
  joinedOn: dateOnly,
  workLocation: optionalText,
  dateOfBirth: dateOnly,
  gender: optionalText,
  nationality: optionalText,
  maritalStatus: optionalText,
  personalEmail: optionalText,
  bloodGroup: optionalText,
  emergencyContactName: optionalText,
  emergencyContactPhone: optionalText,
  emergencyContactRelation: optionalText,
  addressLine1: optionalText,
  addressLine2: optionalText,
  city: optionalText,
  state: optionalText,
  postalCode: optionalText,
  country: optionalText,
  bankAccountNumber: optionalText,
  governmentId: optionalText,
  taxIdentifier: optionalText,
  customFields: z.record(z.string(), z.string().trim().max(2000)).optional(),
});

const toDate = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;
const fromDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

const memberInclude = {
  user: true,
  department: true,
  jobPosition: true,
  designation: true,
  salaryGrade: true,
  profile: true,
  moduleAccess: true,
  reportsTo: {
    include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
  },
} as const;

const serializeMember = (
  membership: {
    id: string;
    roleSlug: string;
    employeeNumber: string | null;
    departmentId: string | null;
    jobPositionId: string | null;
    designationId: string | null;
    salaryGradeId: string | null;
    employmentType: string | null;
    employmentStatus: string;
    joinedOn: Date | null;
    lastWorkingDay?: Date | null;
    offboardNote?: string | null;
    workLocation: string | null;
    profileComplete: boolean;
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      phone: string | null;
      avatarUrl: string | null;
    };
    department: { id: string; name: string } | null;
    jobPosition: { id: string; name: string } | null;
    designation: { id: string; name: string } | null;
    salaryGrade: { id: string; name: string } | null;
    profile: {
      dateOfBirth: Date | null;
      gender: string | null;
      nationality: string | null;
      maritalStatus: string | null;
      personalEmail: string | null;
      bloodGroup: string | null;
      emergencyContactName: string | null;
      emergencyContactPhone: string | null;
      emergencyContactRelation: string | null;
      addressLine1: string | null;
      addressLine2: string | null;
      city: string | null;
      state: string | null;
      postalCode: string | null;
      country: string | null;
      bankAccountNumber: string | null;
      governmentId: string | null;
      taxIdentifier: string | null;
    } | null;
    moduleAccess: Array<{ moduleId: string; allowed: boolean }>;
    reportsToMembershipId?: string | null;
    reportsTo?: {
      id: string;
      user: { id: string; firstName: string; lastName: string; email: string };
    } | null;
  },
  orgModules: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
  departmentTools?: Array<{ moduleId: string; allowed: boolean }> | null,
  sensitivity?: { policies: Awaited<ReturnType<typeof loadFieldPolicies>> },
  customFields?: Record<string, string>,
) => {
  const tools = resolveMemberTools({
    roleSlug: membership.roleSlug,
    orgModules,
    membershipOverrides: membership.moduleAccess,
    departmentTools,
  });

  const profile = membership.profile;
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
      membership.jobPosition?.name ||
      (membership.roleSlug === "org_admin"
        ? roleLabel(membership.roleSlug)
        : roleLabel(membership.roleSlug)),
    employeeNumber: membership.employeeNumber,
    departmentId: membership.departmentId,
    jobPositionId: membership.jobPositionId,
    designationId: membership.designationId,
    salaryGradeId: membership.salaryGradeId,
    reportsToMembershipId: membership.reportsToMembershipId ?? null,
    reportsTo: manager,
    department: membership.department,
    jobPosition: membership.jobPosition,
    designation: membership.designation,
    salaryGrade: membership.salaryGrade,
    employmentType: membership.employmentType,
    employmentStatus: membership.employmentStatus,
    joinedOn: fromDate(membership.joinedOn),
    lastWorkingDay: fromDate(membership.lastWorkingDay),
    offboardNote: membership.offboardNote ?? null,
    workLocation: membership.workLocation,
    profileComplete: membership.profileComplete,
    profile: {
      dateOfBirth: fromDate(profile?.dateOfBirth),
      gender: profile?.gender ?? null,
      nationality: profile?.nationality ?? null,
      maritalStatus: profile?.maritalStatus ?? null,
      personalEmail: profile?.personalEmail ?? null,
      bloodGroup: profile?.bloodGroup ?? null,
      emergencyContactName: profile?.emergencyContactName ?? null,
      emergencyContactPhone: profile?.emergencyContactPhone ?? null,
      emergencyContactRelation: profile?.emergencyContactRelation ?? null,
      addressLine1: profile?.addressLine1 ?? null,
      addressLine2: profile?.addressLine2 ?? null,
      city: profile?.city ?? null,
      state: profile?.state ?? null,
      postalCode: profile?.postalCode ?? null,
      country: profile?.country ?? null,
      bankAccountNumber: profile?.bankAccountNumber ?? null,
      governmentId: profile?.governmentId ?? null,
      taxIdentifier: profile?.taxIdentifier ?? null,
    },
    customFields: customFields ?? {},
    tools,
  };
  if (sensitivity?.policies.length) {
    const maskedFields = applyFieldMasking(result as Record<string, unknown>, sensitivity.policies);
    return { ...result, maskedFields };
  }
  return result;
};

const emptyProfile = {
  dateOfBirth: null as string | null,
  gender: null as string | null,
  nationality: null as string | null,
  maritalStatus: null as string | null,
  personalEmail: null as string | null,
  bloodGroup: null as string | null,
  emergencyContactName: null as string | null,
  emergencyContactPhone: null as string | null,
  emergencyContactRelation: null as string | null,
  addressLine1: null as string | null,
  addressLine2: null as string | null,
  city: null as string | null,
  state: null as string | null,
  postalCode: null as string | null,
  country: null as string | null,
  bankAccountNumber: null as string | null,
  governmentId: null as string | null,
  taxIdentifier: null as string | null,
};

const serializeInvite = async (
  invite: { id: string; email: string; roleSlug: string; draft: unknown; expiresAt: Date },
  organizationId: string,
  orgModules: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
) => {
  const draft = parseDraft(invite.draft);
  const [department, jobPosition, designation, salaryGrade] = await Promise.all([
    draft.departmentId
      ? prisma.department.findFirst({ where: { id: draft.departmentId, organizationId } })
      : null,
    draft.jobPositionId
      ? prisma.jobPosition.findFirst({ where: { id: draft.jobPositionId, organizationId } })
      : null,
    draft.designationId
      ? prisma.designation.findFirst({ where: { id: draft.designationId, organizationId } })
      : null,
    draft.salaryGradeId
      ? prisma.salaryGrade.findFirst({ where: { id: draft.salaryGradeId, organizationId } })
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
    roleName: jobPosition?.name || roleLabel(invite.roleSlug),
    employeeNumber: draft.employeeNumber || null,
    departmentId: draft.departmentId || null,
    jobPositionId: draft.jobPositionId || null,
    designationId: draft.designationId || null,
    salaryGradeId: draft.salaryGradeId || null,
    department: department ? { id: department.id, name: department.name } : null,
    jobPosition: jobPosition ? { id: jobPosition.id, name: jobPosition.name } : null,
    designation: designation ? { id: designation.id, name: designation.name } : null,
    salaryGrade: salaryGrade ? { id: salaryGrade.id, name: salaryGrade.name } : null,
    employmentType: draft.employmentType || null,
    employmentStatus: draft.employmentStatus || "active",
    joinedOn: draft.joinedOn || null,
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

employeesRouter.get(
  "/",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const departmentId =
      typeof req.query.departmentId === "string" ? req.query.departmentId.trim() : "";
    const jobPositionId =
      typeof req.query.jobPositionId === "string" ? req.query.jobPositionId.trim() : "";
    const employmentStatus =
      typeof req.query.employmentStatus === "string" ? req.query.employmentStatus.trim() : "";
    const employmentType =
      typeof req.query.employmentType === "string" ? req.query.employmentType.trim() : "";
    const roster =
      typeof req.query.roster === "string" && req.query.roster.trim() === "deactivated"
        ? "deactivated"
        : "active";
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number.parseInt(String(req.query.perPage ?? "20"), 10) || 20),
    );

    const viewer = await loadDirectoryViewer(req);
    if (!viewer) {
      res
        .status(403)
        .json({ success: false, message: "You do not have access to this organization." });
      return;
    }
    const directoryScope = await resolvePermissionScope(req.organizationId!, viewer, "people.read");
    const scopeFilter = directoryScopeFilter(directoryScope, viewer);
    const canRevealSensitive = (req.permissions || []).includes("people.reveal_sensitive");
    const setupSignals = await loadOrgSetupSignals(req.organizationId!);
    const hideOrgAdminUntilSetup = !setupPriorInviteStepsComplete(setupSignals);
    const orgAdminExclusion: Prisma.MembershipWhereInput = hideOrgAdminUntilSetup
      ? { roleSlug: { not: PROTECTED_ROLE_SLUG } }
      : {};

    const where: Prisma.MembershipWhereInput = scopeFilter
      ? { organizationId: req.organizationId!, ...scopeFilter, ...orgAdminExclusion }
      : { organizationId: req.organizationId!, ...orgAdminExclusion };
    if (departmentId) where.departmentId = departmentId;
    if (jobPositionId) where.jobPositionId = jobPositionId;
    if (employmentStatus) {
      where.employmentStatus = employmentStatus;
    } else if (roster === "deactivated") {
      where.employmentStatus = DEACTIVATED_EMPLOYMENT_STATUS;
    } else {
      where.employmentStatus = { not: DEACTIVATED_EMPLOYMENT_STATUS };
    }
    if (employmentType) where.employmentType = employmentType;
    if (search) {
      const searchFilters: Prisma.MembershipWhereInput[] = [
        { employeeNumber: { contains: search } },
        { user: { email: { contains: search } } },
        { user: { firstName: { contains: search } } },
        { user: { lastName: { contains: search } } },
      ];
      if (canRevealSensitive) {
        searchFilters.push({ user: { phone: { contains: search } } });
      }
      where.OR = searchFilters;
    }

    const countBase: Prisma.MembershipWhereInput = scopeFilter
      ? { organizationId: req.organizationId!, ...scopeFilter, ...orgAdminExclusion }
      : { organizationId: req.organizationId!, ...orgAdminExclusion };

    const [total, members, pending, policies, activeTotal, deactivatedTotal] = await Promise.all([
      prisma.membership.count({ where }),
      prisma.membership.findMany({
        where,
        include: {
          user: true,
          department: true,
          jobPosition: true,
          designation: true,
          reportsTo: { include: { user: true } },
        },
        orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.invite.findMany({
        where: { organizationId: req.organizationId, acceptedAt: null, kind: "EMPLOYEE" },
        orderBy: { createdAt: "desc" },
      }),
      loadFieldPolicies(req.organizationId!),
      prisma.membership.count({
        where: { ...countBase, ...activeEmploymentFilter() },
      }),
      prisma.membership.count({
        where: { ...countBase, employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS },
      }),
    ]);
    const canSeePending =
      directoryScope === "ORGANIZATION" || (req.permissions || []).includes("people.invite");

    res.json({
      success: true,
      data: {
        members: members.map((membership) => {
          const row = {
            id: membership.user.id,
            membershipId: membership.id,
            email: membership.user.email,
            firstName: membership.user.firstName,
            lastName: membership.user.lastName,
            phone: membership.user.phone,
            avatarUrl: membership.user.avatarUrl,
            roleSlug: membership.roleSlug,
            roleName: membership.jobPosition?.name || roleLabel(membership.roleSlug),
            employeeNumber: membership.employeeNumber,
            department: membership.department?.name ?? null,
            departmentId: membership.departmentId,
            jobPosition: membership.jobPosition?.name ?? null,
            jobPositionId: membership.jobPositionId,
            designation: membership.designation?.name ?? null,
            employmentType: membership.employmentType,
            employmentStatus: membership.employmentStatus,
            reportsTo: membership.reportsTo
              ? {
                  userId: membership.reportsTo.user.id,
                  name: [membership.reportsTo.user.firstName, membership.reportsTo.user.lastName]
                    .filter(Boolean)
                    .join(" "),
                }
              : null,
          };
          const maskedFields = applyFieldMasking(row as Record<string, unknown>, policies);
          return { ...row, maskedFields };
        }),
        pendingInvites: canSeePending
          ? await Promise.all(
              pending.map(async (invite) => {
                const draft = parseDraft(invite.draft);
                const department = draft.departmentId
                  ? await prisma.department.findFirst({
                      where: { id: draft.departmentId, organizationId: req.organizationId },
                      select: { name: true },
                    })
                  : null;
                return {
                  id: invite.id,
                  email: invite.email,
                  firstName: draft.firstName || null,
                  lastName: draft.lastName || null,
                  roleSlug: invite.roleSlug,
                  roleName: roleLabel(invite.roleSlug),
                  employeeNumber: draft.employeeNumber || null,
                  department: department?.name ?? null,
                  expiresAt: invite.expiresAt,
                };
              }),
            )
          : [],
        pagination: {
          page,
          perPage,
          total,
          totalPages: Math.max(1, Math.ceil(total / perPage)),
        },
        roster,
        activeTotal,
        deactivatedTotal,
        directoryScope,
        canRevealSensitive,
      },
    });
  },
);

employeesRouter.get(
  "/options",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    await ensureDefaultEmployeeTypes(req.organizationId!);
    const [departments, jobPositions, designations, salaryGrades, employeeTypes, managers] =
      await Promise.all([
        prisma.department.findMany({
          where: { organizationId: req.organizationId, status: "active" },
          select: { id: true, name: true, code: true, description: true },
          orderBy: { name: "asc" },
        }),
        prisma.jobPosition.findMany({
          where: { organizationId: req.organizationId },
          select: {
            id: true,
            name: true,
            departmentId: true,
            department: { select: { id: true, name: true } },
          },
          orderBy: [{ department: { name: "asc" } }, { name: "asc" }],
        }),
        prisma.designation.findMany({
          where: { organizationId: req.organizationId },
          select: {
            id: true,
            name: true,
            departmentId: true,
            jobPositionId: true,
            salaryGradeId: true,
            description: true,
            jobPosition: { select: { id: true, name: true } },
          },
          orderBy: { name: "asc" },
        }),
        prisma.salaryGrade.findMany({
          where: { organizationId: req.organizationId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        }),
        prisma.employeeType.findMany({
          where: { organizationId: req.organizationId },
          orderBy: [{ isDefault: "desc" }, { name: "asc" }],
        }),
        prisma.membership.findMany({
          where: { organizationId: req.organizationId, employmentStatus: "active" },
          include: { user: true },
          orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
        }),
      ]);
    res.json({
      success: true,
      data: {
        jobPositions,
        departments,
        designations,
        salaryGrades,
        employeeTypes,
        managers: managers.map((row) => ({
          membershipId: row.id,
          userId: row.user.id,
          employeeNumber: row.employeeNumber,
          name: [row.user.firstName, row.user.lastName].filter(Boolean).join(" ") || row.user.email,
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
        lastName: z.string().trim().min(1).max(191),
        employeeNumber: z.string().trim().min(1).max(64),
        departmentId: z.string().trim().min(1),
        designationId: z.string().trim().min(1),
        employmentType: z.string().trim().optional().nullable(),
        salaryGradeId: z.string().trim().optional().nullable(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message:
          "Email, first name, last name, employee ID, department, and job title are required.",
      });
      return;
    }

    const setupSignals = await loadOrgSetupSignals(req.organizationId!);
    if (!setupPriorInviteStepsComplete(setupSignals)) {
      res.status(403).json({
        success: false,
        message: "Finish Getting Started on Admin Overview (steps 1–3) before inviting people.",
      });
      return;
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
      res.status(404).json({ success: false, message: "Organization not found." });
      return;
    }

    const department = await prisma.department.findFirst({
      where: { id: departmentId, organizationId: req.organizationId },
    });
    if (!department) {
      res.status(400).json({ success: false, message: "Select a valid department." });
      return;
    }

    const designation = await prisma.designation.findFirst({
      where: { id: designationId, organizationId: req.organizationId },
      select: { id: true, name: true, jobPositionId: true, departmentId: true },
    });
    if (!designation || (designation.departmentId && designation.departmentId !== department.id)) {
      res
        .status(400)
        .json({ success: false, message: "Select a valid job title in that department." });
      return;
    }

    const existingMember = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, user: { email } },
    });
    if (existingMember) {
      res
        .status(409)
        .json({ success: false, message: "That person is already in this organization." });
      return;
    }
    // Ensure the email is not used in another organization
    const otherMember = await prisma.membership.findFirst({
      where: { user: { email } },
      include: { organization: true },
    });
    if (otherMember && otherMember.organizationId !== req.organizationId) {
      const orgName = otherMember.organization?.name ?? "another organization";
      res
        .status(409)
        .json({ success: false, message: `User already exists in organization ${orgName}.` });
      return;
    }

    const numberClash = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, employeeNumber },
    });
    if (numberClash) {
      res.status(409).json({ success: false, message: "That employee ID is already in use." });
      return;
    }

    const openInvite = await prisma.invite.findFirst({
      where: { organizationId: req.organizationId, email, acceptedAt: null, kind: "EMPLOYEE" },
    });
    if (openInvite) {
      res.status(409).json({
        success: false,
        message: "An open invite already exists for that email.",
      });
      return;
    }

    const draft: InviteDraft = {
      firstName: parsed.data.firstName.trim(),
      lastName: parsed.data.lastName.trim(),
      employeeNumber,
      departmentId,
      designationId,
      jobPositionId: designation.jobPositionId || null,
      employmentType: parsed.data.employmentType?.trim() || "User",
      salaryGradeId: parsed.data.salaryGradeId?.trim() || null,
    };

    const token = createInviteToken();
    const created = await prisma.invite.create({
      data: {
        organizationId: organization.id,
        email,
        kind: "EMPLOYEE",
        roleSlug,
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        invitedById: req.user!.id,
        draft: JSON.parse(JSON.stringify(draft)),
      },
    });

    const inviteUrl = `${env.appUrl}/invite/${token}`;
    await sendMail(email, "employeeInvite", {
      orgName: organization.name,
      inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
      inviteUrl,
      inviteCode: token.slice(-8),
    });

    res.status(201).json({
      success: true,
      message: `Invite sent to ${email}. They will complete personal details after joining. Access comes from the ${designation.name} job title.`,
      data: { inviteUrl, id: created.id },
    });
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
      // Check if the user already belongs to this organization
      const taken = await prisma.membership.findFirst({
        where: { organizationId: req.organizationId, user: { email } },
      });
      if (taken) {
        res
          .status(409)
          .json({ success: false, message: "That person is already in this organization." });
        return;
      }
      // Additionally, ensure the email is not used in another organization
      const otherMember = await prisma.membership.findFirst({
        where: { user: { email } },
        include: { organization: true },
      });
      if (otherMember && otherMember.organizationId !== req.organizationId) {
        const orgName = otherMember.organization?.name ?? "another organization";
        res
          .status(409)
          .json({ success: false, message: `User already exists in organization ${orgName}.` });
        return;
      }
    }

    const current = parseDraft(invite.draft);
    const structure = await resolveOrgStructureIds(prisma, req.organizationId!, parsed.data);
    if (!structure.ok) {
      res.status(400).json({ success: false, message: structure.message });
      return;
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
      jobPositionId:
        structure.jobPositionId === undefined ? current.jobPositionId : structure.jobPositionId,
      designationId:
        structure.designationId === undefined ? current.designationId : structure.designationId,
      salaryGradeId:
        structure.salaryGradeId === undefined ? current.salaryGradeId : structure.salaryGradeId,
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
      profile: {
        ...current.profile,
        dateOfBirth:
          parsed.data.dateOfBirth === undefined
            ? current.profile?.dateOfBirth
            : parsed.data.dateOfBirth,
        gender: parsed.data.gender === undefined ? current.profile?.gender : parsed.data.gender,
        nationality:
          parsed.data.nationality === undefined
            ? current.profile?.nationality
            : parsed.data.nationality,
        maritalStatus:
          parsed.data.maritalStatus === undefined
            ? current.profile?.maritalStatus
            : parsed.data.maritalStatus,
        personalEmail:
          parsed.data.personalEmail === undefined
            ? current.profile?.personalEmail
            : parsed.data.personalEmail,
        bloodGroup:
          parsed.data.bloodGroup === undefined
            ? current.profile?.bloodGroup
            : parsed.data.bloodGroup,
        emergencyContactName:
          parsed.data.emergencyContactName === undefined
            ? current.profile?.emergencyContactName
            : parsed.data.emergencyContactName,
        emergencyContactPhone:
          parsed.data.emergencyContactPhone === undefined
            ? current.profile?.emergencyContactPhone
            : parsed.data.emergencyContactPhone,
        emergencyContactRelation:
          parsed.data.emergencyContactRelation === undefined
            ? current.profile?.emergencyContactRelation
            : parsed.data.emergencyContactRelation,
        addressLine1:
          parsed.data.addressLine1 === undefined
            ? current.profile?.addressLine1
            : parsed.data.addressLine1,
        addressLine2:
          parsed.data.addressLine2 === undefined
            ? current.profile?.addressLine2
            : parsed.data.addressLine2,
        city: parsed.data.city === undefined ? current.profile?.city : parsed.data.city,
        state: parsed.data.state === undefined ? current.profile?.state : parsed.data.state,
        postalCode:
          parsed.data.postalCode === undefined
            ? current.profile?.postalCode
            : parsed.data.postalCode,
        country: parsed.data.country === undefined ? current.profile?.country : parsed.data.country,
      },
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

    const check = await loadOffboardCheck(prisma, req.organizationId!, membership.id);
    if (!check) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    const blockers = check.blockers.filter((row) => row.id !== "already_offboarded");
    if (blockers.length) {
      res.status(409).json({
        success: false,
        code: "offboard_blocked",
        message: "Resolve the required items before deactivating this employee.",
        data: { blockers, canOffboard: false },
      });
      return;
    }

    if (membership.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
      res.status(409).json({ success: false, message: "Employee is already deactivated." });
      return;
    }

    const before = {
      employmentStatus: membership.employmentStatus,
      lastWorkingDay: membership.lastWorkingDay,
      offboardNote: membership.offboardNote,
    };
    await prisma.membership.update({
      where: { id: membership.id },
      data: {
        employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
        lastWorkingDay: parsed.data.lastWorkingDay ? toDate(parsed.data.lastWorkingDay) : null,
        offboardNote: parsed.data.note?.trim() || null,
      },
    });

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "EMPLOYEE_OFFBOARDED",
      entityType: "membership",
      entityId: membership.id,
      feature: "employee_records",
      description: "Employee deactivated (offboarded).",
      changedFields: ["employmentStatus", "lastWorkingDay", "offboardNote"],
      metadata: {
        userId: membership.userId,
        lastWorkingDay: parsed.data.lastWorkingDay ?? null,
        note: parsed.data.note ?? null,
      },
      previousValues: {
        employmentStatus: before.employmentStatus,
        lastWorkingDay: before.lastWorkingDay
          ? before.lastWorkingDay.toISOString().slice(0, 10)
          : null,
        offboardNote: before.offboardNote,
      },
      updatedValues: {
        employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
        lastWorkingDay: parsed.data.lastWorkingDay ?? null,
        offboardNote: parsed.data.note?.trim() || null,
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
      message: "Employee deactivated.",
      data: serializeMember(
        {
          ...membership,
          employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
          lastWorkingDay: parsed.data.lastWorkingDay ? toDate(parsed.data.lastWorkingDay) : null,
          offboardNote: parsed.data.note?.trim() || null,
        },
        modules,
        departmentTools,
        { policies },
        customFields,
      ),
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

    const access = await ensureMemberAccessible(req, res, membership, "people.edit");
    if (!access) {
      return;
    }

    const before = {
      employmentStatus: membership.employmentStatus,
      lastWorkingDay: membership.lastWorkingDay,
      offboardNote: membership.offboardNote,
    };
    await prisma.membership.update({
      where: { id: membership.id },
      data: {
        employmentStatus: "active",
        lastWorkingDay: null,
        offboardNote: null,
      },
    });

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "EMPLOYEE_REACTIVATED",
      entityType: "membership",
      entityId: membership.id,
      feature: "employee_records",
      description: "Employee returned to the active roster.",
      changedFields: ["employmentStatus", "lastWorkingDay", "offboardNote"],
      previousValues: {
        employmentStatus: before.employmentStatus,
        lastWorkingDay: before.lastWorkingDay
          ? before.lastWorkingDay.toISOString().slice(0, 10)
          : null,
        offboardNote: before.offboardNote,
      },
      updatedValues: { employmentStatus: "active", lastWorkingDay: null, offboardNote: null },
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
        },
        modules,
        departmentTools,
        { policies },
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

    const policies = await loadFieldPolicies(req.organizationId!);
    const policy = policies.find((row) => row.key === parsed.data.fieldKey);
    if (!policy?.sensitive) {
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "REVEAL_DENIED",
        entityType: "employee_field",
        entityId: `${membership.id}:${parsed.data.fieldKey}`,
        feature: "employee_records",
        description: `Reveal denied for ${parsed.data.fieldKey} (not sensitive).`,
        metadata: {
          membershipId: membership.id,
          fieldKey: parsed.data.fieldKey,
          reason: parsed.data.reason?.trim() ?? null,
        },
      });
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

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "REVEAL",
      entityType: "employee_field",
      entityId: `${membership.id}:${parsed.data.fieldKey}`,
      feature: "employee_records",
      description: `Revealed sensitive field ${parsed.data.fieldKey}.`,
      metadata: {
        membershipId: membership.id,
        fieldKey: parsed.data.fieldKey,
        reason: parsed.data.reason?.trim() ?? null,
      },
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
  "/:id",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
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

    const [modules, departmentTools, policies, customFields] = await Promise.all([
      prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
      loadDepartmentTools(membership.departmentId),
      loadFieldPolicies(req.organizationId!),
      loadCustomFieldValues(membership.id),
    ]);
    const canRevealSensitive = (req.permissions || []).includes("people.reveal_sensitive");
    res.json({
      success: true,
      data: {
        ...serializeMember(membership, modules, departmentTools, { policies }, customFields),
        canRevealSensitive,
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

    let employeeNumber =
      parsed.data.employeeNumber === undefined
        ? membership.employeeNumber
        : parsed.data.employeeNumber;
    if (!employeeNumber) {
      employeeNumber = await nextEmployeeNumber(prisma, req.organizationId!);
    }

    const structure = await resolveOrgStructureIds(prisma, req.organizationId!, parsed.data);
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

    try {
      const before = {
        roleSlug: membership.roleSlug,
        employeeNumber: membership.employeeNumber,
        departmentId: membership.departmentId,
        jobPositionId: membership.jobPositionId,
        designationId: membership.designationId,
        salaryGradeId: membership.salaryGradeId,
        reportsToMembershipId: membership.reportsToMembershipId,
        employmentType: membership.employmentType,
        employmentStatus: membership.employmentStatus,
        workLocation: membership.workLocation,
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
        await tx.membership.update({
          where: { id: membership.id },
          data: {
            roleSlug: nextRole,
            employeeNumber,
            departmentId: structure.departmentId,
            jobPositionId: structure.jobPositionId,
            designationId: structure.designationId,
            salaryGradeId: structure.salaryGradeId,
            reportsToMembershipId: nextReportsToMembershipId,
            employmentType:
              parsed.data.employmentType === undefined ? undefined : parsed.data.employmentType,
            employmentStatus: parsed.data.employmentStatus ?? undefined,
            joinedOn: parsed.data.joinedOn === undefined ? undefined : toDate(parsed.data.joinedOn),
            workLocation:
              parsed.data.workLocation === undefined ? undefined : parsed.data.workLocation,
          },
        });
        await tx.employeeProfile.upsert({
          where: { membershipId: membership.id },
          create: {
            membershipId: membership.id,
            dateOfBirth: toDate(parsed.data.dateOfBirth),
            gender: parsed.data.gender ?? null,
            nationality: parsed.data.nationality ?? null,
            maritalStatus: parsed.data.maritalStatus ?? null,
            personalEmail: parsed.data.personalEmail ?? null,
            bloodGroup: parsed.data.bloodGroup ?? null,
            emergencyContactName: parsed.data.emergencyContactName ?? null,
            emergencyContactPhone: parsed.data.emergencyContactPhone ?? null,
            emergencyContactRelation: parsed.data.emergencyContactRelation ?? null,
            addressLine1: parsed.data.addressLine1 ?? null,
            addressLine2: parsed.data.addressLine2 ?? null,
            city: parsed.data.city ?? null,
            state: parsed.data.state ?? null,
            postalCode: parsed.data.postalCode ?? null,
            country: parsed.data.country ?? null,
            bankAccountNumber: parsed.data.bankAccountNumber ?? null,
            governmentId: parsed.data.governmentId ?? null,
            taxIdentifier: parsed.data.taxIdentifier ?? null,
          },
          update: {
            dateOfBirth:
              parsed.data.dateOfBirth === undefined ? undefined : toDate(parsed.data.dateOfBirth),
            gender: parsed.data.gender === undefined ? undefined : parsed.data.gender,
            nationality:
              parsed.data.nationality === undefined ? undefined : parsed.data.nationality,
            maritalStatus:
              parsed.data.maritalStatus === undefined ? undefined : parsed.data.maritalStatus,
            personalEmail:
              parsed.data.personalEmail === undefined ? undefined : parsed.data.personalEmail,
            bloodGroup: parsed.data.bloodGroup === undefined ? undefined : parsed.data.bloodGroup,
            emergencyContactName:
              parsed.data.emergencyContactName === undefined
                ? undefined
                : parsed.data.emergencyContactName,
            emergencyContactPhone:
              parsed.data.emergencyContactPhone === undefined
                ? undefined
                : parsed.data.emergencyContactPhone,
            emergencyContactRelation:
              parsed.data.emergencyContactRelation === undefined
                ? undefined
                : parsed.data.emergencyContactRelation,
            addressLine1:
              parsed.data.addressLine1 === undefined ? undefined : parsed.data.addressLine1,
            addressLine2:
              parsed.data.addressLine2 === undefined ? undefined : parsed.data.addressLine2,
            city: parsed.data.city === undefined ? undefined : parsed.data.city,
            state: parsed.data.state === undefined ? undefined : parsed.data.state,
            postalCode: parsed.data.postalCode === undefined ? undefined : parsed.data.postalCode,
            country: parsed.data.country === undefined ? undefined : parsed.data.country,
            bankAccountNumber:
              parsed.data.bankAccountNumber === undefined
                ? undefined
                : parsed.data.bankAccountNumber,
            governmentId:
              parsed.data.governmentId === undefined ? undefined : parsed.data.governmentId,
            taxIdentifier:
              parsed.data.taxIdentifier === undefined ? undefined : parsed.data.taxIdentifier,
          },
        });
        if (parsed.data.customFields) {
          const definitions = await tx.employeeCustomFieldDefinition.findMany({
            where: { organizationId: req.organizationId! },
          });
          for (const [fieldKey, value] of Object.entries(parsed.data.customFields)) {
            const definition = definitions.find((row) => row.fieldKey === fieldKey);
            if (!definition) {
              continue;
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
          description: "Employee record updated",
          ...snapshotDiff(before, after),
        });
      });
    } catch (error) {
      const duplicate =
        typeof error === "object" && error && "code" in error && error.code === "P2002";
      res.status(duplicate ? 409 : 400).json({
        success: false,
        message: duplicate
          ? "That employee ID is already in use."
          : "Could not save employee details.",
      });
      return;
    }

    const refreshed = await prisma.membership.findFirstOrThrow({
      where: { id: membership.id },
      include: memberInclude,
    });
    const [modules, departmentTools, policies, customFields] = await Promise.all([
      prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
      loadDepartmentTools(refreshed.departmentId),
      loadFieldPolicies(req.organizationId!),
      loadCustomFieldValues(refreshed.id),
    ]);
    res.json({
      success: true,
      message: "Employee saved.",
      data: serializeMember(refreshed, modules, departmentTools, { policies }, customFields),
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

export default employeesRouter;
