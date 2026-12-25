import { Router } from "express";
import { z } from "zod";
import { ensureInstance } from "../../lib/instance-identity.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { decryptSecret, encryptSecret, hashInviteToken } from "../../lib/crypto.js";
import { badRequest, conflict, notFound, HttpError } from "../../lib/errors.js";
import { requireAuth, requireInstancePanel, requireSuperadmin } from "../../middleware/auth.js";
import {
  BillablesClient,
  BillablesHttpError,
  createBillablesGrant,
  linkedConnection,
} from "./billables-client.js";
import { nonce, webOrigin, partnerEntity, relayPath } from "./billables-handoff.js";

const router = Router();
router.use(requireAuth, requireSuperadmin, requireInstancePanel("organizations"));
function relayOrigin() {
  const origin = process.env.BILLABLES_RELAY_ORIGIN;
  if (!origin)
    throw new HttpError(
      409,
      "billables_relay_unavailable",
      "The hosted Billables connection service is not available yet.",
    );
  return webOrigin(origin);
}

router.get("/shared", async (_req, res) => {
  const instance = await ensureInstance();
  const connection = await prisma.billablesConnection.findUnique({
    where: { organizationId: instance.id },
    select: { providerOrgName: true },
  });
  res.set("Cache-Control", "no-store").json({
    connected: Boolean(connection),
    organizationName: connection?.providerOrgName ?? null,
  });
});

router.post("/:id/connect", async (req, res) => {
  const relay = relayOrigin();
  const origin = webOrigin(req.get("Origin"));
  const instance = await ensureInstance();
  const entity =
    req.params.id === "shared"
      ? null
      : await prisma.organization.findUnique({
          where: { id: req.params.id },
          select: { id: true, name: true },
        });
  if (req.params.id !== "shared" && !entity) throw notFound("Entity not found.");
  if (await prisma.billablesConnection.findUnique({ where: { organizationId: instance.id } }))
    throw conflict("The shared Billables connection is already active.");
  try {
    const ready = await fetch(relay + relayPath + "/ready", {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!ready.ok || !z.object({ ready: z.literal(true) }).safeParse(await ready.json()).success)
      throw new Error();
  } catch {
    throw conflict(
      "The hosted Billables connection service is unavailable. Try again after the Kaarya host activates it.",
    );
  }
  const grant = createBillablesGrant();
  const data = {
    stateHash: hashInviteToken(grant.state),
    sessionHash: hashInviteToken(req.headers.authorization!),
    verifierCipher: encryptSecret(
      JSON.stringify({ verifier: grant.verifier, origin, relay, entityId: entity?.id }),
    ),
    expiresAt: new Date(Date.now() + 600000),
  };
  await prisma.billablesGrant.upsert({
    where: { organizationId: instance.id },
    create: { organizationId: instance.id, ...data },
    update: data,
  });
  res.set("Cache-Control", "no-store").json({
    action: relay + relayPath + "/start",
    fields: {
      organizationId: instance.id,
      organizationName: "Kaarya reimbursements",
      state: grant.state,
      challenge: grant.challenge,
    },
  });
});

router.post("/callback", async (req, res) => {
  const input = z
    .object({
      state: z.string().regex(/^[\w-]{43}$/),
      ticket: z.string().min(1).max(4096).optional(),
      error: z.enum(["access_denied", "provider_unavailable"]).optional(),
    })
    .safeParse(req.body);
  if (!input.success) throw badRequest("Invalid Billables callback.");
  const where = {
    stateHash: hashInviteToken(input.data.state),
    sessionHash: hashInviteToken(req.headers.authorization!),
    expiresAt: { gt: new Date() },
  };
  const grant = await prisma.billablesGrant.findFirst({ where });
  if (!grant || !(await prisma.billablesGrant.deleteMany({ where })).count)
    throw badRequest(
      "This link expired or belongs to another session. Start again from Entity Features.",
    );
  if (input.data.error === "provider_unavailable")
    throw badRequest(
      "Billables could not start authorization. Return to your entities and try connecting again.",
    );
  if (input.data.error || !input.data.ticket)
    throw badRequest("Billables authorization was cancelled.");
  const organizationId = grant.organizationId;
  if (organizationId !== (await ensureInstance()).id)
    throw badRequest("Start a fresh Billables connection.");
  const binding = z
    .object({
      verifier: nonce,
      origin: z.string(),
      relay: z.string(),
      entityId: z.uuid().optional(),
    })
    .safeParse(
      (() => {
        try {
          return JSON.parse(decryptSecret(grant.verifierCipher));
        } catch {
          return null;
        }
      })(),
    );
  if (
    !binding.success ||
    binding.data.origin !== webOrigin(req.get("Origin")) ||
    binding.data.relay !== relayOrigin()
  )
    throw badRequest("This connection attempt expired. Start again from Entity Features.");
  const { origin, relay, verifier } = binding.data;
  const response = await fetch(relay + relayPath + "/redeem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      organizationId,
      origin,
      verifier,
      state: input.data.state,
      ticket: input.data.ticket,
    }),
  });
  if (!response.ok)
    throw badRequest(
      "The hosted service could not finish this approval. Start again from Entity Features.",
    );
  const result = linkedConnection
    .extend({ partnerOrganizationId: z.literal(partnerEntity(origin, organizationId)) })
    .parse(await response.json());
  const client = new BillablesClient("");
  const entityId = binding.data.entityId;
  try {
    const connection = await client.verify(
      result.credentials,
      result.partnerOrganizationId,
      result.organization.id,
    );
    if (connection.scope !== "organization") {
      throw badRequest(
        "Approve organization-wide reimbursement access in Billables to connect all active projects.",
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.billablesConnection.create({
        data: {
          organizationId,
          partnerEntityId: result.partnerOrganizationId,
          providerOrgId: result.organization.id,
          providerOrgName: result.organization.org_name.slice(0, 191),
          clientId: result.credentials.clientId,
          apiKeyCipher: encryptSecret(result.credentials.apiKey),
        },
      });
      if (!entityId) return;
      const moduleId = "reimbursements";
      await tx.organizationModule.upsert({
        where: { organizationId_moduleId: { organizationId: entityId, moduleId } },
        create: { organizationId: entityId, moduleId, enabled: true, employeeAccess: true },
        update: { enabled: true },
      });
      const settings = {
        source: "billables",
        externalProvider: null,
        externalApiUrl: null,
        externalApiTokenCipher: null,
        externalLastSync: null,
      };
      await tx.reimbursementSettings.upsert({
        where: { entityId },
        create: { entityId, ...settings },
        update: settings,
      });
    });
  } catch (error) {
    await client
      .revoke(result.credentials)
      .catch(() => logger.warn("Could not revoke an unused Billables credential"));
    throw error;
  }
  res.set("Cache-Control", "no-store").json({ connected: true, organizationId: entityId ?? null });
});

