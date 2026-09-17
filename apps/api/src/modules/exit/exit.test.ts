import { describe, expect, it } from "vitest";
import {
  parseAdvanceStage,
  parseCreateFieldDefinition,
  parseCreateOffboardingCase,
  parseCreateVoluntaryCase,
  parseUpdateFieldDefinition,
} from "./exit.validation.js";

describe("Exit Field Definition Validation", () => {
  it("accepts valid text field definition", () => {
    const result = parseCreateFieldDefinition({
      key: "handover_notes",
      label: "Handover Notes",
      fieldType: "textarea",
      appliesTo: "both",
      required: false,
      visibility: "both",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.key).toBe("handover_notes");
      expect(result.data.label).toBe("Handover Notes");
      expect(result.data.fieldType).toBe("textarea");
      expect(result.data.appliesTo).toBe("both");
      expect(result.data.visibility).toBe("both");
      expect(result.data.required).toBe(false);
      expect(result.data.options).toBeNull();
    }
  });

  it("accepts valid dropdown field definition with options", () => {
    const result = parseCreateFieldDefinition({
      key: "reason_category",
      label: "Reason Category",
      fieldType: "dropdown",
      appliesTo: "voluntary",
      required: true,
      options: ["Better Opportunity", "Relocation", "Personal Reasons"],
      visibility: "both",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.fieldType).toBe("dropdown");
      expect(result.data.options).toEqual(["Better Opportunity", "Relocation", "Personal Reasons"]);
    }
  });

  it("rejects dropdown field definition without options", () => {
    const result = parseCreateFieldDefinition({
      key: "reason_category",
      label: "Reason Category",
      fieldType: "dropdown",
      appliesTo: "voluntary",
      required: true,
      options: [],
      visibility: "both",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Dropdown fields require a non-empty list of options");
    }
  });

  it("sanitizes key and enforces key length/characters", () => {
    const invalidKey = parseCreateFieldDefinition({
      key: "x",
      label: "Too short key",
      fieldType: "text",
    });
    expect(invalidKey.ok).toBe(false);

    const validKey = parseCreateFieldDefinition({
      key: "Asset Return Status",
      label: "Asset Return Status",
      fieldType: "text",
    });
    expect(validKey.ok).toBe(true);
    if (validKey.ok) {
      expect(validKey.data.key).toBe("asset_return_status");
    }
  });

  it("rejects invalid field type", () => {
    const result = parseCreateFieldDefinition({
      key: "custom_flag",
      label: "Custom Flag",
      fieldType: "unsupported_type",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Field type must be");
    }
  });

  it("accepts valid partial update payload", () => {
    const result = parseUpdateFieldDefinition({
      label: "Updated Label",
      required: true,
      visibility: "operations",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.label).toBe("Updated Label");
      expect(result.data.required).toBe(true);
      expect(result.data.visibility).toBe("operations");
    }
  });
});

describe("Voluntary Case Payload Validation", () => {
  it("accepts valid voluntary exit submission", () => {
    const result = parseCreateVoluntaryCase({
      lastWorkingDay: "2026-10-31",
      values: {
        reason_detail: "Pursuing higher education",
        personal_email: "test@example.com",
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.lastWorkingDay).toBe("2026-10-31");
      expect(result.data.values.reason_detail).toBe("Pursuing higher education");
    }
  });

  it("rejects invalid last working day format", () => {
    const result = parseCreateVoluntaryCase({
      lastWorkingDay: "31-10-2026",
      values: {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Proposed last working day (YYYY-MM-DD) is required");
    }
  });
});

describe("Offboarding Case Payload Validation", () => {
  it("accepts valid offboarding submission", () => {
    const result = parseCreateOffboardingCase({
      membershipId: "mem-abc-123",
      lastWorkingDay: "2026-10-15",
      noticeApplicable: false,
      values: {
        termination_type: "mutual_separation",
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.membershipId).toBe("mem-abc-123");
      expect(result.data.lastWorkingDay).toBe("2026-10-15");
      expect(result.data.noticeApplicable).toBe(false);
      expect(result.data.values.termination_type).toBe("mutual_separation");
    }
  });

  it("rejects missing membershipId", () => {
    const result = parseCreateOffboardingCase({
      membershipId: "",
      lastWorkingDay: "2026-10-15",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Select an employee to offboard");
    }
  });

  it("rejects missing lastWorkingDay", () => {
    const result = parseCreateOffboardingCase({
      membershipId: "mem-abc-123",
      lastWorkingDay: "",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Last working day (YYYY-MM-DD) is required");
    }
  });
});

describe("Stage Advance Payload Validation", () => {
  it("accepts valid target stage transitions", () => {
    const stages = ["acknowledged", "notice", "clearance", "settlement", "closed"] as const;
    for (const stage of stages) {
      const result = parseAdvanceStage({ targetStatus: stage, note: "Proceeding" });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data.targetStatus).toBe(stage);
        expect(result.data.note).toBe("Proceeding");
      }
    }
  });

  it("rejects invalid target stage", () => {
    const result = parseAdvanceStage({ targetStatus: "invalid_stage" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Invalid target stage");
    }
  });
});
