import { describe, expect, it } from "vitest";
import { parseUpdateClearanceItem, parseUpdateClearanceTemplate } from "./clearance.validation.js";

describe("Clearance Template Validation", () => {
  it("accepts valid template and items", () => {
    const result = parseUpdateClearanceTemplate({
      title: "Engineering Clearance",
      description: "Department specific clearance",
      items: [
        { title: "Laptop return", required: true, displayOrder: 0 },
        { title: "Github access revoke", required: true, displayOrder: 1 },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.title).toBe("Engineering Clearance");
      expect(result.data.items).toHaveLength(2);
    }
  });

  it("rejects empty items list", () => {
    const result = parseUpdateClearanceTemplate({
      title: "Test",
      items: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Clearance checklist must have at least one item");
    }
  });

  it("rejects item without title", () => {
    const result = parseUpdateClearanceTemplate({
      items: [{ title: "" }],
    });
    expect(result.ok).toBe(false);
  });
});

describe("Clearance Item Status Update Validation", () => {
  it("accepts valid status done without note", () => {
    const result = parseUpdateClearanceItem({
      status: "done",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe("done");
    }
  });

  it("accepts valid status waived with reason note", () => {
    const result = parseUpdateClearanceItem({
      status: "waived",
      actionNote: "Asset reported lost and deducted from settlement",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe("waived");
      expect(result.data.actionNote).toContain("Asset reported lost");
    }
  });

  it("rejects waived status without reason note", () => {
    const result = parseUpdateClearanceItem({
      status: "waived",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("A reason is required to waive a clearance requirement");
    }
  });

  it("rejects invalid status", () => {
    const result = parseUpdateClearanceItem({
      status: "approved",
    });
    expect(result.ok).toBe(false);
  });
});
