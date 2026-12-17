import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  user: { create: vi.fn(), update: vi.fn() },
  invite: { update: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    invite: { findUnique: vi.fn(), findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  },
}));

vi.mock("../../lib/google-credentials.js", () => ({
  resolveGoogleCredentials: vi.fn(async () => null),
}));

vi.mock("../../lib/google-oauth-config.js", () => ({
  sharedRelayReady: vi.fn(() => true),
}));

vi.mock("../../lib/employee-offboard.js", () => ({
  activeEmploymentFilter: () => ({ employmentStatus: { not: "exited" } }),
  endedMembershipMessage: vi.fn(async () => null),
}));

vi.mock("../employees/provision.js", () => ({
  parseDraft: vi.fn(() => ({})),
  provisionMembership: vi.fn(async () => undefined),
}));

const { prisma } = await import("../../lib/prisma.js");
const { provisionMembership } = await import("../employees/provision.js");
const { completeEntityGoogleSignIn } = await import("./entity-google-login.js");

const orgB = {
  id: "org-b",
  status: "ACTIVE" as const,
  googleLoginEnabled: true,
  googleClientId: null,
  googleClientSecret: null,
};

const inviteFor = (email: string) => ({
  id: "invite-b",
  email,
  organizationId: "org-b",
  roleSlug: "member",
  draft: null,
  acceptedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  organization: orgB,
});

describe("relay callback entity sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.organization.findUnique).mockResolvedValue(orgB as never);
    tx.user.create.mockResolvedValue({ id: "user-new" });
    tx.invite.update.mockResolvedValue({});
  });

  it("accepts a first-time invite instead of rejecting the relay callback", async () => {
    vi.mocked(prisma.invite.findUnique).mockResolvedValue(inviteFor("new@example.com") as never);
    vi.mocked(prisma.user.findUnique).mockImplementation(async (args) => {
      const where = args?.where as { email?: string; id?: string };
      if (where.email) return null;
      return {
        id: "user-new",
        email: "new@example.com",
        isPlatformSuperadmin: false,
        instanceStaff: null,
        memberships: [{ organizationId: "org-b" }],
      } as never;
    });

    const result = await completeEntityGoogleSignIn({
      organizationId: "org-b",
      inviteToken: "invite-token",
      profile: { email: "new@example.com", firstName: "New", lastName: "Person" },
    });

    expect(result.status).toBe(200);
    expect(provisionMembership).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ organizationId: "org-b", userId: "user-new" }),
    );
    expect(tx.invite.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "invite-b" },
        data: expect.objectContaining({ acceptedAt: expect.any(Date) }),
      }),
    );
  });

  it("only looks up pending invites in the selected entity for a new user", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.invite.findFirst).mockResolvedValue(null);

    const result = await completeEntityGoogleSignIn({
      organizationId: "org-b",
      profile: { email: "new@example.com", firstName: "New", lastName: "Person" },
    });

    expect(result.status).toBe(404);
    expect(prisma.invite.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.invite.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org-b", email: "new@example.com" }),
      }),
    );
    expect(provisionMembership).not.toHaveBeenCalled();
  });

  it("rejects an unknown explicit invite before looking for another invite", async () => {
    vi.mocked(prisma.invite.findUnique).mockResolvedValue(null);
    const result = await completeEntityGoogleSignIn({
      organizationId: "org-b",
      inviteToken: "unknown",
      profile: { email: "new@example.com", firstName: "New", lastName: "Person" },
    });
    expect(result.status).toBe(400);
    expect(prisma.invite.findFirst).not.toHaveBeenCalled();
    expect(provisionMembership).not.toHaveBeenCalled();
  });

  it("accepts the selected entity invite for someone who already belongs elsewhere", async () => {
    vi.mocked(prisma.invite.findFirst).mockResolvedValue(inviteFor("member@example.com") as never);
    const existing = {
      id: "user-a",
      email: "member@example.com",
      isPlatformSuperadmin: false,
      instanceStaff: null,
      memberships: [{ organizationId: "org-a" }],
    };
    vi.mocked(prisma.user.findUnique).mockImplementation(async (args) => {
      const where = args?.where as { email?: string; id?: string };
      if (where.email) return existing as never;
      return {
        ...existing,
        memberships: [{ organizationId: "org-a" }, { organizationId: "org-b" }],
      } as never;
    });

    const result = await completeEntityGoogleSignIn({
      organizationId: "org-b",
      profile: { email: "member@example.com", firstName: "Mem", lastName: "Ber" },
    });

    expect(result.status).toBe(200);
    if (result.status === 200) {
      expect(result.organizationId).toBe("org-b");
    }
    expect(provisionMembership).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ organizationId: "org-b", userId: "user-a" }),
    );
    expect(tx.invite.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "invite-b" } }),
    );
  });
});
