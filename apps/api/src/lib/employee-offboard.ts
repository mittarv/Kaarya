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

/**
 * Counts active Entity Administrators (`roleSlug: "org_admin"`) in the given organization,
 * excluding exited memberships (`employmentStatus === "exited"`) and including active
 * operator-only admins (`isEmployed: false`).
 */
export const countActiveOrgAdmins = async (
  db: Pick<Db, "membership">,
  organizationId: string,
  excludeMembershipId?: string,
) =>
  db.membership.count({
    where: {
      organizationId,
      roleSlug: "org_admin",
      employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
      ...(excludeMembershipId ? { id: { not: excludeMembershipId } } : {}),
    },
  });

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
      label: "Sole entity admin",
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

export const MEMBERSHIP_ENDED_CODE = "membership_ended";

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

export const membershipEndedMessage = (organizationName: string, lastWorkingDay: Date | null) => {
  const ended = lastWorkingDay
    ? ` on ${lastWorkingDay.getUTCDate()} ${SHORT_MONTHS[lastWorkingDay.getUTCMonth()]} ${lastWorkingDay.getUTCFullYear()}`
    : "";
  return `Your access to ${organizationName} ended${ended}. Contact your HR team if you need your documents.`;
};

/** Sign-in message for someone whose only remaining memberships are offboarded ones. */
export const endedMembershipMessage = async (userId: string, organizationId?: string) => {
  const row = await prisma.membership.findFirst({
    where: {
      userId,
      employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
      ...(organizationId ? { organizationId } : {}),
    },
    select: { lastWorkingDay: true, organization: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
  });
  return row ? membershipEndedMessage(row.organization.name, row.lastWorkingDay) : null;
};

const openExitCaseStatus: Prisma.StringFilter = { not: "closed" };

export const openExitCaseFilter = (): Prisma.MembershipWhereInput => ({
  exitCasesAsEmployee: { some: { status: openExitCaseStatus } },
});

export const noOpenExitCaseFilter = (): Prisma.MembershipWhereInput => ({
  exitCasesAsEmployee: { none: { status: openExitCaseStatus } },
});
