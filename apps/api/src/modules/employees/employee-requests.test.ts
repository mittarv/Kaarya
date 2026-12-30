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
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue(null),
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
    leaveSettings: {
      findUnique: vi.fn().mockResolvedValue({ autoApproval: false }),
    },
    organization: {
      findUnique: vi.fn().mockResolvedValue({ timezone: "Asia/Kolkata" }),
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
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    employeeIdentityDocument: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    employeeProfile: {
      upsert: vi.fn().mockResolvedValue({}),
    },
    profileChangeRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    reimbursementClaim: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    reimbursementSettings: {
      findUnique: vi.fn().mockResolvedValue(null),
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
    department: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    notification: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    auditLog: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  return {
    mockRequestType,
    mockEmployeeRequest,
    mockBlobStorage,
    mockPrisma,
    memberCanReview: vi.fn().mockResolvedValue(true),
    permissionsForMember: vi.fn().mockResolvedValue([]),
    hasDesignatedReviewer: vi.fn().mockResolvedValue(true),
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
  notifyEmployeeRequestAssigned: vi.fn(),
}));
vi.mock("../../lib/job-role-access.js", () => ({
  permissionsForMember: mocks.permissionsForMember,
}));
vi.mock("./request-review-access.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./request-review-access.js")>()),
  memberCanReviewServiceRequest: mocks.memberCanReview,
  hasDesignatedReviewer: mocks.hasDesignatedReviewer,
}));
vi.mock("../../lib/employee-documents.js", () => ({
  IDENTITY_FILE_TYPE: "identity_document",
  PROFILE_DOC_DECISION_RESOURCE_TYPE: "profile_doc_decision",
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
  withdrawDocumentRequest,
  withdrawProfileChangeRequest,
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
  addReviewerServiceRequestComment,
  downloadServiceRequestAttachmentForReviewer,
  getServiceRequestDetailForApproval,
  listMyRequestUpdates,
  listServiceRequestsForApproval,
  markMyRequestSeen,
  releaseStaleServiceRequestAssignments,
  withCommonStatus,
  leaveRequestCanWithdraw,
  reimbursementClaimCanWithdraw,
  reimbursementCommonStatus,
  collectUnifiedRequests,
} from "./employee-requests.service.js";
import { CLAIM_STATUSES, type ClaimStatus } from "../payroll/reimbursement-policy.js";
import { notifyEmployeeRequestComment } from "../notifications/events/employee-requests.js";
import type { ServiceRequestReviewer } from "./request-review-access.js";

const hrReviewer: ServiceRequestReviewer = {
  membershipId: "mem-reviewer",
  userId: "u-reviewer",
  name: "Riya Reviewer",
  scopes: { "requests.hr.review": null },
};
const financeReviewer: ServiceRequestReviewer = {
  ...hrReviewer,
  scopes: { "requests.finance.review": null },
};
/** HR reviewer whose scope covers someone else, not the requester (mem-1). */
const outOfScopeHrReviewer: ServiceRequestReviewer = {
  ...hrReviewer,
  scopes: { "requests.hr.review": ["mem-other"] },
};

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

    it("accepts 2,000 characters including CRLF line breaks from FormData serialization", async () => {
      const crlfPayload = `${"x".repeat(1799)}${"\r\n".repeat(200)}y`; // 2200 raw chars, 2000 normalized chars

      expect(crlfPayload.length).toBe(2200);

      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValue(null);

      const singleRes = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: "b".repeat(2000),
        addressedTo: "Passport Seva Kendra",
        requiredBy: "2026-12-31",
      });
      expect(singleRes.details.length).toBe(2000);

      const crlfRes = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: crlfPayload,
        addressedTo: "Passport Seva Kendra",
        requiredBy: "2026-12-31",
      });
      expect(crlfRes.details.length).toBe(2000);
      expect(crlfRes.details).not.toContain("\r");

      // Simulate real FormData serialization as sent by the browser fetch API.
      const multiline2000 = `${"• Line item\n".repeat(150)}${"a".repeat(200)}`.slice(0, 2000);
      expect(multiline2000.length).toBe(2000);
      const fd = new FormData();
      fd.append("details", multiline2000);
      const rawBody = await new Response(fd).text();
      const serializedDetails = rawBody.split("\r\n\r\n")[1].split("\r\n------")[0];
      expect(serializedDetails.length).toBeGreaterThan(2000);

      const formDataRes = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: serializedDetails,
        addressedTo: "Passport Seva Kendra",
        requiredBy: "2026-12-31",
      });
      expect(formDataRes.details).toBe(multiline2000);
      expect(formDataRes.details.length).toBe(2000);
    });

    it("rejects non-string or missing details cleanly without throwing a TypeError", async () => {
      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: undefined as unknown as string,
        }),
      ).rejects.toThrow("Details / purpose is required.");
    });

    it("rejects details exceeding 2,000 normalized characters", async () => {
      const overLimit = `${"a".repeat(1800)}${"\r\n".repeat(200)}x`; // 2001 normalized chars
      await expect(
        createServiceRequest({
          organizationId: "org-1",
          membershipId: "mem-1",
          userId: "u-1",
          requestTypeId: "type-1",
          details: overLimit,
          addressedTo: "Passport Seva Kendra",
          requiredBy: "2026-12-31",
        }),
      ).rejects.toThrow("Details / purpose cannot exceed 2,000 characters.");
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
          leaveType: { name: "Casual leave" },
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
      expect(res.items[0]).toMatchObject({
        reference: "LV-LV-1",
        requestTypeLabel: "Casual leave",
        leaveDetails: {
          typeName: "Casual leave",
          startDate: "2026-03-01",
          endDate: "2026-03-02",
        },
        submittedAt: "2026-02-28T00:00:00.000Z",
      });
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

    it("maps TaxDocumentRequest open, fulfilled, and withdrawn statuses accurately", async () => {
      mocks.mockPrisma.taxDocumentRequest.findMany.mockResolvedValueOnce([
        {
          id: "tdr-open",
          organizationId: "org-1",
          membershipId: "mem-1",
          financialYear: "2025-26",
          status: "open",
          note: null,
          requestedAt: new Date("2026-11-30T10:00:00.000Z"),
          fulfilledAt: null,
          createdAt: new Date("2026-11-30T10:00:00.000Z"),
          updatedAt: new Date("2026-11-30T10:00:00.000Z"),
        },
        {
          id: "tdr-wdr",
          organizationId: "org-1",
          membershipId: "mem-1",
          financialYear: "2024-25",
          status: "withdrawn",
          note: null,
          requestedAt: new Date("2026-11-29T10:00:00.000Z"),
          fulfilledAt: null,
          createdAt: new Date("2026-11-29T10:00:00.000Z"),
          updatedAt: new Date("2026-11-29T11:00:00.000Z"),
        },
        {
          id: "tdr-ful",
          organizationId: "org-1",
          membershipId: "mem-1",
          financialYear: "2023-24",
          status: "fulfilled",
          note: null,
          requestedAt: new Date("2026-11-28T10:00:00.000Z"),
          fulfilledAt: new Date("2026-11-28T12:00:00.000Z"),
          createdAt: new Date("2026-11-28T10:00:00.000Z"),
          updatedAt: new Date("2026-11-28T12:00:00.000Z"),
        },
      ]);

      const res = await getUnifiedMyRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
      });

      const byId = new Map(res.items.map((item) => [item.sourceId, item]));
      expect(byId.get("tdr-open")).toMatchObject({
        sourceType: "form16",
        commonStatus: "pending",
        displayStatus: "Pending",
        canWithdraw: true,
      });
      expect(byId.get("tdr-wdr")).toMatchObject({
        sourceType: "form16",
        commonStatus: "withdrawn",
        displayStatus: "Withdrawn",
        canWithdraw: false,
      });
      expect(byId.get("tdr-ful")).toMatchObject({
        sourceType: "form16",
        commonStatus: "approved",
        displayStatus: "Approved · Fulfilled",
        canWithdraw: false,
      });
      expect(res.counts.withdrawn).toBe(1);
    });
  });

  describe("withCommonStatus", () => {
    it("shows the common status ahead of a more specific feature status", () => {
      expect(withCommonStatus("approved", "Paid")).toBe("Approved · Paid");
      expect(withCommonStatus("under_review", "Notice")).toBe("Under review · Notice");
      expect(withCommonStatus("approved", "Approved")).toBe("Approved");
      expect(withCommonStatus("under_review", "Under_review")).toBe("Under_review");
      expect(withCommonStatus("approved", "Approved · Fulfilled")).toBe("Approved · Fulfilled");
    });
  });

  describe("leaveRequestCanWithdraw", () => {
    const start = new Date("2026-12-04T00:00:00.000Z");

    it("allows pending and approved leave only before its start date when auto-approval is off", () => {
      expect(
        leaveRequestCanWithdraw({ status: "pending", startDate: start }, false, "2026-12-02"),
      ).toBe(true);
      expect(
        leaveRequestCanWithdraw({ status: "pending", startDate: start }, false, "2026-12-03"),
      ).toBe(true);
      expect(
        leaveRequestCanWithdraw({ status: "approved", startDate: start }, false, "2026-12-02"),
      ).toBe(true);
      expect(
        leaveRequestCanWithdraw({ status: "approved", startDate: start }, false, "2026-12-03"),
      ).toBe(true);
    });

    it("blocks withdrawal on and after the leave start date, including multi-day leave", () => {
      expect(
        leaveRequestCanWithdraw({ status: "pending", startDate: start }, false, "2026-12-04"),
      ).toBe(false);
      expect(
        leaveRequestCanWithdraw({ status: "approved", startDate: start }, false, "2026-12-04"),
      ).toBe(false);
      expect(
        leaveRequestCanWithdraw({ status: "approved", startDate: start }, false, "2026-12-05"),
      ).toBe(false);
      expect(
        leaveRequestCanWithdraw(
          { status: "approved", startDate: new Date("2026-12-03T00:00:00.000Z") },
          false,
          "2026-12-03",
        ),
      ).toBe(false);
    });

    it("hides withdraw while leave auto-approval is on", () => {
      expect(
        leaveRequestCanWithdraw({ status: "pending", startDate: start }, true, "2026-12-02"),
      ).toBe(false);
      expect(
        leaveRequestCanWithdraw({ status: "approved", startDate: start }, true, "2026-12-02"),
      ).toBe(false);
    });

    it("hides withdraw after the leave is rejected or cancelled", () => {
      expect(
        leaveRequestCanWithdraw({ status: "rejected", startDate: start }, false, "2026-12-02"),
      ).toBe(false);
      expect(
        leaveRequestCanWithdraw({ status: "cancelled", startDate: start }, false, "2026-12-02"),
      ).toBe(false);
    });

    it("uses organization timezone and system clock in collectUnifiedRequests", async () => {
      const leaveRow = {
        id: "lv-tz-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        leaveTypeId: "lt-1",
        leaveType: { name: "Casual" },
        startDate: new Date("2026-12-04T00:00:00.000Z"),
        endDate: new Date("2026-12-06T00:00:00.000Z"),
        dayCount: "3.00",
        status: "approved",
        reason: "Trip",
        approvedBy: null,
        decisionNote: null,
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
        updatedAt: new Date("2026-12-02T10:00:00.000Z"),
      };

      const checkAt = async (isoUtc: string, timezone: string) => {
        vi.setSystemTime(new Date(isoUtc));
        mocks.mockPrisma.leaveRequest.findMany.mockResolvedValueOnce([leaveRow]);
        mocks.mockPrisma.leaveSettings.findUnique.mockResolvedValueOnce({ autoApproval: false });
        mocks.mockPrisma.organization.findUnique.mockResolvedValueOnce({ timezone });

        const items = await collectUnifiedRequests({
          organizationId: "org-1",
          membershipId: "mem-1",
          sourceIds: { leave: ["lv-tz-1"] },
        });
        return items[0]?.canWithdraw;
      };

      vi.useFakeTimers();
      try {
        // Asia/Kolkata: 2026-12-03 23:30 IST (before startDate) -> true
        expect(await checkAt("2026-12-03T18:00:00.000Z", "Asia/Kolkata")).toBe(true);
        expect(mocks.mockPrisma.organization.findUnique).toHaveBeenCalledWith({
          where: { id: "org-1" },
          select: { timezone: true },
        });

        // Asia/Kolkata: 2026-12-04 00:00 IST (startDate midnight boundary) -> false
        expect(await checkAt("2026-12-03T18:30:00.000Z", "Asia/Kolkata")).toBe(false);

        // Asia/Kolkata: 2026-12-05 15:30 IST (during multi-day leave) -> false
        expect(await checkAt("2026-12-05T10:00:00.000Z", "Asia/Kolkata")).toBe(false);

        // UTC at same instant as IST midnight: 2026-12-03 18:30 UTC (still Dec 3) -> true
        expect(await checkAt("2026-12-03T18:30:00.000Z", "UTC")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("reimbursementCommonStatus", () => {
    const expected: Record<ClaimStatus, string> = {
      draft: "pending",
      submitted: "pending",
      under_review: "under_review",
      approved: "approved",
      partially_approved: "approved",
      ready_for_payout: "approved",
      queued_for_payroll: "approved",
      paid: "approved",
      payment_failed: "approved",
      rejected: "rejected",
      withdrawn: "withdrawn",
    };

    it.each(CLAIM_STATUSES)("maps %s claims", (status) => {
      expect(reimbursementCommonStatus(status)).toBe(expected[status]);
    });

    it("treats an unknown status as pending", () => {
      expect(reimbursementCommonStatus("something_else")).toBe("pending");
    });

    it("shows a claim queued for payroll as approved in collectUnifiedRequests", async () => {
      const now = new Date("2026-12-30T09:41:36.000Z");
      mocks.mockPrisma.reimbursementClaim.findMany.mockResolvedValueOnce([
        {
          id: "c-queued",
          entityId: "org-1",
          membershipId: "mem-1",
          title: "Software subscription",
          description: "Monthly plan",
          status: "queued_for_payroll",
          reviewerComment: null,
          submittedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      mocks.mockPrisma.reimbursementSettings.findUnique.mockResolvedValueOnce({
        source: "billables",
      });

      const [item] = await collectUnifiedRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        sourceIds: { reimbursement: ["c-queued"] },
      });

      expect(item).toMatchObject({
        commonStatus: "approved",
        nativeStatus: "queued_for_payroll",
        displayStatus: "Approved · Queued for payroll",
        canWithdraw: false,
      });
    });
  });

  describe("reimbursementClaimCanWithdraw", () => {
    it("allows submitted and under_review claims when external source is off", () => {
      expect(reimbursementClaimCanWithdraw({ status: "submitted" }, false)).toBe(true);
      expect(reimbursementClaimCanWithdraw({ status: "under_review" }, false)).toBe(true);
    });

    it("hides withdraw for draft, approved, rejected, and withdrawn claims", () => {
      expect(reimbursementClaimCanWithdraw({ status: "draft" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "approved" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "partially_approved" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "ready_for_payout" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "queued_for_payroll" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "paid" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "payment_failed" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "rejected" }, false)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "withdrawn" }, false)).toBe(false);
    });

    it("hides withdraw for all statuses when external provider mode is enabled", () => {
      expect(reimbursementClaimCanWithdraw({ status: "submitted" }, true)).toBe(false);
      expect(reimbursementClaimCanWithdraw({ status: "under_review" }, true)).toBe(false);
    });

    it("applies eligibility and external-provider restriction in collectUnifiedRequests", async () => {
      const now = new Date("2026-11-28T10:00:00.000Z");
      const makeClaim = (id: string, status: string) => ({
        id,
        entityId: "org-1",
        membershipId: "mem-1",
        title: `Claim ${status}`,
        description: "Travel",
        status,
        reviewerComment: null,
        submittedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      mocks.mockPrisma.reimbursementClaim.findMany.mockResolvedValueOnce([
        makeClaim("c-sub", "submitted"),
        makeClaim("c-rev", "under_review"),
        makeClaim("c-dft", "draft"),
        makeClaim("c-app", "approved"),
        makeClaim("c-rej", "rejected"),
        makeClaim("c-wdr", "withdrawn"),
      ]);
      mocks.mockPrisma.reimbursementSettings.findUnique.mockResolvedValueOnce({
        source: "internal",
      });

      const items = await collectUnifiedRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        sourceIds: { reimbursement: ["c-sub", "c-rev", "c-dft", "c-app", "c-rej", "c-wdr"] },
      });

      const byId = new Map(items.map((item) => [item.sourceId, item]));
      expect(byId.get("c-sub")?.canWithdraw).toBe(true);
      expect(byId.get("c-rev")?.canWithdraw).toBe(true);
      expect(byId.get("c-dft")?.canWithdraw).toBe(false);
      expect(byId.get("c-app")?.canWithdraw).toBe(false);
      expect(byId.get("c-rej")?.canWithdraw).toBe(false);
      expect(byId.get("c-wdr")?.canWithdraw).toBe(false);

      mocks.mockPrisma.reimbursementClaim.findMany.mockResolvedValueOnce([
        makeClaim("c-sub", "submitted"),
        makeClaim("c-rev", "under_review"),
      ]);
      mocks.mockPrisma.reimbursementSettings.findUnique.mockResolvedValueOnce({
        source: "external",
      });

      const externalItems = await collectUnifiedRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        sourceIds: { reimbursement: ["c-sub", "c-rev"] },
      });
      expect(externalItems.every((item) => item.canWithdraw === false)).toBe(true);
    });
  });

  describe("withdrawServiceRequest", () => {
    it("successfully withdraws a pending request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "pending",
      });

      const updated = await withdrawServiceRequest("org-1", "mem-1", "u-1", "req-1");
      expect(updated).toEqual({ id: "req-1", reference: "REQ-2026-00001", status: "withdrawn" });
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", organizationId: "org-1", status: "pending" },
        data: { status: "withdrawn" },
      });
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

    it("fails cleanly when a reviewer picks the request up at the same moment", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "pending",
      });
      mocks.mockPrisma.employeeRequest.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(withdrawServiceRequest("org-1", "mem-1", "u-1", "req-1")).rejects.toThrow(
        "Requests can only be withdrawn while Pending.",
      );
      expect(mocks.mockPrisma.employeeRequestEvent.create).not.toHaveBeenCalled();
    });
  });

  describe("withdrawProfileChangeRequest", () => {
    const pendingProfileChange = {
      id: "pc-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      section: "personal",
      payload: { phone: "9123456780", city: "Bangalore" },
      status: "pending",
      createdAt: new Date("2026-12-01T10:00:00Z"),
      decidedAt: null,
      decisionReason: null,
    };

    it("successfully withdraws a pending profile change request without touching profile data", async () => {
      mocks.mockPrisma.profileChangeRequest.findFirst.mockResolvedValueOnce(pendingProfileChange);

      const updated = await withdrawProfileChangeRequest("org-1", "mem-1", "u-1", "pc-1");

      expect(updated).toEqual({
        id: "pc-1",
        reference: "PROF-PC-1",
        status: "withdrawn",
      });
      expect(mocks.mockPrisma.profileChangeRequest.findFirst).toHaveBeenCalledWith({
        where: { id: "pc-1", organizationId: "org-1", membershipId: "mem-1" },
      });
      expect(mocks.mockPrisma.profileChangeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "pc-1", organizationId: "org-1", membershipId: "mem-1", status: "pending" },
        data: { status: "cancelled", decidedAt: expect.any(Date) },
      });
    });

    it("throws Request not found when missing or owned by another employee", async () => {
      mocks.mockPrisma.profileChangeRequest.findFirst.mockResolvedValueOnce(null);

      await expect(
        withdrawProfileChangeRequest("org-1", "mem-other", "u-other", "pc-1"),
      ).rejects.toMatchObject({
        message: "Request not found.",
        status: 404,
      });
      expect(mocks.mockPrisma.profileChangeRequest.updateMany).not.toHaveBeenCalled();
    });

    it.each(["approved", "rejected", "cancelled"])(
      "blocks withdrawal when profile change request is already %s",
      async (status) => {
        mocks.mockPrisma.profileChangeRequest.findFirst.mockResolvedValueOnce({
          ...pendingProfileChange,
          status,
        });

        await expect(
          withdrawProfileChangeRequest("org-1", "mem-1", "u-1", "pc-1"),
        ).rejects.toMatchObject({
          message: "Requests can only be withdrawn while Pending.",
          status: 400,
        });
        expect(mocks.mockPrisma.profileChangeRequest.updateMany).not.toHaveBeenCalled();
      },
    );

    it("fails cleanly when a reviewer decides the request concurrently", async () => {
      mocks.mockPrisma.profileChangeRequest.findFirst.mockResolvedValueOnce(pendingProfileChange);
      mocks.mockPrisma.profileChangeRequest.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        withdrawProfileChangeRequest("org-1", "mem-1", "u-1", "pc-1"),
      ).rejects.toMatchObject({
        message: "Requests can only be withdrawn while Pending.",
        status: 400,
      });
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
      expect(comment).not.toHaveProperty("authorUserId");
      expect(mocks.mockPrisma.employeeRequestComment.create).toHaveBeenCalledTimes(1);
      expect(mocks.mockPrisma.employeeRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "req-1", organizationId: "org-1", membershipId: "mem-1" },
        }),
      );
      expect(notifyEmployeeRequestComment).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "Uploaded the revised document.",
        true,
      );
    });

    it("does not let an employee comment on someone else's request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(null);

      await expect(
        addServiceRequestComment({
          organizationId: "org-1",
          membershipId: "mem-other",
          userId: "u-other",
          requestId: "req-1",
          body: "Not mine",
        }),
      ).rejects.toThrow("Request not found.");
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

  describe("addReviewerServiceRequestComment", () => {
    it("lets a reviewer of the category comment and notifies the employee", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "under_review",
      });

      const comment = await addReviewerServiceRequestComment({
        organizationId: "org-1",
        requestId: "req-1",
        reviewer: hrReviewer,
        body: "Please attach your latest payslip.",
      });

      expect(comment.body).toBe("Please attach your latest payslip.");
      expect(mocks.mockPrisma.employeeRequestComment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ authorUserId: "u-reviewer" }),
        }),
      );
      expect(notifyEmployeeRequestComment).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ membershipId: "mem-reviewer" }),
        "Please attach your latest payslip.",
        false,
      );
    });

    it("hides requests from another category", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "under_review",
      });

      await expect(
        addReviewerServiceRequestComment({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: financeReviewer,
          body: "Finance looking at an HR request",
        }),
      ).rejects.toThrow("Request not found.");
      expect(mocks.mockPrisma.employeeRequestComment.create).not.toHaveBeenCalled();
    });
  });

  describe("reviewer access to request details and files", () => {
    it("denies detail for a request outside the reviewer's category", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        getServiceRequestDetailForApproval("org-1", "req-1", financeReviewer),
      ).rejects.toThrow("Request not found.");
    });

    it("denies detail for an employee outside the reviewer's scope", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        getServiceRequestDetailForApproval("org-1", "req-1", outOfScopeHrReviewer),
      ).rejects.toThrow("Request not found.");
    });

    it("lets a reviewer of the category download a request attachment", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      const file = await downloadServiceRequestAttachmentForReviewer(
        "org-1",
        "req-1",
        "att-1",
        hrReviewer,
      );

      expect(file.fileName).toBe("proof.pdf");
      expect(mocks.mockPrisma.employeeRequestAttachment.findFirst).toHaveBeenCalledWith({
        where: { id: "att-1", requestId: "req-1" },
      });
      expect(mocks.mockBlobStorage.getObject).toHaveBeenCalled();
    });

    it("denies attachment downloads to reviewers of another category", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        downloadServiceRequestAttachmentForReviewer("org-1", "req-1", "att-1", financeReviewer),
      ).rejects.toThrow("Request not found.");
      expect(mocks.mockBlobStorage.getObject).not.toHaveBeenCalled();
    });

    it("does not serve an attachment that belongs to a different request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);
      mocks.mockPrisma.employeeRequestAttachment.findFirst.mockResolvedValueOnce(null);

      await expect(
        downloadServiceRequestAttachmentForReviewer("org-1", "req-1", "att-other", hrReviewer),
      ).rejects.toThrow("Attachment not found.");
    });
  });

  describe("listServiceRequestsForApproval", () => {
    it("returns nothing to someone without a review permission", async () => {
      const res = await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: { ...hrReviewer, scopes: {} },
      });

      expect(res.items).toEqual([]);
      expect(res.counts.all).toBe(0);
      expect(mocks.mockPrisma.employeeRequest.findMany).not.toHaveBeenCalled();
    });

    it("limits the list to the reviewer's categories and scope", async () => {
      mocks.mockPrisma.employeeRequest.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: outOfScopeHrReviewer,
      });

      const where = mocks.mockPrisma.employeeRequest.count.mock.calls[0]![0].where;
      expect(where.status).toEqual({ in: ["pending", "under_review"] });
      expect(where.AND).toEqual([
        {
          OR: [
            expect.objectContaining({
              membershipId: { in: ["mem-other"] },
            }),
          ],
        },
      ]);
    });

    it("requests newest items first before applying pagination", async () => {
      mocks.mockPrisma.employeeRequest.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: hrReviewer,
        status: "open",
        page: 2,
        limit: 10,
      });

      expect(mocks.mockPrisma.employeeRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: 10,
          take: 10,
        }),
      );
    });
  });

  describe("listServiceRequestsForApproval filters", () => {
    it("applies request type, department and submitted date filters", async () => {
      mocks.mockPrisma.employeeRequest.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: hrReviewer,
        status: "all",
        requestTypeId: "type-1",
        departmentId: "dept-1",
        from: "2026-02-01",
        to: "2026-02-28",
      });

      const where = mocks.mockPrisma.employeeRequest.count.mock.calls[0]![0].where;
      expect(where.requestTypeId).toBe("type-1");
      expect(where.membership).toEqual({ departmentId: "dept-1" });
      expect(where.createdAt).toEqual({
        gte: new Date("2026-02-01T00:00:00.000Z"),
        lte: new Date("2026-02-28T23:59:59.999Z"),
      });
      expect(where.status).toBeUndefined();
    });

    it("ignores malformed dates", async () => {
      mocks.mockPrisma.employeeRequest.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: hrReviewer,
        from: "yesterday",
      });

      const where = mocks.mockPrisma.employeeRequest.count.mock.calls[0]![0].where;
      expect(where.createdAt).toBeUndefined();
    });
  });

  describe("My Requests updates badge", () => {
    it("counts only the employee's own requests with unread notifications", async () => {
      mocks.mockPrisma.notification.findMany.mockResolvedValueOnce([
        { entityType: "employee_request", entityId: "req-1" },
        { entityType: "employee_request", entityId: "req-someone-else" },
        { entityType: "profile_change_request", entityId: "pc-1" },
      ]);
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([{ id: "req-1" }]);
      mocks.mockPrisma.profileChangeRequest.findMany.mockResolvedValueOnce([{ id: "pc-1" }]);
      mocks.mockPrisma.employeeDocument.findMany.mockResolvedValueOnce([]);

      const res = await listMyRequestUpdates("org-1", "mem-1");

      expect(res.count).toBe(2);
      expect(mocks.mockPrisma.employeeRequest.findMany).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          membershipId: "mem-1",
          id: { in: ["req-1", "req-someone-else"] },
        },
        select: { id: true },
      });
    });

    it("marks only this employee's notifications for that request as read", async () => {
      mocks.mockPrisma.notification.updateMany.mockResolvedValueOnce({ count: 2 });

      const res = await markMyRequestSeen("org-1", "mem-1", "service_request", "req-1");

      expect(res.marked).toBe(2);
      expect(mocks.mockPrisma.notification.updateMany).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          recipientMembershipId: "mem-1",
          entityType: "employee_request",
          entityId: "req-1",
          readAt: null,
        },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  describe("no reviewer configured", () => {
    it("flags open requests that only entity admins can review", async () => {
      const row = {
        ...mocks.mockEmployeeRequest,
        status: "pending",
        membership: {
          user: { firstName: "Asha", lastName: "Rao", email: "asha@example.com" },
          employeeNumber: "E1",
          department: null,
          designation: null,
        },
      };
      mocks.mockPrisma.employeeRequest.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row]);
      mocks.hasDesignatedReviewer.mockResolvedValueOnce(false);

      const res = await listServiceRequestsForApproval({
        organizationId: "org-1",
        reviewer: hrReviewer,
      });

      expect(res.items[0]!.noReviewerConfigured).toBe(true);
      expect(mocks.hasDesignatedReviewer).toHaveBeenCalledWith(
        "org-1",
        "mem-1",
        mocks.mockRequestType,
      );
    });
  });

  describe("releaseStaleServiceRequestAssignments", () => {
    const assignedRow = {
      id: "req-1",
      reference: "REQ-2026-00001",
      membershipId: "mem-1",
      status: "under_review",
      createdAt: new Date("2026-02-01T10:00:00.000Z"),
      assignedToMembershipId: "mem-assignee",
      requestType: { name: "ID card request", category: "hr_admin", reviewerPermission: "hr" },
    };

    it("returns a request to the queue when its assignee lost the review permission", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([assignedRow]);
      mocks.mockPrisma.membership.findMany.mockResolvedValueOnce([
        {
          id: "mem-assignee",
          roleSlug: "member",
          designationId: "d-1",
          employmentStatus: "active",
        },
      ]);
      mocks.permissionsForMember.mockResolvedValueOnce(["requests.finance.review"]);

      await expect(releaseStaleServiceRequestAssignments("org-1")).resolves.toBe(1);
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", assignedToMembershipId: "mem-assignee" },
        data: { assignedToMembershipId: null },
      });
    });

    it("returns a request to the queue when its assignee has exited", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([assignedRow]);
      mocks.mockPrisma.membership.findMany.mockResolvedValueOnce([
        {
          id: "mem-assignee",
          roleSlug: "member",
          designationId: "d-1",
          employmentStatus: "exited",
        },
      ]);

      await expect(releaseStaleServiceRequestAssignments("org-1")).resolves.toBe(1);
      expect(mocks.permissionsForMember).not.toHaveBeenCalled();
    });

    it("keeps assignments that are still valid", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([assignedRow]);
      mocks.mockPrisma.membership.findMany.mockResolvedValueOnce([
        {
          id: "mem-assignee",
          roleSlug: "member",
          designationId: "d-1",
          employmentStatus: "active",
        },
      ]);
      mocks.permissionsForMember.mockResolvedValueOnce(["requests.hr.review"]);

      await expect(releaseStaleServiceRequestAssignments("org-1")).resolves.toBe(0);
      expect(mocks.mockPrisma.employeeRequest.updateMany).not.toHaveBeenCalled();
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
        reviewer: hrReviewer,
      });

      expect(updated.success).toBe(true);
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", status: "pending" },
        data: { status: "under_review", assignedToMembershipId: "mem-reviewer" },
      });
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
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("This request is already under review.");
    });

    it("does not let a reviewer pick up their own request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-reviewer",
      });

      await expect(
        startReviewServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("You cannot review your own request.");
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
        assigneeMembershipId: "mem-colleague",
        reviewer: hrReviewer,
      });

      expect(mocks.memberCanReview).toHaveBeenCalledWith(
        "org-1",
        "mem-colleague",
        mocks.mockRequestType,
        expect.objectContaining({ membershipId: "mem-1" }),
      );
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", status: { in: ["pending", "under_review"] } },
        data: { assignedToMembershipId: "mem-colleague" },
      });
      expect(updated.success).toBe(true);
    });

    it("refuses an assignee who cannot review the category", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
      });
      mocks.memberCanReview.mockResolvedValueOnce(false);

      await expect(
        assignServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          assigneeMembershipId: "mem-leave-manager",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("Assign this request to someone who can review this category.");
      expect(mocks.mockPrisma.employeeRequest.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("approveServiceRequest", () => {
    it("blocks reviewer from approving their own request (self-approval prevention)", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-reviewer",
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("You cannot approve your own request.");
    });

    it("does not let a finance reviewer approve an HR request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: financeReviewer,
        }),
      ).rejects.toThrow("Request not found.");
      expect(mocks.mockPrisma.employeeRequest.updateMany).not.toHaveBeenCalled();
    });

    it("routes finance forms to finance reviewers", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        requestType: {
          ...mocks.mockRequestType,
          category: "forms",
          reviewerPermission: "finance",
          responseDocumentRequired: false,
        },
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("Request not found.");
    });

    it("requires response document when request type specifies responseDocumentRequired", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        requestType: {
          ...mocks.mockRequestType,
          responseDocumentRequired: true,
        },
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("A response document is required to approve this request type.");
    });

    it("approves request and stores response file when provided", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        requestType: {
          ...mocks.mockRequestType,
          responseDocumentRequired: true,
        },
      });

      const res = await approveServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewer: hrReviewer,
        responseFile: {
          fileName: "signed-letter.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("test-pdf-content"),
        },
      });

      expect(res.success).toBe(true);
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", status: { in: ["pending", "under_review"] } },
        data: expect.objectContaining({ status: "approved", decidedByUserId: "u-reviewer" }),
      });
      expect(mocks.mockBlobStorage.putObject).toHaveBeenCalled();
      expect(mocks.mockPrisma.employeeRequestAttachment.create).toHaveBeenCalled();
    });

    it("tells the second of two simultaneous reviewers who decided first", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        requestType: { ...mocks.mockRequestType, responseDocumentRequired: false },
      });
      mocks.mockPrisma.employeeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
      mocks.mockPrisma.employeeRequest.findUnique.mockResolvedValueOnce({
        status: "approved",
        decidedBy: { firstName: "Priya", lastName: "Sharma" },
      });

      await expect(
        approveServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
        }),
      ).rejects.toThrow("This request was already approved by Priya Sharma.");
      expect(mocks.mockPrisma.employeeRequestEvent.create).not.toHaveBeenCalled();
    });
  });

  describe("rejectServiceRequest", () => {
    it("blocks reviewer from rejecting their own request", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-reviewer",
      });

      await expect(
        rejectServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
          reason: "Testing self-rejection",
        }),
      ).rejects.toThrow("You cannot reject your own request.");
    });

    it("allows sole Entity Admin self-approval and self-rejection when allowSelfApproval is true", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-reviewer",
        status: "pending",
        requestType: { ...mocks.mockRequestType, responseDocumentRequired: false },
      });

      const approved = await approveServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewer: hrReviewer,
        allowSelfApproval: true,
      });
      expect(approved.success).toBe(true);

      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        membershipId: "mem-reviewer",
        status: "pending",
      });

      const rejected = await rejectServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewer: hrReviewer,
        reason: "Self-rejected",
        allowSelfApproval: true,
      });
      expect(rejected.success).toBe(true);
    });

    it("auto-approves service request when autoApproveSelf is true and responseDocumentRequired is false", async () => {
      mocks.mockPrisma.employeeRequestType.findFirst.mockResolvedValueOnce({
        ...mocks.mockRequestType,
        needsAddressedTo: false,
        needsRequiredBy: false,
        responseDocumentRequired: false,
        allowMultipleOpen: true,
      });
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
        ...mocks.mockEmployeeRequest,
        status: "pending",
        requestType: { ...mocks.mockRequestType, responseDocumentRequired: false },
      });

      const created = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: "Need letter",
        autoApproveSelf: true,
      });

      expect(created.status).toBe("approved");
    });

    it("does not bypass mandatory responseDocumentRequired even when autoApproveSelf is true", async () => {
      mocks.mockPrisma.employeeRequestType.findFirst.mockResolvedValueOnce({
        ...mocks.mockRequestType,
        needsAddressedTo: false,
        needsRequiredBy: false,
        responseDocumentRequired: true,
        allowMultipleOpen: true,
      });

      const created = await createServiceRequest({
        organizationId: "org-1",
        membershipId: "mem-1",
        userId: "u-1",
        requestTypeId: "type-1",
        details: "Need signed certificate",
        autoApproveSelf: true,
      });

      expect(created.status).toBe("pending");
    });

    it("enforces mandatory rejection reason", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        rejectServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: hrReviewer,
          reason: "   ",
        }),
      ).rejects.toThrow("Rejection reason is required.");
    });

    it("does not let an out-of-scope reviewer reject", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      await expect(
        rejectServiceRequest({
          organizationId: "org-1",
          requestId: "req-1",
          reviewer: outOfScopeHrReviewer,
          reason: "Not my team",
        }),
      ).rejects.toThrow("Request not found.");
    });

    it("rejects request and records reason", async () => {
      mocks.mockPrisma.employeeRequest.findFirst.mockResolvedValueOnce(mocks.mockEmployeeRequest);

      const res = await rejectServiceRequest({
        organizationId: "org-1",
        requestId: "req-1",
        reviewer: hrReviewer,
        reason: "Insufficient documents provided.",
      });

      expect(res.success).toBe(true);
      expect(mocks.mockPrisma.employeeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", status: { in: ["pending", "under_review"] } },
        data: expect.objectContaining({
          status: "rejected",
          decisionReason: "Insufficient documents provided.",
        }),
      });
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

  describe("Document verification withdrawal & My Requests mapping", () => {
    it("maps pending, verified, rejected, and withdrawn documents with accurate canWithdraw and counts", async () => {
      mocks.mockPrisma.employeeRequest.findMany.mockResolvedValueOnce([]);
      mocks.mockPrisma.employeeDocument.findMany.mockResolvedValueOnce([
        {
          id: "doc-pending",
          organizationId: "org-1",
          membershipId: "mem-1",
          documentType: "identity_document",
          title: "Passport",
          fileName: "passport.png",
          verificationStatus: "pending",
          rejectionReason: null,
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
          updatedAt: new Date("2026-12-05T10:00:00.000Z"),
        },
        {
          id: "doc-verified",
          organizationId: "org-1",
          membershipId: "mem-1",
          documentType: "bank_statutory",
          title: "PAN",
          fileName: "pan.pdf",
          verificationStatus: "verified",
          rejectionReason: null,
          createdAt: new Date("2026-12-04T10:00:00.000Z"),
          updatedAt: new Date("2026-12-04T10:00:00.000Z"),
        },
        {
          id: "doc-rejected",
          organizationId: "org-1",
          membershipId: "mem-1",
          documentType: "bank_statutory",
          title: "Aadhaar",
          fileName: "aadhaar.pdf",
          verificationStatus: "rejected",
          rejectionReason: "Blurry scan",
          createdAt: new Date("2026-12-03T10:00:00.000Z"),
          updatedAt: new Date("2026-12-03T10:00:00.000Z"),
        },
        {
          id: "doc-withdrawn",
          organizationId: "org-1",
          membershipId: "mem-1",
          documentType: "identity_document",
          title: "Driving licence",
          fileName: "dl.png",
          verificationStatus: "withdrawn",
          rejectionReason: null,
          createdAt: new Date("2026-12-02T10:00:00.000Z"),
          updatedAt: new Date("2026-12-02T10:00:00.000Z"),
        },
      ]);

      const result = await getUnifiedMyRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
      });

      expect(result.counts).toEqual({
        all: 4,
        open: 1,
        approved: 1,
        rejected: 1,
        withdrawn: 1,
      });

      const byId = new Map(result.items.map((item) => [item.sourceId, item]));
      expect(byId.get("doc-pending")).toMatchObject({
        category: "document_review",
        commonStatus: "pending",
        canWithdraw: true,
      });
      expect(byId.get("doc-verified")).toMatchObject({
        commonStatus: "approved",
        canWithdraw: false,
      });
      expect(byId.get("doc-rejected")).toMatchObject({
        commonStatus: "rejected",
        canWithdraw: false,
        canReupload: true,
      });
      expect(byId.get("doc-withdrawn")).toMatchObject({
        commonStatus: "withdrawn",
        displayStatus: "Withdrawn",
        canWithdraw: false,
      });
    });

    it("withdraws a pending identity document, updates EmployeeIdentityDocument, and syncs EmployeeProfile to remaining active record", async () => {
      mocks.mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
        id: "doc-id-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        documentType: "identity_document",
        title: "Passport",
        verificationStatus: "pending",
      });
      mocks.mockPrisma.employeeDocument.updateMany.mockResolvedValueOnce({ count: 1 });
      mocks.mockPrisma.employeeIdentityDocument.findFirst.mockResolvedValueOnce({
        documentType: "aadhaar",
        documentNumber: "123456789012",
        issuingCountry: "IN",
        expiresOn: null,
        verificationStatus: "verified",
      });

      const result = await withdrawDocumentRequest("org-1", "mem-1", "u-1", "doc-id-1");

      expect(result).toEqual({
        id: "doc-id-1",
        reference: "DOC-DOC-ID-1",
        status: "withdrawn",
      });
      expect(mocks.mockPrisma.employeeDocument.updateMany).toHaveBeenCalledWith({
        where: {
          id: "doc-id-1",
          organizationId: "org-1",
          membershipId: "mem-1",
          verificationStatus: "pending",
        },
        data: { verificationStatus: "withdrawn" },
      });
      expect(mocks.mockPrisma.employeeIdentityDocument.updateMany).toHaveBeenCalledWith({
        where: { documentId: "doc-id-1", organizationId: "org-1" },
        data: { verificationStatus: "withdrawn" },
      });
      expect(mocks.mockPrisma.employeeIdentityDocument.findFirst).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          membershipId: "mem-1",
          verificationStatus: { not: "withdrawn" },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(mocks.mockPrisma.employeeProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { membershipId: "mem-1" },
          update: expect.objectContaining({
            identityDocumentType: "aadhaar",
            identityVerificationStatus: "verified",
          }),
        }),
      );
    });

    it("withdraws a pending bank_statutory document without modifying identity records", async () => {
      mocks.mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
        id: "doc-bank-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        documentType: "bank_statutory",
        title: "PAN",
        verificationStatus: "pending",
      });
      mocks.mockPrisma.employeeDocument.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await withdrawDocumentRequest("org-1", "mem-1", "u-1", "doc-bank-1");

      expect(result.status).toBe("withdrawn");
      expect(mocks.mockPrisma.employeeIdentityDocument.updateMany).not.toHaveBeenCalled();
      expect(mocks.mockPrisma.employeeProfile.upsert).not.toHaveBeenCalled();
    });

    it.each(["verified", "rejected", "withdrawn"])(
      "rejects withdrawal when document verificationStatus is %s",
      async (status) => {
        mocks.mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
          id: "doc-non-pending",
          organizationId: "org-1",
          membershipId: "mem-1",
          documentType: "bank_statutory",
          title: "PAN",
          verificationStatus: status,
        });

        await expect(
          withdrawDocumentRequest("org-1", "mem-1", "u-1", "doc-non-pending"),
        ).rejects.toMatchObject({ status: 400 });
      },
    );

    it("throws 404 when withdrawing a document that does not belong to the employee", async () => {
      mocks.mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce(null);

      await expect(
        withdrawDocumentRequest("org-1", "mem-1", "u-1", "doc-other"),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("rejects concurrent withdrawal when updateMany matches 0 rows", async () => {
      mocks.mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
        id: "doc-race",
        organizationId: "org-1",
        membershipId: "mem-1",
        documentType: "bank_statutory",
        title: "PAN",
        verificationStatus: "pending",
      });
      mocks.mockPrisma.employeeDocument.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        withdrawDocumentRequest("org-1", "mem-1", "u-1", "doc-race"),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("includes rejected document decision logs in My Requests even after profile revert or deletion", async () => {
      mocks.mockPrisma.auditLog.findMany.mockResolvedValueOnce([
        {
          id: "audit-doc-reject-1",
          organizationId: "org-1",
          resourceType: "profile_doc_decision",
          resourceId: "mem-1:bank:doc-deleted-1",
          action: "REJECT",
          description: "Rejected PAN.",
          createdAt: new Date("2026-12-09T10:00:00.000Z"),
          metadata: {
            membershipId: "mem-1",
            tabSection: "bank",
            documentId: "doc-deleted-1",
            documentType: "bank_statutory",
            title: "PAN",
            fileName: "pan-card.png",
            submittedAt: "2026-12-09T09:00:00.000Z",
            decision: "rejected",
            reason: "Blurry image",
          },
        },
      ]);

      const result = await getUnifiedMyRequests({
        organizationId: "org-1",
        membershipId: "mem-1",
        category: "document_review",
        status: "rejected",
      });

      expect(result.counts.rejected).toBeGreaterThanOrEqual(1);
      const rejectedDoc = result.items.find(
        (item) => item.id === "doc_rejected_audit-doc-reject-1",
      );
      expect(rejectedDoc).toBeDefined();
      expect(rejectedDoc).toMatchObject({
        category: "document_review",
        commonStatus: "rejected",
        displayStatus: "Rejected",
        requestTypeLabel: "PAN",
        details: "Uploaded document: pan-card.png",
        decisionReason: "Blurry image",
        canWithdraw: false,
        canReupload: false,
      });
    });
  });
});
