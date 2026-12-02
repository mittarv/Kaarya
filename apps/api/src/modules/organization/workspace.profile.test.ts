import { describe, expect, it } from "vitest";
import { employeeSelfProfileSchema } from "./workspace.routes.js";

const requiredDetails = {
  section: "personal" as const,
  firstName: "Pavan",
  lastName: "Daravath",
  phone: "+91 9123456789",
  dateOfBirth: "2005-01-01",
  emergencyContactName: "Ravi",
  emergencyContactPhone: "+91 9876543210",
};

describe("employee personal details save", () => {
  it("accepts the required fields without gender or address", () => {
    expect(
      employeeSelfProfileSchema.safeParse({
        ...requiredDetails,
        gender: "",
        addressLine1: "",
        city: "",
        country: "",
      }).success,
    ).toBe(true);
  });

  it("still rejects a missing required contact", () => {
    expect(
      employeeSelfProfileSchema.safeParse({ ...requiredDetails, emergencyContactPhone: "" })
        .success,
    ).toBe(false);
  });
});
