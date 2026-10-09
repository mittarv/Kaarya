import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    company: { findFirst: vi.fn() },
  },
}));

vi.mock("../../lib/instance-branding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/instance-branding.js")>()),
  getInstanceColorScheme: vi.fn(async () => ({
    tokens: [{ key: "primary", label: "Primary", value: "#9f3d55", source: "picked" }],
  })),
  getInstanceName: vi.fn(async () => "MittArv"),
}));

import { prisma } from "../../lib/prisma.js";
import { resolveMailBrand } from "./mail-brand.js";

const findOrganization = vi.mocked(prisma.organization.findUnique);
const findCompany = vi.mocked(prisma.company.findFirst);

describe("resolveMailBrand", () => {
  beforeEach(() => {
    findOrganization.mockReset();
    findCompany.mockReset();
  });

  it("uses the logo an entity admin uploaded", async () => {
    findOrganization.mockResolvedValue({
      name: "Acme",
      logoUrl: "https://cdn.example/orgs/o1/logo.png?v=2",
    } as never);
    findCompany.mockResolvedValue({
      name: "Acme Pvt Ltd",
      logoUrl: "https://cdn.example/c.png",
    } as never);

    const brand = await resolveMailBrand("o1");
    expect(brand.name).toBe("Acme");
    expect(brand.logoUrl).toBe("https://cdn.example/orgs/o1/logo.png?v=2");
    expect(brand.colors.primary).toBe("#9f3d55");
  });

  it("falls back to the primary company logo, like the workspace header", async () => {
    findOrganization.mockResolvedValue({ name: "Acme", logoUrl: null } as never);
    findCompany.mockResolvedValue({
      name: "Acme Pvt Ltd",
      logoUrl: "/uploads/orgs/o1/companies/c1/logo.png",
    } as never);

    const brand = await resolveMailBrand("o1");
    expect(brand.logoUrl).toMatch(/^https?:\/\/.+\/uploads\/orgs\/o1\/companies\/c1\/logo\.png$/);
  });

  it("has no logo when neither the entity nor its company uploaded one", async () => {
    findOrganization.mockResolvedValue({ name: "Acme", logoUrl: null } as never);
    findCompany.mockResolvedValue(null);

    expect((await resolveMailBrand("o1")).logoUrl).toBeNull();
  });

  it("uses the instance name for mail outside an entity", async () => {
    const brand = await resolveMailBrand();
    expect(brand.name).toBe("MittArv");
    expect(brand.logoUrl).toBeNull();
    expect(findOrganization).not.toHaveBeenCalled();
  });
});
