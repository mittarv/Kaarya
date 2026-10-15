import { describe, expect, it } from "vitest";
import {
  ORGANIZATION_SUPERADMIN_ACTOR,
  actorDisplayName,
  humanAuditDescription,
  sanitizeAuditValues,
  snapshotDiff,
} from "./audit.js";

describe("audit service helpers", () => {
  it("redacts secrets from audit payloads", () => {
    expect(
      sanitizeAuditValues({
        department: "Engineering",
        passwordHash: "secret",
        googleClientSecret: "x",
        jwt: "eyJ",
        DATABASE_URL: "mysql://user:pass@host/db",
      }),
    ).toEqual(
      expect.objectContaining({
        department: "Engineering",
        passwordHash: "[redacted]",
        googleClientSecret: "[redacted]",
        jwt: "[redacted]",
        DATABASE_URL: "[redacted]",
      }),
    );
  });

  it("redacts nested secrets recursively", () => {
    expect(
      sanitizeAuditValues({
        registeredOffice: {
          city: "Bengaluru",
          apiKey: "abc",
          nested: { authorization: "Bearer x" },
        },
      }),
    ).toEqual({
      registeredOffice: {
        city: "Bengaluru",
        apiKey: "[redacted]",
        nested: { authorization: "[redacted]" },
      },
    });
  });

  it("builds a human description and snapshot diff", () => {
    expect(
      humanAuditDescription({
        action: "JOB_ROLE_UPDATED",
        entityType: "job_role",
        changedFields: ["name"],
      }),
    ).toContain("job title");
    expect(snapshotDiff({ name: "A" }, { name: "B" })).toEqual({
      changedFields: ["name"],
      previousValues: { name: "A" },
      updatedValues: { name: "B" },
    });
  });

  it("records redacted sensitive field changes in snapshot diff", () => {
    expect(snapshotDiff({ token: "a" }, { token: "b" })).toEqual({
      changedFields: ["token"],
      previousValues: { token: "[redacted]" },
      updatedValues: { token: "[redacted]" },
    });
  });

  it("labels Organization Superadmin actors while platform entity access is active", () => {
    expect(
      actorDisplayName({
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        auditAsOrganizationSuperadmin: true,
      }),
    ).toBe(ORGANIZATION_SUPERADMIN_ACTOR);
    expect(
      actorDisplayName({
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
      }),
    ).toBe("Ada Lovelace");
  });

  it("flags an employee sign-in that carries Organization Superadmin powers", () => {
    expect(
      actorDisplayName({
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        auditWithOrganizationSuperadminPowers: true,
      }),
    ).toBe(`Ada Lovelace (as ${ORGANIZATION_SUPERADMIN_ACTOR})`);
  });
});
