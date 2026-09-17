import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { buildColorScheme, DEFAULT_ORG_COLORS } from "../../lib/colors.js";
import { hashInviteToken } from "../../lib/crypto.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { sendMail } from "../notifications/mailer.js";
import { actorDisplayName } from "../../lib/audit.js";
import {
  cancelPendingAdminInvites,
  demoteOtherOrgAdmins,
  listOrgAdmins,
  writeAdminTransferAudit,
} from "../../lib/org-admin-transfer.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";
import { serializeUser } from "./serialize-user.js";

const inviteRouter = Router();

const acceptSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  colors: z.record(z.string(), z.string()).optional(),
});

const defaultInviteColors = (scheme: unknown) => {
  const tokens = (scheme as { tokens?: Array<{ key: string; value: string; source: string }> })
    ?.tokens;
  const picked = Object.fromEntries(
    (tokens ?? [])
      .filter((token) => token.source === "picked")
      .map((token) => [token.key, token.value]),
  );
  if (Object.keys(picked).length >= 3) {
    return picked;
  }
  return { ...DEFAULT_ORG_COLORS };
};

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
      employeeNumber: draft.employeeNumber || "",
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

  const email = invite.email.toLowerCase();
  const draft = parseDraft(invite.draft);
  const firstName = (draft.firstName || parsed.data.firstName).trim();
  const lastName = (draft.lastName || parsed.data.lastName).trim();
  if (!firstName || !lastName) {
    res.status(400).json({ success: false, message: "First and last name are required." });
    return;
  }

  const colorScheme = buildColorScheme(
    parsed.data.colors ?? defaultInviteColors(invite.organization.colorScheme),
  );

  const userId = await prisma.$transaction(
    async (tx) => {
      const current = await tx.user.findUnique({ where: { email } });
      const account =
        current ??
        (await tx.user.create({
          data: {
            email,
            passwordHash: null,
            firstName,
            lastName,
            phone: parsed.data.phone?.trim() || draft.phone || null,
            colorScheme: colorScheme as Prisma.InputJsonValue,
          },
        }));

      if (current) {
        await tx.user.update({
          where: { id: current.id },
          data: {
            firstName,
            lastName,
            phone: parsed.data.phone?.trim() || draft.phone || current.phone,
          },
        });
      }

      await provisionMembership(tx, {
        userId: account.id,
        organizationId: invite.organizationId,
        roleSlug: invite.roleSlug,
        draft,
      });

      if (invite.kind === "ORG_ADMIN") {
        const addAdmin =
          Boolean(invite.draft) &&
          typeof invite.draft === "object" &&
          !Array.isArray(invite.draft) &&
          (invite.draft as { addAdmin?: unknown }).addAdmin === true;
        if (addAdmin) {
          await tx.invite.update({
            where: { id: invite.id },
            data: { acceptedAt: new Date() },
          });
          await writeAdminTransferAudit(tx, {
            organizationId: invite.organizationId,
            actorUserId: account.id,
            actorName: actorDisplayName({ firstName, lastName, email }),
            previousAdmins: [],
            nextAdmin: {
              id: account.id,
              email,
              firstName,
              lastName,
            },
            applyToAll: false,
            affectedOrganizationIds: [invite.organizationId],
            description:
              "Accepted organization administrator invitation and joined existing administrators",
          });
        } else {
          const previous = await listOrgAdmins(tx, invite.organizationId);
          await demoteOtherOrgAdmins(tx, invite.organizationId, account.id);
          await tx.invite.update({
            where: { id: invite.id },
            data: { acceptedAt: new Date() },
          });
          await cancelPendingAdminInvites(tx, invite.organizationId);
          await writeAdminTransferAudit(tx, {
            organizationId: invite.organizationId,
            actorUserId: account.id,
            actorName: actorDisplayName({ firstName, lastName, email }),
            previousAdmins: previous.filter((row) => row.userId !== account.id),
            nextAdmin: {
              id: account.id,
              email,
              firstName,
              lastName,
            },
            applyToAll: false,
            affectedOrganizationIds: [invite.organizationId],
            description:
              "Accepted organization administrator invitation and replaced previous administrators",
          });
        }
      } else {
        await tx.invite.update({
          where: { id: invite.id },
          data: { acceptedAt: new Date() },
        });
      }

      return account.id;
    },
    { timeout: 15000 },
  );

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { memberships: { include: { organization: true } } },
  });

  if (invite.kind === "ORG_ADMIN") {
    await sendMail(email, "adminWelcome", {
      firstName,
      orgName: invite.organization.name,
      appUrl: env.appUrl,
    });
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
  });

  res.status(201).json({
    success: true,
    message: "Account created.",
    data: {
      token,
      user: serializeUser(user),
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
