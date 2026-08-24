import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { buildColorScheme } from "../../lib/colors.js";
import { hashInviteToken } from "../../lib/crypto.js";
import { hashPassword } from "../../lib/password.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { sendMail } from "../notifications/mailer.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";

const inviteRouter = Router();

const acceptSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  password: z.string().min(8).optional(),
  colors: z.record(z.string(), z.string()),
});

inviteRouter.get("/:token", async (req, res) => {
  const invite = await findOpenInvite(req.params.token);
  if (!invite) {
    res.status(404).json({ success: false, message: "Invite is invalid or expired." });
    return;
  }

  const draft = parseDraft(invite.draft);
  res.json({
    success: true,
    data: {
      email: invite.email,
      kind: invite.kind,
      roleSlug: invite.roleSlug,
      firstName: draft.firstName || "",
      lastName: draft.lastName || "",
      phone: draft.phone || "",
      passwordLoginEnabled: invite.organization.passwordLoginEnabled,
      googleLoginEnabled: invite.organization.googleLoginEnabled,
      organization: {
        id: invite.organization.id,
        name: invite.organization.name,
        colorScheme: invite.organization.colorScheme,
      },
    },
  });
});

inviteRouter.post("/:token/accept", async (req, res) => {
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid signup data." });
    return;
  }

  const invite = await findOpenInvite(req.params.token);
  if (!invite) {
    res.status(404).json({ success: false, message: "Invite is invalid or expired." });
    return;
  }

  if (!invite.organization.passwordLoginEnabled) {
    res.status(400).json({
      success: false,
      message: "This organization signs in with Google. Use Continue with Google.",
    });
    return;
  }
  if (!parsed.data.password) {
    res.status(400).json({ success: false, message: "Password must be at least 8 characters." });
    return;
  }

  const password = parsed.data.password;
  const colorScheme = buildColorScheme(parsed.data.colors);
  const email = invite.email.toLowerCase();

  const user = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email } });
    const account =
      existing ??
      (await tx.user.create({
        data: {
          email,
          passwordHash: await hashPassword(password),
          firstName: parsed.data.firstName.trim(),
          lastName: parsed.data.lastName.trim(),
          phone: parsed.data.phone?.trim() || null,
          colorScheme: colorScheme as Prisma.InputJsonValue,
        },
      }));

    if (existing) {
      await tx.user.update({
        where: { id: existing.id },
        data: {
          passwordHash: await hashPassword(password),
          firstName: parsed.data.firstName.trim(),
          lastName: parsed.data.lastName.trim(),
          phone: parsed.data.phone?.trim() || null,
          colorScheme: colorScheme as Prisma.InputJsonValue,
        },
      });
    }

    await provisionMembership(tx, {
      userId: account.id,
      organizationId: invite.organizationId,
      roleSlug: invite.roleSlug,
      draft: parseDraft(invite.draft),
    });

    await tx.invite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    });

    return account;
  });

  if (invite.kind === "ORG_ADMIN") {
    await sendMail(email, "adminWelcome", {
      firstName: parsed.data.firstName.trim(),
      orgName: invite.organization.name,
      appUrl: env.appUrl,
    });
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
  });

  res.status(201).json({
    success: true,
    message: "Account created.",
    data: {
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: parsed.data.firstName.trim(),
        lastName: parsed.data.lastName.trim(),
        isPlatformSuperadmin: user.isPlatformSuperadmin,
        colorScheme,
        memberships: [
          {
            roleSlug: invite.roleSlug,
            organization: invite.organization,
          },
        ],
      },
    },
  });
});

const findOpenInvite = async (token: string | undefined) => {
  if (!token) {
    return null;
  }
  const invite = await prisma.invite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: { organization: true },
  });
  if (!invite || invite.acceptedAt || invite.expiresAt.getTime() < Date.now()) {
    return null;
  }
  return invite;
};

export default inviteRouter;
