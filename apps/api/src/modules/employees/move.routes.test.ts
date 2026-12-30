import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response, Router } from "express";

const {
  db,
  moveEmployee,
  scheduleMove,
  loadMoveCheck,
  ensureMemberAccessible,
  permissionsForRole,
} = vi.hoisted(() => ({
  db: {
    membership: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findMany: vi.fn() },
    department: { findMany: vi.fn() },
    employeeMove: { findMany: vi.fn() },
    scheduledMove: { findFirst: vi.fn(), findMany: vi.fn() },
  },
  moveEmployee: vi.fn(),
  scheduleMove: vi.fn(),
  loadMoveCheck: vi.fn(),
  ensureMemberAccessible: vi.fn(),
  permissionsForRole: vi.fn(),
}));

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
  return { loadMoveCheck, moveEmployee, scheduleMove, MoveBlockedError };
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
  employmentType: "Full-Time",
};

/** The mover's own active membership of another entity. */
const seat = (id: string, name: string) => ({
  roleSlug: `role-${id}`,
  designationId: null,
  organization: { id, name },
});

beforeEach(() => {
  vi.resetAllMocks();
  db.membership.findFirst.mockResolvedValue({ id: "m-bargo", userId: "u-bargo" });
  ensureMemberAccessible.mockResolvedValue({ viewer: { membershipId: "hr" } });
  permissionsForRole.mockResolvedValue(["people.move"]);
  db.membership.findMany.mockResolvedValue([seat("b", "B")]);
});

describe("move routes", () => {
  it("refuses every endpoint without people.move", async () => {
    expect(routes).toHaveLength(5);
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

  it("carries leave unless a reset is asked for, and refuses anything else", async () => {
    moveEmployee.mockResolvedValue({ personName: "Bargo", toEntity: { id: "b", name: "B" } });
    const move = (extra: object) =>
      call("post", "/:id/move", { ...signedIn, body: { ...body, ...extra } });
    await move({});
    await move({ leaveMode: "reset" });
    expect(moveEmployee.mock.calls.map(([input]) => input.leaveMode)).toEqual(["carry", "reset"]);
    expect((await move({ leaveMode: "wipe" })).statusCode).toBe(400);
  });

  it("needs an employee type of the new entity", async () => {
    const { employmentType: _type, ...without } = body;
    const res = await call("post", "/:id/move", { ...signedIn, body: without });
    expect([res.statusCode, res.body]).toEqual([
      400,
      { success: false, message: "Select an employee type." },
    ]);
    expect(moveEmployee).not.toHaveBeenCalled();
  });

  it("schedules a future first day instead of moving now", async () => {
    scheduleMove.mockResolvedValue({ personName: "Bargo", toEntity: { id: "b", name: "B" } });
    const res = await call("post", "/:id/move", {
      ...signedIn,
      body: { ...body, effectiveOn: "2099-01-01" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({ data: { scheduled: true } });
    expect(scheduleMove.mock.calls[0]![0]).toMatchObject({
      organizationId: "a",
      membershipId: "m-bargo",
    });
    expect(moveEmployee).not.toHaveBeenCalled();
  });

  it("cancels only a scheduled move of the signed-in entity", async () => {
    db.scheduledMove.findFirst.mockResolvedValue(null);
    const res = await call("delete", "/moves/scheduled/:moveId", {
      ...signedIn,
      params: { moveId: "x" },
    });
    expect(res.statusCode).toBe(404);
    expect(db.scheduledMove.findFirst.mock.calls[0]![0].where).toEqual({
      id: "x",
      organizationId: "a",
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

  it("offers only entities where the mover also holds the permission", async () => {
    db.membership.findMany.mockResolvedValue([seat("b", "B"), seat("c", "C")]);
    permissionsForRole.mockImplementation(async (organizationId: string) =>
      organizationId === "c" ? ["people.move"] : ["people.read"],
    );
    const res = await call("get", "/move-options", signedIn);
    expect(res.body).toMatchObject({ data: { entities: [{ id: "c", name: "C" }] } });
    expect(db.organization.findMany).not.toHaveBeenCalled();
    expect(db.membership.findMany.mock.calls[0]![0].where).toMatchObject({
      userId: "u-hr",
      organizationId: { not: "a" },
      organization: { status: "ACTIVE" },
    });
  });

  it("offers a superadmin who may enter any entity all of them", async () => {
    db.organization.findMany.mockResolvedValue([{ id: "z", name: "Z" }]);
    const superadmin = { ...signedIn.user, isPlatformSuperadmin: true, instancePanels: ["uam"] };
    const all = await call("get", "/move-options", { ...signedIn, user: superadmin });
    expect(all.body).toMatchObject({ data: { entities: [{ id: "z", name: "Z" }] } });

    const staff = { ...superadmin, instancePanels: ["entities"] };
    const own = await call("get", "/move-options", { ...signedIn, user: staff });
    expect(own.body).toMatchObject({ data: { entities: [{ id: "b", name: "B" }] } });
  });

  it("refuses an entity the mover cannot access on every endpoint", async () => {
    const other = { ...body, toOrganizationId: "secret" };
    for (const [method, path, input] of [
      ["get", "/move-options", { query: other }],
      ["get", "/:id/move-check", { query: other }],
      ["post", "/:id/move", { body: other }],
    ] as const) {
      const res = await call(method, path, { ...signedIn, ...input });
      expect([path, res.statusCode]).toEqual([path, 403]);
    }
    expect(db.department.findMany).not.toHaveBeenCalled();
    expect(loadMoveCheck).not.toHaveBeenCalled();
    expect(moveEmployee).not.toHaveBeenCalled();
  });

  it("lists nobody to move while there is no entity to move to", async () => {
    db.membership.findMany.mockResolvedValue([]);
    const res = await call("get", "/move-options", signedIn);
    expect(res.body).toMatchObject({ data: { entities: [], people: [], choices: null } });
    expect(db.membership.findMany).toHaveBeenCalledTimes(1);
  });
});
