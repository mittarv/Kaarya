import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createLocalLogoStorage } from "./local-logo-storage.js";

describe("local logo storage", () => {
  it("persists org and company logos on disk", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-local-storage-"));
    const storage = createLocalLogoStorage({ driver: "local", uploadRoot: tempRoot });

    const orgUrl = await storage.saveOrgLogo("org-1", Buffer.from("png"), "image/png");
    expect(orgUrl).toMatch(/^\/uploads\/orgs\/org-1\/logo\.png\?v=\d+$/);

    const companyUrl = await storage.saveCompanyLogo(
      "org-1",
      "company-1",
      Buffer.from("webp"),
      "image/webp",
    );
    expect(companyUrl).toMatch(/^\/uploads\/orgs\/org-1\/companies\/company-1\/logo\.webp\?v=\d+$/);

    const avatarUrl = await storage.saveUserAvatar("user-1", Buffer.from("jpg"), "image/jpeg");
    expect(avatarUrl).toMatch(/^\/uploads\/users\/user-1\/avatar\.jpg\?v=\d+$/);

    await expect(
      fs.access(path.join(tempRoot, "orgs", "org-1", "logo.png")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(tempRoot, "orgs", "org-1", "companies", "company-1", "logo.webp")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(tempRoot, "users", "user-1", "avatar.jpg")),
    ).resolves.toBeUndefined();

    expect(storage.servesUploadsLocally()).toBe(true);
    expect(storage.localUploadsRoot).toBe(tempRoot);

    await fs.rm(tempRoot, { recursive: true, force: true });
  });
});
