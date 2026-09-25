import {
  activeEmploymentFilter,
  DEACTIVATED_EMPLOYMENT_STATUS,
  noOpenExitCaseFilter,
  openExitCaseFilter,
} from "./employee-offboard.js";
import { employedMembershipFilter } from "./membership-employment.js";
import type { Prisma } from "./prisma.js";

/** Only employed memberships appear on the people roster and in employee counts. */
export const orgAdminExclusion = employedMembershipFilter;

/** Allowed `sortBy` query values for `GET /api/org/employees`. */
export const DIRECTORY_SORT_FIELDS = [
  "name",
  "employeeNumber",
  "email",
  "phone",
  "department",
  "designation",
  "manager",
  "employmentStatus",
  "joinedOn",
] as const;
export type DirectorySortField = (typeof DIRECTORY_SORT_FIELDS)[number];

export const isDirectorySortField = (value: string): value is DirectorySortField =>
  (DIRECTORY_SORT_FIELDS as readonly string[]).includes(value);

export const DIRECTORY_ROSTERS = ["onboarded", "onboarding", "offboarding", "offboarded"] as const;
export type DirectoryRoster = (typeof DIRECTORY_ROSTERS)[number];

/** Map query aliases (`active` / `deactivated`) onto the employee-management tabs. */
export const parseDirectoryRoster = (value: string | undefined): DirectoryRoster => {
  if (value === "deactivated" || value === "offboarded") return "offboarded";
  if (value === "onboarding") return "onboarding";
  if (value === "offboarding") return "offboarding";
  return "onboarded";
};

/** Status filters that can be combined with an active-employment roster. */
const ACTIVE_ROSTER_STATUSES = new Set(["active", "on_leave"]);

/**
 * Roster constraint for membership queries.
 * A status query param is combined with the roster; it never replaces it.
 * Statuses that cannot exist on that roster are ignored.
 */
export const rosterMembershipFilter = (
  roster: DirectoryRoster,
  employmentStatus?: string,
): Prisma.MembershipWhereInput => {
  if (roster === "onboarding") return {};
  if (roster === "offboarded") {
    return { employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS };
  }
  const compatibleStatus =
    employmentStatus && ACTIVE_ROSTER_STATUSES.has(employmentStatus) ? employmentStatus : undefined;
  const employment = compatibleStatus
    ? { employmentStatus: compatibleStatus }
    : activeEmploymentFilter();
  if (roster === "offboarding") {
    return { ...employment, ...openExitCaseFilter() };
  }
  return { ...employment, ...noOpenExitCaseFilter() };
};

/** Pending-invite filters applied in the query, not after the rows are loaded. */
export const pendingInviteWhere = (input: {
  organizationId: string;
  search?: string;
  departmentId?: string;
  designationId?: string;
}): Prisma.InviteWhereInput => {
  const and: Prisma.InviteWhereInput[] = [
    { organizationId: input.organizationId, acceptedAt: null, kind: "EMPLOYEE" },
  ];
  if (input.departmentId) {
    and.push({ draft: { path: "$.departmentId", equals: input.departmentId } });
  }
  if (input.designationId) {
    and.push({ draft: { path: "$.designationId", equals: input.designationId } });
  }
  const search = input.search?.trim();
  if (search) {
    and.push({
      OR: [
        { email: { contains: search } },
        { draft: { path: "$.firstName", string_contains: search } },
        { draft: { path: "$.lastName", string_contains: search } },
        { draft: { path: "$.employeeNumber", string_contains: search } },
      ],
    });
  }
  return { AND: and };
};

/** Page bounds shared by membership and onboarding-invite queries. */
export const directoryPageBounds = (page: number, perPage: number) => {
  const safePage = Math.max(1, Math.trunc(page) || 1);
  const safePerPage = Math.min(100, Math.max(1, Math.trunc(perPage) || 20));
  return {
    page: safePage,
    perPage: safePerPage,
    skip: (safePage - 1) * safePerPage,
    take: safePerPage,
  };
};

/**
 * Prisma `orderBy` for the people directory.
 * Always adds a stable name tie-breaker so pagination stays deterministic.
 */
export const directoryOrderBy = (
  sortBy: DirectorySortField,
  sortOrder: "asc" | "desc",
): Prisma.MembershipOrderByWithRelationInput[] => {
  if (sortBy === "employeeNumber") {
    return [{ employeeNumber: sortOrder }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "email") {
    return [{ user: { email: sortOrder } }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "phone") {
    return [{ user: { phone: sortOrder } }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "department") {
    return [{ department: { name: sortOrder } }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "designation") {
    return [{ designation: { name: sortOrder } }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "manager") {
    return [
      { reportsTo: { user: { firstName: sortOrder } } },
      { reportsTo: { user: { lastName: sortOrder } } },
      { user: { firstName: "asc" } },
    ];
  }
  if (sortBy === "employmentStatus") {
    return [{ employmentStatus: sortOrder }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "joinedOn") {
    return [{ joinedOn: sortOrder }, { user: { firstName: "asc" } }];
  }
  return [{ user: { firstName: sortOrder } }, { user: { lastName: sortOrder } }];
};
