import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("../../lib/prisma.js", () => ({
  prisma: { membership: { findMany } },
}));

import { loadClaimActors } from "./reimbursement-claim-helpers.js";

beforeEach(() => {
  findMany.mockReset();
});

describe("loadClaimActors", () => {
  it("stays inside the organization and skips people with no name", async () => {
    findMany.mockResolvedValue([
      {
        userId: "u1",
        user: { firstName: "Ada", lastName: "Lovelace" },
        designation: { name: "Finance lead" },
        department: { name: "Finance" },
      },
      {
        userId: "u2",
        user: { firstName: "", lastName: "" },
        designation: null,
        department: { name: "HR" },
      },
    ]);

    const actors = await loadClaimActors("org-1", ["u1", null, "u1", "u2"]);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", userId: { in: ["u1", "u2"] } },
      }),
    );
    expect(actors.get("u1")).toEqual({ name: "Ada Lovelace", role: "Finance lead" });
    expect(actors.has("u2")).toBe(false);
  });

  it("uses the department when there is no job title, and no role slug", async () => {
    findMany.mockResolvedValue([
      {
        userId: "u1",
        user: { firstName: "Grace", lastName: "Hopper" },
        designation: { name: "  " },
        department: { name: "Payroll" },
      },
    ]);

    const actors = await loadClaimActors("org-1", ["u1"]);
    expect(actors.get("u1")?.role).toBe("Payroll");
  });
});
