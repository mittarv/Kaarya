import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  db,
  createRequest,
  recordLeave,
  listRequests,
  summarizeRequests,
  resolvePermissionScope,
  directoryScopeFilter,
} = vi.hoisted(() => ({
  db: {
    membership: { count: vi.fn(), findMany: vi.fn() },
    employeeMove: { findMany: async () => [] },
  },
  createRequest: vi.fn(),
  recordLeave: vi.fn(),
  listRequests: vi.fn(),
  summarizeRequests: vi.fn(),
  resolvePermissionScope: vi.fn().mockResolvedValue("ORGANIZATION"),
  directoryScopeFilter: vi.fn().mockResolvedValue(null),
}));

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
  listRequests,
  summarizeRequests,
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

const getRequestsHandler = () => {
  const layers = (leaveRouter as unknown as { stack: Layer[] }).stack;
  const layer = layers.find(
    (entry) => entry.route?.path === "/requests" && entry.route?.methods?.get,
  );
  if (!layer?.route?.stack?.length) throw new Error("GET /requests route not found");
  return layer.route.stack[layer.route.stack.length - 1]!.handle;
};

const callGetRequests = async (
  permissions: string[],
  overrides: {
    membershipId?: string;
    membershipRole?: string;
    platformEntityAccessActive?: boolean;
    user?: Record<string, unknown>;
    query?: Record<string, string>;
  } = {},
) => {
  let statusCode = 200;
  let payload: unknown;
  const req = {
    organizationId: "org-1",
    membershipId: overrides.membershipId ?? "manager-1",
    membershipRole: overrides.membershipRole ?? "hr",
    platformEntityAccessActive: overrides.platformEntityAccessActive ?? false,
    user: overrides.user ?? { id: "manager-user", isPlatformSuperadmin: false },
    permissions,
    query: overrides.query ?? {},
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
    getRequestsHandler()(req, res, (err) => {
      if (err) reject(err);
    });
  });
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
  db.membership.count.mockReset().mockResolvedValue(0);
  createRequest.mockImplementation(async (args: { forceAutoApproveSelf?: boolean }) => ({
    id: "leave-1",
    status: args.forceAutoApproveSelf ? "approved" : "pending",
  }));
  recordLeave.mockResolvedValue({ id: "recorded-leave", status: "approved" });
  listRequests.mockResolvedValue([]);
  resolvePermissionScope.mockResolvedValue("ORGANIZATION");
  directoryScopeFilter.mockResolvedValue(null);
});

