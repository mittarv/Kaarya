import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const mockRequestType = {
    id: "type-1",
    organizationId: "org-1",
    name: "Employment verification letter",
    category: "hr_admin",
    description: "Verification letter",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
    status: "active",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const mockEmployeeRequest = {
    id: "req-1",
    organizationId: "org-1",
    reference: "REQ-2026-00001",
    membershipId: "mem-1",
    requestTypeId: "type-1",
    details: "Need letter for bank loan",
    addressedTo: "HDFC Bank",
    requiredBy: new Date("2026-12-01"),
    financialYear: null,
    status: "pending",
    assignedToMembershipId: null,
    decidedByUserId: null,
    decidedAt: null,
    decisionReason: null,
    createdAt: new Date("2026-02-01T10:00:00.000Z"),
    updatedAt: new Date("2026-02-01T10:00:00.000Z"),
    requestType: mockRequestType,
    assignedTo: null,
    decidedBy: null,
    attachments: [],
    comments: [],
    events: [],
    _count: { comments: 0, attachments: 0 },
  };

  const mockBlobStorage = {
    putObject: vi.fn().mockResolvedValue(undefined),
    getObject: vi.fn().mockResolvedValue(Buffer.from("dummy-file-content")),
    deleteObject: vi.fn().mockResolvedValue(undefined),
  };

  const mockPrisma = {
    $transaction: vi
      .fn()
      .mockImplementation((cb: (tx: unknown) => Promise<unknown>) => cb(mockPrisma)),
    employeeRequestType: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([mockRequestType]),
      findFirst: vi.fn().mockResolvedValue(mockRequestType),
      createMany: vi.fn().mockResolvedValue({ count: 15 }),
      create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...mockRequestType,
          ...data,
          id: "type-new",
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      ),
      update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...mockRequestType,
          ...data,
          updatedAt: new Date(),
        }),
      ),
      delete: vi.fn().mockResolvedValue({ id: "type-1" }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    employeeRequest: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([mockEmployeeRequest]),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...mockEmployeeRequest,
          ...data,
          id: "req-new",
          createdAt: new Date(),
          updatedAt: new Date(),
          requestType: mockRequestType,
          attachments: [],
          events: [],
        }),
      ),
      update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...mockEmployeeRequest,
          ...data,
          updatedAt: new Date(),
        }),
      ),
    },
    employeeRequestComment: {
      create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: "comm-1",
          ...data,
          createdAt: new Date(),
          author: { id: "u-1", firstName: "Alice", lastName: "Smith", avatarUrl: null },
          attachments: [],
        }),
      ),
    },
    employeeRequestAttachment: {
      create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: data.id ?? "att-resp",
          ...data,
          createdAt: new Date(),
        }),
      ),
      findFirst: vi.fn().mockResolvedValue({
        id: "att-1",
        fileName: "proof.pdf",
        mimeType: "application/pdf",
        fileSize: 1024,
        storageKey: "storage-att.pdf",
        request: {
          organizationId: "org-1",
          membershipId: "mem-1",
          reference: "REQ-2026-00001",
        },
      }),
    },
    employeeRequestEvent: {
      create: vi.fn().mockResolvedValue({ id: "evt-1" }),
    },
    requestIndex: {
      upsert: vi.fn().mockResolvedValue({ id: "idx-1" }),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    compOffRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceRegularizationRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employeeDocument: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({ id: "doc-1", verificationStatus: "pending" }),
    },
    profileChangeRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    reimbursementClaim: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    exitCase: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    taxDocumentRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    taxDocument: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    membership: {
      findFirst: vi.fn().mockResolvedValue({
        id: "mem-1",
        userId: "u-1",
        user: { firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ firstName: "Alice", lastName: "Smith" }),
    },
  };

  return {
    mockRequestType,
    mockEmployeeRequest,
    mockBlobStorage,
    mockPrisma,
  };
});

