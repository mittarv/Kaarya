import { Readable } from "node:stream";
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    membership: { count: vi.fn(), findFirst: vi.fn() },
    employeeRequestType: { findFirst: vi.fn() },
    employeeRequest: {
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    employeeRequestEvent: { create: vi.fn() },
    employeeRequestComment: { create: vi.fn() },
    leaveRequest: { findFirst: vi.fn() },
    profileChangeRequest: { findFirst: vi.fn(), updateMany: vi.fn() },
    employeeDocument: { findFirst: vi.fn(), updateMany: vi.fn() },
    employeeIdentityDocument: { updateMany: vi.fn(), findFirst: vi.fn() },
    employeeProfile: { upsert: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  writeAuditLog: vi.fn(),
}));
vi.mock("./request-index.js", () => ({
  withRequestIndex: (_kind: string, fn: (...args: unknown[]) => unknown) => fn,
  reindexRequestSources: vi.fn().mockResolvedValue(undefined),
  reindexRequestSource: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../notifications/events/employee-requests.js", () => ({
  notifyEmployeeRequestAssigned: vi.fn(),
  notifyEmployeeRequestComment: vi.fn(),
  notifyEmployeeRequestSubmitted: vi.fn(),
  notifyEmployeeRequestUnderReview: vi.fn(),
  notifyEmployeeRequestApproved: vi.fn(),
  notifyEmployeeRequestRejected: vi.fn(),
  notifyEmployeeRequestWithdrawn: vi.fn(),
}));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: () => ({
    putObject: vi.fn(),
    deleteObject: vi.fn(),
  }),
}));

import { employeeRequestsRouter } from "./employee-requests.routes.js";

