import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { publicOrgAuth, validateAuthMode } from "../../lib/auth-mode.js";
import { browserBrandLogoUrl } from "../../lib/storage/logo-keys.js";
import { encryptSecret, googleRedirectUri, slugify } from "../../lib/crypto.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { googleSignInReady, isInstanceGoogleConfigured } from "../../lib/google-oauth-config.js";
import { signPlatformEnterToken } from "../../lib/jwt.js";
import {
  adminUserSelect,
  addExistingAdmin,
  assertAdminUpdateConfirmation,
  assignExistingAdmin,
  inviteDedicatedAdmin,
  listOrgAdmins,
  removeOrgAdmin,
  writeAdminTransferAudit,
} from "../../lib/org-admin-transfer.js";
import { organizationStatusMessage } from "../../lib/org-status.js";
import { platformEnterUrl } from "../../lib/platform-entity-access.js";
import { seedOrgRoles } from "../../lib/permissions.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireEntityEnterAccess,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { HRMS_MODULES, getModuleCatalog, resolveEnabledModules } from "../registry.js";
import { sendMail, missingSmtpMessage } from "../notifications/mailer.js";
import { provisionInstanceDepartmentsForOrganization } from "../../lib/instance-departments.js";
import { provisionInstanceStructureForOrganization } from "../../lib/instance-structure.js";
import { purgeOrganization } from "../../lib/purge-organization.js";
import { ensureDefaultCompany, syncPrimaryCompanyFromOrgProfile } from "./company.provision.js";
import {
  holidayCalendarAttachmentInclude,
  serializeAttachedHolidayCalendar,
  syncOrganizationHolidayCalendars,
} from "./org-holiday-calendars.js";
import {
  handbookPolicyAttachmentInclude,
  listActivePublishedHandbookTemplateIds,
  serializeAttachedHandbookPolicy,
  syncOrganizationHandbookPolicies,
} from "./org-handbook-policies.js";
import { parseLogoUpload, type LogoUploadRequest } from "../../middleware/parse-logo-upload.js";
import { saveOrgLogoBuffer, saveOrgLogoFromDataUrl } from "../../lib/uploads.js";
import { logger } from "../../lib/logger.js";
import {
  pollLeaveByEmailInboxes,
  saveLeaveByEmailSettings,
  safeLeaveByEmailSettings,
} from "../leave/leave-by-email.service.js";

async function requireSharedBillables(db: Prisma.TransactionClient | typeof prisma) {
  const instance = await db.instance.findUnique({ where: { singleton: 1 }, select: { id: true } });
  if (
    !instance ||
    !(await db.billablesConnection.count({ where: { organizationId: instance.id } }))
  ) {
    throw Object.assign(new Error("Connect Billables in Security & Access first."), {
      status: 409,
    });
  }
}

const organizationRouter = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const authFields = {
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
  moduleIds: z.array(z.string()).optional(),
  holidayCalendarIds: z.array(z.string().min(1)).optional(),
  handbookPolicyIds: z.array(z.string().min(1)).optional(),
  reimbursementSource: z.enum(["in_house", "external", "billables"]).optional(),
  reimbursementProvider: z.string().trim().max(120).optional(),
  reimbursementApiUrl: z.string().trim().max(2048).optional(),
  reimbursementApiToken: z.string().trim().max(4096).optional(),
  logoUrl: z.string().nullable().optional(),
  ...authFields,
});

const updateOrgSchema = z
  .object({
    name: z.string().min(2).optional(),
    logoUrl: z.string().nullable().optional(),
    holidayCalendarIds: z.array(z.string().min(1)).optional(),
    handbookPolicyIds: z.array(z.string().min(1)).optional(),
    moduleIds: z.array(z.string()).optional(),
    reimbursementSource: z.enum(["in_house", "external", "billables"]).optional(),
    reimbursementProvider: z.string().trim().max(120).optional(),
    reimbursementApiUrl: z.string().trim().max(2048).optional(),
    reimbursementApiToken: z.string().trim().max(4096).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.logoUrl !== undefined ||
      data.holidayCalendarIds !== undefined ||
      data.handbookPolicyIds !== undefined ||
      data.moduleIds !== undefined ||
      data.reimbursementSource !== undefined,
    {
      message:
        "Provide a name, logo, holiday calendars, handbook policies, enabled features, and/or reimbursement setup.",
    },
  );

const updateAdminSchema = z.object({
  firstName: z.string().trim().min(1).max(191).optional(),
  lastName: z.string().trim().min(1).max(191).optional(),
  email: z.string().email().optional(),
  userId: z.string().min(1).optional(),
  addAdmin: z.boolean().optional(),
  removeAdminUserId: z.string().min(1).optional(),
  applyToAllEntities: z.boolean().optional(),
  confirmReplaceAdmin: z.boolean().optional(),
  confirmEntityCount: z.number().int().positive().optional(),
});

const updateAuthSchema = z.object(authFields);

const leaveByEmailSettingsSchema = z.object({
  aliasAddress: z.string().trim().email().max(191),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+$/),
  port: z.literal(993),
  username: z.string().trim().min(1).max(191),
  folder: z
    .string()
    .trim()
    .min(1)
    .max(191)
    .refine((value) => !/[\r\n\0]/.test(value), "Enter a valid mailbox folder name.")
    .optional()
    .default("INBOX"),
  password: z.string().max(4096).optional().default(""),
  pollTimes: z.array(z.string().trim()).min(1).max(2).optional(),
});

