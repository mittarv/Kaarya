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

    const companyLogoDir = path.join(publicLogoDir, "companies", "company-1");
    await fs.mkdir(companyLogoDir, { recursive: true });
    await fs.writeFile(path.join(companyLogoDir, "logo.jpg"), "company-logo-content");

    const employeeDir = path.join(publicLogoDir, "employees", "employee-1");
    await fs.mkdir(employeeDir, { recursive: true });
    await fs.writeFile(path.join(employeeDir, "logo.png"), "private-employee-upload");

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

  it("serves entity and company branding images without an admin session", async () => {
    const logo = await fetch(`${baseUrl}/api/branding/orgs/org-1/logo.png?v=1`);
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect(await logo.text()).toBe("public-logo-content");

    const company = await fetch(`${baseUrl}/api/branding/orgs/org-1/companies/company-1/logo.jpg`);
    expect(company.status).toBe(200);
    expect(company.headers.get("content-type")).toBe("image/jpeg");
    expect(await company.text()).toBe("company-logo-content");
  });

  it("blocks an employee upload from the public branding route, even if named like a logo", async () => {
    const blocked = await fetch(`${baseUrl}/api/branding/orgs/org-1/employees/employee-1/logo.png`);
    expect(blocked.status).toBe(404);
  });

  it("blocks tax documents and returns 404", async () => {
    const res = await fetch(`${baseUrl}/uploads/orgs/org-1/tax-documents/doc-1.pdf`);
    expect(res.status).toBe(404);
  });
});
