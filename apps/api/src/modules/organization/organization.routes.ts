import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { publicOrgAuth, validateAuthMode } from "../../lib/auth-mode.js";
import { buildColorScheme, DEFAULT_ORG_COLORS } from "../../lib/colors.js";
import {
  createInviteToken,
  encryptSecret,
  googleRedirectUri,
  hashInviteToken,
  slugify,
} from "../../lib/crypto.js";
import { isInstanceGoogleConfigured } from "../../lib/google-oauth-config.js";
import { seedOrgRoles } from "../../lib/permissions.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireSuperadmin, type AuthedRequest } from "../../middleware/auth.js";
import { getModuleCatalog, resolveEnabledModules } from "../registry.js";
import { sendMail } from "../notifications/mailer.js";
import { ensureDefaultCompany } from "./company.provision.js";
import { provisionMembership } from "../employees/provision.js";

const organizationRouter = Router();

const colorInput = z.record(z.string(), z.string());

const authFields = {
  passwordLoginEnabled: z.boolean().optional(),
  googleLoginEnabled: z.boolean().optional(),
  googleClientId: z.string().optional(),
  googleClientSecret: z.string().optional(),
};

const createOrgSchema = z.object({
  name: z.string().min(2),
  subdomain: z.string().min(2).optional(),
  adminEmail: z.string().email(),
  adminMode: z.enum(["dedicated", "shared"]).optional(),
  sharedAdminUserId: z.string().min(1).optional(),
  colors: colorInput.optional(),
  moduleIds: z.array(z.string()).optional(),
  ...authFields,
});

const updateAdminSchema = z.object({
  firstName: z.string().trim().min(1).max(191).optional(),
  lastName: z.string().trim().min(1).max(191).optional(),
  email: z.string().email().optional(),
  userId: z.string().min(1).optional(),
  applyToAllEntities: z.boolean().optional(),
});

const adminUserSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
} as const;

const cancelPendingAdminInvites = async (tx: Prisma.TransactionClient, organizationId: string) => {
  await tx.invite.deleteMany({
    where: { organizationId, kind: "ORG_ADMIN", acceptedAt: null },
  });
};

const assignExistingAdmin = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) => {
  await cancelPendingAdminInvites(tx, organizationId);
  await tx.membership.deleteMany({
    where: { organizationId, roleSlug: "org_admin", userId: { not: userId } },
  });
  await provisionMembership(tx, {
    userId,
    organizationId,
    roleSlug: "org_admin",
  });
};

const inviteDedicatedAdmin = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; email: string; invitedById: string },
) => {
  await cancelPendingAdminInvites(tx, input.organizationId);
  await tx.membership.deleteMany({
    where: { organizationId: input.organizationId, roleSlug: "org_admin" },
  });
  const token = createInviteToken();
  await tx.invite.create({
    data: {
      organizationId: input.organizationId,
      email: input.email,
      kind: "ORG_ADMIN",
      roleSlug: "org_admin",
      tokenHash: hashInviteToken(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      invitedById: input.invitedById,
    },
  });
  return token;
};

const updateAuthSchema = z.object(authFields);

const exposeOrg = <
  T extends {
    googleClientSecret: string | null;
    googleClientId: string | null;
    passwordLoginEnabled: boolean;
    googleLoginEnabled: boolean;
  },
>(
  org: T,
  instanceGoogleConfigured = false,
) => {
  const { googleClientSecret: _secret, ...rest } = org;
  return {
    ...rest,
    ...publicOrgAuth(org, instanceGoogleConfigured),
  };
};

organizationRouter.get("/modules", (_req, res) => {
  res.json({ success: true, data: getModuleCatalog() });
});

organizationRouter.get("/", requireAuth, requireSuperadmin, async (_req, res) => {
  const instanceGoogleConfigured = await isInstanceGoogleConfigured();
  const organizations = await prisma.organization.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      modules: true,
      memberships: {
        where: { roleSlug: "org_admin" },
        include: {
          user: { select: adminUserSelect },
        },
      },
      invites: {
        where: { acceptedAt: null, kind: "ORG_ADMIN" },
        select: { email: true },
      },
    },
  });
  res.json({
    success: true,
    data: {
      googleRedirectUri: googleRedirectUri(),
      instanceGoogleConfigured,
      organizations: organizations.map((org) => exposeOrg(org, instanceGoogleConfigured)),
    },
  });
});