const orgAttachmentInclude = {
  ...holidayCalendarAttachmentInclude,
  ...handbookPolicyAttachmentInclude,
} as const;

const exposeOrg = <
  T extends {
    id: string;
    logoUrl: string | null;
    googleClientSecret: string | null;
    googleClientId: string | null;
    googleLoginEnabled: boolean;
    holidayCalendars?: Array<{
      isDefault: boolean;
      calendar: {
        id: string;
        name: string;
        year: number;
        country: string;
        status: string;
      };
    }>;
    handbookPolicies?: Array<{
      companyPolicyId: string | null;
      template: {
        id: string;
        title: string;
        category: string;
        status: string;
      };
    }>;
    companies?: Array<{ parentCompanyName: string | null }>;
    reimbursementSettings?: {
      source: string;
      externalProvider: string | null;
      externalApiUrl: string | null;
      externalApiTokenCipher: string | null;
    } | null;
  },
>(
  org: T,
  instanceGoogleConfigured = false,
) => {
  const {
    googleClientSecret: _secret,
    holidayCalendars,
    handbookPolicies,
    companies,
    reimbursementSettings,
    ...rest
  } = org;
  const parentCompanyName = companies?.[0]?.parentCompanyName?.trim() || null;
  return {
    ...rest,
    logoUrl: browserBrandLogoUrl(org.id, org.logoUrl),
    parentCompanyName,
    ...publicOrgAuth(org, instanceGoogleConfigured),
    ...(holidayCalendars
      ? { holidayCalendars: holidayCalendars.map(serializeAttachedHolidayCalendar) }
      : {}),
    ...(handbookPolicies
      ? { handbookPolicies: handbookPolicies.map(serializeAttachedHandbookPolicy) }
      : {}),
    reimbursementSettings: reimbursementSettings
      ? {
          source: reimbursementSettings.source,
          externalProvider: reimbursementSettings.externalProvider,
          externalApiUrl: reimbursementSettings.externalApiUrl,
          externalApiTokenConfigured: Boolean(reimbursementSettings.externalApiTokenCipher),
        }
      : null,
  };
};

organizationRouter.get("/modules", (_req, res) => {
  res.json({ success: true, data: getModuleCatalog() });
});

organizationRouter.get(
  "/",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (_req, res) => {
    const instanceGoogleConfigured = await googleSignInReady();
    const organizations = await prisma.organization.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        modules: true,
        reimbursementSettings: {
          select: {
            source: true,
            externalProvider: true,
            externalApiUrl: true,
            externalApiTokenCipher: true,
          },
        },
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
        companies: {
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { parentCompanyName: true },
        },
        ...orgAttachmentInclude,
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
  },
);

