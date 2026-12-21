import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNotifySafely, mockLoadMember, mockAudience, mockMembershipFindFirst } = vi.hoisted(
  () => ({
    mockNotifySafely: vi.fn(),
    mockLoadMember: vi.fn(),
    mockAudience: vi.fn(),
    mockMembershipFindFirst: vi.fn(),
  }),
);

vi.mock("../../../lib/prisma.js", () => ({
  prisma: {
    membership: { findFirst: mockMembershipFindFirst },
  },
}));
vi.mock("../../../lib/notification-recipients.js", () => ({
  loadMemberRecipient: mockLoadMember,
  resolveSubjectAudience: mockAudience,
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import {
  notifyEmployeeRequestApproved,
  notifyEmployeeRequestRejected,
  notifyEmployeeRequestSubmitted,
  notifyEmployeeRequestUnderReview,
  notifyEmployeeRequestWithdrawn,
} from "./employee-requests.js";

describe("service request notification events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMembershipFindFirst.mockResolvedValue({
      id: "emp-1",
      userId: "usr-1",
      user: { firstName: "Sindhu", lastName: "Gone", email: "sindhu@example.com" },
    });
  });

  it("maps employee_request.submitted to serviceRequestSubmitted for category reviewers", async () => {
    const reviewer = {
      membershipId: "it-1",
      reason: "audience",
      permissions: ["requests.it.review"],
    };
    const plain = { membershipId: "mgr-1", reason: "manager", permissions: [] };
    mockAudience.mockResolvedValue([reviewer, plain]);

    await notifyEmployeeRequestSubmitted(
      {
        id: "sr-1",
        reference: "SR-0001",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-1",
        status: "pending",
        category: "it",
        requestTypeName: "IT Support",
        subject: "Laptop Replacement",
        description: "My laptop is facing performance issues. Requesting a replacement.",
        createdAt: new Date("2026-12-17T00:00:00.000Z"),
      },
      { membershipId: "emp-1", name: "Sindhu Gone" },
    );

    expect(mockNotifySafely).toHaveBeenCalledTimes(1);
    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("employee_request.submitted");
    expect(call.linkPath).toBe("approvals?pane=service-requests&request=sr-1");
    expect(call.recipients).toEqual([reviewer]);
    expect(call.emailTemplate).toBe("serviceRequestSubmitted");
    expect(call.emailVars).toEqual({
      heading: "New service request submitted",
      description: "Sindhu Gone has submitted a service request for your approval.",
      employeeName: "Sindhu Gone",
      requestType: "IT Support",
      requestSubject: "Laptop Replacement",
      requestedOn: "17 Dec 2026",
      requestDescription: "My laptop is facing performance issues. Requesting a replacement.",
      ctaLabel: "Review request",
      footnote: "This notification has been sent to you for review and necessary action.",
    });
  });

  it("keeps employee_request.under_review on the generic notification template", async () => {
    const employee = { membershipId: "emp-1", reason: "employee", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);

    await notifyEmployeeRequestUnderReview(
      {
        id: "sr-1",
        reference: "SR-0001",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-1",
        status: "under_review",
        category: "it",
        requestTypeName: "IT Support",
        createdAt: new Date("2026-12-17T00:00:00.000Z"),
      },
      { membershipId: "it-1", name: "Laxmi" },
      "Laxmi",
    );

    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("employee_request.under_review");
    expect(call.emailTemplate).toBeUndefined();
  });

  it("maps employee_request.approved to serviceRequestApproved with conditional response document wording", async () => {
    const employee = { membershipId: "emp-1", reason: "employee", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);

    await notifyEmployeeRequestApproved(
      {
        id: "sr-2",
        reference: "REQ-2026-00039",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-2",
        status: "approved",
        category: "hr",
        requestTypeName: "Employment verification letter",
        createdAt: new Date("2026-12-21T00:00:00.000Z"),
      },
      { membershipId: "hr-1", name: "Laxmi" },
      true,
    );

    const withDoc = mockNotifySafely.mock.calls[0]![0];
    expect(withDoc.type).toBe("employee_request.approved");
    expect(withDoc.linkPath).toBe("my-requests?id=sr-2");
    expect(withDoc.emailTemplate).toBe("serviceRequestApproved");
    expect(withDoc.emailVars).toEqual({
      heading: "Service Request Approved",
      description:
        "Your service request for Employment verification letter has been approved. Your response document is ready for download.",
      requestType: "Employment verification letter",
      requestNumber: "REQ-2026-00039",
      requestStatus: "Approved",
      ctaLabel: "View request",
      footnote: "This is an automated notification regarding your service request.",
    });

    mockNotifySafely.mockClear();
    await notifyEmployeeRequestApproved(
      {
        id: "sr-3",
        reference: "REQ-2026-00040",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-2",
        status: "approved",
        category: "hr",
        requestTypeName: "Address proof",
        createdAt: new Date("2026-12-21T00:00:00.000Z"),
      },
      { membershipId: "hr-1", name: "Laxmi" },
      false,
    );

    const withoutDoc = mockNotifySafely.mock.calls[0]![0];
    expect(withoutDoc.emailVars.description).toBe(
      "Your service request for Address proof has been approved.",
    );
  });

  it("maps employee_request.withdrawn to serviceRequestWithdrawn for reviewer/assignee", async () => {
    const reviewer = { membershipId: "hr-1", reason: "admin", permissions: ["requests.hr.review"] };
    mockAudience.mockResolvedValue([reviewer]);

    await notifyEmployeeRequestWithdrawn(
      {
        id: "sr-4",
        reference: "REQ-2026-00038",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-2",
        status: "withdrawn",
        category: "hr",
        requestTypeName: "Bonafide certificate",
        createdAt: new Date("2026-12-21T00:00:00.000Z"),
      },
      { membershipId: "emp-1", name: "Dheeraj Guntaka" },
    );

    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("employee_request.withdrawn");
    expect(call.linkPath).toBe("approvals?pane=service-requests&request=sr-4");
    expect(call.recipients).toEqual([reviewer]);
    expect(call.emailTemplate).toBe("serviceRequestWithdrawn");
    expect(call.emailVars).toEqual({
      heading: "Service Request Withdrawn",
      description:
        "Dheeraj Guntaka has withdrawn their service request for Bonafide certificate. No further action is required.",
      employeeName: "Dheeraj Guntaka",
      requestType: "Bonafide certificate",
      requestNumber: "REQ-2026-00038",
      requestStatus: "Withdrawn",
      ctaLabel: "View request",
      footnote: "This is an automated notification regarding a withdrawn service request.",
    });
  });

  it("maps employee_request.rejected to serviceRequestRejected with optional rejection reason and subject", async () => {
    const employee = { membershipId: "emp-1", reason: "employee", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);

    await notifyEmployeeRequestRejected(
      {
        id: "sr-5",
        reference: "REQ-2026-00041",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-2",
        status: "rejected",
        category: "hr",
        requestTypeName: "Bonafide certificate",
        subject: "Visa support letter",
        createdAt: new Date("2026-12-21T00:00:00.000Z"),
      },
      { membershipId: "hr-1", name: "Laxmi" },
      "Missing supporting document",
    );

    const withReason = mockNotifySafely.mock.calls[0]![0];
    expect(withReason.type).toBe("employee_request.rejected");
    expect(withReason.linkPath).toBe("my-requests?id=sr-5");
    expect(withReason.recipients).toEqual([employee]);
    expect(withReason.emailTemplate).toBe("serviceRequestRejected");
    expect(withReason.emailVars).toEqual({
      heading: "Service Request Rejected",
      description:
        "Your service request for Bonafide certificate has been reviewed and rejected. Please check the details below.",
      requestType: "Bonafide certificate",
      requestNumber: "REQ-2026-00041",
      requestSubject: "Visa support letter",
      requestStatus: "Rejected",
      reasonForRejection: "Missing supporting document",
      ctaLabel: "View request",
      footnote: "This is an automated notification regarding your service request.",
    });
    expect(withReason.content().title).toBe(
      "Request Rejected: Bonafide certificate (REQ-2026-00041)",
    );

    mockNotifySafely.mockClear();
    await notifyEmployeeRequestRejected(
      {
        id: "sr-6",
        reference: "REQ-2026-00042",
        organizationId: "org-1",
        membershipId: "emp-1",
        requestTypeId: "rt-2",
        status: "rejected",
        category: "hr",
        requestTypeName: "Address proof",
        createdAt: new Date("2026-12-21T00:00:00.000Z"),
      },
      { membershipId: "hr-1", name: "Laxmi" },
      null,
    );

    const withoutReason = mockNotifySafely.mock.calls[0]![0];
    expect(withoutReason.emailVars.reasonForRejection).toBeUndefined();
    expect(withoutReason.emailVars.requestSubject).toBeUndefined();
  });
});
