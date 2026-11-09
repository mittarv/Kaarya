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
  });

  it("GET / passes directory scope filter to listForm16Overview", async () => {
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

  it("GET /employees/:membershipId enforces ensureMemberAccessible", async () => {
    mockPrisma.membership.findFirst.mockResolvedValueOnce({
      id: "mem-2",
      userId: "u-2",
      departmentId: "dept-2",
      reportsToMembershipId: null,
    });
    mockEmployeeAccess.ensureMemberAccessible.mockImplementationOnce(
      (_req: unknown, res: Response) => {
        res.status(403).json({ success: false, message: "You do not have access to this person." });
        return null;
      },
    );

    const handler = handlerFor(form16Router, "get", "/employees/:membershipId");
    const res = makeRes();
    await handler(
      {
        organizationId: "org-1",
        params: { membershipId: "mem-2" },
        query: { financialYear: "2025-26" },
        user: { id: "u-1" },
      } as never,
      res as never,
    );

    expect(mockEmployeeAccess.ensureMemberAccessible).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ id: "mem-2" }),
      "form16.view",
    );
    expect(res.statusCode).toBe(403);
    expect(mockForm16Service.loadEmployeeForm16History).not.toHaveBeenCalled();
  });

  it("POST /documents/publish rejects drafts outside caller's directory scope", async () => {
    mockPrisma.taxDocument.findMany.mockResolvedValueOnce([
      { id: "in-scope-doc" }, // only 1 of 2 is in scope
    ]);

    const handler = handlerFor(form16Router, "post", "/documents/publish");
    const res = makeRes();

    await expect(
      handler(
        {
          organizationId: "org-1",
          body: { documentIds: ["in-scope-doc", "out-of-scope-doc"] },
          user: { id: "u-1" },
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
