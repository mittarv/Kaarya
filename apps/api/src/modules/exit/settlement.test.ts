import { describe, expect, it } from "vitest";
import { parseUpdateSettlement } from "./settlement.validation.js";

describe("Settlement Validation", () => {
  it("accepts valid settlement updates with amounts", () => {
    const result = parseUpdateSettlement({
      status: "completed",
      notes: "Full and final settlement calculated and verified.",
      amounts: {
        severance: 50000,
        gratuity: 25000,
        pendingSalary: 75000,
        leaveEncashment: 10000,
        deductions: 5000,
        netPayable: 155000,
        currency: "INR",
      },
      documentId: "doc-123",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe("completed");
      expect(result.data.notes).toContain("Full and final settlement");
      expect(result.data.amounts?.netPayable).toBe(155000);
      expect(result.data.documentId).toBe("doc-123");
    }
  });

  it("accepts status open with partial notes", () => {
    const result = parseUpdateSettlement({
      status: "open",
      notes: "Waiting on finance inputs",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe("open");
      expect(result.data.notes).toBe("Waiting on finance inputs");
    }
  });

  it("rejects invalid status", () => {
    const result = parseUpdateSettlement({
      status: "finished",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Status must be 'open' or 'completed'");
    }
  });

  it("handles empty payload gracefully", () => {
    const result = parseUpdateSettlement({});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBeUndefined();
      expect(result.data.amounts).toBeUndefined();
    }
  });
});
