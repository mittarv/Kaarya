import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockEmployeeAccess, mockForm16Service } = vi.hoisted(() => {
  const mockPrisma = {
    membership: { findFirst: vi.fn(), findMany: vi.fn() },
    taxDocument: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    taxDocumentUploadBatch: { findFirst: vi.fn(), updateMany: vi.fn() },
  };
  const mockEmployeeAccess = {
    loadDirectoryViewer: vi.fn(),
    resolvePermissionScope: vi.fn(),
    directoryScopeFilter: vi.fn(),
    ensureMemberAccessible: vi.fn(),
    memberInDirectoryScope: vi.fn(),
    widerScope: (left: string, right: string) => {
      const rank: Record<string, number> = {
        SELF: 0,
        TEAM: 1,
        DEPARTMENT: 2,
        ENTITY: 3,
        ORGANIZATION: 4,
      };
      return rank[left] >= rank[right] ? left : right;
    },
  };
  const mockForm16Service = {
    listForm16Overview: vi.fn(),
    loadEmployeeForm16History: vi.fn(),
    publishForm16Drafts: vi.fn(),
    withdrawForm16: vi.fn(),
    discardForm16Draft: vi.fn(),
    loadForm16Batch: vi.fn(),
    serializeForm16Batch: vi.fn(),
    confirmForm16Batch: vi.fn(),
    updateForm16BatchFile: vi.fn(),
    cancelStaleForm16Batches: vi.fn(),
    createForm16Batch: vi.fn(),
    cancelForm16Batch: vi.fn(),
    loadForm16Employees: vi.fn(),
  };
  return { mockPrisma, mockEmployeeAccess, mockForm16Service };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: mockPrisma }));
vi.mock("../../lib/employee-access.js", () => mockEmployeeAccess);
vi.mock("./form16.service.js", () => mockForm16Service);
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test User",
  writeAuditLog: vi.fn(),
}));
vi.mock("../notifications/events/form16.js", () => ({
  notifyForm16Published: vi.fn(),
  notifyForm16PublishSummary: vi.fn(),
}));

import form16Router from "./form16.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: string, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method.toLowerCase()],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const makeRes = () => {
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
    setHeader: vi.fn(),
    send: vi.fn(),
  };
  return res;
};

describe("form16.routes directory scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEmployeeAccess.loadDirectoryViewer.mockResolvedValue({
      membershipId: "viewer-mem-1",
      userId: "viewer-u-1",
      departmentId: "dept-1",
      roleSlug: "manager",
      designationId: null,
    });
    mockEmployeeAccess.resolvePermissionScope.mockResolvedValue("DEPARTMENT");
    mockEmployeeAccess.directoryScopeFilter.mockResolvedValue({ departmentId: "dept-1" });
    mockEmployeeAccess.memberInDirectoryScope.mockResolvedValue(true);
  });

  it("GET / resolves form16.manage when caller only holds manage permission", async () => {
    mockForm16Service.listForm16Overview.mockResolvedValueOnce({
      summary: {},
      departments: [],
      rows: [],
    });

    const handler = handlerFor(form16Router, "get", "/");
    const res = makeRes();
    await handler(
      {
        organizationId: "org-1",
        query: { financialYear: "2025-26" },
        user: { id: "u-1" },
        permissions: ["form16.manage"],
      } as never,
      res as never,
    );

    expect(mockEmployeeAccess.resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "form16.manage",
    );
    expect(mockEmployeeAccess.resolvePermissionScope).not.toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "form16.view",
    );
    expect(mockForm16Service.listForm16Overview).toHaveBeenCalledWith(
      "org-1",
      "2025-26",
      expect.anything(),
      { departmentId: "dept-1" },
    );
  });

  it("GET / resolves form16.view when caller holds view permission", async () => {
    mockForm16Service.listForm16Overview.mockResolvedValueOnce({
      summary: {},
      departments: [],
      rows: [],
    });

    const handler = handlerFor(form16Router, "get", "/");
    const res = makeRes();
    await handler(
      {
        organizationId: "org-1",
        query: { financialYear: "2025-26" },
        user: { id: "u-1" },
        permissions: ["form16.view"],
      } as never,
      res as never,
    );

    expect(mockEmployeeAccess.resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "form16.view",
    );
    expect(mockForm16Service.listForm16Overview).toHaveBeenCalledWith(
      "org-1",
      "2025-26",
      expect.anything(),
      { departmentId: "dept-1" },
    );
  });

  it("GET /employees/:membershipId enforces directory scope on read", async () => {
    mockPrisma.membership.findFirst.mockResolvedValueOnce({
      id: "mem-2",
      userId: "u-2",
      departmentId: "dept-2",
      reportsToMembershipId: null,
    });
    mockEmployeeAccess.memberInDirectoryScope.mockResolvedValueOnce(false);

    const handler = handlerFor(form16Router, "get", "/employees/:membershipId");
    const res = makeRes();
    await handler(
      {
        organizationId: "org-1",
        params: { membershipId: "mem-2" },
        query: { financialYear: "2025-26" },
        user: { id: "u-1" },
        permissions: ["form16.manage"],
      } as never,
      res as never,
    );

    expect(mockEmployeeAccess.resolvePermissionScope).toHaveBeenCalledWith(
      "org-1",
      expect.anything(),
      "form16.manage",
    );
    expect(res.statusCode).toBe(403);
    expect(mockForm16Service.loadEmployeeForm16History).not.toHaveBeenCalled();
  });

  it("POST /documents/publish rejects drafts outside caller's directory scope even when batchId is sent", async () => {
    mockPrisma.taxDocument.findMany.mockResolvedValueOnce([
      { id: "in-scope-doc" }, // only 1 of 2 is in scope
    ]);

    const handler = handlerFor(form16Router, "post", "/documents/publish");
    const res = makeRes();

    await expect(
      handler(
        {
          organizationId: "org-1",
          body: { batchId: "batch-1", documentIds: ["in-scope-doc", "out-of-scope-doc"] },
          user: { id: "u-1" },
          permissions: ["form16.manage"],
        } as never,
        res as never,
      ),
    ).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("outside your management scope"),
    });

    expect(mockForm16Service.publishForm16Drafts).not.toHaveBeenCalled();
  });
});