type Layer = {
  route?: {
    path?: string;
    methods?: Record<string, boolean>;
    stack?: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const postMyRequestHandler = () => {
  const layers = (employeeRequestsRouter as unknown as { stack: Layer[] }).stack;
  const layer = layers.find((entry) => entry.route?.path === "/" && entry.route?.methods?.post);
  if (!layer?.route?.stack?.length) {
    throw new Error("POST / route not found");
  }
  return layer.route.stack[layer.route.stack.length - 1]!.handle;
};

const buildMultipartRequest = (
  fields: Record<string, string>,
  overrides: {
    membershipId?: string;
    membershipRole?: string;
    platformEntityAccessActive?: boolean;
    user?: Record<string, unknown>;
  } = {},
) => {
  const boundary = "----vitestBoundary123";
  const parts = Object.entries(fields)
    .map(
      ([name, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    )
    .join("");
  const body = `${parts}--${boundary}--\r\n`;
  const stream = Readable.from([Buffer.from(body, "utf8")]) as unknown as Request;
  stream.headers = {
    "content-type": `multipart/form-data; boundary=${boundary}`,
  };
  Object.assign(stream, {
    organizationId: "org-1",
    membershipId: overrides.membershipId ?? "mem-1",
    membershipRole: overrides.membershipRole ?? "org_admin",
    platformEntityAccessActive: overrides.platformEntityAccessActive ?? false,
    user: overrides.user ?? {
      id: "user-1",
      email: "admin@example.com",
      firstName: "Sole",
      lastName: "Admin",
      isPlatformSuperadmin: false,
    },
  });
  return stream;
};

const callSubmitServiceRequest = async (opts: {
  responseDocumentRequired: boolean;
  membershipRole?: string;
  platformEntityAccessActive?: boolean;
  isPlatformSuperadmin?: boolean;
  extraFields?: Record<string, string>;
}) => {
  db.employeeRequestType.findFirst.mockResolvedValue({
    id: "rt-1",
    organizationId: "org-1",
    name: opts.responseDocumentRequired ? "Salary Certificate" : "General Inquiry",
    category: "hr_admin",
    reviewerPermission: "hr",
    isActive: true,
    responseDocumentRequired: opts.responseDocumentRequired,
  });

  let createdStatus = "pending";
  db.employeeRequest.create.mockImplementation(
    ({ data }: { data: { membershipId: string; status: string } }) => {
      createdStatus = data.status;
      return Promise.resolve({
        id: "er-1",
        reference: "REQ-0001",
        organizationId: "org-1",
        membershipId: data.membershipId,
        requestTypeId: "rt-1",
        details: "Need document",
        status: data.status,
        createdAt: new Date("2026-12-04T10:00:00.000Z"),
        updatedAt: new Date("2026-12-04T10:00:00.000Z"),
        requestType: {
          id: "rt-1",
          name: opts.responseDocumentRequired ? "Salary Certificate" : "General Inquiry",
          category: "hr_admin",
          reviewerPermission: "hr",
          responseDocumentRequired: opts.responseDocumentRequired,
        },
        attachments: [],
        events: [],
      });
    },
  );

  db.employeeRequest.findFirst.mockImplementation(({ where }: { where?: { id?: string } } = {}) => {
    if (where?.id === "er-1") {
      return Promise.resolve({
        id: "er-1",
        reference: "REQ-0001",
        organizationId: "org-1",
        membershipId: "mem-1",
        status: "pending",
        requestType: {
          id: "rt-1",
          name: opts.responseDocumentRequired ? "Salary Certificate" : "General Inquiry",
          category: "hr_admin",
          reviewerPermission: "hr",
          responseDocumentRequired: opts.responseDocumentRequired,
        },
        decidedBy: null,
        membership: { userId: "user-1", departmentId: null, reportsToMembershipId: null },
      });
    }
    return Promise.resolve(null);
  });

  db.employeeRequest.updateMany.mockImplementation(({ data }: { data: { status: string } }) => {
    createdStatus = data.status;
    return Promise.resolve({ count: 1 });
  });

  const req = buildMultipartRequest(
    {
      requestTypeId: "rt-1",
      details: "Test service request",
      ...opts.extraFields,
    },
    {
      membershipId: "mem-1",
      membershipRole: opts.membershipRole ?? "org_admin",
      platformEntityAccessActive: opts.platformEntityAccessActive ?? false,
      user: {
        id: "user-1",
        email: "user@example.com",
        firstName: "Test",
        lastName: "User",
        isPlatformSuperadmin: opts.isPlatformSuperadmin ?? false,
      },
    },
  );

  let statusCode = 200;
  let payload: { success: boolean; data?: { status: string; membershipId: string } } | undefined;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: typeof payload) {
      payload = data;
      return this;
    },
  } as unknown as Response;

  await postMyRequestHandler()(req, res);
  return { statusCode, payload, persistedStatus: createdStatus };
};

beforeEach(() => {
  vi.clearAllMocks();
  db.membership.findFirst.mockResolvedValue({
    id: "mem-1",
    organizationId: "org-1",
    employmentStatus: "active",
  });
  db.user.findUnique.mockResolvedValue({ firstName: "Test", lastName: "User" });
});

describe("POST /api/org/my-requests end-to-end approval policy & responseDocumentRequired", () => {
  it("Case 1: auto-approves sole Entity Admin own request when responseDocumentRequired = false", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    const res = await callSubmitServiceRequest({ responseDocumentRequired: false });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("approved");
    expect(res.persistedStatus).toBe("approved");
    expect(db.employeeRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "approved" }),
      }),
    );
  });

  it("Case 2: keeps sole Entity Admin own request pending when responseDocumentRequired = true", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    const res = await callSubmitServiceRequest({ responseDocumentRequired: true });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Case 3: auto-approves eligible PSA own request when responseDocumentRequired = false", async () => {
    const res = await callSubmitServiceRequest({
      responseDocumentRequired: false,
      membershipRole: "member",
      platformEntityAccessActive: true,
      isPlatformSuperadmin: true,
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("approved");
    expect(res.persistedStatus).toBe("approved");
  });

  it("Case 4: keeps eligible PSA own request pending when responseDocumentRequired = true", async () => {
    const res = await callSubmitServiceRequest({
      responseDocumentRequired: true,
      membershipRole: "member",
      platformEntityAccessActive: true,
      isPlatformSuperadmin: true,
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Case 5: keeps multi-admin Entity Admin own request pending when responseDocumentRequired = false", async () => {
    db.membership.count.mockResolvedValueOnce(2);
    const res = await callSubmitServiceRequest({ responseDocumentRequired: false });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Case 6: keeps multi-admin Entity Admin own request pending when responseDocumentRequired = true", async () => {
    db.membership.count.mockResolvedValueOnce(2);
    const res = await callSubmitServiceRequest({ responseDocumentRequired: true });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Case 7: keeps normal employee own request pending when responseDocumentRequired = false", async () => {
    const res = await callSubmitServiceRequest({
      responseDocumentRequired: false,
      membershipRole: "member",
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Case 8: keeps normal employee own request pending when responseDocumentRequired = true", async () => {
    const res = await callSubmitServiceRequest({
      responseDocumentRequired: true,
      membershipRole: "member",
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.status).toBe("pending");
    expect(res.persistedStatus).toBe("pending");
    expect(db.employeeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("Cases 9 & 10: ignores any membershipId form field and always binds request owner to req.membershipId", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    const res = await callSubmitServiceRequest({
      responseDocumentRequired: false,
      extraFields: { membershipId: "mem-other" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload?.data?.membershipId).toBe("mem-1");
  });
});

describe("POST /api/org/my-requests/:id/withdraw", () => {
  const withdrawHandler = () => {
    const layers = (employeeRequestsRouter as unknown as { stack: Layer[] }).stack;
    const layer = layers.find(
      (entry) => entry.route?.path === "/:id/withdraw" && entry.route?.methods?.post,
    );
    if (!layer?.route?.stack?.length) {
      throw new Error("POST /:id/withdraw route not found");
    }
    return layer.route.stack[layer.route.stack.length - 1]!.handle;
  };

  const callWithdraw = async (id: string) => {
    const req = {
      params: { id },
      organizationId: "org-1",
      membershipId: "mem-1",
      user: { id: "user-1", firstName: "Test", lastName: "User" },
    } as unknown as Request;

    let statusCode = 200;
    let payload: Record<string, unknown> | undefined;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: Record<string, unknown>) {
        payload = body;
        return this;
      },
    } as unknown as Response;

    await withdrawHandler()(req, res);
    return { statusCode, payload };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.employeeRequest.findFirst.mockResolvedValue(null);
    db.leaveRequest.findFirst.mockResolvedValue(null);
    db.profileChangeRequest.findFirst.mockResolvedValue(null);
    db.employeeDocument.findFirst.mockResolvedValue(null);
    db.employeeDocument.updateMany.mockResolvedValue({ count: 1 });
    db.employeeIdentityDocument.updateMany.mockResolvedValue({ count: 1 });
    db.employeeIdentityDocument.findFirst.mockResolvedValue(null);
    db.employeeProfile.upsert.mockResolvedValue({});
    db.user.findUnique.mockResolvedValue({ firstName: "Test", lastName: "User" });
  });

  it("withdraws a pending document verification request by bare documentId", async () => {
    db.employeeDocument.findFirst.mockResolvedValueOnce({
      id: "doc-12345678",
      organizationId: "org-1",
      membershipId: "mem-1",
      documentType: "bank_statutory",
      title: "PAN",
      verificationStatus: "pending",
    });

    const res = await callWithdraw("doc-12345678");
    expect(res.statusCode).toBe(200);
    expect(res.payload).toMatchObject({
      success: true,
      data: { id: "doc-12345678", status: "withdrawn" },
    });
  });

  it("withdraws a pending document verification request with doc_ prefix", async () => {
    db.employeeDocument.findFirst.mockResolvedValueOnce({
      id: "12345678-uuid",
      organizationId: "org-1",
      membershipId: "mem-1",
      documentType: "identity_document",
      title: "Passport",
      verificationStatus: "pending",
    });

    const res = await callWithdraw("doc_12345678-uuid");
    expect(res.statusCode).toBe(200);
    expect(db.employeeDocument.findFirst).toHaveBeenCalledWith({
      where: { id: "12345678-uuid", organizationId: "org-1", membershipId: "mem-1" },
    });
    expect(res.payload).toMatchObject({
      success: true,
      data: { id: "12345678-uuid", status: "withdrawn" },
    });
  });

  it("returns 404 when document does not exist or belongs to another employee", async () => {
    const res = await callWithdraw("doc_other-emp");
    expect(res.statusCode).toBe(404);
  });

  it("returns 400 when document is already withdrawn", async () => {
    db.employeeDocument.findFirst.mockResolvedValueOnce({
      id: "doc-withdrawn",
      organizationId: "org-1",
      membershipId: "mem-1",
      documentType: "bank_statutory",
      title: "Aadhaar",
      verificationStatus: "withdrawn",
    });

    const res = await callWithdraw("doc-withdrawn");
    expect(res.statusCode).toBe(400);
  });

  it("preserves existing profile change withdrawal", async () => {
    db.profileChangeRequest.findFirst.mockResolvedValueOnce({
      id: "pc-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      section: "personal",
      status: "pending",
    });
    db.profileChangeRequest.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await callWithdraw("prof_pc-1");
    expect(res.statusCode).toBe(200);
    expect(res.payload).toMatchObject({
      success: true,
      data: { id: "pc-1", status: "withdrawn" },
    });
  });
});
