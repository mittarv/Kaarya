import { Router } from "express";
import { z } from "zod";
import { resolve4, resolve6 } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireOrgMember,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { decimalToNumber } from "./payroll.helpers.js";
import {
  CATEGORY_STATUSES,
  EXCESS_POLICIES,
  LIMIT_TYPES,
  categoryDeleteDecision,
  readPositivePolicyLimit,
} from "./reimbursement-policy.js";
import { serializeReimbursementCategory } from "./serialize-reimbursement.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("reimbursements"));
const read = [
  requireAuth,
  requireAnyPermission(
    "reimbursement.categories.manage",
    "reimbursement.claims.review",
    "reimbursement.reports.view",
    "reimbursement.self.view",
    "reimbursement.self.submit",
  ),
] as const;
const manage = [requireAuth, requirePermission("reimbursement.categories.manage")] as const;

const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  policyLimit: z.number().finite().optional().nullable(),
  limitType: z.enum(LIMIT_TYPES).optional(),
  excessPolicy: z.enum(EXCESS_POLICIES).optional(),
  receiptRequired: z.boolean().optional(),
  taxable: z.boolean().optional(),
  status: z.enum(CATEGORY_STATUSES).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  description: z.string().trim().max(500).optional().nullable(),
});

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const isPublicAddress = (ip: string) => {
  const parts = ip.split(".").map(Number);
  if (parts.length === 4) {
    const [a, b, c] = parts;
    return (
      a !== 0 &&
      a !== 10 &&
      a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) &&
      !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) &&
      !(a === 192 && [0, 168].includes(b)) &&
      !(a === 192 && b === 0 && c === 0) &&
      !(a === 198 && [18, 19, 51].includes(b)) &&
      !(a === 203 && b === 0) &&
      a < 224
    );
  }
  const lower = ip.toLowerCase();
  return /^[23]/.test(lower) && !lower.startsWith("2001:db8:");
};

const resolvePublicAddress = async (hostname: string) => {
  if (isIP(hostname.replace(/^\[|\]$/g, ""))) return null;
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local"))
    return null;
  const addresses = await Promise.allSettled([resolve4(hostname), resolve6(hostname)]);
  const ips = addresses.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const address = ips.find(isPublicAddress);
  return address ? { address, family: isIP(address) } : null;
};

const requestProviderApi = (
  endpoint: URL,
  address: { address: string; family: number },
  tokenCipher: string | null,
) =>
  new Promise<{ statusCode: number; body: Buffer }>((resolve, reject) => {
    const request = httpsRequest(
      {
        hostname: address.address,
        family: address.family,
        port: Number(endpoint.port || 443),
        path: `${endpoint.pathname}${endpoint.search}`,
        method: "GET",
        servername: endpoint.hostname,
        headers: {
          Host: endpoint.host,
          Accept: "application/json",
          ...(tokenCipher ? { Authorization: `Bearer ${decryptSecret(tokenCipher)}` } : {}),
        },
        timeout: 15_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        response.on("data", (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > 1_000_000) {
            response.destroy(new Error("Provider response is larger than the 1 MB limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({ statusCode: response.statusCode ?? 502, body: Buffer.concat(chunks) }),
        );
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("Provider request timed out.")));
    request.on("error", reject);
    request.end();
  });

const externalClaimSchema = z
  .object({
    externalId: z.string().trim().min(1).max(191),
    /** Preferred: match an active Kaarya user by work email (case-insensitive). */
    employeeEmail: z.string().trim().email().max(254).optional(),
    /** Alias accepted for providers that already send `email`. */
    email: z.string().trim().email().max(254).optional(),
    /** Fallback when email is not available. */
    employeeNumber: z.string().trim().min(1).max(191).optional(),
    title: z.string().trim().min(1).max(160),
    category: z.string().trim().min(1).max(120),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    description: z.string().trim().max(1000).default(""),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/i)
      .default("INR"),
    amountClaimed: z.number().positive().finite(),
  })
  .superRefine((value, ctx) => {
    if (!value.employeeEmail && !value.email && !value.employeeNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide employeeEmail (preferred) or employeeNumber.",
        path: ["employeeEmail"],
      });
    }
  });

