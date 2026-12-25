import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  db,
  decideRegularization,
  getOldestMissedCheckout,
  listPendingRegularizations,
  submitMissedCheckout,
  listRecordsForExport,
  orgTimeZone,
  resolvePermissionScope,
  directoryScopeFilter,
} = vi.hoisted(() => ({
  db: {
    attendanceRegularizationRequest: { findFirst: vi.fn() },
    attendanceRecord: { findMany: vi.fn() },
    membership: { count: vi.fn(), findMany: vi.fn() },
    employeeMove: { findMany: async () => [] },
  },
  decideRegularization: vi.fn(),
  getOldestMissedCheckout: vi.fn(),
  listPendingRegularizations: vi.fn(),
  submitMissedCheckout: vi.fn(),
  listRecordsForExport: vi.fn(),
  orgTimeZone: vi.fn(),
  resolvePermissionScope: vi.fn(),
  directoryScopeFilter: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  writeAuditLog: vi.fn(),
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
    resolvePermissionScope,
    directoryScopeFilter,
  };
});
vi.mock("../../lib/people-directory-scope.js", () => ({
  resolvePermissionScope,
  directoryScopeFilter,
}));
vi.mock("./attendance.service.js", () => ({
  decideRegularization,
  getOldestMissedCheckout,
  listPendingRegularizations,
  submitMissedCheckout,
  listRecordsForExport,
  orgTimeZone,
}));

import attendanceRouter from "./attendance.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next?: () => void) => unknown }>;
  };
};

