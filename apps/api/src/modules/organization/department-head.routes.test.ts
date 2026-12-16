import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, permissionsForRole, writeAuditLog } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    membership: { findUnique: vi.fn(), findFirst: vi.fn() },
    instanceStaff: { findUnique: vi.fn() },
    organization: { findUnique: vi.fn() },
    department: { findFirst: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  permissionsForRole: vi.fn(),
  writeAuditLog: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma }));
vi.mock("../employees/provision.js", () => ({ permissionsForRole }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: vi.fn(() => "Test admin"),
  snapshotDiff: vi.fn(),
  writeAuditLog,
}));

import departmentRouter from "./department.routes.js";
import { signAuthToken } from "../../lib/jwt.js";

type Handler = (req: Request, res: Response, next: () => void) => unknown;
type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: Handler }>;
  };
};

const organization = { id: "org-a", name: "Example", status: "ACTIVE" };
const department = {
  id: "dept-1",
  organizationId: organization.id,
  instanceDepartmentId: "global-dept-1",
  name: "Engineering",
  status: "active",
  headMembershipId: "old-head",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

async function request(
  method: "patch" | "put" | "delete" | "post",
  path: string,
  body: unknown,
  enteredOrganizationId?: string,
) {
  const route = (departmentRouter.stack as Layer[]).find(
    ({ route }) => route?.path === path && route.methods[method],
  )?.route;
  if (!route) throw new Error(`Missing department route: ${method} ${path}`);

  const token = signAuthToken({
    sub: "actor",
    email: "actor@example.test",
    tokenVersion: 1,
    isPlatformSuperadmin: Boolean(enteredOrganizationId),
    platformEntityAccess: enteredOrganizationId
      ? { organizationId: enteredOrganizationId }
      : undefined,
  });
  const req = {
    headers: { authorization: `Bearer ${token}` },
    header: (name: string) => (name === "x-organization-id" ? organization.id : undefined),
    params: { departmentId: department.id },
    body,
  };
  const res = {
    statusCode: 200,
    headersSent: false,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      this.headersSent = true;
    },
  };

  for (const { handle } of route.stack) {
    const next = vi.fn();
    await handle(req as unknown as Request, res as unknown as Response, next);
    if (!next.mock.calls.length) break;
  }
  return res;
}

describe("department head assignment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.user.findUnique.mockResolvedValue({
      id: "actor",
      tokenVersion: 1,
      isPlatformSuperadmin: false,
    });
    prisma.membership.findUnique.mockResolvedValue({
      id: "admin-member",
      roleSlug: "org_admin",
      organization,
    });
    permissionsForRole.mockResolvedValue(["structure.manage"]);
    prisma.department.findFirst.mockResolvedValue(department);
    prisma.membership.findFirst.mockResolvedValue({ id: "new-head" });
    prisma.department.update.mockImplementation(async ({ data }) => ({ ...department, ...data }));
    prisma.$transaction.mockImplementation(async (run) => run(prisma));
  });

  it("lets an entity admin assign an eligible employee without changing catalog fields", async () => {
    const response = await request("patch", "/:departmentId/head", {
      headEmployeeId: "new-head",
      name: "Different name",
      status: "inactive",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({
      data: { name: department.name, status: department.status, headEmployeeId: "new-head" },
    });
    expect(prisma.department.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: department.id, organizationId: organization.id },
      }),
    );
    expect(prisma.membership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "new-head",
          organizationId: organization.id,
          employmentStatus: { not: "exited" },
        },
      }),
    );
    expect(prisma.department.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { headMembershipId: "new-head" } }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: "DEPARTMENT_HEAD_CHANGED" }),
    );
  });

  it("lets an authorized Superadmin clear a head after entering that entity", async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: "actor",
      tokenVersion: 1,
      isPlatformSuperadmin: true,
    });
    prisma.instanceStaff.findUnique.mockResolvedValue({
      isOwner: false,
      panels: [{ panel: "uam" }],
    });
    prisma.membership.findUnique.mockResolvedValue(null);
    prisma.organization.findUnique.mockResolvedValue(organization);
    const response = await request(
      "patch",
      "/:departmentId/head",
      { headEmployeeId: null },
      organization.id,
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({ data: { headEmployeeId: null } });
    expect(permissionsForRole).not.toHaveBeenCalled();
  });

  it("leaves the current head in place if the employee is ineligible", async () => {
    prisma.membership.findFirst.mockResolvedValue(null);
    const response = await request("patch", "/:departmentId/head", {
      headEmployeeId: "outside-entity",
    });
    expect(response.statusCode).toBe(400);
    expect(prisma.department.update).not.toHaveBeenCalled();
  });

  it("rejects assignment from an admin without Entity Structure edit permission", async () => {
    permissionsForRole.mockResolvedValue(["structure.view"]);
    const response = await request("patch", "/:departmentId/head", { headEmployeeId: "new-head" });
    expect(response.statusCode).toBe(403);
    expect(prisma.department.update).not.toHaveBeenCalled();
  });

  it.each([
    ["post", "/"],
    ["put", "/:departmentId"],
    ["patch", "/:departmentId/status"],
    ["delete", "/:departmentId"],
  ] as const)("keeps catalog writes locked for an entity admin (%s %s)", async (method, path) => {
    const response = await request(method, path, { name: "Different name", status: "inactive" });
    expect(response.statusCode).toBe(403);
    expect(prisma.department.update).not.toHaveBeenCalled();
  });
});
