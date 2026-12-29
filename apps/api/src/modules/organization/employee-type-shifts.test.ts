import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response, Router } from "express";

const { db, writeAuditLog } = vi.hoisted(() => ({
  db: {
    employeeType: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    shiftType: { findFirst: vi.fn() },
  },
  writeAuditLog: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db, Prisma: {} }));
vi.mock("../../lib/audit.js", () => ({
  writeAuditLog,
  actorDisplayName: () => "Admin",
  snapshotDiff: vi.fn(),
}));
vi.mock("../../middleware/auth.js", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireAnyPermission:
    (...needed: string[]) =>
    (
      req: { permissions: Set<string> },
      res: { status: (code: number) => void },
      next: () => void,
    ) =>
      needed.some((id) => req.permissions.has(id)) ? next() : res.status(403),
}));

import router from "./policies.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next: () => void) => unknown }>;
  };
};

const save = async (shiftTypeId: unknown, permissions = ["attendance.configure"]) => {
  const route = (router as unknown as Router & { stack: Layer[] }).stack.find(
    (layer) => layer.route?.path === "/employee-type-shifts/:id" && layer.route.methods.put,
  )!.route!;
  const res = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json() {
      return this;
    },
  };
  const req = {
    organizationId: "a",
    user: { id: "u" },
    params: { id: "intern" },
    body: { shiftTypeId },
    permissions: new Set(permissions),
  };
  for (const layer of route.stack) {
    let passed = false;
    await layer.handle(req as unknown as Request, res as unknown as Response, () => {
      passed = true;
    });
    if (!passed) break;
  }
  return res.statusCode;
};

beforeEach(() => {
  vi.resetAllMocks();
  db.employeeType.findFirst.mockResolvedValue({ id: "intern", name: "Intern" });
  db.shiftType.findFirst.mockResolvedValue({ id: "day", name: "Day" });
});

describe("default shift of an employee type", () => {
  it("saves an active shift of the same entity, and can be cleared", async () => {
    expect(await save("day")).toBe(200);
    expect(db.employeeType.findFirst.mock.calls[0]![0].where).toEqual({
      id: "intern",
      organizationId: "a",
    });
    expect(db.shiftType.findFirst.mock.calls[0]![0].where).toEqual({
      id: "day",
      organizationId: "a",
      status: "active",
    });
    expect(await save(null)).toBe(200);
    expect(db.employeeType.update.mock.calls.map(([args]) => args.data)).toEqual([
      { defaultShiftTypeId: "day" },
      { defaultShiftTypeId: null },
    ]);
  });

  it("refuses a shift that is inactive or of another entity, and a missing choice", async () => {
    db.shiftType.findFirst.mockResolvedValue(null);
    expect(await save("other")).toBe(400);
    expect(await save(undefined)).toBe(400);
    expect(db.employeeType.update).not.toHaveBeenCalled();
  });

  it("refuses another entity's type, and people who cannot set up shifts", async () => {
    db.employeeType.findFirst.mockResolvedValue(null);
    expect(await save("day")).toBe(404);
    expect(await save("day", ["people.read"])).toBe(403);
    expect(db.employeeType.update).not.toHaveBeenCalled();
  });
});
