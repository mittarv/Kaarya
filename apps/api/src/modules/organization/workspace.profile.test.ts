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
      emergencyContactName: null,
      emergencyContactPhone: null,
      emergencyContactRelation: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("still rejects missing mandatory phone or dateOfBirth on personal save", () => {
    const missingPhone = employeeSelfProfileSchema.safeParse({
      section: "personal",
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "",
      dateOfBirth: "2005-01-01",
    });
    expect(missingPhone.success).toBe(false);

    const missingDob = employeeSelfProfileSchema.safeParse({
      section: "personal",
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91 9123456789",
      dateOfBirth: "",
    });
    expect(missingDob.success).toBe(false);
  });
});