organizationRouter.post("/", requireAuth, requireSuperadmin, async (req: AuthedRequest, res) => {
  const parsed = createOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid entity.",
    });
    return;
  }

  const passwordLoginEnabled = true;
  const googleLoginEnabled = false;
  // const passwordLoginEnabled = parsed.data.passwordLoginEnabled ?? true;
  // const googleLoginEnabled = parsed.data.googleLoginEnabled ?? false;
  const instanceGoogleConfigured = await isInstanceGoogleConfigured();
  const authError = validateAuthMode(
    {
      passwordLoginEnabled,
      googleLoginEnabled,
      googleClientId: parsed.data.googleClientId,
      googleClientSecret: parsed.data.googleClientSecret,
    },
    { instanceGoogleConfigured },
  );
  if (authError) {
    res.status(400).json({ success: false, message: authError });
    return;
  }

  const name = parsed.data.name.trim();
  const existingName = await prisma.organization.findUnique({
    where: { name },
    select: { id: true },
  });
  if (existingName) {
    res.status(409).json({
      success: false,
      code: "duplicate_organization",
      message: "Entity name already exists.",
    });
    return;
  }
  const subdomain = slugify(parsed.data.subdomain || name);
  const colorScheme = buildColorScheme(parsed.data.colors ?? DEFAULT_ORG_COLORS);
  const modules = resolveEnabledModules(parsed.data.moduleIds);
  const adminEmail = parsed.data.adminEmail.toLowerCase().trim();
  const sharedUserId = parsed.data.sharedAdminUserId;
  const existingAdmin =
    parsed.data.adminMode === "shared"
      ? sharedUserId
        ? await prisma.user.findUnique({
            where: { id: sharedUserId },
            select: adminUserSelect,
          })
        : await prisma.user.findUnique({
            where: { email: adminEmail },
            select: adminUserSelect,
          })
      : await prisma.user.findUnique({
          where: { email: adminEmail },
          select: adminUserSelect,
        });

  if (parsed.data.adminMode === "shared" && !existingAdmin) {
    res.status(400).json({
      success: false,
      message:
        "Select an existing administrator, or invite a dedicated administrator for this entity.",
    });
    return;
  }

  const created = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        name,
        slug: subdomain,
        subdomain,
        colorScheme: colorScheme as Prisma.InputJsonValue,
        passwordLoginEnabled,
        googleLoginEnabled,
        googleClientId:
          googleLoginEnabled && !instanceGoogleConfigured
            ? parsed.data.googleClientId?.trim() || null
            : null,
        googleClientSecret:
          googleLoginEnabled && !instanceGoogleConfigured && parsed.data.googleClientSecret
            ? encryptSecret(parsed.data.googleClientSecret.trim())
            : null,
        modules: {
          create: modules.map((module) => ({
            moduleId: module.id,
            enabled: true,
            employeeAccess: module.employeeDefault,
          })),
        },
      },
    });

    await seedOrgRoles(tx, organization.id);
    await ensureDefaultCompany(tx, {
      organizationId: organization.id,
      name,
      createdByUserId: req.user!.id,
    });

    if (existingAdmin) {
      await assignExistingAdmin(tx, organization.id, existingAdmin.id);
      return { organization, token: null as string | null, assignedAdmin: existingAdmin };
    }

    const token = await inviteDedicatedAdmin(tx, {
      organizationId: organization.id,
      email: adminEmail,
      invitedById: req.user!.id,
    });
    return { organization, token, assignedAdmin: null };
  });

  if (created.token) {
    const inviteUrl = `${env.appUrl}/invite/${created.token}`;
    try {
      await sendMail(adminEmail, "adminInvite", {
        orgName: name,
        inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
        inviteUrl,
        inviteCode: created.token.slice(-8),
      });
    } catch (error) {
      console.error("[mail] admin invite failed", error);
    }

    res.status(201).json({
      success: true,
      message: `Entity created. An invitation was sent to ${adminEmail}.`,
      data: {
        organization: exposeOrg(created.organization, instanceGoogleConfigured),
        inviteUrl,
      },
    });
    return;
  }

  const assigned = created.assignedAdmin!;
  res.status(201).json({
    success: true,
    message: `Entity created. ${assigned.firstName} ${assigned.lastName} (${assigned.email}) now administers this entity.`,
    data: {
      organization: exposeOrg(created.organization, instanceGoogleConfigured),
    },
  });
});