organizationRouter.post(
  "/",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req: AuthedRequest, res) => {
    const parsed = createOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid entity.",
      });
      return;
    }

    const smtpError = await missingSmtpMessage();
    if (smtpError) {
      res.status(503).json({ success: false, message: smtpError });
      return;
    }

    const googleLoginEnabled = parsed.data.googleLoginEnabled ?? false;
    const ownInstanceClient = await isInstanceGoogleConfigured();
    const instanceGoogleConfigured = ownInstanceClient || (await googleSignInReady());
    const authError = validateAuthMode(
      {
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
    const modules = resolveEnabledModules(parsed.data.moduleIds);
    const reimbursementSource = parsed.data.reimbursementSource ?? "in_house";
    if (reimbursementSource === "billables") await requireSharedBillables(prisma);
    if (
      modules.some((module) => module.id === "reimbursements") &&
      reimbursementSource === "external"
    ) {
      let validProviderUrl = false;
      try {
        const providerUrl = new URL(parsed.data.reimbursementApiUrl ?? "");
        validProviderUrl =
          providerUrl.protocol === "https:" && !providerUrl.username && !providerUrl.password;
      } catch {
        /* invalid URL */
      }
      if (!parsed.data.reimbursementProvider?.trim() || !validProviderUrl) {
        res.status(400).json({
          success: false,
          message: "External reimbursements require a provider name and an HTTPS API URL.",
        });
        return;
      }
    }
    const adminEmail = parsed.data.adminEmail.toLowerCase().trim();
    const sharedUserId = parsed.data.sharedAdminUserId;
    const sharedAdmin =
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
        : null;

    if (parsed.data.adminMode === "shared" && !sharedAdmin) {
      res.status(400).json({
        success: false,
        message:
          "Select an existing administrator, or invite a dedicated administrator for this entity.",
      });
      return;
    }

    const holidayCalendarIds = parsed.data.holidayCalendarIds;
    const handbookPolicyIds = parsed.data.handbookPolicyIds;
    const created = await prisma.$transaction(
      async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name,
            legalName: name,
            slug: subdomain,
            subdomain,
            googleLoginEnabled,
            googleClientId:
              googleLoginEnabled && !ownInstanceClient
                ? parsed.data.googleClientId?.trim() || null
                : null,
            googleClientSecret:
              googleLoginEnabled && !ownInstanceClient && parsed.data.googleClientSecret
                ? encryptSecret(parsed.data.googleClientSecret.trim())
                : null,
            modules: {
              create: [
                ...HRMS_MODULES.map((module) => {
                  const isEnabled = module.core || modules.some((m) => m.id === module.id);
                  return {
                    moduleId: module.id,
                    enabled: isEnabled,
                    employeeAccess: module.employeeDefault,
                  };
                }),
                {
                  moduleId: "attendance",
                  enabled: modules.some((m) => m.id === "time_leave"),
                  employeeAccess: true,
                },
                {
                  moduleId: "leave",
                  enabled: modules.some((m) => m.id === "time_leave"),
                  employeeAccess: true,
                },
              ],
            },
            logoUrl:
              parsed.data.logoUrl && !parsed.data.logoUrl.startsWith("data:")
                ? parsed.data.logoUrl
                : null,
          },
        });

        let resolvedLogoUrl =
          parsed.data.logoUrl && !parsed.data.logoUrl.startsWith("data:")
            ? parsed.data.logoUrl
            : null;

        if (parsed.data.logoUrl && parsed.data.logoUrl.startsWith("data:")) {
          try {
            resolvedLogoUrl = await saveOrgLogoFromDataUrl(organization.id, parsed.data.logoUrl);
            await tx.organization.update({
              where: { id: organization.id },
              data: { logoUrl: resolvedLogoUrl },
            });
          } catch (error) {
            logger.warn(
              { orgId: organization.id, err: error },
              "Could not save org logo from data URL during onboarding",
            );
          }
        }

        await seedOrgRoles(tx, organization.id);
        if (modules.some((module) => module.id === "reimbursements")) {
          await tx.reimbursementSettings.create({
            data: {
              entityId: organization.id,
              source: reimbursementSource,
              externalProvider:
                reimbursementSource === "external"
                  ? parsed.data.reimbursementProvider!.trim()
                  : null,
              externalApiUrl:
                reimbursementSource === "external" ? parsed.data.reimbursementApiUrl!.trim() : null,
              externalApiTokenCipher:
                reimbursementSource === "external" && parsed.data.reimbursementApiToken
                  ? encryptSecret(parsed.data.reimbursementApiToken)
                  : null,
            },
          });
        }
        await ensureDefaultCompany(tx, {
          organizationId: organization.id,
          name,
          createdByUserId: req.user!.id,
          logoUrl: resolvedLogoUrl || undefined,
        });
        await provisionInstanceDepartmentsForOrganization(tx, organization.id, req.user!.id);
        await provisionInstanceStructureForOrganization(tx, organization.id, req.user!.id);

        if (holidayCalendarIds !== undefined) {
          const synced = await syncOrganizationHolidayCalendars(
            tx,
            organization.id,
            holidayCalendarIds,
          );
          if (!synced.ok) {
            throw Object.assign(new Error(synced.message), {
              status: 400,
              code: "invalid_holiday_calendars",
            });
          }
        }

        const knowledgeEnabled = modules.some((m) => m.id === "knowledge");
        const handbookIds =
          handbookPolicyIds !== undefined
            ? handbookPolicyIds
            : knowledgeEnabled
              ? await listActivePublishedHandbookTemplateIds(tx)
              : [];
        if (handbookIds.length > 0) {
          const synced = await syncOrganizationHandbookPolicies(tx, organization.id, handbookIds);
          if (!synced.ok) {
            throw Object.assign(new Error(synced.message), {
              status: 400,
              code: "invalid_handbook_policies",
            });
          }
        }

        if (sharedAdmin) {
          await assignExistingAdmin(tx, organization.id, sharedAdmin.id);
          const withAttachments = await tx.organization.findUniqueOrThrow({
            where: { id: organization.id },
            include: orgAttachmentInclude,
          });
          return {
            organization: withAttachments,
            token: null as string | null,
            assignedAdmin: sharedAdmin,
          };
        }

        // Invite mode always sends an invite — even when the email already has an account.
        const token = await inviteDedicatedAdmin(tx, {
          organizationId: organization.id,
          email: adminEmail,
          invitedById: req.user!.id,
        });
        const withAttachments = await tx.organization.findUniqueOrThrow({
          where: { id: organization.id },
          include: orgAttachmentInclude,
        });
        return { organization: withAttachments, token, assignedAdmin: null };
      },
      { timeout: 30000 },
    );

    if (created.token) {
      const inviteUrl = `${env.appUrl}/invite/${created.token}`;
      try {
        await sendMail(
          adminEmail,
          "adminInvite",
          {
            orgName: name,
            inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
            inviteUrl,
            inviteCode: created.token.slice(-8),
          },
          { organizationId: created.organization.id },
        );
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
    try {
      await sendMail(
        assigned.email,
        "adminAssigned",
        {
          orgName: name,
          inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
          firstName: assigned.firstName || "there",
          appUrl: `${env.appUrl}/${created.organization.slug}`,
        },
        { organizationId: created.organization.id },
      );
    } catch (error) {
      console.error("[mail] admin assignment notice failed", error);
    }

    res.status(201).json({
      success: true,
      message: `Entity created. ${assigned.firstName} ${assigned.lastName} (${assigned.email}) now administers this entity.`,
      data: {
        organization: exposeOrg(created.organization, instanceGoogleConfigured),
      },
    });
  },
);

