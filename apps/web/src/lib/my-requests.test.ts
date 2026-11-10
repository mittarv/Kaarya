import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CATEGORY_LABELS,
  COMMON_STATUS_LABELS,
  computeRequestCounts,
  filterRequests,
  formatCommonStatus,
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
      requestTypeLabel: "Form 16 request",
      commonStatus: "withdrawn",
      nativeStatus: "withdrawn",
      displayStatus: "Withdrawn",
      submittedAt: "2026-01-10T10:00:00.000Z",
      updatedAt: "2026-01-11T10:00:00.000Z",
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
    assert.equal(counts.all, 5);
    assert.equal(counts.open, 2); // 1 pending + 1 under_review
    assert.equal(counts.approved, 1);
    assert.equal(counts.rejected, 1);
    assert.equal(counts.withdrawn, 1);
  });

  it("maps categories and statuses to friendly labels", () => {
    assert.equal(CATEGORY_LABELS.hr_admin, "HR Administration");
    assert.equal(CATEGORY_LABELS.finance, "Finance");
    assert.equal(CATEGORY_LABELS.forms, "Forms");
    assert.equal(CATEGORY_LABELS.document_review, "Document Review");
    assert.equal(COMMON_STATUS_LABELS.open, "Open");
    assert.equal(COMMON_STATUS_LABELS.under_review, "Under Review");
  });

  it("filters requests by status 'open'", () => {
    const filtered = filterRequests(sampleItems, { status: "open" });
    assert.equal(filtered.length, 2);
    assert.equal(filtered[0].reference, "REQ-2026-00001");
    assert.equal(filtered[1].reference, "REQ-2026-00002");
  });

  it("filters requests by category", () => {
    const filtered = filterRequests(sampleItems, { category: "hr_admin" });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].requestTypeLabel, "Employment verification letter");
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
  });
});
