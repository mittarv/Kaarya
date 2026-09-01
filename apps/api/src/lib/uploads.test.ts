import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { allowedLogoMime, isInlineLogoUrl, saveOrgLogoBuffer, uploadsRoot } from "./uploads.js";

describe("uploads", () => {
  it("accepts supported logo mime types", () => {
    expect(allowedLogoMime("image/png")).toBe(true);
    expect(allowedLogoMime("image/jpeg")).toBe(true);
    expect(allowedLogoMime("application/pdf")).toBe(false);
  });

  it("detects inline logo urls", () => {
    expect(isInlineLogoUrl("data:image/png;base64,abc")).toBe(true);
    expect(isInlineLogoUrl("/uploads/orgs/x/logo.png")).toBe(false);
  });

  it("writes org logos under uploads/orgs/{id}", async () => {
    const organizationId = "test-org-upload";
    const buffer = Buffer.from("fake-png");
    const logoUrl = await saveOrgLogoBuffer(organizationId, buffer, "image/png");
    expect(logoUrl.startsWith(`/uploads/orgs/${organizationId}/logo.png?v=`)).toBe(true);
    const filePath = path.join(uploadsRoot, "orgs", organizationId, "logo.png");
    await expect(fs.access(filePath)).resolves.toBeUndefined();
    await fs.rm(path.join(uploadsRoot, "orgs", organizationId), {
      recursive: true,
      force: true,
    });
  });
});
