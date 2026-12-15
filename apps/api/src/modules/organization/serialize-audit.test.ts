import { describe, expect, it } from "vitest";
import type { ResolvedFieldPolicy } from "../../lib/field-sensitivity.js";
import { serializeAuditLog } from "./serialize-audit.js";

const policies: ResolvedFieldPolicy[] = [
  {
    key: "phone",
    label: "Phone",
    sensitive: true,
    sensitivityLevel: "sensitive",
    maskPattern: "phone",
    maskFirstN: null,
  },
  {
    key: "profile.personalEmail",
    label: "Personal email",
    sensitive: true,
    sensitivityLevel: "sensitive",
    maskPattern: "email",
    maskFirstN: null,
  },
  {
    key: "profile.addressLine1",
    label: "Address",
    sensitive: false,
    sensitivityLevel: "standard",
    maskPattern: "full",
    maskFirstN: null,
  },
];

const row = {
  id: 1,
  organizationId: "org",
  actorUserId: null,
  actorName: "Admin",
  actorType: "USER",
  action: "UPDATE",
  module: "operations",
  feature: "employee_records",
  description: "Updated the employee record.",
  resourceType: "membership",
  resourceId: "m1",
  status: "SUCCESS",
  source: "API",
  changedFields: ["phone", "profile.addressLine1", "departmentId"],
  previousValues: { phone: "9551234567", "profile.addressLine1": "Old St", departmentId: "d1" },
  updatedValues: { phone: "9000011111", "profile.addressLine1": "New St", departmentId: "d2" },
  metadata: {},
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("serializeAuditLog", () => {
  it("masks sensitive policy fields and keeps other values", () => {
    const out = serializeAuditLog(row, policies);
    expect(out.previousValues.phone).toBe("******4567");
    expect(out.updatedValues.phone).toBe("******1111");
    expect(out.previousValues["profile.addressLine1"]).toBe("Old St");
    expect(out.updatedValues.departmentId).toBe("d2");
  });

  it("leaves values alone when no policy applies", () => {
    const out = serializeAuditLog(row, []);
    expect(out.previousValues.phone).toBe("9551234567");
  });
});
