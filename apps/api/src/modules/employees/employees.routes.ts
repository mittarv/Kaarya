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
import {
  assignableRoleSlugs,
  DEFAULT_ACCESS_ROLE_SLUG,
  seedOrgRoles,
  sortAccessRoles,
} from "../../lib/permissions.js";
import {
  loadOrgSetupSignals,
  setupPriorInviteStepsComplete,
} from "../../lib/org-setup-progress.js";
import { ACCESS_MESSAGES } from "../organization/access.validation.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { sendMail } from "../notifications/mailer.js";
import { nextEmployeeNumber, parseDraft, roleLabel, type InviteDraft } from "./provision.js";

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
  .regex(/^\d{4}-\d{2}-\d{2}$/)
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
    } | null;
    moduleAccess: Array<{ moduleId: string; allowed: boolean }>;
  },
  orgModules: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
  departmentTools?: Array<{ moduleId: string; allowed: boolean }> | null,
) => {
  const tools = resolveMemberTools({
    roleSlug: membership.roleSlug,
    orgModules,
    membershipOverrides: membership.moduleAccess,
    departmentTools,
  });

  const profile = membership.profile;
  return {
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
    department: membership.department,
    jobPosition: membership.jobPosition,
    designation: membership.designation,
    salaryGrade: membership.salaryGrade,
    employmentType: membership.employmentType,
    employmentStatus: membership.employmentStatus,
    joinedOn: fromDate(membership.joinedOn),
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
    },
    tools,
  };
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

employeesRouter.get(
  "/",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const [members, pending] = await Promise.all([
      prisma.membership.findMany({
        where: { organizationId: req.organizationId },
        include: { user: true, department: true, designation: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.invite.findMany({
        where: { organizationId: req.organizationId, acceptedAt: null, kind: "EMPLOYEE" },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    res.json({
      success: true,
      data: {
        members: members.map((membership) => ({
          id: membership.user.id,
          email: membership.user.email,
          firstName: membership.user.firstName,
          lastName: membership.user.lastName,
          phone: membership.user.phone,
          avatarUrl: membership.user.avatarUrl,
          roleSlug: membership.roleSlug,
          roleName: roleLabel(membership.roleSlug),
          employeeNumber: membership.employeeNumber,
          department: membership.department?.name ?? null,
          designation: membership.designation?.name ?? null,
          employmentStatus: membership.employmentStatus,
        })),
        pendingInvites: await Promise.all(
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
        ),
      },
    });
  },
);

employeesRouter.get(
  "/options",
  requireAuth,
  requirePermission("people.read"),
  async (req: AuthedRequest, res) => {
    const [departments, jobPositions, designations, salaryGrades] = await Promise.all([
      prisma.department.findMany({
        where: { organizationId: req.organizationId },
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
        },
        orderBy: { name: "asc" },
      }),
      prisma.salaryGrade.findMany({
        where: { organizationId: req.organizationId },
        orderBy: { name: "asc" },
      }),
    ]);
    res.json({
      success: true,
      data: {
        jobPositions,
        departments,
        designations,
        salaryGrades,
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
        jobPositionId: z.string().trim().min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message:
          "Email, first name, last name, employee ID, department, and job position are required.",
      });
      return;
    }

    const setupSignals = await loadOrgSetupSignals(req.organizationId!);
    if (!setupPriorInviteStepsComplete(setupSignals)) {
      res.status(403).json({
        success: false,
        message: "Finish Getting Started in My Space (steps 1–3) before inviting people.",
      });
      return;
    }

    const allowed = assignableRoleSlugs(req.permissions || []);
    void allowed;
    const roleSlug = DEFAULT_ACCESS_ROLE_SLUG;
    const email = parsed.data.email.toLowerCase().trim();
    const employeeNumber = parsed.data.employeeNumber.trim();
    const departmentId = parsed.data.departmentId.trim();
    const jobPositionId = parsed.data.jobPositionId.trim();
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

    const jobPosition = await prisma.jobPosition.findFirst({
      where: { id: jobPositionId, organizationId: req.organizationId, departmentId: department.id },
    });
    if (!jobPosition) {
      res
        .status(400)
        .json({ success: false, message: "Select a valid job position in that department." });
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
      jobPositionId,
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
    });

    res.status(201).json({
      success: true,
      message: `Invite sent to ${email}. They will complete personal details after joining. Access comes from the ${jobPosition.name} job position.`,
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
      .safeParse(req.body);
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
      const taken = await prisma.membership.findFirst({
        where: { organizationId: req.organizationId, user: { email } },
      });
      if (taken) {
        res
          .status(409)
          .json({ success: false, message: "That person is already in this organization." });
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
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    const departmentTools = await loadDepartmentTools(membership.departmentId);
    res.json({ success: true, data: serializeMember(membership, modules, departmentTools) });
  },
);

employeesRouter.patch(
  "/:id",
  requireAuth,
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const parsed = updateSchema.safeParse(req.body);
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

    if (nextRole !== "org_admin" && !structure.jobPositionId) {
      res.status(400).json({
        success: false,
        message: "Select a job position so access can be applied.",
      });
      return;
    }

    try {
      const before = {
        roleSlug: membership.roleSlug,
        employeeNumber: membership.employeeNumber,
        departmentId: membership.departmentId,
        jobPositionId: membership.jobPositionId,
        designationId: membership.designationId,
        salaryGradeId: membership.salaryGradeId,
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
          },
        });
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
    const modules = await prisma.organizationModule.findMany({
      where: { organizationId: req.organizationId },
    });
    const departmentTools = await loadDepartmentTools(refreshed.departmentId);
    res.json({
      success: true,
      message: "Employee saved.",
      data: serializeMember(refreshed, modules, departmentTools),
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