describe("POST /api/org/leave/requests self-auto-approval", () => {
  it("sets forceAutoApproveSelf=true for sole active Entity Admin creating own leave", async () => {
    db.membership.count.mockReset().mockResolvedValue(1);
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
    db.membership.count.mockReset().mockResolvedValue(2);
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

describe("GET /api/org/leave/requests combined team read scope", () => {
  it("returns requests within the union of each granted Leave read permission", async () => {
    resolvePermissionScope.mockImplementation(
      async (_org: string, _viewer: unknown, permission: string) =>
        permission === "leave.view" ? "SELF" : "TEAM",
    );
    directoryScopeFilter.mockImplementation(async (_org: string, scope: string) => ({
      id: { in: scope === "SELF" ? ["self-member"] : ["self-member", "team-member"] },
    }));
    db.membership.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })),
    );
    await callGetRequests(["leave.view", "leave.approve"]);
    expect(listRequests).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        membershipIds: ["self-member", "team-member"],
      }),
    );
  });

  it("keeps client CSV rows on the legacy permission scope after read union", async () => {
    resolvePermissionScope.mockImplementation(
      async (_org: string, _viewer: unknown, permission: string) =>
        permission === "leave.view" ? "SELF" : "TEAM",
    );
    directoryScopeFilter.mockImplementation(async (_org: string, scope: string) => ({
      id: { in: scope === "SELF" ? ["self-member"] : ["self-member", "team-member"] },
    }));
    db.membership.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })),
    );
    listRequests.mockResolvedValue([
      { membershipId: "self-member", id: "self-request" },
      { membershipId: "team-member", id: "team-request" },
    ]);
    const result = await callGetRequests(["leave.view", "leave.approve", "leave.export"]);
    expect(result.payload).toMatchObject({
      data: [
        { membershipId: "self-member", clientExportable: true },
        { membershipId: "team-member", clientExportable: false },
      ],
    });
  });

  it("annotates approval actions from the independent pending approval scope", async () => {
    resolvePermissionScope.mockImplementation(
      async (_org: string, _viewer: unknown, permission: string) =>
        permission === "leave.approve" ? "TEAM" : "ORGANIZATION",
    );
    directoryScopeFilter.mockImplementation(async (_org: string, scope: string) => ({
      id: { in: scope === "TEAM" ? ["team-member"] : ["team-member", "org-only-member"] },
    }));
    db.membership.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })),
    );
    listRequests.mockResolvedValue([
      { id: "team-pending", membershipId: "team-member", status: "pending" },
      { id: "org-pending", membershipId: "org-only-member", status: "pending" },
      { id: "team-approved", membershipId: "team-member", status: "approved" },
    ]);
    const result = await callGetRequests(["leave.view", "leave.approve"]);
    expect(result.payload).toMatchObject({
      data: [
        { id: "team-pending", canApprove: true },
        { id: "org-pending", canApprove: false },
        { id: "team-approved", canApprove: false },
      ],
    });
  });

  it("uses the central policy for self-approval annotations", async () => {
    listRequests.mockResolvedValue([
      { id: "self-pending", membershipId: "manager-1", status: "pending" },
    ]);
    db.membership.count.mockResolvedValueOnce(1);
    const soleAdmin = await callGetRequests(["leave.approve"], {
      membershipRole: "org_admin",
    });
    expect(soleAdmin.payload).toMatchObject({
      data: [{ id: "self-pending", canApprove: true }],
    });
    expect(db.membership.count).toHaveBeenCalledTimes(1);

    listRequests.mockResolvedValue([
      { id: "self-pending", membershipId: "manager-1", status: "pending" },
    ]);
    db.membership.count.mockResolvedValueOnce(2);
    const multiAdmin = await callGetRequests(["leave.approve"], {
      membershipRole: "org_admin",
    });
    expect(multiAdmin.payload).toMatchObject({
      data: [{ id: "self-pending", canApprove: false }],
    });
  });

  it("allows self-decision annotation only for an eligible Platform SuperAdmin", async () => {
    listRequests.mockResolvedValue([
      { id: "self-pending", membershipId: "manager-1", status: "pending" },
    ]);
    const elevated = await callGetRequests(["leave.approve"], {
      platformEntityAccessActive: true,
      user: { id: "platform-admin", isPlatformSuperadmin: true },
    });
    expect(elevated.payload).toMatchObject({
      data: [{ id: "self-pending", canApprove: true }],
    });
    expect(db.membership.count).not.toHaveBeenCalled();

    listRequests.mockResolvedValue([
      { id: "self-pending", membershipId: "manager-1", status: "pending" },
    ]);
    const notElevated = await callGetRequests(["leave.approve"], {
      membershipRole: "hr",
      platformEntityAccessActive: false,
      user: { id: "platform-admin", isPlatformSuperadmin: true },
    });
    expect(notElevated.payload).toMatchObject({
      data: [{ id: "self-pending", canApprove: false }],
    });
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

describe("GET /api/org/leave/requests pagination", () => {
  it("pages the full history by leave date and returns server totals", async () => {
    resolvePermissionScope.mockResolvedValue("ORGANIZATION");
    directoryScopeFilter.mockResolvedValue(null);
    listRequests.mockResolvedValue([{ membershipId: "emp-1", id: "req-21", status: "approved" }]);
    summarizeRequests.mockResolvedValue({ total: 1205, approvedDays: 312.5 });

    const result = await callGetRequests(["leave.view"], {
      query: { membershipId: "emp-1", page: "3", perPage: "10" },
    });

    expect(listRequests).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipIds: ["emp-1"],
        limit: 10,
        skip: 20,
        byStartDate: true,
      }),
    );
    expect(summarizeRequests).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-1", membershipIds: ["emp-1"] }),
    );
    expect(result.payload).toMatchObject({
      pagination: { page: 3, perPage: 10, total: 1205, totalPages: 121 },
      approvedDays: 312.5,
    });
  });

  it("keeps the unpaged response unchanged", async () => {
    resolvePermissionScope.mockResolvedValue("ORGANIZATION");
    directoryScopeFilter.mockResolvedValue(null);
    listRequests.mockResolvedValue([]);
    summarizeRequests.mockClear();

    const result = await callGetRequests(["leave.view"], { query: { limit: "50" } });

    expect(listRequests).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }));
    expect(listRequests.mock.calls.at(-1)![0]).not.toHaveProperty("skip");
    expect(summarizeRequests).not.toHaveBeenCalled();
    expect(result.payload).not.toHaveProperty("pagination");
  });
});
