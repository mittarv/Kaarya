import { describe, expect, it } from "vitest";
import { SIGNUP_MESSAGES, validateSignup } from "./register.validation.js";

describe("validateSignup", () => {
  const valid = {
    email: "Admin@Company.COM",
    password: "secret123",
    organizationName: "  Acme  Industries  ",
  };

  it("normalizes email and organization name", () => {
    const result = validateSignup(valid);
    expect(result.errors).toEqual([]);
    expect(result.values.email).toBe("admin@company.com");
    expect(result.values.organizationName).toBe("Acme Industries");
  });

  it("rejects missing or invalid email", () => {
    expect(validateSignup({ ...valid, email: "" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.emailInvalid,
    );
    expect(validateSignup({ ...valid, email: "not-an-email" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.emailInvalid,
    );
    expect(validateSignup({ ...valid, email: `${"a".repeat(250)}@x.com` }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.emailInvalid,
    );
  });

  it("rejects passwords shorter than 8 characters", () => {
    expect(validateSignup({ ...valid, password: "short" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.passwordShort,
    );
    expect(validateSignup({ ...valid, password: "" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.passwordShort,
    );
  });

  it("validates organization name", () => {
    expect(validateSignup({ ...valid, organizationName: "" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.orgRequired,
    );
    expect(validateSignup({ ...valid, organizationName: "A" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.orgShort,
    );
    expect(validateSignup({ ...valid, organizationName: "A".repeat(101) }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.orgLong,
    );
    expect(validateSignup({ ...valid, organizationName: "Acme <script>" }).errors[0]?.message).toBe(
      SIGNUP_MESSAGES.orgInvalid,
    );
    expect(validateSignup({ ...valid, organizationName: "MittArv & Co., Ltd." }).errors).toEqual(
      [],
    );
  });

  it("keeps other valid fields when one field fails", () => {
    const result = validateSignup({ ...valid, password: "123" });
    expect(result.values.email).toBe("admin@company.com");
    expect(result.values.organizationName).toBe("Acme Industries");
    expect(result.errors).toHaveLength(1);
  });
});
