import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  membership,
  leaveType,
  listBalances,
  moduleEnabled,
  loadDirectoryViewer,
  resolvePermissionScope,
  directoryScopeFilter,
} = vi.hoisted(() => ({
  membership: { count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  leaveType: { findMany: vi.fn() },
  listBalances: vi.fn(),
  moduleEnabled: vi.fn(),
  loadDirectoryViewer: vi.fn(),
  resolvePermissionScope: vi.fn(),
  directoryScopeFilter: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: { membership, leaveType } }));
vi.mock("../../middleware/module-enabled.js", () => ({ moduleEnabled }));
vi.mock("../leave/leave.service.js", () => ({ listBalances }));
vi.mock("../../lib/employee-access.js", () => ({ loadDirectoryViewer }));
vi.mock("../../lib/people-directory-scope.js", () => ({
  resolvePermissionScope,
  directoryScopeFilter,
}));

import trackerRouter from "./tracker.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next?: () => void) => unknown }>;
  };
};

const handlerFor = (router: Router, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods.get,
  );
  return layer?.route?.stack.at(-1)!.handle;
};

const makeRes = () => ({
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
});

const callRoster = async (overrides: Record<string, unknown> = {}) => {
  return callPath("/employees", overrides);
};

const callRecordRoster = async (overrides: Record<string, unknown> = {}) => {
  return callPath("/record-leave-employees", overrides);
};

const callAdjustRoster = async (overrides: Record<string, unknown> = {}) => {
  return callPath("/adjust-balance-employees", overrides);
};

const callAdjustContext = async (overrides: Record<string, unknown> = {}) =>
  callPath("/adjust-balance-context", overrides);

const callPath = async (path: string, overrides: Record<string, unknown> = {}) => {
  const res = makeRes();
  const next = vi.fn((err?: unknown) => {
    if (err) throw err;
  });
  handlerFor(trackerRouter, path)!(
    {
      organizationId: "org-1",
      membershipId: "manager-1",
      permissions: ["attendance.view"],
      query: {},
      user: { id: "user-1" },
      ...overrides,
    } as never,
    res as never,
    next,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  moduleEnabled.mockResolvedValue(true);
  loadDirectoryViewer.mockResolvedValue({
    membershipId: "manager-1",
    userId: "user-manager",
    departmentId: "dept-1",
    roleSlug: "manager",
    designationId: null,
  });
  resolvePermissionScope.mockImplementation(
    async (_orgId: string, _viewer: unknown, permission: string) =>
      permission === "attendance.view" ? "ORGANIZATION" : "TEAM",
  );
  directoryScopeFilter.mockImplementation(async (_orgId: string, scope: string) =>
    scope === "ORGANIZATION" ? null : { id: { in: ["member-team"] } },
  );
  membership.findMany.mockResolvedValueOnce([{ id: "member-team" }]).mockResolvedValueOnce([
    {
      id: "member-team",
      employeeNumber: "E-001",
      user: { firstName: "Ada", lastName: "Lovelace" },
    },
    {
      id: "member-org-only",
      employeeNumber: "E-002",
      user: { firstName: "Grace", lastName: "Hopper" },
    },
  ]);
  membership.count.mockResolvedValue(2);
  membership.findFirst.mockResolvedValue({ id: "employee-1" });
  leaveType.findMany.mockResolvedValue([
    { id: "type-1", name: "Annual", code: "AL", status: "active", negativeBalanceAllowed: false },
  ]);
  listBalances.mockResolvedValue([
    { leaveTypeId: "type-1", balance: "5.00", available: "4.00", leaveTypeName: "Annual" },
  ]);
});