organizationRouter.patch("/:id/auth", requireAuth, requireSuperadmin, async (req, res) => {
  const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  const parsed = updateAuthSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid sign-in settings.",
    });
    return;
  }

  const passwordLoginEnabled = true;
  const googleLoginEnabled = false;
  // const passwordLoginEnabled = parsed.data.passwordLoginEnabled ?? existing.passwordLoginEnabled;
  // const googleLoginEnabled = parsed.data.googleLoginEnabled ?? existing.googleLoginEnabled;
  const instanceGoogleConfigured = await isInstanceGoogleConfigured();
  const googleClientId = parsed.data.googleClientId?.trim() || existing.googleClientId || "";
  const googleClientSecret = parsed.data.googleClientSecret?.trim();
  const authError = validateAuthMode(
    {
      passwordLoginEnabled,
      googleLoginEnabled,
      googleClientId,
      googleClientSecret,
    },
    {
      existingSecret: Boolean(existing.googleClientSecret),
      instanceGoogleConfigured,
    },
  );
  if (authError) {
    res.status(400).json({ success: false, message: authError });
    return;
  }

  const updated = await prisma.organization.update({
    where: { id: existing.id },
    data: {
      passwordLoginEnabled,
      googleLoginEnabled,
      googleClientId: googleLoginEnabled && !instanceGoogleConfigured ? googleClientId : null,
      googleClientSecret:
        googleLoginEnabled && !instanceGoogleConfigured
          ? googleClientSecret
            ? encryptSecret(googleClientSecret)
            : existing.googleClientSecret
          : null,
    },
  });

  res.json({
    success: true,
    message: "Sign-in methods updated.",
    data: exposeOrg(updated, instanceGoogleConfigured),
  });
});

organizationRouter.patch("/:id/status", requireAuth, requireSuperadmin, async (req, res) => {
  const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  const parsed = z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Status must be ACTIVE or SUSPENDED.",
    });
    return;
  }

  if (existing.status === parsed.data.status) {
    res.json({
      success: true,
      message:
        parsed.data.status === "ACTIVE" ? "Entity is already active." : "Access is already paused.",
      data: exposeOrg(existing),
    });
    return;
  }

  const updated = await prisma.organization.update({
    where: { id: existing.id },
    data: { status: parsed.data.status },
  });

  res.json({
    success: true,
    message:
      parsed.data.status === "ACTIVE"
        ? `${existing.name} is active again. Members can sign in.`
        : `${existing.name} access has been paused. Members cannot sign in until you restore access.`,
    data: exposeOrg(updated),
  });
});

organizationRouter.patch("/:id", requireAuth, requireSuperadmin, async (req, res) => {
  const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  const parsed = z.object({ name: z.string().min(2) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid entity name.",
    });
    return;
  }

  const name = parsed.data.name.trim();
  if (name !== existing.name) {
    const taken = await prisma.organization.findUnique({
      where: { name },
      select: { id: true },
    });
    if (taken) {
      res.status(409).json({
        success: false,
        code: "duplicate_organization",
        message: "Entity name already exists.",
      });
      return;
    }
  }

  const updated = await prisma.organization.update({
    where: { id: existing.id },
    data: { name },
  });

  res.json({
    success: true,
    message: "Entity name updated.",
    data: exposeOrg(updated),
  });
});