organizationRouter.get(
  "/:id/leave-by-email/setup",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  runAsync(async (req, res) => {
    const organizationId = String(req.params.id);
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!organization) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    const settings = await prisma.leaveByEmailSettings.findUnique({
      where: { entityId: organizationId },
    });
    res.json({
      success: true,
      data: settings
        ? safeLeaveByEmailSettings(settings)
        : { configured: false, isPasswordConfigured: false },
    });
  }),
);

organizationRouter.put(
  "/:id/leave-by-email/setup",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  runAsync(async (req, res) => {
    const organizationId = String(req.params.id);
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!organization) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }
    const parsed = leaveByEmailSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Check the leave email mailbox settings.",
      });
      return;
    }
    const settings = await saveLeaveByEmailSettings(organizationId, parsed.data);
    void pollLeaveByEmailInboxes({ force: true, organizationId });
    res.json({ success: true, data: safeLeaveByEmailSettings(settings) });
  }),
);

organizationRouter.patch(
  "/:id/auth",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req, res) => {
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

    const googleLoginEnabled = parsed.data.googleLoginEnabled ?? existing.googleLoginEnabled;
    const ownInstanceClient = await isInstanceGoogleConfigured();
    const instanceGoogleConfigured = ownInstanceClient || (await googleSignInReady());
    const googleClientId = parsed.data.googleClientId?.trim() || existing.googleClientId || "";
    const googleClientSecret = parsed.data.googleClientSecret?.trim();
    const authError = validateAuthMode(
      {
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
        googleLoginEnabled,
        googleClientId: googleLoginEnabled && !ownInstanceClient ? googleClientId || null : null,
        googleClientSecret:
          googleLoginEnabled && !ownInstanceClient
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
  },
);

organizationRouter.patch(
  "/:id/status",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req, res) => {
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
          parsed.data.status === "ACTIVE"
            ? "Entity is already active."
            : "Access is already paused.",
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
  },
);

