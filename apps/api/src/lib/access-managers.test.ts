import { describe, expect, it } from "vitest";
import { countHoldersWithManage } from "./access-managers.js";

describe("access manager lockout", () => {
  const holders = [
    { id: "m1", roleSlug: "org_admin" },
    { id: "i1", roleSlug: "hr" },
  ];

  it("counts members and pending invites that can manage access", () => {
    expect(countHoldersWithManage(holders, new Set(["org_admin", "hr"]))).toBe(2);
  });

  it("rejects demoting the last remaining access manager", () => {
    expect(
      countHoldersWithManage([{ id: "m1", roleSlug: "org_admin" }], new Set(["org_admin"]), {
        id: "m1",
        roleSlug: "employee",
      }),
    ).toBe(0);
  });

  it("allows demoting Super Admin when another manager remains", () => {
    expect(
      countHoldersWithManage(holders, new Set(["org_admin", "hr"]), {
        id: "m1",
        roleSlug: "employee",
      }),
    ).toBe(1);
  });
});
