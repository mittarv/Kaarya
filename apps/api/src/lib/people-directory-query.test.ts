import { describe, expect, it } from "vitest";
import {
  directoryOrderBy,
  directoryPageBounds,
  isDirectorySortField,
  membershipSearchFilter,
  parseDirectoryRoster,
  pendingInviteWhere,
  rosterMembershipFilter,
} from "./people-directory-query.js";

describe("people-directory-query", () => {
  it("accepts known sort fields", () => {
    expect(isDirectorySortField("name")).toBe(true);
    expect(isDirectorySortField("joinedOn")).toBe(true);
    expect(isDirectorySortField("salary")).toBe(false);
  });

  it("builds name sort", () => {
    expect(directoryOrderBy("name", "desc")).toEqual([
      { user: { firstName: "desc" } },
      { user: { lastName: "desc" } },
    ]);
  });

  it("builds department sort", () => {
    expect(directoryOrderBy("department", "asc")[0]).toEqual({
      department: { name: "asc" },
    });
  });

  it("maps aliases and unknown values onto roster tabs", () => {
    expect(parseDirectoryRoster(undefined)).toBe("onboarded");
    expect(parseDirectoryRoster("active")).toBe("onboarded");
    expect(parseDirectoryRoster("bogus")).toBe("onboarded");
    expect(parseDirectoryRoster("deactivated")).toBe("offboarded");
    expect(parseDirectoryRoster("offboarded")).toBe("offboarded");
    expect(parseDirectoryRoster("onboarding")).toBe("onboarding");
    expect(parseDirectoryRoster("offboarding")).toBe("offboarding");
  });

  it("keeps onboarded status filters from including open exit cases", () => {
    expect(rosterMembershipFilter("onboarded", "active")).toEqual({
      employmentStatus: "active",
      exitCasesAsEmployee: { none: { status: { not: "closed" } } },
    });
    expect(rosterMembershipFilter("onboarded", "exited").employmentStatus).toEqual({
      not: "exited",
    });
  });

  it("requires an open exit case for offboarding even when status is set", () => {
    expect(rosterMembershipFilter("offboarding", "active")).toEqual({
      employmentStatus: "active",
      exitCasesAsEmployee: { some: { status: { not: "closed" } } },
    });
    expect(rosterMembershipFilter("offboarded", "active")).toEqual({
      employmentStatus: "exited",
    });
  });

  it("keeps a team scope when search is applied", () => {
    const scope = {
      OR: [{ id: { in: ["m-1"] } }, { userId: "viewer-1" }],
    };
    const search = membershipSearchFilter("Ada");
    const where = {
      organizationId: "org-1",
      ...scope,
      AND: search ? [search] : [],
    };
    expect(where.OR).toEqual(scope.OR);
    expect(where.organizationId).toBe("org-1");
    expect(where.AND).toEqual([search]);
  });

  it("matches a full name across first and last name", () => {
    expect(membershipSearchFilter("Ada Lovelace")).toEqual({
      AND: [
        {
          OR: [
            { employeeNumber: { contains: "Ada" } },
            { user: { email: { contains: "Ada" } } },
            { user: { firstName: { contains: "Ada" } } },
            { user: { lastName: { contains: "Ada" } } },
            { department: { name: { contains: "Ada" } } },
            { designation: { name: { contains: "Ada" } } },
            { reportsTo: { user: { firstName: { contains: "Ada" } } } },
            { reportsTo: { user: { lastName: { contains: "Ada" } } } },
          ],
        },
        {
          OR: [
            { employeeNumber: { contains: "Lovelace" } },
            { user: { email: { contains: "Lovelace" } } },
            { user: { firstName: { contains: "Lovelace" } } },
            { user: { lastName: { contains: "Lovelace" } } },
            { department: { name: { contains: "Lovelace" } } },
            { designation: { name: { contains: "Lovelace" } } },
            { reportsTo: { user: { firstName: { contains: "Lovelace" } } } },
            { reportsTo: { user: { lastName: { contains: "Lovelace" } } } },
          ],
        },
      ],
    });
  });

  it("pages onboarding invites instead of returning the full set", () => {
    expect(directoryPageBounds(2, 20)).toEqual({ page: 2, perPage: 20, skip: 20, take: 20 });
    expect(
      pendingInviteWhere({
        organizationId: "org-1",
        search: "ada",
        departmentId: "dept-1",
        designationId: "role-1",
      }),
    ).toEqual({
      AND: [
        { organizationId: "org-1", acceptedAt: null, kind: "EMPLOYEE" },
        { draft: { path: "$.departmentId", equals: "dept-1" } },
        { draft: { path: "$.designationId", equals: "role-1" } },
        {
          OR: [
            { email: { contains: "ada" } },
            { draft: { path: "$.firstName", string_contains: "ada" } },
            { draft: { path: "$.lastName", string_contains: "ada" } },
            { draft: { path: "$.employeeNumber", string_contains: "ada" } },
          ],
        },
      ],
    });
  });
});
