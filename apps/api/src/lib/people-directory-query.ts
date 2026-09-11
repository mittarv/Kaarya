import type { Prisma } from "./prisma.js";

/** Allowed `sortBy` query values for `GET /api/org/employees`. */
export const DIRECTORY_SORT_FIELDS = ["name", "employeeNumber", "department", "joinedOn"] as const;
export type DirectorySortField = (typeof DIRECTORY_SORT_FIELDS)[number];

export const isDirectorySortField = (value: string): value is DirectorySortField =>
  (DIRECTORY_SORT_FIELDS as readonly string[]).includes(value);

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
  if (sortBy === "department") {
    return [{ department: { name: sortOrder } }, { user: { firstName: "asc" } }];
  }
  if (sortBy === "joinedOn") {
    return [{ joinedOn: sortOrder }, { user: { firstName: "asc" } }];
  }
  return [{ user: { firstName: sortOrder } }, { user: { lastName: sortOrder } }];
};

/**
 * Apply `?companyId=` to a directory membership filter.
 *
 * Company is scoped through `Department.companyId` (Membership has no company column).
 * If `where` already carries an ENTITY company scope that disagrees with the requested
 * company, the result set is forced empty instead of widening access.
 */
export const applyCompanyDirectoryFilter = (
  where: Prisma.MembershipWhereInput,
  companyId: string,
): void => {
  if (!companyId) {
    return;
  }
  const existingDept = where.department;
  const scopedCompanyId =
    existingDept &&
    typeof existingDept === "object" &&
    "companyId" in existingDept &&
    typeof (existingDept as { companyId?: unknown }).companyId === "string"
      ? (existingDept as { companyId: string }).companyId
      : null;
  if (scopedCompanyId && scopedCompanyId !== companyId) {
    where.id = { in: [] };
    return;
  }
  where.department = { is: { companyId } };
};