describe("GET /api/org/tracker/employees", () => {
  it("returns a minimal roster with independent Attendance and Leave capabilities", async () => {
    const res = await callRoster({ permissions: ["attendance.view", "leave.view"] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        members: [
          {
            membershipId: "member-team",
            firstName: "Ada",
            lastName: "Lovelace",
            employeeNumber: "E-001",
            canViewAttendance: true,
            canViewLeave: true,
          },
          {
            membershipId: "member-org-only",
            canViewAttendance: true,
            canViewLeave: false,
          },
        ],
        pagination: { page: 1, perPage: 100, total: 2, totalPages: 1 },
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("email");
    expect(JSON.stringify(res.body)).not.toContain("phone");
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ roleSlug: "manager" }),
      "attendance.view",
    );
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ roleSlug: "manager" }),
      "leave.view",
    );
  });

  it("does not grant tracker rosters to People-only callers", async () => {
    const res = await callRoster({ permissions: ["people.read"] });

    expect(res.statusCode).toBe(403);
    expect(membership.findMany).not.toHaveBeenCalled();
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("allows Attendance-only access without People directory permissions", async () => {
    membership.findMany.mockReset().mockResolvedValueOnce([
      {
        id: "member-team",
        employeeNumber: "E-001",
        user: { firstName: "Ada", lastName: "Lovelace" },
      },
      {
        id: "member-org-only",
        employeeNumber: "E-002",
        user: { firstName: "Grace", lastName: "Hopper" },
      },
    ]);
    const res = await callRoster({ permissions: ["attendance.view"] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: {
        members: [
          { membershipId: "member-team", canViewAttendance: true, canViewLeave: false },
          { membershipId: "member-org-only", canViewAttendance: true, canViewLeave: false },
        ],
      },
    });
    expect(resolvePermissionScope).toHaveBeenCalledTimes(1);
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "attendance.view",
    );
  });

  it("filters a Leave roster by the combined Leave read scope before pagination", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "member-team" }])
      .mockResolvedValueOnce([{ id: "member-team" }])
      .mockResolvedValueOnce([
        {
          id: "member-team",
          employeeNumber: "E-001",
          user: { firstName: "Ada", lastName: "Lovelace" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callRoster({
      permissions: ["attendance.view", "leave.view", "leave.approve"],
      query: { tracker: "leave", page: "1", perPage: "100" },
    });
    expect(res.statusCode).toBe(200);
    expect(membership.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ["member-team"] } }),
      }),
    );
    expect(res.body).toMatchObject({ data: { members: [{ canViewLeave: true }] } });
  });

  it("rejects invalid tracker filters and ambiguous membership lookup pagination", async () => {
    expect((await callRoster({ query: { tracker: "payroll" } })).statusCode).toBe(400);
    expect((await callRoster({ query: { membershipId: "member-1", page: "2" } })).statusCode).toBe(
      400,
    );
  });

  it("validates selected membership capability inside the authenticated organization", async () => {
    membership.findFirst.mockResolvedValue({
      id: "member-team",
      employeeNumber: "E-001",
      user: { firstName: "Ada", lastName: "Lovelace" },
    });
    const res = await callRoster({
      permissions: ["leave.view"],
      query: { membershipId: "member-team", tracker: "leave" },
    });
    expect(res.statusCode).toBe(200);
    expect(membership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "member-team", organizationId: "org-1" }),
      }),
    );
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "member-team", canViewLeave: true }] },
    });
  });

  it("keeps Leave access available when the Attendance module is disabled", async () => {
    moduleEnabled.mockImplementation(
      async (_org: string, module: string) => module !== "attendance",
    );
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "leave-member" }])
      .mockResolvedValueOnce([
        {
          id: "leave-member",
          employeeNumber: null,
          user: { firstName: "Leave", lastName: "Only" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callRoster({ permissions: ["attendance.view", "leave.approve"] });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: { members: [{ canViewAttendance: false, canViewLeave: true, canRecordLeave: false }] },
    });
    expect(resolvePermissionScope).toHaveBeenCalledTimes(1);
  });

  it("denies tracker roster access when both modules are disabled", async () => {
    moduleEnabled.mockResolvedValue(false);
    const res = await callRoster({ permissions: ["attendance.view", "leave.approve"] });
    expect(res.statusCode).toBe(403);
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("queries membership eligibility without requiring Attendance or Leave records", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([
        { id: "no-records", employeeNumber: "E-100", user: { firstName: "New", lastName: "Hire" } },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callRoster({ permissions: ["attendance.view"] });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "no-records", canViewAttendance: true }] },
    });
    expect(membership.findMany.mock.calls[0]?.[0].select).not.toHaveProperty("attendance");
  });

  it("allows team Leave-only access without People directory permissions", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "member-team" }])
      .mockResolvedValueOnce([
        {
          id: "member-team",
          employeeNumber: "E-001",
          user: { firstName: "Ada", lastName: "Lovelace" },
        },
      ]);
    membership.count.mockResolvedValue(1);

    const res = await callRoster({ permissions: ["leave.approve"] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: {
        members: [{ membershipId: "member-team", canViewAttendance: false, canViewLeave: true }],
      },
    });
    expect(resolvePermissionScope).toHaveBeenCalledTimes(1);
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "leave.approve",
    );
  });

  it("keeps self-scoped permissions limited to the caller's own membership", async () => {
    resolvePermissionScope.mockResolvedValue("SELF");
    directoryScopeFilter.mockResolvedValue({ userId: "user-manager" });
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "manager-1" }])
      .mockResolvedValueOnce([
        {
          id: "manager-1",
          employeeNumber: null,
          user: { firstName: "Morgan", lastName: "Manager" },
        },
      ]);
    membership.count.mockResolvedValue(1);

    const res = await callRoster();

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ data: { members: [{ membershipId: "manager-1" }] } });
    const rosterQuery = membership.findMany.mock.calls[1]?.[0];
    expect(rosterQuery.where).toMatchObject({ organizationId: "org-1", id: { in: ["manager-1"] } });
  });

  it("validates pagination and search query values", async () => {
    const res = await callRoster({ query: { perPage: "101" } });

    expect(res.statusCode).toBe(400);
    expect(membership.findMany).not.toHaveBeenCalled();
  });

  it("rejects client-supplied scope parameters", async () => {
    const res = await callRoster({ query: { scope: "organization" } });

    expect(res.statusCode).toBe(400);
    expect(membership.findMany).not.toHaveBeenCalled();
  });

  it("resolves a preselected employee through the Record Leave scope", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "record-target" }])
      .mockResolvedValueOnce([
        {
          id: "record-target",
          employeeNumber: "E-009",
          user: { firstName: "Rae", lastName: "Manager" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callRecordRoster({
      permissions: ["leave.approve"],
      query: { membershipId: "record-target" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "record-target", canRecordLeave: true }] },
    });
    expect(membership.findMany.mock.calls[1]?.[0].where).toMatchObject({
      organizationId: "org-1",
      employmentStatus: { in: ["active", "on_leave"] },
      AND: [{ id: "record-target" }],
    });
  });

  it("hides missing and out-of-scope Record Leave memberships behind not-found", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "allowed" }])
      .mockResolvedValueOnce([]);
    membership.count.mockResolvedValue(0);
    const res = await callRecordRoster({
      permissions: ["leave.approve"],
      query: { membershipId: "outside-scope" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).toMatchObject({ code: "not_found" });
  });

  it("rejects Record Leave membership lookup combined with search", async () => {
    const res = await callRecordRoster({
      permissions: ["leave.approve"],
      query: { membershipId: "record-target", search: "Rae" },
    });
    expect(res.statusCode).toBe(400);
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("keeps Record Leave targets on the mutation endpoint's approve scope", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "record-target" }])
      .mockResolvedValueOnce([
        {
          id: "record-target",
          employeeNumber: "E-009",
          user: { firstName: "Rae", lastName: "Manager" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    resolvePermissionScope.mockImplementation(
      async (_org: string, _viewer: unknown, permission: string) =>
        permission === "leave.view" ? "ORGANIZATION" : "TEAM",
    );

    const res = await callRecordRoster({ permissions: ["leave.edit", "leave.view"] });

    expect(res.statusCode).toBe(200);
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "leave.approve",
    );
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "record-target", canRecordLeave: true }] },
    });
    expect(membership.count.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: "org-1",
      id: { in: ["record-target"], not: "manager-1" },
      employmentStatus: { in: ["active", "on_leave"] },
    });
  });

  it("does not let broad Attendance scope widen the Record Leave roster", async () => {
    resolvePermissionScope.mockImplementation(
      async (_org: string, _viewer: unknown, permission: string) =>
        permission === "attendance.view" ? "ORGANIZATION" : "TEAM",
    );
    directoryScopeFilter.mockImplementation(async (_org: string, scope: string) =>
      scope === "ORGANIZATION" ? null : { id: { in: ["leave-approver-team"] } },
    );
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "leave-approver-team" }])
      .mockResolvedValueOnce([
        {
          id: "leave-approver-team",
          employeeNumber: "E-010",
          user: { firstName: "Sam", lastName: "Scope" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callRecordRoster({
      permissions: ["attendance.view", "leave.approve"],
    });
    expect(res.statusCode).toBe(200);
    expect(membership.count.mock.calls[0]?.[0].where.id).toEqual({
      in: ["leave-approver-team"],
      not: "manager-1",
    });
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "leave-approver-team", canRecordLeave: true }] },
    });
  });

  it("uses the approve scope for edit-only callers and an empty scope stays empty", async () => {
    resolvePermissionScope.mockResolvedValue("TEAM");
    directoryScopeFilter.mockResolvedValue({ id: { in: [] } });
    membership.findMany.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    membership.count.mockResolvedValue(0);

    const res = await callRecordRoster({ permissions: ["leave.edit"] });

    expect(res.statusCode).toBe(200);
    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "leave.approve",
    );
    expect(membership.count.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: "org-1",
      id: { in: [] },
    });
    expect(res.body).toMatchObject({ data: { members: [], pagination: { total: 0 } } });
  });

  it("denies viewing-only and Attendance-only users from the mutation roster", async () => {
    const leaveView = await callRecordRoster({ permissions: ["leave.view"] });
    expect(leaveView.statusCode).toBe(403);
    const attendance = await callRecordRoster({ permissions: ["attendance.view"] });
    expect(attendance.statusCode).toBe(403);
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("denies mutation-roster access when Leave is disabled", async () => {
    moduleEnabled.mockImplementation(async (_org: string, module: string) => module !== "leave");
    const res = await callRecordRoster({ permissions: ["leave.approve"] });
    expect(res.statusCode).toBe(403);
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("applies search, organization, eligibility, ordering, and pagination before returning data", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "allowed" }])
      .mockResolvedValueOnce([]);
    membership.count.mockResolvedValue(0);
    const res = await callRecordRoster({
      permissions: ["leave.approve"],
      query: { page: "2", perPage: "25", search: "Rae" },
    });
    expect(res.statusCode).toBe(200);
    const query = membership.count.mock.calls[0]?.[0];
    expect(query.where).toMatchObject({
      organizationId: "org-1",
      id: { in: ["allowed"] },
      AND: expect.any(Array),
    });
    const rosterQuery = membership.findMany.mock.calls[1]?.[0];
    expect(rosterQuery).toMatchObject({
      skip: 25,
      take: 25,
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    });
  });
});

