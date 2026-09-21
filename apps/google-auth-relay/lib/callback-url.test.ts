import { describe, expect, it } from "vitest";
import { isAllowedTenantCallback, audienceFromCallback } from "./callback-url";

describe("tenant_callback validation", () => {
  it("allows https in production", () => {
    const result = isAllowedTenantCallback("https://hr.acme.com/auth/complete", "production");
    expect(result.ok).toBe(true);
  });

  it("rejects http in production", () => {
    const result = isAllowedTenantCallback("http://hr.acme.com/auth/complete", "production");
    expect(result.ok).toBe(false);
  });

  it("allows http://localhost outside production", () => {
    const result = isAllowedTenantCallback(
      "http://localhost:3000/superadmin/auth/complete",
      "development",
    );
    expect(result.ok).toBe(true);
  });

  it("derives audience from host", () => {
    expect(audienceFromCallback("https://hr.acme.com/superadmin/auth/complete")).toBe(
      "hr.acme.com",
    );
    expect(audienceFromCallback("http://localhost:3000/superadmin/auth/complete")).toBe(
      "localhost:3000",
    );
  });
});
