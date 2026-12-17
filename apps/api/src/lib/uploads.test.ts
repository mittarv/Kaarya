import { describe, expect, it, vi } from "vitest";
import { browserBrandLogoUrl, orgRasterLogoKey } from "./storage/logo-keys.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { allowedLogoMime, isInlineLogoUrl, saveOrgLogoBuffer, uploadsRoot } from "./uploads.js";
import { resetLogoStorageForTests } from "./storage/create-logo-storage.js";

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

  it("serves older managed logo URLs through the app and keeps PDF logo lookup working", () => {
    const base = "https://assets.example.test/bucket";
    vi.stubEnv("S3_PUBLIC_URL_BASE", base);
    try {
      expect(browserBrandLogoUrl("org-1", "/uploads/orgs/org-1/logo.png?v=1")).toBe(
        "/api/branding/orgs/org-1/logo.png?v=1",
      );
      const stored = `${base}/orgs/org-1/companies/company-1/logo.jpg?v=2`;
      const served = browserBrandLogoUrl("org-1", stored);
      expect(served).toBe("/api/branding/orgs/org-1/companies/company-1/logo.jpg?v=2");
      expect(orgRasterLogoKey("org-1", served!, base)).toBe(
        "orgs/org-1/companies/company-1/logo.jpg",
      );
      expect(orgRasterLogoKey("org-2", served!, base)).toBeNull();
      expect(browserBrandLogoUrl("org-1", "https://example.test/logo.png")).toBe(
        "https://example.test/logo.png",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("writes org logos under uploads/orgs/{id}", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-uploads-"));
    process.env.STORAGE_DRIVER = "local";
    process.env.UPLOAD_ROOT = tempRoot;
    resetLogoStorageForTests();

    const organizationId = "test-org-upload";
    const buffer = Buffer.from("fake-png");
    const logoUrl = await saveOrgLogoBuffer(organizationId, buffer, "image/png");
    expect(logoUrl.startsWith(`/api/branding/orgs/${organizationId}/logo.png?v=`)).toBe(true);

    const root = uploadsRoot();
    expect(root).toBeDefined();
    const filePath = path.join(root!, "orgs", organizationId, "logo.png");
    await expect(fs.access(filePath)).resolves.toBeUndefined();

    delete process.env.STORAGE_DRIVER;
    delete process.env.UPLOAD_ROOT;
    resetLogoStorageForTests();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });
});
