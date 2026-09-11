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
