import { describe, expect, it } from "vitest";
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

  it("writes org logos under uploads/orgs/{id}", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-uploads-"));
    process.env.STORAGE_DRIVER = "local";
    process.env.UPLOAD_ROOT = tempRoot;
    resetLogoStorageForTests();

    const organizationId = "test-org-upload";
    const buffer = Buffer.from("fake-png");
    const logoUrl = await saveOrgLogoBuffer(organizationId, buffer, "image/png");
    expect(logoUrl.startsWith(`/uploads/orgs/${organizationId}/logo.png?v=`)).toBe(true);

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
