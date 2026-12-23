import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockWriteAuditLog, mockReindexRequestSource } = vi.hoisted(() => ({
  mockPrisma: {
    membership: { findFirst: vi.fn() },
    taxDocument: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    taxDocumentRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  mockWriteAuditLog: vi.fn(),
  mockReindexRequestSource: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Employee",
  writeAuditLog: mockWriteAuditLog,
}));
vi.mock("../employees/request-index.js", () => ({
  reindexRequestSource: mockReindexRequestSource,
}));
vi.mock("../notifications/events/form16.js", () => ({
  notifyForm16Requested: vi.fn(),
}));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: vi.fn(),
}));

import meForm16Router from "./me-form16.routes.js";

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

const callWithdraw = async (id: string, membershipId = "mem-1") => {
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
  const req = {
    params: { id },
    organizationId: "org-1",
    membershipId,
    user: { id: "user-1", firstName: "Test", lastName: "Employee" },
  };
  await handlerFor(
    meForm16Router,
    "post",
    "/requests/:id/withdraw",
  )(req as unknown as Request, res as unknown as Response);
  return res;
};

describe("POST /api/org/me/form16/requests/:id/withdraw", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("withdraws an open Form 130 request owned by the employee", async () => {
    mockPrisma.taxDocumentRequest.findFirst.mockResolvedValue({
      id: "tdr-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      financialYear: "2025-26",
      status: "open",
    });
    mockPrisma.taxDocumentRequest.updateMany.mockResolvedValue({ count: 1 });

    const res = await callWithdraw("tdr-1");

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: "Form 130 request has been withdrawn.",
      data: { id: "tdr-1", status: "withdrawn" },
    });
    expect(mockPrisma.taxDocumentRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "tdr-1", organizationId: "org-1", membershipId: "mem-1", status: "open" },
      data: { status: "withdrawn" },
    });
    expect(mockWriteAuditLog).toHaveBeenCalledTimes(1);
    expect(mockReindexRequestSource).toHaveBeenCalledWith("org-1", "form16", "tdr-1");
  });

  it("throws 404 when the Form 130 request does not exist or belongs to another member", async () => {
    mockPrisma.taxDocumentRequest.findFirst.mockResolvedValue(null);

    await expect(callWithdraw("missing-id")).rejects.toMatchObject({
      status: 404,
      message: "Form 130 request not found.",
    });
    expect(mockPrisma.taxDocumentRequest.updateMany).not.toHaveBeenCalled();
  });

  it.each(["withdrawn", "fulfilled"])(
    "throws 409 when the Form 130 request is already %s",
    async (status) => {
      mockPrisma.taxDocumentRequest.findFirst.mockResolvedValue({
        id: "tdr-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        financialYear: "2025-26",
        status,
      });

      await expect(callWithdraw("tdr-1")).rejects.toMatchObject({
        status: 409,
        code: "form16_request_not_open",
        message: "Only open Form 130 requests can be withdrawn.",
      });
      expect(mockPrisma.taxDocumentRequest.updateMany).not.toHaveBeenCalled();
    },
  );

  it("throws 409 when a concurrent update claims the row first", async () => {
    mockPrisma.taxDocumentRequest.findFirst.mockResolvedValue({
      id: "tdr-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      financialYear: "2025-26",
      status: "open",
    });
    mockPrisma.taxDocumentRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(callWithdraw("tdr-1")).rejects.toMatchObject({
      status: 409,
      code: "form16_request_not_open",
    });
    expect(mockWriteAuditLog).not.toHaveBeenCalled();
  });
});