describe("GET /api/org/tracker/adjust-balance-employees", () => {
  it("resolves a preselected employee through the leave.adjust scope", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "adjust-member" }])
      .mockResolvedValueOnce([
        {
          id: "adjust-member",
          employeeNumber: "E-700",
          user: { firstName: "Alex", lastName: "Scope" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callAdjustRoster({
      permissions: ["leave.adjust"],
      query: { membershipId: "adjust-member" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "adjust-member", employeeNumber: "E-700" }] },
    });
    expect(membership.findMany.mock.calls[1]?.[0].where).toMatchObject({
      organizationId: "org-1",
      id: { in: ["adjust-member"] },
      AND: [{ id: "adjust-member" }],
    });
  });

  it("hides missing and out-of-scope adjustment memberships behind not-found", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "allowed" }])
      .mockResolvedValueOnce([]);
    membership.count.mockResolvedValue(0);
    const res = await callAdjustRoster({
      permissions: ["leave.adjust"],
      query: { membershipId: "outside-scope" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).toMatchObject({ code: "not_found" });
  });

  it("rejects adjustment membership lookup combined with pagination", async () => {
    const res = await callAdjustRoster({
      permissions: ["leave.adjust"],
      query: { membershipId: "adjust-member", page: "1" },
    });
    expect(res.statusCode).toBe(400);
    expect(membership.count).not.toHaveBeenCalled();
  });

  it("returns employees only from the leave.adjust scope", async () => {
    membership.findMany
      .mockReset()
      .mockResolvedValueOnce([{ id: "adjust-member" }])
      .mockResolvedValueOnce([
        {
          id: "adjust-member",
          employeeNumber: "E-700",
          user: { firstName: "Alex", lastName: "Scope" },
        },
      ]);
    membership.count.mockResolvedValue(1);
    const res = await callAdjustRoster({ permissions: ["leave.adjust"] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      data: { members: [{ membershipId: "adjust-member", employeeNumber: "E-700" }] },
    });
    expect(resolvePermissionScope).toHaveBeenCalledWith("org-1", expect.anything(), "leave.adjust");
    expect(membership.findMany.mock.calls[1]?.[0].where).toMatchObject({
      organizationId: "org-1",
      id: { in: ["adjust-member"] },
    });
  });

  it("does not expose adjustment targets without leave.adjust or when Leave is disabled", async () => {
    const noPermission = await callAdjustRoster({ permissions: ["leave.view"] });
    expect(noPermission.statusCode).toBe(403);
    expect(membership.findMany).not.toHaveBeenCalled();

    moduleEnabled.mockResolvedValue(false);
    const disabled = await callAdjustRoster({ permissions: ["leave.adjust"] });
    expect(disabled.statusCode).toBe(403);
    expect(membership.findMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/org/tracker/adjust-balance-context", () => {
  it("serves minimal adjustment context to an adjustment-only custom permission without People access", async () => {
    resolvePermissionScope.mockResolvedValue("TEAM");
    directoryScopeFilter.mockResolvedValue({ id: { in: ["employee-1"] } });
    membership.findMany.mockReset().mockResolvedValueOnce([{ id: "employee-1" }]);
    const res = await callAdjustContext({
      permissions: ["leave.adjust"],
      query: { membershipId: "employee-1" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        leaveTypes: [expect.objectContaining({ id: "type-1", negativeBalanceAllowed: false })],
        balances: [{ leaveTypeId: "type-1", balance: "5.00", available: "4.00" }],
      },
    });
    expect(membership.findFirst).toHaveBeenCalledWith({
      where: { id: "employee-1", organizationId: "org-1" },
      select: { id: true },
    });
    expect(leaveType.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: "org-1", status: "active" },
      select: { id: true, name: true, code: true, status: true, negativeBalanceAllowed: true },
    });
    expect(listBalances).toHaveBeenCalledWith("org-1", "employee-1");
    expect(JSON.stringify(res.body)).not.toContain("email");
  });

  it("uses adjustment scope even when the caller also has broader Leave viewing scope", async () => {
    resolvePermissionScope.mockResolvedValue("TEAM");
    directoryScopeFilter.mockResolvedValue({ id: { in: ["adjustable"] } });
    membership.findMany.mockReset().mockResolvedValueOnce([{ id: "adjustable" }]);
    const res = await callAdjustContext({
      permissions: ["leave.view", "leave.adjust"],
      query: { membershipId: "view-only-target" },
    });
    expect(res.statusCode).toBe(403);
    expect(resolvePermissionScope).toHaveBeenCalledWith("org-1", expect.anything(), "leave.adjust");
    expect(membership.findFirst).not.toHaveBeenCalled();
    expect(listBalances).not.toHaveBeenCalled();
  });

  it("rejects view-only, People-only, empty-scope, cross-entity, and missing targets", async () => {
    expect(
      (
        await callAdjustContext({
          permissions: ["leave.view"],
          query: { membershipId: "employee-1" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await callAdjustContext({
          permissions: ["people.read"],
          query: { membershipId: "employee-1" },
        })
      ).statusCode,
    ).toBe(403);

    directoryScopeFilter.mockResolvedValue({ id: { in: [] } });
    membership.findMany.mockReset().mockResolvedValueOnce([]);
    expect(
      (
        await callAdjustContext({
          permissions: ["leave.adjust"],
          query: { membershipId: "employee-1" },
        })
      ).statusCode,
    ).toBe(403);
    expect(membership.findFirst).not.toHaveBeenCalled();

    directoryScopeFilter.mockResolvedValue(null);
    membership.findFirst.mockResolvedValueOnce(null);
    expect(
      (
        await callAdjustContext({
          permissions: ["leave.adjust"],
          query: { membershipId: "other-org-member" },
        })
      ).statusCode,
    ).toBe(404);
    expect(listBalances).not.toHaveBeenCalled();
  });

  it("rejects disabled modules and a missing target before reading private balance data", async () => {
    moduleEnabled.mockResolvedValue(false);
    expect(
      (
        await callAdjustContext({
          permissions: ["leave.adjust"],
          query: { membershipId: "employee-1" },
        })
      ).statusCode,
    ).toBe(403);
    moduleEnabled.mockResolvedValue(true);
    expect((await callAdjustContext({ permissions: ["leave.adjust"] })).statusCode).toBe(400);
    expect(listBalances).not.toHaveBeenCalled();
  });
});
