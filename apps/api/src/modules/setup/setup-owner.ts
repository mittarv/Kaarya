import {
  getInstanceColorScheme,
  parseOrganizationName,
  saveInstanceName,
} from "../../lib/instance-branding.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { hashPassword } from "../../lib/password.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { serializeSessionUser } from "../identity/serialize-user.js";
import { installReadyForLogin } from "./setup-status.js";

const staffInclude = {
  memberships: {
    include: { organization: true },
    orderBy: { createdAt: "asc" as const },
  },
  instanceStaff: { include: { panels: true } },
};

const ensureOwnerStaff = async (tx: Prisma.TransactionClient, userId: string) => {
  const staff = await tx.instanceStaff.upsert({
    where: { userId },
    update: { isOwner: true },
    create: { userId, isOwner: true },
  });
  await tx.instanceStaffPanel.deleteMany({ where: { staffId: staff.id } });
  await tx.instanceStaffPanel.createMany({
    data: ALL_INSTANCE_PANELS.map((panel) => ({ staffId: staff.id, panel })),
    skipDuplicates: true,
  });
};

export type CreateSetupOwnerInput = {
  email: string;
  password: string;
  organizationName: string;
  firstName?: string;
  lastName?: string;
};

export const createSetupOwner = async (input: CreateSetupOwnerInput) => {
  const email = input.email.toLowerCase().trim();
  const firstName = input.firstName?.trim() || "Organization";
  const lastName = input.lastName?.trim() || "Admin";
  const parsedName = parseOrganizationName(input.organizationName);
  if (!parsedName.ok) {
    return { ok: false as const, status: 400 as const, message: parsedName.message };
  }

  if (await installReadyForLogin(prisma, { repair: false })) {
    return {
      ok: false as const,
      status: 409 as const,
      message: "Organization admin setup is already complete. Sign in at /superadmin/login.",
    };
  }

  const result = await prisma.$transaction(async (tx) => {
    const setup = await tx.setupState.findUnique({ where: { id: 1 } });
    if (setup?.completed) {
      return {
        ok: false as const,
        status: 409 as const,
        message: "Organization admin setup is already complete. Sign in at /superadmin/login.",
      };
    }

    const existing = await tx.user.findUnique({ where: { email } });
    if (existing) {
      return {
        ok: false as const,
        status: 409 as const,
        message: "An account with that email already exists.",
      };
    }

    const passwordHash = await hashPassword(input.password);
    const colorScheme = await getInstanceColorScheme(tx);
    const created = await tx.user.create({
      data: {
        email,
        passwordHash,
        firstName,
        lastName,
        emailVerified: true,
        isPlatformSuperadmin: true,
        colorScheme: colorScheme as Prisma.InputJsonValue,
      },
    });
    await ensureOwnerStaff(tx, created.id);
    await saveInstanceName(parsedName.name, tx);
    await tx.setupState.upsert({
      where: { id: 1 },
      update: {
        completed: true,
        completedAt: new Date(),
        ownerEmail: email,
      },
      create: {
        id: 1,
        completed: true,
        completedAt: new Date(),
        ownerEmail: email,
      },
    });
    return { ok: true as const, userId: created.id };
  });

  if (!result.ok) {
    return result;
  }

  const user = await prisma.user.findUnique({
    where: { id: result.userId },
    include: staffInclude,
  });
  if (!user) {
    throw new Error("Account not found after setup.");
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
  });

  return {
    ok: true as const,
    data: {
      token,
      user: await serializeSessionUser(user),
    },
  };
};