router.get("/:id/projects", async (req, res) => {
  const row = await prisma.billablesConnection.findUnique({
    where: { organizationId: req.params.id },
  });
  if (!row || row.legacyEntityId !== req.params.id)
    throw notFound("This entity is not connected to Billables.");
  try {
    const connection = await new BillablesClient("").verify(
      { clientId: row.clientId, apiKey: decryptSecret(row.apiKeyCipher) },
      row.partnerEntityId ?? row.organizationId,
      row.providerOrgId,
    );
    const projects = connection.projects?.filter((project) =>
      project.permissions.includes("reimbursements.read"),
    );
    res.set("Cache-Control", "no-store").json({ projects: projects ?? null });
  } catch (error) {
    const providerStatus = error instanceof BillablesHttpError ? error.status : undefined;
    logger.warn(
      { organizationId: row.organizationId, providerStatus },
      "Could not load Billables projects",
    );
    if (providerStatus === 401 || providerStatus === 403) {
      throw new HttpError(
        409,
        "billables_projects_reconnect",
        "Billables rejected this connection. Disconnect and reconnect Billables to restore access.",
      );
    }
    throw new HttpError(
      502,
      "billables_projects_unavailable",
      "Could not load connected projects from Billables.",
    );
  }
});

router.post("/:id/disconnect", async (req, res) => {
  const shared = req.params.id === "shared";
  const organizationId = shared ? (await ensureInstance()).id : req.params.id;
  const { confirmLocalReset } = z
    .object({ confirmLocalReset: z.literal(true).optional() })
    .parse(req.body ?? {});
  const row = await prisma.billablesConnection.findUnique({ where: { organizationId } });
  if (row && (shared ? row.legacyEntityId === null : row.legacyEntityId === organizationId)) {
    try {
      await new BillablesClient("").revoke({
        clientId: row.clientId,
        apiKey: decryptSecret(row.apiKeyCipher),
      });
    } catch (error) {
      if (!(error instanceof BillablesHttpError) || ![401, 403, 404].includes(error.status)) {
        throw error;
      }
      if (!confirmLocalReset) {
        throw new HttpError(
          409,
          "billables_local_reset_required",
          "Billables rejected the saved connection. You can reset it in Kaarya and reconnect.",
        );
      }
    }
    await prisma.$transaction(async (tx) => {
      const removed = await tx.billablesConnection.deleteMany({
        where: { organizationId, clientId: row.clientId },
      });
      if (removed.count && !shared)
        await tx.reimbursementSettings.updateMany({
          where: { entityId: organizationId, source: "billables" },
          data: { source: "in_house" },
        });
    });
  }
  res.json({ connected: false });
});
export default router;
