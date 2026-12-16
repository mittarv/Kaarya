import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({
  prisma: {
    membership: { count: vi.fn() },
    instanceDepartment: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    instanceJobTitle: { findUnique: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma }));

import platformDepartments from "./platform-departments.routes.js";
import platformStructure from "./platform-structure.routes.js";

type Layer = {
  route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Function }> };
};

/** Runs only the route's final handler: auth middleware is covered elsewhere. */
async function patch(router: unknown, path: string, id: string, body: unknown) {
  const route = ((router as { stack: Layer[] }).stack ?? []).find(
    (layer) => layer.route?.path === path && layer.route.methods.patch,
  )?.route;
  if (!route) throw new Error(`Missing route ${path}`);
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
    },
  };
  const handler = route.stack[route.stack.length - 1]!.handle;
  handler(
    { params: { id, departmentId: id }, body, user: { id: "su" } } as unknown as Request,
    res as unknown as Response,
    vi.fn(),
  );
  await vi.waitFor(() => expect(res.body).not.toBeNull());
  return res;
}

describe("superadmin deactivation guards", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.instanceDepartment.findUnique.mockResolvedValue({
      id: "dep",
      name: "Engineering",
      nameKey: "engineering",
      status: "active",
    });
    prisma.instanceJobTitle.findUnique.mockResolvedValue({
      id: "jt",
      name: "Engineer",
      description: null,
      status: "active",
      instanceDepartmentId: "dep",
    });
  });

  it("blocks deactivating a department that still has employees", async () => {
    prisma.membership.count.mockResolvedValue(2);
    const res = await patch(platformDepartments, "/:departmentId", "dep", { status: "inactive" });
    expect(res.statusCode).toBe(409);
    expect(prisma.instanceDepartment.update).not.toHaveBeenCalled();
  });

  it("blocks deactivating a job title that employees still hold", async () => {
    prisma.membership.count.mockResolvedValue(1);
    const res = await patch(platformStructure, "/job-titles/:id", "jt", { status: "inactive" });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ message: expect.stringContaining("1 employee holds") });
    expect(prisma.instanceJobTitle.update).not.toHaveBeenCalled();
  });
});
