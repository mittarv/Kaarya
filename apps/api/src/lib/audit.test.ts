import { describe, expect, it } from "vitest";
import { humanAuditDescription, sanitizeAuditValues, snapshotDiff } from "./audit.js";

describe("audit service helpers", () => {
  it("redacts secrets from audit payloads", () => {
    expect(
      sanitizeAuditValues({
        department: "Engineering",
        passwordHash: "secret",
        googleClientSecret: "x",
      }),
    ).toEqual({
      department: "Engineering",
      passwordHash: "[redacted]",
      googleClientSecret: "[redacted]",
    });
  });

  it("builds a human description and snapshot diff", () => {
    expect(
      humanAuditDescription({
        action: "JOB_ROLE_UPDATED",
        entityType: "job_role",
        changedFields: ["name"],
      }),
    ).toContain("job role");
    expect(snapshotDiff({ name: "A" }, { name: "B" })).toEqual({
      changedFields: ["name"],
      previousValues: { name: "A" },
      updatedValues: { name: "B" },
    });
  });
});