organizationRouter.patch(
  "/:id/admin",
  requireAuth,
  requireSuperadmin,
  async (req: AuthedRequest, res) => {
    const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    const parsed = updateAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid administrator details.",
      });
      return;
    }

    const applyToAll = Boolean(parsed.data.applyToAllEntities);
    const targetIds = applyToAll
      ? (await prisma.organization.findMany({ select: { id: true } })).map((row) => row.id)
      : [existing.id];

    const currentAdmin = await prisma.membership.findFirst({
      where: { organizationId: existing.id, roleSlug: "org_admin" },
      include: { user: { select: adminUserSelect } },
    });

    let assignedUser = parsed.data.userId
      ? await prisma.user.findUnique({
          where: { id: parsed.data.userId },
          select: adminUserSelect,
        })
      : null;

    if (parsed.data.userId && !assignedUser) {
      res.status(400).json({
        success: false,
        message: "The selected administrator could not be found.",
      });
      return;
    }

    const nextEmail = parsed.data.email?.toLowerCase().trim();
    if (!assignedUser && nextEmail) {
      assignedUser = await prisma.user.findUnique({
        where: { email: nextEmail },
        select: adminUserSelect,
      });
    }

    if (assignedUser) {
      const namePatch = {
        ...(parsed.data.firstName ? { firstName: parsed.data.firstName } : {}),
        ...(parsed.data.lastName ? { lastName: parsed.data.lastName } : {}),
        ...(nextEmail && nextEmail !== assignedUser.email ? { email: nextEmail } : {}),
      };
      if (nextEmail && nextEmail !== assignedUser.email) {
        const taken = await prisma.user.findUnique({
          where: { email: nextEmail },
          select: { id: true },
        });
        if (taken && taken.id !== assignedUser.id) {
          res.status(409).json({
            success: false,
            message: "That email is already in use by another account.",
          });
          return;
        }
      }
      if (Object.keys(namePatch).length) {
        assignedUser = await prisma.user.update({
          where: { id: assignedUser.id },
          data: namePatch,
          select: adminUserSelect,
        });
      }

      await prisma.$transaction(async (tx) => {
        for (const organizationId of targetIds) {
          await assignExistingAdmin(tx, organizationId, assignedUser!.id);
        }
      });

      const scope = applyToAll ? "all entities" : existing.name;
      res.json({
        success: true,
        message: `${assignedUser.firstName} ${assignedUser.lastName} now administers ${scope}.`,
      });
      return;
    }

    if (currentAdmin && (parsed.data.firstName || parsed.data.lastName || nextEmail)) {
      if (nextEmail && nextEmail !== currentAdmin.user.email) {
        const taken = await prisma.user.findUnique({
          where: { email: nextEmail },
          select: { id: true },
        });
        if (taken) {
          res.status(409).json({
            success: false,
            message: "That email is already in use by another account.",
          });
          return;
        }
      }
      const updated = await prisma.user.update({
        where: { id: currentAdmin.user.id },
        data: {
          ...(parsed.data.firstName ? { firstName: parsed.data.firstName } : {}),
          ...(parsed.data.lastName ? { lastName: parsed.data.lastName } : {}),
          ...(nextEmail ? { email: nextEmail } : {}),
        },
        select: adminUserSelect,
      });
      res.json({
        success: true,
        message: `Administrator details updated for ${updated.firstName} ${updated.lastName}.`,
      });
      return;
    }

    if (!nextEmail) {
      res.status(400).json({
        success: false,
        message: "Enter an administrator email or select an existing administrator.",
      });
      return;
    }

    if (applyToAll) {
      res.status(400).json({
        success: false,
        message:
          "A shared administrator must already have an account. Invite them to one entity first, then apply them to all entities.",
      });
      return;
    }

    const token = await prisma.$transaction((tx) =>
      inviteDedicatedAdmin(tx, {
        organizationId: existing.id,
        email: nextEmail,
        invitedById: req.user!.id,
      }),
    );
    const inviteUrl = `${env.appUrl}/invite/${token}`;
    try {
      await sendMail(nextEmail, "adminInvite", {
        orgName: existing.name,
        inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
        inviteUrl,
        inviteCode: token.slice(-8),
      });
    } catch (error) {
      console.error("[mail] admin invite failed", error);
    }

    res.json({
      success: true,
      message: `Invitation sent to ${nextEmail}. They will become the administrator of ${existing.name} after they accept.`,
    });
  },
);

organizationRouter.delete("/:id", requireAuth, requireSuperadmin, async (req, res) => {
  const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }

  await prisma.organization.delete({ where: { id: existing.id } });

  res.json({
    success: true,
    message: `${existing.name} and all of its data were permanently deleted.`,
  });
});

export default organizationRouter;