organizationRouter.patch(
  "/:id",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req, res) => {
    const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    const parsed = updateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid entity.",
      });
      return;
    }

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : undefined;
    if (nextName !== undefined && nextName !== existing.name) {
      const taken = await prisma.organization.findUnique({
        where: { name: nextName },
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

    try {
      const updated = await prisma.$transaction(async (tx) => {
        if (parsed.data.holidayCalendarIds !== undefined) {
          const synced = await syncOrganizationHolidayCalendars(
            tx,
            existing.id,
            parsed.data.holidayCalendarIds,
          );
          if (!synced.ok) {
            throw Object.assign(new Error(synced.message), {
              status: 400,
              code: "invalid_holiday_calendars",
            });
          }
        }

        if (parsed.data.handbookPolicyIds !== undefined) {
          const synced = await syncOrganizationHandbookPolicies(
            tx,
            existing.id,
            parsed.data.handbookPolicyIds,
          );
          if (!synced.ok) {
            throw Object.assign(new Error(synced.message), {
              status: 400,
              code: "invalid_handbook_policies",
            });
          }
        }

        if (parsed.data.moduleIds !== undefined) {
          const selectedSet = new Set(parsed.data.moduleIds);
          const isTimeLeaveEnabled = selectedSet.has("time_leave");
          const modules = [
            ...HRMS_MODULES.map((module) => ({
              organizationId: existing.id,
              moduleId: module.id,
              enabled: module.core || selectedSet.has(module.id),
              employeeAccess: module.employeeDefault,
            })),
            ...["attendance", "leave"].map((moduleId) => ({
              organizationId: existing.id,
              moduleId,
              enabled: isTimeLeaveEnabled,
              employeeAccess: true,
            })),
          ];
          await tx.organizationModule.createMany({ data: modules, skipDuplicates: true });
          for (const enabled of [true, false]) {
            const ids = modules
              .filter((module) => module.enabled === enabled)
              .map((module) => module.moduleId);
            if (ids.length) {
              await tx.organizationModule.updateMany({
                where: { organizationId: existing.id, moduleId: { in: ids }, enabled: !enabled },
                data: { enabled },
              });
            }
          }
          if (selectedSet.has("reimbursements")) {
            const source = parsed.data.reimbursementSource ?? "in_house";
            const provider = parsed.data.reimbursementProvider?.trim() || null;
            const apiUrl = parsed.data.reimbursementApiUrl?.trim() || null;
            if (source === "external") {
              let validUrl = false;
              try {
                const url = new URL(apiUrl || "");
                validUrl = url.protocol === "https:" && !url.username && !url.password;
              } catch {
                /* invalid */
              }
              if (!provider || !validUrl) {
                throw Object.assign(
                  new Error("External reimbursements require a provider name and HTTPS API URL."),
                  { status: 400, code: "invalid_reimbursement_setup" },
                );
              }
            }
            if (source === "external") {
              const current = await tx.reimbursementSettings.findUnique({
                where: { entityId: existing.id },
                select: { source: true },
              });
              if (current?.source !== "external") {
                const openClaims = await tx.reimbursementClaim.count({
                  where: {
                    entityId: existing.id,
                    externalImport: { is: null },
                    status: { in: ["draft", "submitted", "under_review"] },
                  },
                });
                if (openClaims > 0) {
                  throw Object.assign(
                    new Error(
                      "Close open in-house reimbursement claims before switching to an external provider.",
                    ),
                    { status: 409, code: "open_in_house_reimbursements" },
                  );
                }
              }
            }

            const reimbursementUpdate: {
              source?: string;
              externalProvider?: string | null;
              externalApiUrl?: string | null;
              externalApiTokenCipher?: string | null;
            } = {};
            if (parsed.data.reimbursementSource) {
              if (source === "billables") await requireSharedBillables(tx);
              if (
                source !== "billables" &&
                (await tx.billablesConnection.count({
                  where: { organizationId: existing.id, legacyEntityId: existing.id },
                }))
              ) {
                const instance = await tx.instance.findUnique({
                  where: { singleton: 1 },
                  select: { id: true },
                });
                if (
                  !instance ||
                  !(await tx.billablesConnection.count({ where: { organizationId: instance.id } }))
                )
                  throw Object.assign(
                    new Error("Disconnect Billables before changing providers."),
                    { status: 409 },
                  );
              }
              reimbursementUpdate.source = source;
              reimbursementUpdate.externalProvider = source === "external" ? provider : null;
              reimbursementUpdate.externalApiUrl = source === "external" ? apiUrl : null;
              if (source !== "external") {
                reimbursementUpdate.externalApiTokenCipher = null;
              } else if (parsed.data.reimbursementApiToken) {
                reimbursementUpdate.externalApiTokenCipher = encryptSecret(
                  parsed.data.reimbursementApiToken,
                );
              }
            }
            await tx.reimbursementSettings.upsert({
              where: { entityId: existing.id },
              create: {
                entityId: existing.id,
                source,
                externalProvider: source === "external" ? provider : null,
                externalApiUrl: source === "external" ? apiUrl : null,
                externalApiTokenCipher:
                  source === "external" && parsed.data.reimbursementApiToken
                    ? encryptSecret(parsed.data.reimbursementApiToken)
                    : null,
              },
              update: reimbursementUpdate,
            });
          }
        }

        let resolvedLogoUrl = parsed.data.logoUrl;
        if (resolvedLogoUrl && resolvedLogoUrl.startsWith("data:")) {
          try {
            resolvedLogoUrl = await saveOrgLogoFromDataUrl(existing.id, resolvedLogoUrl);
          } catch {
            resolvedLogoUrl = null;
          }
        }

        const updatedOrg = await tx.organization.update({
          where: { id: existing.id },
          data: {
            ...(nextName !== undefined
              ? {
                  name: nextName,
                  ...(!existing.legalName?.trim() ||
                  existing.legalName.trim() === existing.name.trim()
                    ? { legalName: nextName }
                    : {}),
                }
              : {}),
            ...(parsed.data.logoUrl !== undefined ? { logoUrl: resolvedLogoUrl } : {}),
          },
          include: {
            ...orgAttachmentInclude,
            modules: true,
            reimbursementSettings: {
              select: {
                source: true,
                externalProvider: true,
                externalApiUrl: true,
                externalApiTokenCipher: true,
              },
            },
          },
        });

        if (parsed.data.logoUrl !== undefined) {
          const primaryCompany = await tx.company.findFirst({
            where: { organizationId: existing.id },
            orderBy: { createdAt: "asc" },
            select: { id: true },
          });
          if (primaryCompany) {
            await tx.company.update({
              where: { id: primaryCompany.id },
              data: { logoUrl: resolvedLogoUrl },
            });
          }
        }

        return updatedOrg;
      });

      const instanceGoogleConfigured = await googleSignInReady();
      res.json({
        success: true,
        message:
          parsed.data.moduleIds !== undefined ||
          parsed.data.holidayCalendarIds !== undefined ||
          parsed.data.handbookPolicyIds !== undefined ||
          parsed.data.logoUrl !== undefined
            ? "Entity updated."
            : "Entity name updated.",
        data: exposeOrg(updated, instanceGoogleConfigured),
      });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        [400, 409].includes(Number((error as { status: number }).status))
      ) {
        const err = error as { status: number; message?: string; code?: string };
        res.status(err.status).json({
          success: false,
          code: err.code,
          message: err.message ?? "Invalid holiday calendars.",
        });
        return;
      }
      throw error;
    }
  },
);

