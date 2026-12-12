import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, createRequest, recordLeave, resolvePermissionScope, directoryScopeFilter } = vi.hoisted(
  () => ({
    db: {
      membership: { count: vi.fn(), findMany: vi.fn() },
    },
    createRequest: vi.fn(),
    recordLeave: vi.fn(),
    resolvePermissionScope: vi.fn().mockResolvedValue("ORGANIZATION"),
    directoryScopeFilter: vi.fn().mockResolvedValue(null),
  }),
);

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
}));
vi.mock("../../lib/employee-access.js", async () => {
  const actual = await vi.importActual<typeof import("../../lib/employee-access.js")>(
    "../../lib/employee-access.js",
  );
  return {
    ...actual,
    loadDirectoryViewer: vi.fn().mockResolvedValue({
      membershipId: "mem-1",
      userId: "user-1",
      departmentId: null,
      roleSlug: "org_admin",
      designationId: null,
    }),
    resolvePermissionScope: vi.fn().mockResolvedValue("ORGANIZATION"),
    directoryScopeFilter: vi.fn().mockResolvedValue(null),
  };
});
vi.mock("../../lib/people-directory-scope.js", () => ({
  resolvePermissionScope,
  directoryScopeFilter,
}));
vi.mock("./leave.service.js", () => ({
  createRequest,
  recordLeave,
}));
vi.mock("./serialize-leave.js", () => ({
  serializeLeaveRequest: (row: unknown) => row,
}));

import leaveRouter from "./leave.routes.js";

type Layer = {
  route?: {
    path?: string;
    methods?: Record<string, boolean>;
    stack?: Array<{
      handle: (req: Request, res: Response, next: (err?: unknown) => void) => unknown;
    }>;
  };
};

const postCreateHandler = () => {
  const layers = (leaveRouter as unknown as { stack: Layer[] }).stack;
  const layer = layers.find(
    (entry) => entry.route?.path === "/requests" && entry.route?.methods?.post,
  );
  if (!layer?.route?.stack?.length) {
    throw new Error("POST /requests route not found");
  }
  return layer.route.stack[layer.route.stack.length - 1]!.handle;
};

const postRecordHandler = () => {
  const layers = (leaveRouter as unknown as { stack: Layer[] }).stack;
  const layer = layers.find(
    (entry) => entry.route?.path === "/requests/record" && entry.route?.methods?.post,
  );
  if (!layer?.route?.stack?.length) throw new Error("POST /requests/record route not found");
  return layer.route.stack[layer.route.stack.length - 1]!.handle;
};

const callRecordLeave = async (membershipId: string) => {
  let statusCode = 200;
  let payload: unknown;
  const req = {
    organizationId: "org-1",
    membershipId: "manager-1",
    permissions: ["leave.edit"],
    user: { id: "user-manager", email: "manager@example.com", isPlatformSuperadmin: false },
    body: {
      membershipId,
      leaveTypeId: "lt-1",
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      reason: "Recorded by HR",
    },
  } as unknown as Request;
  return await new Promise<{ statusCode: number; payload: unknown }>((resolve, reject) => {
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(data: unknown) {
        payload = data;
        resolve({ statusCode, payload });
        return this;
      },
    } as unknown as Response;
    postRecordHandler()(req, res, (err) => {
      if (err) reject(err);
    });
  });
};

const callCreateLeave = async (
  overrides: {
    body?: Record<string, unknown>;
    membershipId?: string;
    membershipRole?: string;
    permissions?: string[];
    platformEntityAccessActive?: boolean;
    user?: Record<string, unknown>;
  } = {},
) => {
  let statusCode = 200;
  let payload: unknown;
  const req = {
    organizationId: "org-1",
    membershipId: overrides.membershipId ?? "mem-1",
    membershipRole: overrides.membershipRole ?? "org_admin",
    permissions: overrides.permissions ?? ["leave.create", "leave.edit", "leave.view"],
    platformEntityAccessActive: overrides.platformEntityAccessActive ?? false,
    user: overrides.user ?? {
      id: "user-1",
      email: "admin@example.com",
      firstName: "Sole",
      lastName: "Admin",
      isPlatformSuperadmin: false,
    },
    body: overrides.body ?? {
      leaveTypeId: "lt-1",
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      reason: "Personal",
    },
  } as unknown as Request;
  return await new Promise<{ statusCode: number; payload: unknown }>((resolve, reject) => {
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(data: unknown) {
        payload = data;
        resolve({ statusCode, payload });
        return this;
      },
    } as unknown as Response;

    postCreateHandler()(req, res, (err) => {
      if (err) reject(err);
    });
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  createRequest.mockImplementation(async (args: { forceAutoApproveSelf?: boolean }) => ({
    id: "leave-1",
    status: args.forceAutoApproveSelf ? "approved" : "pending",
  }));
  recordLeave.mockResolvedValue({ id: "recorded-leave", status: "approved" });
  resolvePermissionScope.mockResolvedValue("ORGANIZATION");
  directoryScopeFilter.mockResolvedValue(null);
});

