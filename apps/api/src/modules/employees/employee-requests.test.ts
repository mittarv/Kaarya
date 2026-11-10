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
    employeeRequestType: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([mockRequestType]),
      findFirst: vi.fn().mockResolvedValue(mockRequestType),
      createMany: vi.fn().mockResolvedValue({ count: 15 }),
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
} from "./employee-requests.service.js";

describe("employee-requests.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("seedDefaultRequestTypes and getActiveRequestTypes", () => {
    it("seeds default request types if none exist", async () => {
      mocks.mockPrisma.employeeRequestType.count.mockResolvedValueOnce(0);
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
});
