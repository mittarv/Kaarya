import { describe, expect, it } from "vitest";
import {
  applyCompanyDirectoryFilter,
  directoryOrderBy,
  isDirectorySortField,
} from "./people-directory-query.js";
import type { Prisma } from "./prisma.js";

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

  it("applies company filter through department.companyId", () => {
    const where: Prisma.MembershipWhereInput = { organizationId: "org-1" };
    applyCompanyDirectoryFilter(where, "company-a");
    expect(where.department).toEqual({ is: { companyId: "company-a" } });
  });

  it("returns empty set when company filter conflicts with ENTITY scope", () => {
    const where: Prisma.MembershipWhereInput = {
      organizationId: "org-1",
      department: { companyId: "company-a" },
    };
    applyCompanyDirectoryFilter(where, "company-b");
    expect(where.id).toEqual({ in: [] });
  });
});
