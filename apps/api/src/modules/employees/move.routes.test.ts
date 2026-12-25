import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response, Router } from "express";

const { db, moveEmployee, loadMoveCheck, ensureMemberAccessible, permissionsForRole } = vi.hoisted(
  () => ({
    db: {
      membership: { findFirst: vi.fn(), findMany: vi.fn() },
      organization: { findMany: vi.fn() },
      department: { findMany: vi.fn() },
      employeeMove: { findMany: vi.fn() },
    },
    moveEmployee: vi.fn(),
    loadMoveCheck: vi.fn(),
    ensureMemberAccessible: vi.fn(),
    permissionsForRole: vi.fn(),
  }),
);

vi.mock("../../middleware/auth.js", () => ({
  requirePermission:
    (needed: string) =>
    (
      req: { permissions: Set<string> },
      res: { status: (code: number) => void },
      next: () => void,
    ) => (req.permissions.has(needed) ? next() : res.status(403)),
}));
vi.mock("../../lib/prisma.js", () => ({ prisma: db, Prisma: {} }));
vi.mock("../../lib/employee-access.js", () => ({
  ensureMemberAccessible,
  loadDirectoryViewer: vi.fn(),
}));
vi.mock("./move.service.js", async () => {
  const { HttpError } = await import("../../lib/http.js");
  class MoveBlockedError extends HttpError {
    constructor(readonly blockers: Array<{ detail: string }>) {
      super(409, blockers[0]!.detail);
    }
  }
  return { loadMoveCheck, moveEmployee, MoveBlockedError };
});

vi.mock("../../middleware/module-enabled.js", () => ({ moduleEnabled: async () => true }));
vi.mock("./provision.js", () => ({ permissionsForRole }));

import { HttpError } from "../../lib/http.js";
import moveRouter from "./move.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next: () => void) => unknown }>;
  };
};
const routes = (moveRouter as unknown as Router & { stack: Layer[] }).stack.flatMap((layer) =>
  layer.route ? [layer.route] : [],
);

const call = async (method: string, path: string, req: Record<string, unknown>) => {
  const route = routes.find((row) => row.path === path && row.methods[method])!;
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  for (const layer of route.stack) {
    let passed = false;
    await layer.handle(req as unknown as Request, res as unknown as Response, () => {
      passed = true;
    });
    if (!passed) break;
  }
  return res;
};

const signedIn = {
  organizationId: "a",
  membershipId: "hr",
  user: { id: "u-hr", firstName: "HR", lastName: "A", email: "hr@example.test" },
  permissions: new Set(["people.move"]),
  params: { id: "u-bargo" },
  query: {},
};
const body = {
  toOrganizationId: "b",
  effectiveOn: "2026-06-01",
  departmentId: "d",
  designationId: "t",
};

beforeEach(() => {
  vi.resetAllMocks();
  db.membership.findFirst.mockResolvedValue({ id: "m-bargo", userId: "u-bargo" });
  ensureMemberAccessible.mockResolvedValue({ viewer: { membershipId: "hr" } });
  permissionsForRole.mockResolvedValue([]);
});

describe("move routes", () => {
  it("refuses every endpoint without people.move", async () => {
    expect(routes).toHaveLength(4);
    for (const route of routes) {
      const method = Object.keys(route.methods)[0]!;
      const res = await call(method, route.path, {
        ...signedIn,
        permissions: new Set(["people.read", "people.edit"]),
        body,
      });
      expect(res.statusCode).toBe(403);
    }
    expect(moveEmployee).not.toHaveBeenCalled();
    expect(loadMoveCheck).not.toHaveBeenCalled();
  });

  it("takes the old entity from the session and the person from it", async () => {
    moveEmployee.mockResolvedValue({ personName: "Bargo", toEntity: { name: "B" } });
    const res = await call("post", "/:id/move", {
      ...signedIn,
      body: { ...body, organizationId: "evil", membershipId: "evil", fromOrganizationId: "evil" },
    });
    expect(res.statusCode).toBe(201);
    expect(db.membership.findFirst.mock.calls[0]![0].where).toEqual({
      organizationId: "a",
      userId: "u-bargo",
    });
    expect(moveEmployee.mock.calls[0]![0]).toMatchObject({
      organizationId: "a",
      membershipId: "m-bargo",
      toOrganizationId: "b",
      actor: { userId: "u-hr", membershipId: "hr", name: "HR A" },
    });
  });

  it("says whether the mover can set the salary there", async () => {
    moveEmployee.mockResolvedValue({ personName: "Bargo", toEntity: { id: "b", name: "B" } });
    const move = async () => {
      const res = await call("post", "/:id/move", { ...signedIn, body });
      return (res.body as { data: { canAssignSalary: boolean } }).data.canAssignSalary;
    };
    permissionsForRole.mockResolvedValue(["people.move", "compensation.assign"]);
    expect(await move()).toBe(true);
    permissionsForRole.mockResolvedValue(["people.move"]);
    expect(await move()).toBe(false);
    db.membership.findFirst
      .mockResolvedValueOnce({ id: "m-bargo", userId: "u-bargo" })
      .mockResolvedValueOnce(null);
    expect(await move()).toBe(false);
  });

  it("stops when the person is outside the viewer's scope", async () => {
    ensureMemberAccessible.mockResolvedValue(null);
    await call("post", "/:id/move", { ...signedIn, body });
    expect(ensureMemberAccessible.mock.calls[0]![3]).toBe("people.move");
    expect(moveEmployee).not.toHaveBeenCalled();
  });

  it("returns a refusal as a message the form can show", async () => {
    moveEmployee.mockRejectedValue(new HttpError(400, "Select a valid shift."));
    const res = await call("post", "/:id/move", { ...signedIn, body });
    expect([res.statusCode, res.body]).toEqual([
      400,
      { success: false, message: "Select a valid shift." },
    ]);
  });

  it("offers choices only for another active entity", async () => {
    db.organization.findMany.mockResolvedValue([{ id: "b", name: "B" }]);
    const res = await call("get", "/move-options", {
      ...signedIn,
      query: { toOrganizationId: "suspended" },
    });
    expect(res.statusCode).toBe(400);
    expect(db.department.findMany).not.toHaveBeenCalled();
  });

  it("lists nobody to move while there is no other entity", async () => {
    db.organization.findMany.mockResolvedValue([]);
    const res = await call("get", "/move-options", signedIn);
    expect(res.body).toMatchObject({ data: { entities: [], people: [], choices: null } });
    expect(db.membership.findMany).not.toHaveBeenCalled();
  });
});
