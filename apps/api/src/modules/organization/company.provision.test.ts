import { describe, expect, it, vi } from "vitest";
import { ensureDefaultCompany, syncPrimaryCompanyFromOrgProfile } from "./company.provision.js";

describe("company.provision", () => {
  describe("ensureDefaultCompany", () => {
    it("strips data: URLs so oversized base64 strings do not hit MySQL VARCHAR(512)", async () => {
      const createMock = vi.fn().mockResolvedValue({ id: "comp-1", name: "Acme Corp" });
      const db = {
        company: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: createMock,
        },
        companyAddress: {
          create: vi.fn().mockResolvedValue({ id: "addr-1" }),
        },
      } as any;

      await ensureDefaultCompany(db, {
        organizationId: "org-1",
        name: "Acme Corp",
        logoUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      });

      expect(createMock).toHaveBeenCalledTimes(1);
      const callData = createMock.mock.calls[0][0].data;
      expect(callData.logoUrl).toBeNull();
      expect(callData.name).toBe("Acme Corp");
    });

    it("preserves valid storage/HTTP logo URLs", async () => {
      const createMock = vi.fn().mockResolvedValue({ id: "comp-2", name: "Beta LLC" });
      const db = {
        company: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: createMock,
        },
        companyAddress: {
          create: vi.fn().mockResolvedValue({ id: "addr-2" }),
        },
      } as any;

      const validUrl = "/uploads/orgs/org-2/logo.png?v=1700000000";
      await ensureDefaultCompany(db, {
        organizationId: "org-2",
        name: "Beta LLC",
        logoUrl: validUrl,
      });

      expect(createMock).toHaveBeenCalledTimes(1);
      const callData = createMock.mock.calls[0][0].data;
      expect(callData.logoUrl).toBe(validUrl);
    });
  });

  describe("syncPrimaryCompanyFromOrgProfile", () => {
    it("strips data: URLs when syncing profile to company", async () => {
      const updateMock = vi
        .fn()
        .mockResolvedValue({ id: "comp-1", name: "Acme Corp", addresses: [] });
      const db = {
        company: {
          findFirst: vi.fn().mockResolvedValue({
            id: "comp-1",
            organizationId: "org-1",
            addresses: [],
          }),
          update: updateMock,
        },
        companyAddress: {
          create: vi.fn(),
          update: vi.fn(),
        },
      } as any;

      await syncPrimaryCompanyFromOrgProfile(db, {
        organizationId: "org-1",
        legalName: "Acme Corp",
        logoUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      });

      expect(updateMock).toHaveBeenCalledTimes(1);
      const updateData = updateMock.mock.calls[0][0].data;
      expect(updateData.logoUrl).toBeNull();
    });

    it("preserves valid storage logo URLs during profile sync", async () => {
      const updateMock = vi
        .fn()
        .mockResolvedValue({ id: "comp-1", name: "Acme Corp", addresses: [] });
      const db = {
        company: {
          findFirst: vi.fn().mockResolvedValue({
            id: "comp-1",
            organizationId: "org-1",
            addresses: [],
          }),
          update: updateMock,
        },
        companyAddress: {
          create: vi.fn(),
          update: vi.fn(),
        },
      } as any;

      const validUrl = "/uploads/orgs/org-1/logo.png?v=1700000000";
      await syncPrimaryCompanyFromOrgProfile(db, {
        organizationId: "org-1",
        legalName: "Acme Corp",
        logoUrl: validUrl,
      });

      expect(updateMock).toHaveBeenCalledTimes(1);
      const updateData = updateMock.mock.calls[0][0].data;
      expect(updateData.logoUrl).toBe(validUrl);
    });
  });
});