organizationRouter.post(
  "/:id/logo",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  parseLogoUpload,
  async (req: LogoUploadRequest, res) => {
    const upload = req.logoUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a logo image." });
      return;
    }
    const org = await prisma.organization.findUnique({
      where: { id: String(req.params.id) },
      select: { id: true, name: true },
    });
    if (!org) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }
    try {
      const logoUrl = await saveOrgLogoBuffer(org.id, upload.buffer, upload.mime);
      await prisma.organization.update({
        where: { id: org.id },
        data: { logoUrl },
      });
      await syncPrimaryCompanyFromOrgProfile(prisma, {
        organizationId: org.id,
        legalName: org.name,
        logoUrl,
      });
      res.json({ success: true, message: "Logo updated.", data: { logoUrl } });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Could not save logo.",
      });
    }
  },
);

organizationRouter.delete(
  "/:id/logo",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req: AuthedRequest, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: String(req.params.id) },
      select: { id: true, name: true },
    });
    if (!org) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }
    await prisma.organization.update({
      where: { id: org.id },
      data: { logoUrl: null },
    });
    await syncPrimaryCompanyFromOrgProfile(prisma, {
      organizationId: org.id,
      legalName: org.name,
      logoUrl: null,
    });
    res.json({ success: true, message: "Logo removed." });
  },
);