vi.mock("../../lib/prisma.js", () => ({ prisma: mocks.mockPrisma }));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: () => mocks.mockBlobStorage,
}));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Alice Smith",
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../notifications/events/employee-requests.js", () => ({
  notifyEmployeeRequestSubmitted: vi.fn(),
  notifyEmployeeRequestUnderReview: vi.fn(),
  notifyEmployeeRequestComment: vi.fn(),
  notifyEmployeeRequestApproved: vi.fn(),
  notifyEmployeeRequestRejected: vi.fn(),
  notifyEmployeeRequestWithdrawn: vi.fn(),
}));
vi.mock("../../lib/employee-documents.js", () => ({
  allowedDocumentMime: (mime: string) =>
    ["application/pdf", "image/jpeg", "image/png"].includes(mime.toLowerCase()),
  supersedeEmployeeDocument: vi.fn().mockResolvedValue({
    id: "doc-1",
    verificationStatus: "pending",
    fileName: "new-doc.pdf",
    title: "Passport",
  }),
}));

import {
  createServiceRequest,
  getNextReferenceNumber,
  getActiveRequestTypes,
  getUnifiedMyRequests,
  withdrawServiceRequest,
  addServiceRequestComment,
  seedDefaultRequestTypes,
  startReviewServiceRequest,
  assignServiceRequest,
  approveServiceRequest,
  rejectServiceRequest,
  createRequestType,
  updateRequestType,
  deleteRequestType,
} from "./employee-requests.service.js";

