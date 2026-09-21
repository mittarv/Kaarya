import { wouldLeaveNoAccessManager } from "./access-managers.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

export const DEACTIVATED_EMPLOYMENT_STATUS = "exited";

export type OffboardBlocker = {
  id: string;
  label: string;
  detail: string;
  count?: number;
};

export type OffboardCheck = {
  canOffboard: boolean;
  blockers: OffboardBlocker[];
  directReports: Array<{ id: string; name: string; employeeNumber: string | null }>;
  headedDepartments: Array<{ id: string; name: string }>;
};

type Db = Prisma.TransactionClient | typeof prisma;

const personName = (user: { firstName: string; lastName: string; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

export const loadOffboardCheck = async (
  db: Db,
  organizationId: string,
  membershipId: string,
): Promise<OffboardCheck | null> => {
  const membership = await db.membership.findFirst({
    where: { id: membershipId, organizationId },
    include: { user: { select: { firstName: true, lastName: true, email: true } } },
  });
  if (!membership) {
    return null;
  }

  const [directReports, headedDepartments, soleAdminCount, loseAccessManager] = await Promise.all([
    db.membership.findMany({
      where: {
        organizationId,
        reportsToMembershipId: membershipId,
        employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
      },
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    }),
    db.department.findMany({
      where: { organizationId, headMembershipId: membershipId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    membership.roleSlug === "org_admin"
      ? db.membership.count({
          where: {
            organizationId,
            roleSlug: "org_admin",
            employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
            id: { not: membershipId },
          },
        })
      : Promise.resolve(1),
    wouldLeaveNoAccessManager(db, organizationId, {
      treatMembershipAs: { id: membershipId, roleSlug: "member" },
    }),
  ]);

  const blockers: OffboardBlocker[] = [];

  if (directReports.length) {
    blockers.push({
      id: "direct_reports",
      label: "Direct reports",
      detail: `Reassign ${directReports.length} employee${directReports.length === 1 ? "" : "s"} to another manager first.`,
      count: directReports.length,
    });
  }

  if (headedDepartments.length) {
    blockers.push({
      id: "department_head",
      label: "Department head",
      detail: `Remove this person as head from ${headedDepartments.map((row) => row.name).join(", ")}.`,
      count: headedDepartments.length,
    });
  }

  if (membership.roleSlug === "org_admin" && soleAdminCount === 0) {
    blockers.push({
      id: "sole_admin",
      label: "Sole organization admin",
      detail: "Assign another admin before offboarding this account.",
    });
  }

  if (loseAccessManager) {
    blockers.push({
      id: "access_manager",
      label: "Access administrator",
      detail: "At least one other person must be able to manage roles and access.",
    });
  }

  if (membership.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
    blockers.push({
      id: "already_offboarded",
      label: "Already deactivated",
      detail: "This employee is already off the active roster.",
    });
  }

  return {
    canOffboard: blockers.length === 0,
    blockers,
    directReports: directReports.map((row) => ({
      id: row.userId,
      name: personName(row.user),
      employeeNumber: row.employeeNumber,
    })),
    headedDepartments,
  };
};

export const activeEmploymentFilter = (): Prisma.MembershipWhereInput => ({
  employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
});

const openExitCaseStatus: Prisma.StringFilter = { not: "closed" };

export const openExitCaseFilter = (): Prisma.MembershipWhereInput => ({
  exitCasesAsEmployee: { some: { status: openExitCaseStatus } },
});

export const noOpenExitCaseFilter = (): Prisma.MembershipWhereInput => ({
  exitCasesAsEmployee: { none: { status: openExitCaseStatus } },
});
