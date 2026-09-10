import { describe, expect, it } from "vitest";
import { directoryOrderBy, isDirectorySortField } from "./people-directory-query.js";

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
});