organizationRouter.patch(
  "/:id/admin",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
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

    if (parsed.data.removeAdminUserId) {
      const removed = await prisma.$transaction(async (tx) => {
        const result = await removeOrgAdmin(tx, existing.id, parsed.data.removeAdminUserId!);
        if ("error" in result) {
          return result;
        }
        await writeAdminTransferAudit(tx, {
          organizationId: existing.id,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          previousAdmins: [result.removed],
          applyToAll: false,
          affectedOrganizationIds: [existing.id],
          description: "Removed an organization administrator",
        });
        return result;
      });
      if ("error" in removed) {
        res.status(400).json({ success: false, message: removed.error });
        return;
      }
      const name =
        `${removed.removed.user.firstName} ${removed.removed.user.lastName}`.trim() ||
        removed.removed.user.email;
      res.json({
        success: true,
        message: `${name} is no longer an administrator of ${existing.name}.`,
      });
      return;
    }

    const applyToAll = Boolean(parsed.data.applyToAllEntities);
    const targetIds = applyToAll
      ? (await prisma.organization.findMany({ select: { id: true } })).map((row) => row.id)
      : [existing.id];
    const actor = {
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
    };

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
      if (parsed.data.addAdmin) {
        if (applyToAll) {
          res.status(400).json({
            success: false,
            message: "Adding another administrator cannot be applied to every entity at once.",
          });
          return;
        }
        const alreadyAdmin = await prisma.membership.findFirst({
          where: {
            organizationId: existing.id,
            userId: assignedUser.id,
            roleSlug: "org_admin",
          },
        });
        if (alreadyAdmin) {
          const name =
            `${assignedUser.firstName} ${assignedUser.lastName}`.trim() || assignedUser.email;
          res.status(409).json({
            success: false,
            message: `${name} (${assignedUser.email}) is already an administrator for this entity.`,
          });
          return;
        }
        await prisma.$transaction(async (tx) => {
          await addExistingAdmin(tx, existing.id, assignedUser!.id);
          await writeAdminTransferAudit(tx, {
            organizationId: existing.id,
            ...actor,
            previousAdmins: [],
            nextAdmin: assignedUser,
            applyToAll: false,
            affectedOrganizationIds: [existing.id],
            description: "Added an additional organization administrator",
          });
        });
        try {
          await sendMail(
            assignedUser.email,
            "adminAssigned",
            {
              orgName: existing.name,
              inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
              firstName: assignedUser.firstName || "there",
              appUrl: `${env.appUrl}/${existing.slug}`,
            },
            { organizationId: existing.id },
          );
        } catch (error) {
          console.error("[mail] admin assignment notice failed", error);
        }
        res.json({
          success: true,
          message: `${assignedUser.firstName} ${assignedUser.lastName} was added as an administrator for ${existing.name}.`,
        });
        return;
      }

      const transferring = applyToAll || !currentAdmin || assignedUser.id !== currentAdmin.user.id;
      if (transferring) {
        const confirmError = assertAdminUpdateConfirmation({
          applyToAll,
          entityCount: targetIds.length,
          confirmEntityCount: parsed.data.confirmEntityCount,
          isReplacement: true,
          confirmReplaceAdmin: parsed.data.confirmReplaceAdmin,
        });
        if (confirmError) {
          res.status(400).json({ success: false, message: confirmError });
          return;
        }

        await prisma.$transaction(
          async (tx) => {
            for (const organizationId of targetIds) {
              const previous = await assignExistingAdmin(tx, organizationId, assignedUser!.id);
              await writeAdminTransferAudit(tx, {
                organizationId,
                ...actor,
                previousAdmins: previous,
                nextAdmin: assignedUser,
                applyToAll,
                affectedOrganizationIds: targetIds,
                description: applyToAll
                  ? `Replaced organization administrator (applied to ${targetIds.length} entities)`
                  : "Replaced organization administrator",
              });
            }
          },
          { timeout: 30000 },
        );

        try {
          for (const organizationId of targetIds) {
            const org =
              targetIds.length === 1 && organizationId === existing.id
                ? existing
                : await prisma.organization.findUnique({
                    where: { id: organizationId },
                    select: { name: true, slug: true },
                  });
            if (org) {
              await sendMail(
                assignedUser.email,
                "adminAssigned",
                {
                  orgName: org.name,
                  inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
                  firstName: assignedUser.firstName || "there",
                  appUrl: `${env.appUrl}/${org.slug}`,
                },
                { organizationId },
              );
            }
          }
        } catch (error) {
          console.error("[mail] admin assignment notice failed", error);
        }
      }

      const scope = applyToAll ? "all entities" : existing.name;
      res.json({
        success: true,
        message: transferring
          ? `${assignedUser.firstName} ${assignedUser.lastName} now administers ${scope}.`
          : `Administrator details updated for ${assignedUser.firstName} ${assignedUser.lastName}.`,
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

    if (parsed.data.addAdmin) {
      const smtpError = await missingSmtpMessage();
      if (smtpError) {
        res.status(503).json({ success: false, message: smtpError });
        return;
      }
      const token = await prisma.$transaction(async (tx) => {
        const inviteToken = await inviteDedicatedAdmin(tx, {
          organizationId: existing.id,
          email: nextEmail,
          invitedById: req.user!.id,
          addAdmin: true,
        });
        await writeAdminTransferAudit(tx, {
          organizationId: existing.id,
          ...actor,
          previousAdmins: [],
          nextAdminEmail: nextEmail,
          applyToAll: false,
          affectedOrganizationIds: [existing.id],
          description: "Sent additional administrator invitation",
        });
        return inviteToken;
      });
      const inviteUrl = `${env.appUrl}/invite/${token}`;
      try {
        await sendMail(
          nextEmail,
          "adminInvite",
          {
            orgName: existing.name,
            inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
            inviteUrl,
            inviteCode: token.slice(-8),
          },
          { organizationId: existing.id },
        );
      } catch (error) {
        console.error("[mail] admin invite failed", error);
      }
      res.json({
        success: true,
        message: `Invitation sent to ${nextEmail}. They will be added as an administrator of ${existing.name} after they accept.`,
      });
      return;
    }

    const confirmError = assertAdminUpdateConfirmation({
      applyToAll: false,
      entityCount: 1,
      isReplacement: Boolean(currentAdmin),
      confirmReplaceAdmin: parsed.data.confirmReplaceAdmin,
    });
    if (confirmError) {
      res.status(400).json({ success: false, message: confirmError });
      return;
    }

    const smtpError = await missingSmtpMessage();
    if (smtpError) {
      res.status(503).json({ success: false, message: smtpError });
      return;
    }

    const token = await prisma.$transaction(async (tx) => {
      const previous = currentAdmin ? await listOrgAdmins(tx, existing.id) : [];
      const inviteToken = await inviteDedicatedAdmin(tx, {
        organizationId: existing.id,
        email: nextEmail,
        invitedById: req.user!.id,
      });
      await writeAdminTransferAudit(tx, {
        organizationId: existing.id,
        ...actor,
        previousAdmins: previous,
        nextAdminEmail: nextEmail,
        applyToAll: false,
        affectedOrganizationIds: [existing.id],
        description:
          "Sent dedicated administrator invitation; current administrator remains until the invite is accepted",
      });
      return inviteToken;
    });
    const inviteUrl = `${env.appUrl}/invite/${token}`;
    try {
      await sendMail(
        nextEmail,
        "adminInvite",
        {
          orgName: existing.name,
          inviterName: `${req.user!.firstName} ${req.user!.lastName}`.trim(),
          inviteUrl,
          inviteCode: token.slice(-8),
        },
        { organizationId: existing.id },
      );
    } catch (error) {
      console.error("[mail] admin invite failed", error);
    }

    res.json({
      success: true,
      message: `Invitation sent to ${nextEmail}. They will become the administrator of ${existing.name} after they accept.`,
    });
  },
);

organizationRouter.post(
  "/:id/enter",
  requireAuth,
  requireSuperadmin,
  requireEntityEnterAccess,
  requireInstancePanel("organizations"),
  async (req: AuthedRequest, res) => {
    const organization = await prisma.organization.findUnique({
      where: { id: String(req.params.id) },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
      },
    });
    if (!organization) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    const blockedMessage = organizationStatusMessage(organization.status);
    if (blockedMessage) {
      res.status(403).json({
        success: false,
        code: "organization_stopped",
        message: blockedMessage,
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, email: true, tokenVersion: true },
    });
    if (!user) {
      res.status(401).json({ success: false, message: "Account not found." });
      return;
    }

    const enterToken = signPlatformEnterToken({
      sub: user.id,
      email: user.email,
      organizationId: organization.id,
      tokenVersion: user.tokenVersion,
    });
    const enterUrl = platformEnterUrl(organization.slug, enterToken);

    await writeAuditLog(prisma, {
      organizationId: organization.id,
      actorUserId: req.user!.id,
      actorName: "Organization Superadmin",
      action: "LOGIN",
      entityType: "organization",
      entityId: organization.id,
      module: "platform",
      feature: "organizations",
      description: `${actorDisplayName(req.user) ?? "Organization Superadmin"} opened ${organization.name} as Organization Superadmin from the Entities panel.`,
      metadata: {
        accessMode: "organization_superadmin",
        source: "platform_entities_enter",
      },
    });

    res.json({
      success: true,
      data: {
        enterUrl,
        organizationId: organization.id,
        organizationSlug: organization.slug,
      },
    });
  },
);

organizationRouter.delete(
  "/:id",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("organizations"),
  async (req, res) => {
    const existing = await prisma.organization.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Entity not found." });
      return;
    }

    await prisma.$transaction(async (tx) => purgeOrganization(tx, existing.id), {
      timeout: 60000,
    });

    res.json({
      success: true,
      message: `${existing.name} and all of its data were permanently deleted.`,
    });
  },
);

export default organizationRouter;
