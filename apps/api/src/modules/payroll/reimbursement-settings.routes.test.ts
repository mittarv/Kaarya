import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    reimbursementSettings: { upsert: vi.fn(), findUnique: vi.fn() },
    reimbursementClaim: { count: vi.fn() },
    billablesConnection: { count: vi.fn() },
    organization: { findUnique: vi.fn(), update: vi.fn() },
    organizationModule: { createMany: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({ actorDisplayName: () => "Admin", writeAuditLog: vi.fn() }));
vi.mock("../../lib/google-oauth-config.js", () => ({
  isInstanceGoogleConfigured: vi.fn().mockResolvedValue(false),
  googleSignInReady: vi.fn().mockResolvedValue(false),
}));

import organizationRouter from "../organization/organization.routes.js";
import categoryRouter from "./reimbursement-category.routes.js";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

async function saveSettings(router: Router, method: "put" | "patch", path: string, body: unknown) {
  const handler = (router.stack as RouteLayer[])
    .find((layer) => layer.route?.path === path && layer.route.methods[method])
    ?.route?.stack.at(-1)?.handle;
  if (!handler) throw new Error("Reimbursement settings handler not found");

  const response = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(value: unknown) {
      this.body = value;
      return this;
    },
  };
  await handler(
    {
      params: { id: "entity-1" },
      organizationId: "entity-1",
      permissions: ["reimbursement.categories.manage"],
      user: { id: "admin", isPlatformSuperadmin: method === "patch" },
      body,
    } as unknown as Request,
    response as unknown as Response,
  );
  return response;
}

const externalSettings = {
  entityId: "entity-1",
  financeThreshold: 1500,
  source: "external",
  externalProvider: "Expense Provider",
  externalApiUrl: "https://expenses.example.test/claims",
  externalApiTokenCipher: "encrypted",
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  db.reimbursementSettings.upsert.mockResolvedValue(externalSettings);
  db.reimbursementSettings.findUnique.mockResolvedValue({ source: "in_house" });
  db.reimbursementClaim.count.mockResolvedValue(0);
  db.billablesConnection.count.mockResolvedValue(0);
  db.organization.findUnique.mockResolvedValue({ id: "entity-1", name: "Entity" });
  db.organization.update.mockResolvedValue({
    id: "entity-1",
    name: "Entity",
    reimbursementSettings: externalSettings,
  });
});

describe("entity reimbursement settings", () => {
  it("rejects settings changes when Billables is the reimbursement source", async () => {
    db.reimbursementSettings.findUnique.mockResolvedValueOnce({ source: "billables" });
    const result = await saveSettings(categoryRouter, "put", "/settings", {
      financeThreshold: 1500,
    });
    expect(result.statusCode).toBe(409);
    expect(db.reimbursementSettings.upsert).not.toHaveBeenCalled();
  });

  it("updates only the approval threshold for an external-provider entity", async () => {
    const result = await saveSettings(categoryRouter, "put", "/settings", {
      financeThreshold: 1500,
    });
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ data: { financeThreshold: 1500, source: "external" } });
    expect(db.reimbursementSettings.upsert).toHaveBeenCalledWith({
      where: { entityId: "entity-1" },
      create: { entityId: "entity-1", financeThreshold: 1500 },
      update: { financeThreshold: 1500 },
    });
  });

  it.each([{}, { financeThreshold: null }, { financeThreshold: "" }, { financeThreshold: 0 }])(
    "rejects a missing or invalid approval threshold (%o)",
    async (settings) => {
      const result = await saveSettings(categoryRouter, "put", "/settings", settings);
      expect(result.statusCode).toBe(400);
      expect(result.body).toMatchObject({
        message: "Enter a positive amount for the approval threshold.",
      });
      expect(db.reimbursementSettings.upsert).not.toHaveBeenCalled();
    },
  );

  it.each([
    { source: "in_house" },
    { externalProvider: "Another provider" },
    { externalApiUrl: "https://another.example.test/claims" },
    { externalApiToken: "example" },
  ])("rejects organization configuration in a threshold update (%o)", async (settings) => {
    const result = await saveSettings(categoryRouter, "put", "/settings", {
      financeThreshold: 1500,
      ...settings,
    });
    expect(result.statusCode).toBe(400);
    expect(result.body).toMatchObject({
      message: expect.stringContaining("organization settings"),
    });
    expect(db.reimbursementSettings.upsert).not.toHaveBeenCalled();
  });
});

describe("organization reimbursement setup", () => {
  const configuration = {
    moduleIds: ["reimbursements"],
    reimbursementSource: "external",
    reimbursementProvider: externalSettings.externalProvider,
    reimbursementApiUrl: externalSettings.externalApiUrl,
  };

  it("changes the provider when there are no open in-house claims", async () => {
    const result = await saveSettings(organizationRouter, "patch", "/:id", configuration);
    expect(result.statusCode).toBe(200);
    expect(db.reimbursementSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { entityId: "entity-1" },
        update: {
          source: "external",
          externalProvider: externalSettings.externalProvider,
          externalApiUrl: externalSettings.externalApiUrl,
        },
      }),
    );
  });

  it("keeps the existing source when in-house claims are open", async () => {
    db.reimbursementClaim.count.mockResolvedValue(1);
    const result = await saveSettings(organizationRouter, "patch", "/:id", configuration);
    expect(result.statusCode).toBe(409);
    expect(result.body).toMatchObject({ code: "open_in_house_reimbursements" });
    expect(db.reimbursementSettings.upsert).not.toHaveBeenCalled();
  });
});