describe("POST /api/org/leave/requests self-auto-approval", () => {
  it("sets forceAutoApproveSelf=true for sole active Entity Admin creating own leave", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    const res = await callCreateLeave();
    expect(res.statusCode).toBe(201);
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem-1",
        forceAutoApproveSelf: true,
      }),
    );
  });

  it("sets forceAutoApproveSelf=false for multi-admin Entity Admin creating own leave", async () => {
    db.membership.count.mockResolvedValueOnce(2);
    const res = await callCreateLeave();
    expect(res.statusCode).toBe(201);
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem-1",
        forceAutoApproveSelf: false,
      }),
    );
  });

  it("sets forceAutoApproveSelf=false when sole Entity Admin creates leave on behalf of another employee", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    const res = await callCreateLeave({
      body: {
        membershipId: "mem-other",
        leaveTypeId: "lt-1",
        startDate: "2026-12-10",
        endDate: "2026-12-10",
        reason: "On behalf of employee",
      },
    });
    expect(res.statusCode).toBe(201);
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem-other",
        forceAutoApproveSelf: false,
      }),
    );
  });

  it("sets forceAutoApproveSelf=true for eligible Platform SuperAdmin creating own leave", async () => {
    const res = await callCreateLeave({
      membershipRole: "member",
      platformEntityAccessActive: true,
      user: {
        id: "user-sa",
        email: "sa@example.com",
        firstName: "SA",
        lastName: "User",
        isPlatformSuperadmin: true,
      },
    });
    expect(res.statusCode).toBe(201);
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem-1",
        forceAutoApproveSelf: true,
      }),
    );
  });

  it("sets forceAutoApproveSelf=false when eligible Platform SuperAdmin creates leave for another employee", async () => {
    const res = await callCreateLeave({
      membershipRole: "member",
      platformEntityAccessActive: true,
      user: {
        id: "user-sa",
        email: "sa@example.com",
        firstName: "SA",
        lastName: "User",
        isPlatformSuperadmin: true,
      },
      body: {
        membershipId: "mem-other",
        leaveTypeId: "lt-1",
        startDate: "2026-12-10",
        endDate: "2026-12-10",
        reason: "On behalf of employee",
      },
    });
    expect(res.statusCode).toBe(201);
    expect(createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem-other",
        forceAutoApproveSelf: false,
      }),
    );
  });
});

describe("POST /api/org/leave/requests/record scope authorization", () => {
  it("uses leave.approve scope for an edit-only authorized caller", async () => {
    resolvePermissionScope.mockResolvedValue("TEAM");
    directoryScopeFilter.mockResolvedValue({ id: { in: ["team-target"] } });
    db.membership.findMany.mockResolvedValueOnce([{ id: "team-target" }]);
    const res = await callRecordLeave("team-target");
    expect(res.statusCode).toBe(201);
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ roleSlug: "org_admin" }),
      "leave.approve",
    );
    expect(recordLeave).toHaveBeenCalledWith(
      expect.objectContaining({ membershipId: "team-target" }),
    );
  });

  it("rejects an out-of-scope target before the mutation service is called", async () => {
    resolvePermissionScope.mockResolvedValue("TEAM");
    directoryScopeFilter.mockResolvedValue({ id: { in: ["in-scope"] } });
    db.membership.findMany.mockResolvedValueOnce([{ id: "in-scope" }]);
    const res = await callRecordLeave("outside-scope");
    expect(res.statusCode).toBe(403);
    expect(res.payload).toMatchObject({
      success: false,
      message: "Outside your leave access scope.",
    });
    expect(recordLeave).not.toHaveBeenCalled();
  });
});
