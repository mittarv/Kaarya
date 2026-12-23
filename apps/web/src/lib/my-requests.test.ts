import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CATEGORY_LABELS,
  COMMON_STATUS_LABELS,
  computeRequestCounts,
  executeWithdrawRequest,
  filterRequests,
  formatCommonStatus,
  getWithdrawRequestConfig,
  isRequestOpen,
} from "./my-requests";
import type { UnifiedMyRequestItem } from "./types";

describe("my-requests helpers", () => {
  const sampleItems: UnifiedMyRequestItem[] = [
    {
      id: "req-1",
      sourceType: "service_request",
      sourceId: "req-1",
      reference: "REQ-2026-00001",
      category: "hr_admin",
      categoryLabel: "HR Administration",
      requestTypeLabel: "Employment verification letter",
      commonStatus: "pending",
      nativeStatus: "pending",
      displayStatus: "Pending",
      submittedAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-03-01T10:00:00.000Z",
      details: "Need for mortgage application",
      canWithdraw: true,
      hasResponseDocument: false,
    },
    {
      id: "req-2",
      sourceType: "service_request",
      sourceId: "req-2",
      reference: "REQ-2026-00002",
      category: "finance",
      categoryLabel: "Finance",
      requestTypeLabel: "Salary breakup letter",
      commonStatus: "under_review",
      nativeStatus: "under_review",
      displayStatus: "Under Review",
      submittedAt: "2026-03-02T10:00:00.000Z",
      updatedAt: "2026-03-02T12:00:00.000Z",
      details: "Need breakup breakdown",
      canWithdraw: false,
      hasResponseDocument: false,
    },
    {
      id: "leave-1",
      sourceType: "leave",
      sourceId: "lv-1",
      reference: "LV-LV-1",
      category: "leave",
      categoryLabel: "Leave",
      requestTypeLabel: "Casual Leave",
      commonStatus: "approved",
      nativeStatus: "approved",
      displayStatus: "Approved",
      submittedAt: "2026-02-15T10:00:00.000Z",
      updatedAt: "2026-02-16T10:00:00.000Z",
      details: "Family function",
      canWithdraw: false,
      hasResponseDocument: false,
    },
    {
      id: "doc-1",
      sourceType: "document",
      sourceId: "doc-1",
      reference: "DOC-DOC-1",
      category: "document_review",
      categoryLabel: "Document Review",
      requestTypeLabel: "PAN Card",
      commonStatus: "rejected",
      nativeStatus: "rejected",
      displayStatus: "Rejected",
      submittedAt: "2026-02-20T10:00:00.000Z",
      updatedAt: "2026-02-21T10:00:00.000Z",
      decisionReason: "Image is blurry, please re-upload clear scan",
      canWithdraw: false,
      canReupload: true,
      hasResponseDocument: false,
    },
    {
      id: "req-3",
      sourceType: "service_request",
      sourceId: "req-3",
      reference: "REQ-2026-00003",
      category: "forms",
      categoryLabel: "Forms",
      requestTypeLabel: "Form 130 request",
      commonStatus: "withdrawn",
      nativeStatus: "withdrawn",
      displayStatus: "Withdrawn",
      submittedAt: "2026-01-10T10:00:00.000Z",
      updatedAt: "2026-01-11T10:00:00.000Z",
      canWithdraw: false,
      hasResponseDocument: false,
    },
    {
      id: "reimb-1",
      sourceType: "reimbursement",
      sourceId: "clm-1",
      reference: "CLM-2026-0001",
      category: "reimbursement",
      categoryLabel: "Reimbursement",
      requestTypeLabel: "Client dinner",
      commonStatus: "approved",
      nativeStatus: "paid",
      displayStatus: "Approved · Paid",
      submittedAt: "2026-02-01T10:00:00.000Z",
      updatedAt: "2026-02-03T10:00:00.000Z",
      details: "Team dinner with client",
      canWithdraw: false,
      hasResponseDocument: false,
    },
    {
      id: "prof-1",
      sourceType: "profile_change",
      sourceId: "pch-1",
      reference: "PCH-2026-0001",
      category: "profile_change",
      categoryLabel: "Profile Change",
      requestTypeLabel: "Personal details",
      commonStatus: "pending",
      nativeStatus: "submitted",
      displayStatus: "Pending",
      submittedAt: "2026-03-05T10:00:00.000Z",
      updatedAt: "2026-03-05T10:00:00.000Z",
      details: "Address change",
      canWithdraw: false,
      hasResponseDocument: false,
    },
  ];

  it("identifies open requests correctly", () => {
    assert.equal(isRequestOpen("pending"), true);
    assert.equal(isRequestOpen("under_review"), true);
    assert.equal(isRequestOpen("approved"), false);
    assert.equal(isRequestOpen("rejected"), false);
    assert.equal(isRequestOpen("withdrawn"), false);
  });

  it("formats common status labels properly", () => {
    assert.equal(formatCommonStatus("under_review"), "Under Review");
    assert.equal(formatCommonStatus("pending"), "Pending");
    assert.equal(formatCommonStatus("approved"), "Approved");
  });

  it("computes accurate counts for all status buckets", () => {
    const counts = computeRequestCounts(sampleItems);
    assert.equal(counts.all, 7);
    assert.equal(counts.open, 3); // 1 pending + 1 under_review + 1 pending (profile_change)
    assert.equal(counts.approved, 2); // 1 leave + 1 reimbursement
    assert.equal(counts.rejected, 1);
    assert.equal(counts.withdrawn, 1);
  });

  it("maps categories and statuses to friendly labels", () => {
    assert.equal(CATEGORY_LABELS.hr_admin, "HR Administration");
    assert.equal(CATEGORY_LABELS.finance, "Finance");
    assert.equal(CATEGORY_LABELS.forms, "Forms");
    assert.equal(CATEGORY_LABELS.document_review, "Document Review");
    assert.equal(CATEGORY_LABELS.reimbursement, "Reimbursement");
    assert.equal(CATEGORY_LABELS.profile_change, "Profile Change");
    assert.equal(COMMON_STATUS_LABELS.open, "Open");
    assert.equal(COMMON_STATUS_LABELS.under_review, "Under Review");
  });

  it("filters requests by status 'open'", () => {
    const filtered = filterRequests(sampleItems, { status: "open" });
    assert.equal(filtered.length, 3);
    assert.equal(filtered[0].reference, "REQ-2026-00001");
    assert.equal(filtered[1].reference, "REQ-2026-00002");
    assert.equal(filtered[2].reference, "PCH-2026-0001");
  });

  it("filters requests by category", () => {
    const hrFiltered = filterRequests(sampleItems, { category: "hr_admin" });
    assert.equal(hrFiltered.length, 1);
    assert.equal(hrFiltered[0].requestTypeLabel, "Employment verification letter");

    const reimbFiltered = filterRequests(sampleItems, { category: "reimbursement" });
    assert.equal(reimbFiltered.length, 1);
    assert.equal(reimbFiltered[0].reference, "CLM-2026-0001");
    assert.equal(reimbFiltered[0].displayStatus, "Approved · Paid");

    const profFiltered = filterRequests(sampleItems, { category: "profile_change" });
    assert.equal(profFiltered.length, 1);
    assert.equal(profFiltered[0].reference, "PCH-2026-0001");
  });

  it("filters requests by search term across reference, label, or details", () => {
    const byRef = filterRequests(sampleItems, { search: "00002" });
    assert.equal(byRef.length, 1);
    assert.equal(byRef[0].reference, "REQ-2026-00002");

    const byDetails = filterRequests(sampleItems, { search: "mortgage" });
    assert.equal(byDetails.length, 1);
    assert.equal(byDetails[0].reference, "REQ-2026-00001");

    const byLabel = filterRequests(sampleItems, { search: "pan card" });
    assert.equal(byLabel.length, 1);
    assert.equal(byLabel[0].reference, "DOC-DOC-1");

    const byReimb = filterRequests(sampleItems, { search: "dinner" });
    assert.equal(byReimb.length, 1);
    assert.equal(byReimb[0].reference, "CLM-2026-0001");
  });
});

