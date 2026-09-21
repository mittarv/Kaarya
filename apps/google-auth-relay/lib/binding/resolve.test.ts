import { describe, expect, it } from "vitest";
import { createMemoryBindingRepository } from "./memory";
import { resolveTenantCallback } from "./resolve";

describe("trust-on-first-use tenant callback binding", () => {
  it("binds on the first call", async () => {
    const repo = createMemoryBindingRepository();
    const first = await resolveTenantCallback({
      ...repo,
      tenantId: "tenant-1",
      tenantCallback: "https://hr.acme.com/auth/complete",
    });
    expect(first).toEqual({
      ok: true,
      callback: "https://hr.acme.com/auth/complete",
    });
    expect(await repo.get("tenant-1")).toBe("https://hr.acme.com/auth/complete");
  });

  it("rejects a mismatched second callback", async () => {
    const repo = createMemoryBindingRepository({
      "tenant-1": "https://hr.acme.com/auth/complete",
    });
    const second = await resolveTenantCallback({
      ...repo,
      tenantId: "tenant-1",
      tenantCallback: "https://evil.example/auth/complete",
    });
    expect(second.ok).toBe(false);
  });

  it("allows an exact matching second call", async () => {
    const repo = createMemoryBindingRepository({
      "tenant-1": "https://hr.acme.com/auth/complete",
    });
    const second = await resolveTenantCallback({
      ...repo,
      tenantId: "tenant-1",
      tenantCallback: "https://hr.acme.com/auth/complete",
    });
    expect(second).toEqual({
      ok: true,
      callback: "https://hr.acme.com/auth/complete",
    });
  });
});
