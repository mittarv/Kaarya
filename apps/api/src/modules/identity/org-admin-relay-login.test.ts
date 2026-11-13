import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  $queryRaw: vi.fn(),
  user: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  instanceStaff: { upsert: vi.fn() },
  instanceStaffPanel: { deleteMany: vi.fn(), createMany: vi.fn() },
  setupState: { upsert: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    user: { findUnique: vi.fn() },
  },
}));

vi.mock("../../lib/instance-identity.js", () => ({
  ensureInstance: vi.fn(),
  orgAdminExists: vi.fn(async () => false),
}));

vi.mock("../../lib/jwt.js", () => ({ signAuthToken: vi.fn(() => "token") }));

vi.mock("./serialize-user.js", () => ({ serializeSessionUser: vi.fn(async () => ({})) }));

vi.mock("../../lib/instance-branding.js", () => ({
  getInstanceColorScheme: vi.fn(async () => ({})),
}));

const { completeOrgAdminGoogleLogin } = await import("./org-admin-relay-login.js");

const profile = {
  sub: "google-sub-1",
  email: "first@example.com",
  firstName: "First",
  lastName: "Visitor",
};

describe("completeOrgAdminGoogleLogin on an install with no owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.user.findFirst.mockResolvedValue(null);
    tx.user.findUnique.mockResolvedValue(null);
  });

  it("refuses the public web login instead of claiming the install", async () => {
    const result = await completeOrgAdminGoogleLogin(profile, { source: "web" });

    expect(result.status).toBe(403);
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.instanceStaff.upsert).not.toHaveBeenCalled();
    expect(tx.setupState.upsert).not.toHaveBeenCalled();
  });

  it("still lets the superadmin door claim the install", async () => {
    tx.user.create.mockResolvedValue({ id: "user-1" });
    tx.instanceStaff.upsert.mockResolvedValue({ id: "staff-1" });

    await completeOrgAdminGoogleLogin(profile, { source: "superadmin" }).catch(() => undefined);

    expect(tx.user.create).toHaveBeenCalledOnce();
    expect(tx.user.create.mock.calls[0]![0].data.isPlatformSuperadmin).toBe(true);
  });
});
