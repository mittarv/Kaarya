import { describe, expect, it } from "vitest";
import { employeeSelfProfileSchema } from "./workspace.routes.js";

describe("employeeSelfProfileSchema personal section", () => {
  it("accepts saving personal details with only mandatory starred fields filled", () => {
    const parsed = employeeSelfProfileSchema.safeParse({
      section: "personal",
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91 9123456789",
      dateOfBirth: "2005-01-01",
      gender: null,
      addressLine1: null,
      city: null,
      country: null,
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9876543210",
      emergencyContactRelation: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("still rejects missing mandatory phone, dateOfBirth, or emergency contact fields on personal save", () => {
    const base = {
      section: "personal" as const,
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91 9123456789",
      dateOfBirth: "2005-01-01",
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9876543210",
    };

    expect(employeeSelfProfileSchema.safeParse({ ...base, phone: "" }).success).toBe(false);
    expect(employeeSelfProfileSchema.safeParse({ ...base, dateOfBirth: "" }).success).toBe(false);
    expect(employeeSelfProfileSchema.safeParse({ ...base, emergencyContactName: "" }).success).toBe(
      false,
    );
    expect(
      employeeSelfProfileSchema.safeParse({ ...base, emergencyContactPhone: "" }).success,
    ).toBe(false);
  });
});
