import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

describe("public /uploads static serving and private document protection", () => {
  let tempRoot: string;
  let prevUploadRoot: string | undefined;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-uploads-test-"));
    prevUploadRoot = process.env.UPLOAD_ROOT;
    process.env.UPLOAD_ROOT = tempRoot;

    // Create a public logo
    const publicLogoDir = path.join(tempRoot, "orgs", "org-1");
    await fs.mkdir(publicLogoDir, { recursive: true });
    await fs.writeFile(path.join(publicLogoDir, "logo.png"), "public-logo-content");

    // Create a private tax document
    const privateTaxDir = path.join(tempRoot, "orgs", "org-1", "tax-documents");
    await fs.mkdir(privateTaxDir, { recursive: true });
    await fs.writeFile(path.join(privateTaxDir, "doc-1.pdf"), "secret-tax-pdf");

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    if (prevUploadRoot !== undefined) {
      process.env.UPLOAD_ROOT = prevUploadRoot;
    } else {
      delete process.env.UPLOAD_ROOT;
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("serves public logos", async () => {
    const res = await fetch(`${baseUrl}/uploads/orgs/org-1/logo.png`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("public-logo-content");
  });

  it("blocks tax documents and returns 404", async () => {
    const res = await fetch(`${baseUrl}/uploads/orgs/org-1/tax-documents/doc-1.pdf`);
    expect(res.status).toBe(404);
  });
});