router.get("/", ...read, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const rows = await prisma.reimbursementCategory.findMany({
    where: {
      entityId: req.organizationId!,
      ...(status ? { status } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  res.json({ success: true, data: rows.map(serializeReimbursementCategory) });
});

router.get("/settings", ...read, async (req: AuthedRequest, res) => {
  const row = await prisma.reimbursementSettings.findUnique({
    where: { entityId: req.organizationId! },
  });
  res.json({
    success: true,
    data: {
      financeThreshold: row ? decimalToNumber(row.financeThreshold) : null,
      source: row?.source ?? "in_house",
      externalProvider: row?.externalProvider ?? null,
      ...(req.permissions?.includes("reimbursement.categories.manage")
        ? { externalApiUrl: row?.externalApiUrl ?? null }
        : {}),
      ...(req.permissions?.includes("reimbursement.categories.manage")
        ? { externalApiTokenConfigured: Boolean(row?.externalApiTokenCipher) }
        : {}),
    },
  });
});

router.put("/settings", ...manage, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      financeThreshold: z.number().positive().nullable(),
      source: z.enum(["in_house", "external"]).optional(),
      externalProvider: z.string().trim().max(120).optional().nullable(),
      externalApiUrl: z.string().trim().max(2048).optional().nullable(),
      externalApiToken: z.string().trim().max(4096).optional().nullable(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const source = parsed.data.source ?? "in_house";
  const provider = parsed.data.externalProvider?.trim() || null;
  const apiUrl = parsed.data.externalApiUrl?.trim() || null;
  if (source === "external") {
    let validUrl = false;
    try {
      const url = new URL(apiUrl || "");
      validUrl = url.protocol === "https:" && !url.username && !url.password;
    } catch {
      /* invalid URL */
    }
    if (!provider || !validUrl) {
      res.status(400).json({
        success: false,
        message:
          "External mode requires a provider name and an HTTPS API URL without embedded credentials.",
      });
      return;
    }
  }
  if (source === "external") {
    const currentSettings = await prisma.reimbursementSettings.findUnique({
      where: { entityId: req.organizationId! },
      select: { source: true },
    });
    if (currentSettings?.source !== "external") {
      const openInHouseClaims = await prisma.reimbursementClaim.count({
        where: {
          entityId: req.organizationId!,
          externalImport: { is: null },
          status: { in: ["draft", "submitted", "under_review"] },
        },
      });
      if (openInHouseClaims > 0) {
        res.status(409).json({
          success: false,
          code: "open_in_house_reimbursements",
          message: `Close the ${openInHouseClaims} open in-house reimbursement claim${openInHouseClaims === 1 ? "" : "s"} before switching to an external provider. Employees can submit and then withdraw drafts; pending claims must be withdrawn or resolved.`,
        });
        return;
      }
    }
  }
  const row = await prisma.reimbursementSettings.upsert({
    where: { entityId: req.organizationId! },
    create: {
      entityId: req.organizationId!,
      financeThreshold: parsed.data.financeThreshold,
      source,
      externalProvider: source === "external" ? provider : null,
      externalApiUrl: source === "external" ? apiUrl : null,
      externalApiTokenCipher:
        source === "external" && parsed.data.externalApiToken
          ? encryptSecret(parsed.data.externalApiToken)
          : null,
    },
    update: {
      financeThreshold: parsed.data.financeThreshold,
      source,
      externalProvider: source === "external" ? provider : null,
      externalApiUrl: source === "external" ? apiUrl : null,
      ...(source !== "external"
        ? { externalApiTokenCipher: null }
        : parsed.data.externalApiToken
          ? { externalApiTokenCipher: encryptSecret(parsed.data.externalApiToken) }
          : {}),
    },
  });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_settings",
    entityId: row.entityId,
    module: "payroll",
    feature: "reimbursement",
    description: "Updated reimbursement settings.",
  });
  res.json({
    success: true,
    data: {
      financeThreshold: decimalToNumber(row.financeThreshold),
      source: row.source,
      externalProvider: row.externalProvider,
      ...(req.permissions?.includes("reimbursement.categories.manage")
        ? { externalApiUrl: row.externalApiUrl }
        : {}),
      ...(req.permissions?.includes("reimbursement.categories.manage")
        ? { externalApiTokenConfigured: Boolean(row.externalApiTokenCipher) }
        : {}),
    },
  });
});

router.post("/settings/sync", ...manage, async (req: AuthedRequest, res) => {
  const entityId = req.organizationId!;
  const settings = await prisma.reimbursementSettings.findUnique({ where: { entityId } });
  if (settings?.source !== "external" || !settings.externalApiUrl) {
    res
      .status(409)
      .json({ success: false, message: "Configure an external reimbursement provider first." });
    return;
  }
  let endpoint: URL;
  try {
    endpoint = new URL(settings.externalApiUrl);
  } catch {
    res.status(400).json({ success: false, message: "The provider API URL is invalid." });
    return;
  }
  const publicAddress = await resolvePublicAddress(endpoint.hostname);
  if (endpoint.protocol !== "https:" || !publicAddress) {
    res.status(400).json({
      success: false,
      message: "The provider URL must use HTTPS and resolve to a public host.",
    });
    return;
  }

  let providerResponse: { statusCode: number; body: Buffer };
  try {
    providerResponse = await requestProviderApi(
      endpoint,
      publicAddress,
      settings.externalApiTokenCipher,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    res.status(502).json({
      success: false,
      message: message.includes("1 MB limit")
        ? message
        : "Could not reach the provider. Check the URL and network access.",
    });
    return;
  }
  if (providerResponse.statusCode < 200 || providerResponse.statusCode >= 300) {
    res
      .status(502)
      .json({ success: false, message: `Provider returned HTTP ${providerResponse.statusCode}.` });
    return;
  }
  const bodyText = providerResponse.body.toString("utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    res.status(502).json({ success: false, message: "Provider response must be valid JSON." });
    return;
  }
  const rawClaims = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && "data" in payload
      ? (payload as { data: unknown }).data
      : null;
  if (!Array.isArray(rawClaims) || rawClaims.length > 5000) {
    res.status(502).json({
      success: false,
      message:
        "Provider must return an array of up to 5,000 claims, either directly or in a data field.",
    });
    return;
  }

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  for (const rawClaim of rawClaims) {
    const parsedClaim = externalClaimSchema.safeParse(rawClaim);
    if (!parsedClaim.success) {
      skipped += 1;
      continue;
    }
    const item = parsedClaim.data;
    const expenseDate = new Date(`${item.expenseDate}T00:00:00.000Z`);
    if (
      Number.isNaN(expenseDate.getTime()) ||
      expenseDate.toISOString().slice(0, 10) !== item.expenseDate
    ) {
      skipped += 1;
      continue;
    }
    const employeeEmail = (item.employeeEmail || item.email || "").trim().toLowerCase();
    let membership = employeeEmail
      ? await prisma.membership.findFirst({
          where: {
            organizationId: entityId,
            isEmployed: true,
            user: { email: employeeEmail },
          },
          select: { id: true },
        })
      : null;
    if (!membership && item.employeeNumber) {
      membership = await prisma.membership.findFirst({
        where: {
          organizationId: entityId,
          employeeNumber: item.employeeNumber,
          isEmployed: true,
        },
        select: { id: true },
      });
    }
    if (!membership) {
      skipped += 1;
      continue;
    }
    const nameKey = normalizeNameKey(item.category);
    const category = await prisma.reimbursementCategory.upsert({
      where: { entityId_nameKey: { entityId, nameKey } },
      create: {
        entityId,
        name: item.category,
        nameKey,
        receiptRequired: false,
        taxable: true,
        status: "active",
        description: `Imported from ${settings.externalProvider ?? "external provider"}.`,
      },
      update: {},
    });
    const existing = await prisma.externalReimbursementClaimImport.findUnique({
      where: { entityId_externalId: { entityId, externalId: item.externalId } },
      include: { claim: true },
    });
    if (existing) {
      if (existing.claim.status === "submitted") {
        await prisma.$transaction(async (tx) => {
          await tx.reimbursementClaim.update({
            where: { id: existing.claimId },
            data: {
              membershipId: membership.id,
              categoryId: category.id,
              title: item.title,
              expenseDate,
              description: item.description,
              currency: item.currency.toUpperCase(),
              amountClaimed: item.amountClaimed,
            },
          });
          await tx.reimbursementClaimEvent.create({
            data: {
              claimId: existing.claimId,
              action: "external_sync_update",
              fromStatus: "submitted",
              toStatus: "submitted",
              amountClaimed: item.amountClaimed,
            },
          });
        });
        updated += 1;
      } else skipped += 1;
      continue;
    }
    try {
      await prisma.$transaction(async (tx) => {
        const claim = await tx.reimbursementClaim.create({
          data: {
            entityId,
            membershipId: membership.id,
            categoryId: category.id,
            status: "submitted",
            title: item.title,
            expenseDate,
            description: item.description,
            currency: item.currency.toUpperCase(),
            amountClaimed: item.amountClaimed,
            submittedAt: new Date(),
          },
        });
        await tx.externalReimbursementClaimImport.create({
          data: { entityId, externalId: item.externalId, claimId: claim.id },
        });
        await tx.reimbursementClaimEvent.create({
          data: {
            claimId: claim.id,
            action: "external_sync",
            toStatus: "submitted",
            amountClaimed: item.amountClaimed,
          },
        });
      });
      imported += 1;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002")
        skipped += 1;
      else throw error;
    }
  }
  await prisma.reimbursementSettings.update({
    where: { entityId },
    data: { externalLastSync: new Date() },
  });
  await writeAuditLog(prisma, {
    organizationId: entityId,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_settings",
    entityId,
    module: "payroll",
    feature: "reimbursement",
    description: `Synced external reimbursements: ${imported} imported, ${updated} updated, ${skipped} skipped.`,
  });
  res.json({ success: true, data: { imported, updated, skipped } });
});

router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const nameKey = normalizeNameKey(parsed.data.name);
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { entityId: req.organizationId!, nameKey },
  });
  if (existing) {
    res
      .status(409)
      .json({ success: false, code: "category_name_exists", message: "Name already exists." });
    return;
  }

  const policyLimit = readPositivePolicyLimit(parsed.data.policyLimit);
  if (!policyLimit.ok) {
    res.status(400).json({ success: false, message: policyLimit.message });
    return;
  }

  const row = await prisma.reimbursementCategory.create({
    data: {
      entityId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      policyLimit: policyLimit.value,
      limitType: parsed.data.limitType ?? "per_claim",
      excessPolicy: parsed.data.excessPolicy ?? "block",
      receiptRequired: parsed.data.receiptRequired ?? true,
      taxable: parsed.data.taxable ?? true,
      status: parsed.data.status ?? "active",
      sortOrder: parsed.data.sortOrder ?? 0,
      description: parsed.data.description ?? null,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "reimbursement_category",
    entityId: row.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Created reimbursement category ${row.name}.`,
  });

  res.status(201).json({ success: true, data: serializeReimbursementCategory(row) });
});

router.get("/:id", ...read, async (req: AuthedRequest, res) => {
  const row = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }
  res.json({ success: true, data: serializeReimbursementCategory(row) });
});

router.put("/:id", ...manage, async (req: AuthedRequest, res) => {
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  let nameKey = existing.nameKey;
  let name = existing.name;
  if (parsed.data.name !== undefined) {
    name = parsed.data.name;
    nameKey = normalizeNameKey(name);
    const clash = await prisma.reimbursementCategory.findFirst({
      where: {
        entityId: req.organizationId!,
        nameKey,
        NOT: { id: existing.id },
      },
    });
    if (clash) {
      res
        .status(409)
        .json({ success: false, code: "category_name_exists", message: "Name already exists." });
      return;
    }
  }

  let policyLimit: number | undefined;
  if (parsed.data.policyLimit !== undefined) {
    const checked = readPositivePolicyLimit(parsed.data.policyLimit);
    if (!checked.ok) {
      res.status(400).json({ success: false, message: checked.message });
      return;
    }
    policyLimit = checked.value;
  }

  const row = await prisma.reimbursementCategory.update({
    where: { id: existing.id },
    data: {
      name,
      nameKey,
      ...(policyLimit !== undefined ? { policyLimit } : {}),
      ...(parsed.data.limitType !== undefined ? { limitType: parsed.data.limitType } : {}),
      ...(parsed.data.excessPolicy !== undefined ? { excessPolicy: parsed.data.excessPolicy } : {}),
      ...(parsed.data.receiptRequired !== undefined
        ? { receiptRequired: parsed.data.receiptRequired }
        : {}),
      ...(parsed.data.taxable !== undefined ? { taxable: parsed.data.taxable } : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_category",
    entityId: row.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Updated reimbursement category ${row.name}.`,
  });

  res.json({ success: true, data: serializeReimbursementCategory(row) });
});

router.delete("/:id", ...manage, async (req: AuthedRequest, res) => {
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }

  const claimCount = await prisma.reimbursementClaim.count({
    where: { categoryId: existing.id, entityId: req.organizationId! },
  });
  const decision = categoryDeleteDecision(claimCount);
  if (!decision.ok) {
    res.status(409).json({
      success: false,
      code: decision.code,
      message: decision.message,
    });
    return;
  }

  await prisma.reimbursementCategory.delete({ where: { id: existing.id } });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "DELETE",
    entityType: "reimbursement_category",
    entityId: existing.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Deleted reimbursement category ${existing.name}.`,
  });
  res.json({ success: true });
});

export default router;