describe("employee-requests.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("seedDefaultRequestTypes and getActiveRequestTypes", () => {
    it("seeds default request types if none exist", async () => {
      mocks.mockPrisma.employeeRequestType.findMany.mockResolvedValueOnce([]);
      await seedDefaultRequestTypes("org-empty");
      expect(mocks.mockPrisma.employeeRequestType.createMany).toHaveBeenCalledTimes(1);
    });

    it("returns active request types", async () => {
      const types = await getActiveRequestTypes("org-1");
      expect(types).toHaveLength(1);
      expect(types[0].name).toBe("Employment verification letter");
    });
  });

  describe("getNextReferenceNumber", () => {
    it("generates REQ-YYYY-00001 when no prior request exists", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(null);
      const ref = await getNextReferenceNumber("org-1");
      const year = new Date().getFullYear();
      expect(ref).toBe(`REQ-${year}-00001`);
    });

    it("increments sequential number", async () => {
      const year = new Date().getFullYear();
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        reference: `REQ-${year}-00042`,
      });
      const ref = await getNextReferenceNumber("org-1");
      expect(ref).toBe(`REQ-${year}-00043`);
    });
  });

  describe("createServiceRequest", () => {
    it("validates missing details", async () => {
      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: "",
        }),
      ).rejects.toThrow("Details / purpose is required.");
    });

    it("validates required addressedTo when request type needs it", async () => {
      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: "Need letter",
          addressedTo: "",
        }),
      ).rejects.toThrow('"Addressed to" is required for this request type.');
    });

    it("validates requiredBy date not in the past", async () => {
      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: "Need letter",
          addressedTo: "Consulate",
          requiredBy: "2020-01-01",
        }),
      ).rejects.toThrow('"Required by" date cannot be in the past.');
    });

    it("blocks duplicate open request when allowMultipleOpen is false", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        id: "req-existing",
        reference: "REQ-2026-00010",
      });

      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: "Another letter",
          addressedTo: "Embassy",
          requiredBy: "2026-12-31",
        }),
      ).rejects.toThrow("You already have an open request of this type (REQ-2026-00010).");
    });

    it("creates a new request with pending status", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(null);
      const res = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: "Letter for passport renewal",
        addressedTo: "Passport Seva Kendra",
        requiredBy: "2026-12-31",
      });

      expect(res.status).toBe("pending");
      expect(mocks.mockPrisma.employeeRequest.create).toHaveBeenCalledTimes(1);
    });
  });

  describe("getUnifiedMyRequests", () => {
    it("aggregates service requests and maps common status", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([
        {
          ...mocks.mockEmployeeRequest,
          status: "pending",
        },
      ]);
      mocks.mockPrisma.leaveRequest.findMany.mockResolvedValueOnce([
        {
          id: "lv-1",
          organizationId: "org-1",
          membershipId: "mem-1",
          leaveTypeId: "lt-1",
          leaveType: { name: "Sick" },
          startDate: new Date("2026-03-01"),
          endDate: new Date("2026-03-02"),
          dayCount: "2",
          status: "approved",
          reason: "Fever",
          approvedBy: { user: { firstName: "Bob", lastName: "Approver" } },
          decisionNote: "Get well soon",
          createdAt: new Date("2026-02-28"),
          updatedAt: new Date("2026-02-28"),
        },
      ]);

      const res = await getUnifiedMyRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        status: "all",
      });

      expect(res.total).toBe(2);
      expect(res.counts.all).toBe(2);
      expect(res.counts.open).toBe(1);
      expect(res.counts.approved).toBe(1);
      expect(res.items[0].reference).toBe("LV-LV-1");
      expect(res.items[1].reference).toBe("REQ-2026-00001");
    });

    it("filters by status open", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([
        {
          ...mocks.mockEmployeeRequest,
          status: "pending",
        },
      ]);
      mocks.mockPrisma.leaveRequest.findMany.mockResolvedValueOnce([
        {
          id: "lv-1",
          organizationId: "org-1",
          membershipId: "mem-1",
          leaveTypeId: "lt-1",
          leaveType: { name: "Sick" },
          startDate: new Date("2026-03-01"),
          endDate: new Date("2026-03-02"),
          dayCount: "2",
          status: "approved",
          reason: "Fever",
          approvedBy: null,
          decisionNote: null,
          createdAt: new Date("2026-02-28"),
          updatedAt: new Date("2026-02-28"),
        },
      ]);

      const res = await getUnifiedMyRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        status: "open",
      });

      expect(res.items).toHaveLength(1);
      expect(res.items[0].sourceType).toBe("service_request");
    });
  });

  describe("withdrawServiceRequest", () => {
    it("successfully withdraws a pending request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "pending",
      });

      const updated = await withdrawServiceRequest("org-1", "mem-1", "u-1", "req-1");
      expect(updated.status).toBe("withdrawn");
      expect(mocks.mockPrisma.employeeRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "req-1" },
          data: expect.objectContaining({ status: "withdrawn" }),
        }),
      );
    });

    it("blocks withdrawal if status is not pending", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "under_review",
      });

      await expect(withdrawServiceRequest("org-1", "mem-1", "u-1", "req-1")).rejects.toThrow(
        "Requests can only be withdrawn while Pending.",
      );
    });
  });

  describe("addServiceRequestComment", () => {
    it("adds comment to an open request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "under_review",
      });

      const comment = await addServiceRequestComment({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestId: "req-1",
        body: "Uploaded the revised document.",
      });

      expect(comment.body).toBe("Uploaded the revised document.");
      expect(mocks.mockPrisma.employeeRequestComment.create).toHaveBeenCalledTimes(1);
    });

    it("blocks comment if request is already approved or closed", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "approved",
      });

      await expect(
        addServiceRequestComment({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestId: "req-1",
          body: "Trying to comment after approval",
        }),
      ).rejects.toThrow("Comments can only be added to open requests.");
    });
  });

  describe("startReviewServiceRequest", () => {
    it("moves pending request to under_review", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "pending",
      });

      const updated = await startReviewServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewerUserId: "u-2",
        reviewerMembershipId: "mem-2",
      });

      expect(updated.success).toBe(true);
      expect(mocks.mockPrisma.employeeRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "req-1" },
          data: expect.objectContaining({ status: "under_review" }),
        }),
      );
    });

    it("throws error if request is not pending", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "under_review",
      });

      await expect(
        startReviewServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewerUserId: "u-2",
          reviewerMembershipId: "mem-2",
        }),
      ).rejects.toThrow("This request is already under review.");
    });
  });

  describe("assignServiceRequest", () => {
    it("assigns request to a reviewer membership", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
      });

      const updated = await assignServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        assigneeMembershipId: "mem-reviewer",
        actorUserId: "u-2",
      });

      expect(mocks.mockPrisma.employeeRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "req-1" },
          data: expect.objectContaining({
            assignedToMembershipId: "mem-reviewer",
          }),
        }),
      );
      expect(updated.success).toBe(true);
    });
  });

  describe("approveServiceRequest", () => {
    it("blocks reviewer from approving their own request (self-approval prevention)", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-self",
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewerUserId: "u-self",
          reviewerMembershipId: "mem-self",
        }),
      ).rejects.toThrow("You cannot approve your own request.");
    });

    it("requires response document when request type specifies responseDocumentRequired", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-1",
        requestType: {
          ...mocks.mockRequestType,
          responseDocumentRequired: true,
        },
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewerUserId: "u-reviewer",
          reviewerMembershipId: "mem-reviewer",
        }),
      ).rejects.toThrow("A response document is required to approve this request type.");
    });

    it("approves request and stores response file when provided", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-1",
        requestType: {
          ...mocks.mockRequestType,
          responseDocumentRequired: true,
        },
      });

      const res = await approveServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewerUserId: "u-reviewer",
        reviewerMembershipId: "mem-reviewer",
        responseFile: {
          fileName: "signed-letter.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("test-pdf-content"),
        },
      });

      expect(res.success).toBe(true);
      expect(mocks.mockBlobStorage.putObject).toHaveBeenCalled();
      expect(mocks.mockPrisma.employeeRequestAttachment.create).toHaveBeenCalled();
    });
  });

  describe("rejectServiceRequest", () => {
    it("blocks reviewer from rejecting their own request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-self",
      });

      await expect(
        rejectServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewerUserId: "u-self",
          reviewerMembershipId: "mem-self",
          reason: "Testing self-rejection",
        }),
      ).rejects.toThrow("You cannot reject your own request.");
    });

    it("enforces mandatory rejection reason", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-1",
      });

      await expect(
        rejectServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewerUserId: "u-reviewer",
          reviewerMembershipId: "mem-reviewer",
          reason: "   ",
        }),
      ).rejects.toThrow("Rejection reason is required.");
    });

    it("rejects request and records reason", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-1",
      });

      const res = await rejectServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewerUserId: "u-reviewer",
        reviewerMembershipId: "mem-reviewer",
        reason: "Insufficient documents provided.",
      });

      expect(res.success).toBe(true);
      expect(mocks.mockPrisma.employeeRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "req-1" },
          data: expect.objectContaining({
            status: "rejected",
            decisionReason: "Insufficient documents provided.",
          }),
        }),
      );
    });
  });

  describe("Request Types catalog management", () => {
    it("creates a new request type", async () => {
      const created = await createRequestType({
        organizationId: "org-1",
        name: "Custom Letter Request",
        category: "hr_admin",
        reviewerPermission: "hr",
        attachmentRequired: true,
        needsAddressedTo: true,
        needsRequiredBy: false,
        needsFinancialYear: false,
        responseDocumentRequired: true,
        allowMultipleOpen: false,
      });

      expect(created.name).toBe("Custom Letter Request");
      expect(mocks.mockPrisma.employeeRequestType.create).toHaveBeenCalled();
    });

    it("updates existing request type", async () => {
      mocks.mockPrisma.employeeRequestType.findFirst.mockResolvedValueOnce({
        ...mocks.mockRequestType,
      });

      const updated = await updateRequestType({
        organizationId: "org-1",
        id: "type-1",
        name: "Updated Letter Request",
      });

      expect(mocks.mockPrisma.employeeRequestType.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "type-1" },
          data: expect.objectContaining({ name: "Updated Letter Request" }),
        }),
      );
      expect(updated).toBeDefined();
    });

    it("soft-deactivates request type if active requests exist", async () => {
      mocks.mockPrisma.employeeRequestType.findFirst.mockResolvedValueOnce({
        ...mocks.mockRequestType,
        _count: { requests: 5 },
      });

      const result = await deleteRequestType("org-1", "type-1", "u-1");
      expect(result.deactivated).toBe(true);
      expect(mocks.mockPrisma.employeeRequestType.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "type-1" },
          data: { status: "inactive" },
        }),
      );
      expect(mocks.mockPrisma.employeeRequestType.delete).not.toHaveBeenCalled();
    });

    it("hard-deletes request type if 0 requests exist", async () => {
      mocks.mockPrisma.employeeRequestType.findFirst.mockResolvedValueOnce({
        ...mocks.mockRequestType,
        _count: { requests: 0 },
      });

      const result = await deleteRequestType("org-1", "type-1", "u-1");
      expect(result.deleted).toBe(true);
      expect(mocks.mockPrisma.employeeRequestType.delete).toHaveBeenCalledWith({
        where: { id: "type-1" },
      });
    });
  });
});
