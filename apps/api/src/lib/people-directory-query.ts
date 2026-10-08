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

/**
 * People search. Each word must match the employee number, email, first name,
 * last name, department, job title, or reporting manager. A full name such as
 * "Ada Lovelace" therefore matches first + last instead of one field only.
 */
export const membershipSearchFilter = (
  search: string,
  options?: { includePhone?: boolean },
): Prisma.MembershipWhereInput | null => {
  const tokens = search.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!tokens.length) return null;
  const tokenFilter = (token: string): Prisma.MembershipWhereInput => {
    const fields: Prisma.MembershipWhereInput[] = [
      { employeeNumber: { contains: token } },
      { user: { email: { contains: token } } },
      { user: { firstName: { contains: token } } },
      { user: { lastName: { contains: token } } },
      { department: { name: { contains: token } } },
      { designation: { name: { contains: token } } },
      { reportsTo: { user: { firstName: { contains: token } } } },
      { reportsTo: { user: { lastName: { contains: token } } } },
    ];
    if (options?.includePhone) {
      fields.push({ user: { phone: { contains: token } } });
    }
    return { OR: fields };
  };
  if (tokens.length === 1) return tokenFilter(tokens[0]!);
  return { AND: tokens.map((token) => tokenFilter(token)) };
};

/**
 * Prisma shape for pending-invite tests. The directory uses the SQL in
 * `pending-invite-page.ts`, which also matches department and job title.
 */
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
  const tokens = (input.search ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const token of tokens) {
    and.push({
      OR: [
        { email: { contains: token } },
        { draft: { path: "$.firstName", string_contains: token } },
        { draft: { path: "$.lastName", string_contains: token } },
        { draft: { path: "$.employeeNumber", string_contains: token } },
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
