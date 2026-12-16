import { describe, expect, it, vi } from "vitest";

vi.mock("./prisma.js", () => ({ prisma: {} }));

import { resolveOrgStructureIds } from "./org-structure.js";

const departments = {
  live: { id: "live", organizationId: "org", status: "active" },
  off: { id: "off", organizationId: "org", status: "inactive" },
};
const titles = {
  liveTitle: { id: "liveTitle", departmentId: "live", isActive: true },
  offDeptTitle: { id: "offDeptTitle", departmentId: "off", isActive: true },
  offTitle: { id: "offTitle", departmentId: "live", isActive: false },
};

const db = {
  department: {
    findFirst: async ({ where }: { where: { id: string } }) =>
      departments[where.id as keyof typeof departments] ?? null,
  },
  designation: {
    findFirst: async ({ where }: { where: { id: string } }) =>
      titles[where.id as keyof typeof titles] ?? null,
  },
  salaryGrade: { findFirst: async () => null },
} as unknown as Parameters<typeof resolveOrgStructureIds>[0];

describe("resolveOrgStructureIds", () => {
  it("accepts an active title in an active department", async () => {
    const result = await resolveOrgStructureIds(db, "org", {
      departmentId: "live",
      designationId: "liveTitle",
    });
    expect(result).toMatchObject({ ok: true, departmentId: "live", designationId: "liveTitle" });
  });

  it("rejects a newly picked inactive department, directly or through its title", async () => {
    expect(await resolveOrgStructureIds(db, "org", { departmentId: "off" })).toMatchObject({
      ok: false,
      message: "That department is inactive, so it cannot be assigned.",
    });
    expect(
      await resolveOrgStructureIds(db, "org", { designationId: "offDeptTitle" }),
    ).toMatchObject({ ok: false });
  });

  it("rejects a newly picked inactive title", async () => {
    expect(await resolveOrgStructureIds(db, "org", { designationId: "offTitle" })).toMatchObject({
      ok: false,
      message: "That job title is inactive, so it cannot be assigned.",
    });
  });

  it("lets a record keep values it already holds so unrelated saves are not blocked", async () => {
    const result = await resolveOrgStructureIds(
      db,
      "org",
      { departmentId: "off", designationId: "offDeptTitle" },
      { departmentId: "off", designationId: "offDeptTitle" },
    );
    expect(result).toMatchObject({ ok: true, departmentId: "off" });
  });
});
