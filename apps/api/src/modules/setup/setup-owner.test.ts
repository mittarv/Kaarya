import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  findUniqueSetup,
  findUniqueUser,
  createUser,
  upsertStaff,
  deleteManyPanels,
  createManyPanels,
  upsertSetup,
  findUniqueSessionUser,
  hashPassword,
  signAuthToken,
  serializeSessionUser,
} = vi.hoisted(() => ({
  findUniqueSetup: vi.fn(),
  findUniqueUser: vi.fn(),
  createUser: vi.fn(),
  upsertStaff: vi.fn(),
  deleteManyPanels: vi.fn(),
  createManyPanels: vi.fn(),
  upsertSetup: vi.fn(),
  findUniqueSessionUser: vi.fn(),
  hashPassword: vi.fn(),
  signAuthToken: vi.fn(),
  serializeSessionUser: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        setupState: { findUnique: findUniqueSetup, upsert: upsertSetup },
        user: { findUnique: findUniqueUser, create: createUser },
        instanceStaff: { upsert: upsertStaff },
        instanceStaffPanel: {
          deleteMany: deleteManyPanels,
          createMany: createManyPanels,
        },
      }),
    user: { findUnique: findUniqueSessionUser },
  },
}));

vi.mock("../../lib/password.js", () => ({
  hashPassword,
}));

vi.mock("../../lib/jwt.js", () => ({
  signAuthToken,
}));

vi.mock("../identity/serialize-user.js", () => ({
  serializeSessionUser,
}));

vi.mock("../../lib/instance-branding.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/instance-branding.js")>();
  return {
    ...actual,
    getInstanceColorScheme: vi.fn().mockResolvedValue({ tokens: [] }),
    saveInstanceName: vi.fn().mockResolvedValue({}),
  };
});

vi.mock("../../lib/instance-panels.js", () => ({
  ALL_INSTANCE_PANELS: ["overview", "email"],
}));

vi.mock("./setup-status.js", () => ({
  installReadyForLogin: vi.fn().mockResolvedValue(false),
}));

import { createSetupOwner } from "./setup-owner.js";
import { installReadyForLogin } from "./setup-status.js";
import { saveInstanceName } from "../../lib/instance-branding.js";

describe("createSetupOwner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(installReadyForLogin).mockResolvedValue(false);
    hashPassword.mockResolvedValue("hashed");
    signAuthToken.mockReturnValue("token-1");
    serializeSessionUser.mockResolvedValue({ id: "user-1", email: "owner@example.com" });
    upsertStaff.mockResolvedValue({ id: "staff-1" });
    deleteManyPanels.mockResolvedValue({ count: 0 });
    createManyPanels.mockResolvedValue({ count: 2 });
    upsertSetup.mockResolvedValue({});
  });

  it("rejects when setup is already complete", async () => {
    vi.mocked(installReadyForLogin).mockResolvedValue(true);
    findUniqueSetup.mockResolvedValue({ id: 1, completed: true, ownerEmail: "a@b.com" });

    const result = await createSetupOwner({
      email: "owner@example.com",
      password: "password1",
      organizationName: "MittArv",
    });

    expect(result).toEqual({
      ok: false,
      status: 409,
      message: "Organization admin setup is already complete. Sign in at /superadmin/login.",
    });
    expect(createUser).not.toHaveBeenCalled();
  });

  it("creates the owner with a password hash and returns a session", async () => {
    findUniqueSetup.mockResolvedValue({ id: 1, completed: false, ownerEmail: null });
    findUniqueUser.mockResolvedValue(null);
    createUser.mockResolvedValue({ id: "user-1", email: "owner@example.com" });
    findUniqueSessionUser.mockResolvedValue({
      id: "user-1",
      email: "owner@example.com",
      isPlatformSuperadmin: true,
      tokenVersion: 1,
      memberships: [],
      instanceStaff: { isOwner: true, panels: [] },
    });

    const result = await createSetupOwner({
      email: "Owner@Example.com",
      password: "password1",
      organizationName: "MittArv",
      firstName: "Ada",
      lastName: "Lovelace",
    });

    expect(hashPassword).toHaveBeenCalledWith("password1");
    expect(saveInstanceName).toHaveBeenCalledWith("MittArv", expect.anything());
    expect(createUser).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: "owner@example.com",
        passwordHash: "hashed",
        firstName: "Ada",
        lastName: "Lovelace",
        isPlatformSuperadmin: true,
      }),
    });
    expect(result).toEqual({
      ok: true,
      data: {
        token: "token-1",
        user: { id: "user-1", email: "owner@example.com" },
      },
    });
  });

  it("rejects when the email is already registered", async () => {
    findUniqueSetup.mockResolvedValue({ id: 1, completed: false, ownerEmail: null });
    findUniqueUser.mockResolvedValue({ id: "existing" });

    const result = await createSetupOwner({
      email: "owner@example.com",
      password: "password1",
      organizationName: "MittArv",
    });

    expect(result).toEqual({
      ok: false,
      status: 409,
      message: "An account with that email already exists.",
    });
    expect(createUser).not.toHaveBeenCalled();
  });
});
