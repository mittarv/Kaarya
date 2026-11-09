import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";

const router = Router();

export interface OrgChartNode {
  membershipId: string;
  userId: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  employeeNumber: string | null;
  departmentId: string | null;
  department: string | null;
  designationId: string | null;
  designation: string | null;
  workLocation: string | null;
  employmentType: string | null;
  reportsToMembershipId: string | null;
  isNew: boolean;
  isDepartmentHead: boolean;
  managerExited: boolean;
  directReportsCount: number;
}

export interface OrgChartDepartment {
  id: string;
  name: string;
  code: string | null;
  headMembershipId: string | null;
  headName: string | null;
  headAvatarUrl: string | null;
  memberCount: number;
}

export interface OrgChartAdminSummary {
  missingManagerCount: number;
  managerExitedCount: number;
  departmentsWithoutHeadCount: number;
}

/**
 * GET /api/org/org-chart
 * Visual hierarchy and department data for the organizational chart.
 * Returns active employed members, organization profile, departments,
 * and admin indicators for authorized managers.
 */
router.get("/", requireAuth, requirePermission("people.read"), async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;

  const [members, org, departments] = await Promise.all([
    prisma.membership.findMany({
      where: {
        organizationId,
        isEmployed: true,
        employmentStatus: { not: "exited" },
      },
      select: {
        id: true,
        employeeNumber: true,
        reportsToMembershipId: true,
        departmentId: true,
        designationId: true,
        employmentType: true,
        profileComplete: true,
        primaryWorkLocation: true,
        workLocation: true,
        user: {
          select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true },
        },
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        headedDepartments: { select: { id: true, name: true } },
      },
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    }),
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, legalName: true, logoUrl: true },
    }),
    prisma.department.findMany({
      where: { organizationId, status: "active" },
      select: {
        id: true,
        name: true,
        code: true,
        headMembershipId: true,
        head: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
          },
        },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const activeMemberIds = new Set(members.map((m) => m.id));
  const reportsCountMap = new Map<string, number>();
  const departmentMemberCountMap = new Map<string, number>();

  for (const m of members) {
    if (m.reportsToMembershipId && activeMemberIds.has(m.reportsToMembershipId)) {
      reportsCountMap.set(
        m.reportsToMembershipId,
        (reportsCountMap.get(m.reportsToMembershipId) ?? 0) + 1,
      );
    }
    if (m.departmentId) {
      departmentMemberCountMap.set(
        m.departmentId,
        (departmentMemberCountMap.get(m.departmentId) ?? 0) + 1,
      );
    }
  }

  let missingManagerCount = 0;
  let managerExitedCount = 0;

  const nodes: OrgChartNode[] = members.map((member) => {
    const fullName =
      [member.user.firstName, member.user.lastName].filter(Boolean).join(" ") || member.user.email;
    const hasReportTo = Boolean(member.reportsToMembershipId);
    const managerExited = Boolean(
      hasReportTo && !activeMemberIds.has(member.reportsToMembershipId!),
    );

    if (!hasReportTo) {
      missingManagerCount += 1;
    }
    if (managerExited) {
      managerExitedCount += 1;
    }

    return {
      membershipId: member.id,
      userId: member.user.id,
      name: fullName,
      firstName: member.user.firstName,
      lastName: member.user.lastName,
      email: member.user.email,
      avatarUrl: member.user.avatarUrl,
      employeeNumber: member.employeeNumber,
      departmentId: member.departmentId,
      department: member.department?.name ?? null,
      designationId: member.designationId,
      designation: member.designation?.name ?? null,
      workLocation: member.primaryWorkLocation || member.workLocation || null,
      employmentType: member.employmentType,
      reportsToMembershipId: member.reportsToMembershipId,
      isNew: !member.profileComplete,
      isDepartmentHead: member.headedDepartments.length > 0,
      managerExited,
      directReportsCount: reportsCountMap.get(member.id) ?? 0,
    };
  });

  const serializedDepartments: OrgChartDepartment[] = departments.map((d) => ({
    id: d.id,
    name: d.name,
    code: d.code,
    headMembershipId: d.headMembershipId,
    headName: d.head?.user
      ? [d.head.user.firstName, d.head.user.lastName].filter(Boolean).join(" ") || d.head.user.email
      : null,
    headAvatarUrl: d.head?.user.avatarUrl ?? null,
    memberCount: departmentMemberCountMap.get(d.id) ?? 0,
  }));

  const canManage = Boolean(req.permissions?.includes("people.edit"));
  const departmentsWithoutHeadCount = departments.filter((d) => !d.headMembershipId).length;

  const adminSummary: OrgChartAdminSummary | null = canManage
    ? {
        missingManagerCount,
        managerExitedCount,
        departmentsWithoutHeadCount,
      }
    : null;

  res.json({
    success: true,
    data: {
      nodes,
      departments: serializedDepartments,
      organization: {
        id: org?.id ?? organizationId,
        name: org?.name ?? "Organization",
        legalName: org?.legalName ?? null,
        logoUrl: org?.logoUrl ?? null,
      },
      currentUser: {
        membershipId: req.membershipId ?? null,
        userId: req.user?.id ?? null,
      },
      adminSummary,
    },
  });
});

export default router;