describe("my-requests withdraw helpers", () => {
  it("routes reimbursement withdraw to the employee self-service claim endpoint", () => {
    const cfg = getWithdrawRequestConfig("claim-123", "reimbursement");
    assert.equal(cfg.path, "/api/org/me/reimbursement-claims/claim-123/withdraw");
    assert.equal(cfg.init.method, "POST");
    assert.equal(cfg.init.body, JSON.stringify({}));
  });

  it("routes form16 withdraw to the employee self-service Form 130 endpoint", () => {
    const cfg = getWithdrawRequestConfig("tax-req-123", "form16");
    assert.equal(cfg.path, "/api/org/me/form16/requests/tax-req-123/withdraw");
    assert.equal(cfg.init.method, "POST");
    assert.equal(cfg.init.body, JSON.stringify({}));
  });

  it("keeps generic service_request withdraw routed to my-requests endpoint", () => {
    const cfg = getWithdrawRequestConfig("req-123", "service_request");
    assert.equal(cfg.path, "/api/org/my-requests/req-123/withdraw");
    assert.equal(cfg.init.method, "POST");
  });

  it("executes withdrawal, calls onSuccess to refresh list, and resets loading state", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    const loadingStates: boolean[] = [];
    let refreshed = false;

    const ok = await executeWithdrawRequest({
      id: "claim-123",
      sourceType: "reimbursement",
      isWithdrawing: false,
      setWithdrawing: (val) => loadingStates.push(val),
      callApi: async <T>(path: string, init?: RequestInit) => {
        calls.push({ path, init });
        return { success: true } as T;
      },
      onSuccess: () => {
        refreshed = true;
      },
      onError: () => {
        assert.fail("onError should not be called on success");
      },
    });

    assert.equal(ok, true);
    assert.equal(refreshed, true);
    assert.deepEqual(loadingStates, [true, false]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, "/api/org/me/reimbursement-claims/claim-123/withdraw");
    assert.equal(calls[0].init?.method, "POST");
  });

  it("displays an error when withdrawal fails and resets loading state", async () => {
    const loadingStates: boolean[] = [];
    let errorMessage = "";

    const ok = await executeWithdrawRequest({
      id: "claim-123",
      sourceType: "reimbursement",
      isWithdrawing: false,
      setWithdrawing: (val) => loadingStates.push(val),
      callApi: async () => {
        throw new Error("Only submitted claims can be withdrawn.");
      },
      onSuccess: () => {
        assert.fail("onSuccess should not be called on failure");
      },
      onError: (msg) => {
        errorMessage = msg;
      },
    });

    assert.equal(ok, false);
    assert.equal(errorMessage, "Only submitted claims can be withdrawn.");
    assert.deepEqual(loadingStates, [true, false]);
  });

  it("prevents duplicate withdrawal submissions while a request is already in flight", async () => {
    let apiCalled = false;
    let stateChanged = false;

    const ok = await executeWithdrawRequest({
      id: "claim-123",
      sourceType: "reimbursement",
      isWithdrawing: true,
      setWithdrawing: () => {
        stateChanged = true;
      },
      callApi: async <T>() => {
        apiCalled = true;
        return { success: true } as T;
      },
      onSuccess: () => {},
      onError: () => {},
    });

    assert.equal(ok, false);
    assert.equal(apiCalled, false);
    assert.equal(stateChanged, false);
  });
});