const handlerFor = (router: Router, method: "get" | "post", path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const makeRes = () => ({
  statusCode: 200,
  body: null as unknown,
  text: "",
  status(code: number) {
    this.statusCode = code;
    return this;
  },
  json(payload: unknown) {
    this.body = payload;
    return this;
  },
  setHeader() {
    return this;
  },
  send(payload: string) {
    this.text = payload;
    return this;
  },
});

const callDecide = async (reqOverrides: Record<string, unknown> = {}) => {
  const res = makeRes();
  const next = vi.fn((err?: unknown) => {
    if (err) throw err;
  });
  handlerFor(attendanceRouter, "post", "/regularizations/:id/decide")(
    {
      params: { id: "reg-1" },
      organizationId: "org-1",
      membershipId: "mem-admin",
      membershipRole: "org_admin",
      platformEntityAccessActive: false,
      permissions: ["attendance.approve"],
      user: { id: "u-admin", firstName: "Admin", lastName: "One", isPlatformSuperadmin: false },
      body: { decision: "approve" },
      ...reqOverrides,
    } as never,
    res as never,
    next,
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  resolvePermissionScope.mockResolvedValue("ORGANIZATION");
  directoryScopeFilter.mockResolvedValue(null);
  listRecordsForExport.mockResolvedValue([]);
  orgTimeZone.mockResolvedValue("UTC");
  db.membership.findMany.mockResolvedValue([]);
  db.attendanceRegularizationRequest.findFirst.mockResolvedValue({
    id: "reg-1",
    organizationId: "org-1",
    membershipId: "mem-admin",
    status: "pending",
  });
  decideRegularization.mockResolvedValue({
    id: "reg-1",
    membershipId: "mem-admin",
    status: "approved",
    proposedStatus: "present",
    proposedCheckIn: null,
    proposedCheckOut: null,
    reason: "Forgot punch",
    decisionNote: null,
    approvedAt: new Date("2026-01-15T10:00:00Z"),
    createdAt: new Date("2026-01-15T09:00:00Z"),
    updatedAt: new Date("2026-01-15T10:00:00Z"),
    record: { workDate: new Date("2026-01-14T00:00:00Z") },
  });
});

describe("GET /api/org/attendance/average-hours for All Employees", () => {
  const callAverage = async (permissions = ["attendance.view"]) => {
    const res = makeRes();
    await new Promise<void>((resolve, reject) => {
      const json = res.json.bind(res);
      res.json = (payload) => {
        resolve();
        return json(payload);
      };
      handlerFor(attendanceRouter, "get", "/average-hours")(
        {
          organizationId: "org-1",
          membershipId: "mem-1",
          permissions,
          query: { scope: "team", from: "2026-01-01", to: "2026-01-31" },
        } as never,
        res as never,
        reject,
      );
    });
    return res;
  };

  it("averages completed employee-days within the reviewer's attendance scope", async () => {
    resolvePermissionScope.mockResolvedValueOnce("TEAM");
    directoryScopeFilter.mockResolvedValueOnce({ managerId: "mem-1" });
    db.membership.findMany.mockResolvedValueOnce([{ id: "employee-1" }, { id: "employee-2" }]);
    const workDate = new Date("2026-01-14T00:00:00Z");
    const checkIn = new Date("2026-01-14T09:00:00Z");
    const row = { workDate, checkIn, status: "present", segments: [] };
    db.attendanceRecord.findMany.mockResolvedValueOnce([
      { ...row, checkOut: new Date("2026-01-14T15:00:00Z") },
      { ...row, checkOut: new Date("2026-01-14T17:00:00Z") },
      { ...row, checkOut: null },
      { ...row, status: "on_leave", checkOut: new Date("2026-01-14T17:00:00Z") },
    ]);

    const res = await callAverage();

    expect(resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ membershipId: "mem-1" }),
      "attendance.view",
    );
    expect(db.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          membershipId: { in: ["employee-1", "employee-2"] },
          workDate: { gte: new Date("2026-01-01"), lte: new Date("2026-01-31") },
        },
      }),
    );
    expect(res.body).toEqual({
      success: true,
      data: {
        averageMinutes: 420,
        totalMinutes: 840,
        daysCounted: 2,
        shiftMinutes: null,
        belowShift: false,
      },
    });
  });

  it("returns an empty average when the authorized roster is empty", async () => {
    directoryScopeFilter.mockResolvedValueOnce({ id: { in: [] } });
    db.attendanceRecord.findMany.mockResolvedValueOnce([]);

    const res = await callAverage();

    expect(db.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ membershipId: { in: [] } }),
      }),
    );
    expect(res.body).toMatchObject({
      success: true,
      data: { averageMinutes: null, daysCounted: 0 },
    });
  });

  it("requires attendance view permission for the team average", async () => {
    const res = await callAverage(["space.view"]);

    expect(res.statusCode).toBe(403);
    expect(db.attendanceRecord.findMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/org/attendance/export selected membership scope", () => {
  const callExport = async (query: Record<string, unknown> = {}) => {
    const res = makeRes();
    const next = vi.fn((err?: unknown) => {
      if (err) throw err;
    });
    handlerFor(attendanceRouter, "get", "/export")(
      {
        organizationId: "org-1",
        permissions: ["attendance.export"],
        query,
      } as never,
      res as never,
      next,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    return res;
  };

  it("keeps All Employees export on the existing authorized scope and date filters", async () => {
    directoryScopeFilter.mockResolvedValue({ id: { in: ["member-1", "member-2"] } });
    db.membership.findMany.mockResolvedValueOnce([{ id: "member-1" }, { id: "member-2" }]);
    const res = await callExport({ from: "2026-12-01", to: "2026-12-31" });
    expect(res.statusCode).toBe(200);
    expect(listRecordsForExport).toHaveBeenCalledWith({
      organizationId: "org-1",
      membershipIds: ["member-1", "member-2"],
      earlier: [],
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("intersects an individual selection with Attendance export scope", async () => {
    directoryScopeFilter.mockResolvedValue({ id: { in: ["member-1", "member-2"] } });
    db.membership.findMany.mockResolvedValueOnce([{ id: "member-1" }, { id: "member-2" }]);
    await callExport({ membershipId: "member-2" });
    expect(listRecordsForExport).toHaveBeenCalledWith({
      organizationId: "org-1",
      membershipIds: ["member-2"],
      earlier: [],
      from: undefined,
      to: undefined,
    });
  });

  it("returns no records for unauthorized or cross-organization membership IDs", async () => {
    directoryScopeFilter.mockResolvedValue({ id: { in: ["member-1"] } });
    db.membership.findMany.mockResolvedValueOnce([{ id: "member-1" }]);
    await callExport({ membershipId: "other-org-member" });
    expect(listRecordsForExport).toHaveBeenCalledWith({
      organizationId: "org-1",
      membershipIds: [],
      earlier: [],
      from: undefined,
      to: undefined,
    });
  });

  it("narrows even unrestricted export scope and rejects malformed selection values", async () => {
    directoryScopeFilter.mockResolvedValue(null);
    await callExport({ membershipId: "member-1" });
    expect(listRecordsForExport).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-1", membershipIds: ["member-1"] }),
    );
    listRecordsForExport.mockClear();
    const invalid = await callExport({ membershipId: ["member-1", "member-2"] });
    expect(invalid.statusCode).toBe(400);
    expect(listRecordsForExport).not.toHaveBeenCalled();
  });
});

describe("attendance regularization self-approval and SuperAdmin routes", () => {
  it("allows sole Entity Admin to approve and reject their own regularization request", async () => {
    db.membership.count.mockResolvedValue(1);
    const approveRes = await callDecide({ body: { decision: "approve" } });
    expect(approveRes.statusCode).toBe(200);

    const rejectRes = await callDecide({ body: { decision: "reject", decisionNote: "No" } });
    expect(rejectRes.statusCode).toBe(200);
    expect(decideRegularization).toHaveBeenCalledTimes(2);
  });

  it("blocks Entity Admin from approving or rejecting their own request when 2+ active admins exist", async () => {
    db.membership.count.mockResolvedValue(2);

    const approveRes = await callDecide({ body: { decision: "approve" } });
    expect(approveRes.statusCode).toBe(403);

    const rejectRes = await callDecide({ body: { decision: "reject", decisionNote: "No" } });
    expect(rejectRes.statusCode).toBe(403);
    expect(decideRegularization).not.toHaveBeenCalled();
  });

  it("allows eligible Platform SuperAdmin to process another user's regularization request", async () => {
    db.attendanceRegularizationRequest.findFirst.mockResolvedValueOnce({
      id: "reg-emp",
      organizationId: "org-1",
      membershipId: "mem-emp",
      status: "pending",
    });

    const res = await callDecide({
      params: { id: "reg-emp" },
      membershipId: "mem-sa",
      platformEntityAccessActive: true,
      user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
    });
    expect(res.statusCode).toBe(200);
    expect(decideRegularization).toHaveBeenCalledTimes(1);
  });

  it("gives ineligible Platform SuperAdmin no elevated bypass on their own request", async () => {
    db.attendanceRegularizationRequest.findFirst.mockResolvedValueOnce({
      id: "reg-sa",
      organizationId: "org-1",
      membershipId: "mem-sa",
      status: "pending",
    });

    const res = await callDecide({
      params: { id: "reg-sa" },
      membershipId: "mem-sa",
      membershipRole: "member",
      platformEntityAccessActive: false,
      user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
    });
    expect(res.statusCode).toBe(403);
    expect(decideRegularization).not.toHaveBeenCalled();
  });

  it("excludes own pending requests from GET /pending-approvals when 2+ admins exist", async () => {
    db.membership.count.mockResolvedValue(2);
    listPendingRegularizations.mockResolvedValueOnce([
      {
        id: "reg-own",
        membershipId: "mem-admin",
        status: "pending",
        proposedStatus: "present",
        proposedCheckIn: null,
        proposedCheckOut: null,
        reason: "Own",
        decisionNote: null,
        approvedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        record: { workDate: new Date("2026-01-14T00:00:00Z") },
      },
      {
        id: "reg-other",
        membershipId: "mem-emp",
        status: "pending",
        proposedStatus: "present",
        proposedCheckIn: null,
        proposedCheckOut: null,
        reason: "Other",
        decisionNote: null,
        approvedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        record: { workDate: new Date("2026-01-14T00:00:00Z") },
      },
    ]);

    const res = makeRes();
    const next = vi.fn((err?: unknown) => {
      if (err) throw err;
    });
    handlerFor(attendanceRouter, "get", "/pending-approvals")(
      {
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["attendance.approve"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
      } as never,
      res as never,
      next,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(res.statusCode).toBe(200);
    const data = (res.body as { data: Array<{ id: string }> }).data;
    expect(data.map((r) => r.id)).toEqual(["reg-other"]);
  });
});

describe("missed-checkout routes", () => {
  it("GET /missed-checkout returns null when no eligible record exists", async () => {
    getOldestMissedCheckout.mockResolvedValueOnce(null);
    const res = makeRes();
    const next = vi.fn((err?: unknown) => {
      if (err) throw err;
    });
    handlerFor(attendanceRouter, "get", "/missed-checkout")(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        permissions: ["space.view"],
      } as never,
      res as never,
      next,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: null });
  });

  it("GET /missed-checkout sends the fix-by day and that day's device punches", async () => {
    getOldestMissedCheckout.mockResolvedValueOnce({
      timeZone: "Asia/Kolkata",
      today: "2026-10-06",
      remainingCount: 1,
      fixBy: "2026-10-11",
      openCheckIn: new Date("2026-10-05T07:30:00.000Z"),
      punches: [
        { punchedAt: new Date("2026-10-05T03:30:00.000Z"), status: "processed" },
        { punchedAt: new Date("2026-10-05T07:00:00.000Z"), status: "processed" },
        { punchedAt: new Date("2026-10-05T07:30:00.000Z"), status: "processed" },
      ],
      record: {
        id: "rec-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        workDate: new Date("2026-10-05T00:00:00.000Z"),
        shiftTypeId: null,
        leaveRequestId: null,
        checkIn: new Date("2026-10-05T03:30:00.000Z"),
        checkOut: null,
        status: "present",
        statusNote: null,
        statusSource: "biometric",
        locked: false,
        createdAt: new Date("2026-10-05T03:30:00.000Z"),
        updatedAt: new Date("2026-10-05T07:30:00.000Z"),
        segments: [],
      },
    });
    const res = makeRes();
    const next = vi.fn((err?: unknown) => {
      if (err) throw err;
    });
    handlerFor(attendanceRouter, "get", "/missed-checkout")(
      { organizationId: "org-1", membershipId: "mem-1", permissions: ["space.view"] } as never,
      res as never,
      next,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const data = (res.body as { data: Record<string, unknown> }).data;
    expect(data.fixBy).toBe("2026-10-11");
    expect(data.openCheckIn).toBe("2026-10-05T07:30:00.000Z");
    expect(data.punches).toEqual([
      { punchedAt: "2026-10-05T03:30:00.000Z", status: "processed" },
      { punchedAt: "2026-10-05T07:00:00.000Z", status: "processed" },
      { punchedAt: "2026-10-05T07:30:00.000Z", status: "processed" },
    ]);
  });

  it("POST /missed-checkout passes authenticated membershipId and actor to submitMissedCheckout", async () => {
    submitMissedCheckout.mockResolvedValueOnce({
      timeZone: "Asia/Kolkata",
      today: "2026-10-06",
      record: {
        id: "rec-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        workDate: new Date("2026-10-05T00:00:00.000Z"),
        shiftTypeId: null,
        leaveRequestId: null,
        checkIn: new Date("2026-10-05T03:30:00.000Z"),
        checkOut: new Date("2026-10-05T12:30:00.000Z"),
        status: "present",
        statusNote: null,
        statusSource: "attendance_punch",
        locked: false,
        createdAt: new Date("2026-10-05T03:30:00.000Z"),
        updatedAt: new Date("2026-10-06T04:00:00.000Z"),
        segments: [
          {
            id: "seg-1",
            checkIn: new Date("2026-10-05T03:30:00.000Z"),
            checkOut: new Date("2026-10-05T12:30:00.000Z"),
            source: "web",
          },
        ],
      },
    });

    const res = makeRes();
    const next = vi.fn((err?: unknown) => {
      if (err) throw err;
    });
    handlerFor(attendanceRouter, "post", "/missed-checkout")(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        permissions: ["space.view"],
        user: { id: "user-1", firstName: "Test", lastName: "Actor" },
        body: {
          attendanceRecordId: "rec-1",
          checkOut: "2026-10-05T12:30:00.000Z",
          reason: "Forgot to punch out",
        },
      } as never,
      res as never,
      next,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(res.statusCode).toBe(200);
    expect(submitMissedCheckout).toHaveBeenCalledWith({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Test Actor",
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:30:00.000Z",
      reason: "Forgot to punch out",
    });
  });
});
