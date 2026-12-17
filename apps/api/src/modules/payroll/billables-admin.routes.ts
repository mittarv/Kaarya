import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { decryptSecret, encryptSecret, hashInviteToken } from "../../lib/crypto.js";
import { badRequest, conflict, notFound, HttpError } from "../../lib/errors.js";
import { requireAuth, requireInstancePanel, requireSuperadmin } from "../../middleware/auth.js";
import { BillablesClient, createBillablesGrant } from "./billables-client.js";

const router = Router();
router.use(requireAuth, requireSuperadmin, requireInstancePanel("organizations"));
const partner = () => {
  const secret = process.env.BILLABLES_PARTNER_SECRET;
  if (!secret)
    throw new HttpError(
      409,
      "billables_unconfigured",
      "Configure the Billables partner credential on the Kaarya server.",
    );
  return new BillablesClient(secret);
};

router.post("/:id/connect", async (req, res) => {
  const client = partner();
  const org = await prisma.organization.findUnique({
    where: { id: req.params.id },
    select: { id: true, name: true, billablesConnection: { select: { clientId: true } } },
  });
  if (!org) throw notFound("Entity not found.");
  if (org.billablesConnection) throw conflict("Billables is already connected.");
  const grant = createBillablesGrant();
  const data = {
    stateHash: hashInviteToken(grant.state),
    sessionHash: hashInviteToken(req.headers.authorization!),
    verifierCipher: encryptSecret(grant.verifier),
    expiresAt: new Date(Date.now() + 600000),
  };
  await prisma.billablesGrant.upsert({
    where: { organizationId: org.id },
    create: { organizationId: org.id, ...data },
    update: data,
  });
  const authorizationUrl = await client.authorize(
    org.id,
    Array.from(org.name).slice(0, 80).join(""),
    grant.state,
    grant.challenge,
  );
  res.set("Cache-Control", "no-store").json({ authorizationUrl });
});

router.post("/callback", async (req, res) => {
  const input = z
    .object({
      state: z.string().regex(/^[\w-]{43}$/),
      code: z
        .string()
        .regex(/^[\w-]{43}$/)
        .optional(),
      error: z.literal("access_denied").optional(),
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
  if (input.data.error || !input.data.code)
    throw badRequest("Billables authorization was cancelled.");
  const organizationId = grant.organizationId;
  const client = partner();
  const result = await client.exchange(
    organizationId,
    input.data.code,
    decryptSecret(grant.verifierCipher),
  );
  try {
    await prisma.$transaction(async (tx) => {
      await tx.billablesConnection.create({
        data: {
          organizationId,
          providerOrgId: result.organization.id,
          clientId: result.credentials.clientId,
          apiKeyCipher: encryptSecret(result.credentials.apiKey),
        },
      });
      const moduleId = "reimbursements";
      await tx.organizationModule.upsert({
        where: { organizationId_moduleId: { organizationId, moduleId } },
        create: { organizationId, moduleId, enabled: true, employeeAccess: true },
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
        where: { entityId: organizationId },
        create: { entityId: organizationId, ...settings },
        update: settings,
      });
    });
  } catch (error) {
    await client.revoke(result.credentials);
    throw error;
  }
  res.set("Cache-Control", "no-store").json({ connected: true, organizationId });
});

router.post("/:id/disconnect", async (req, res) => {
  const organizationId = req.params.id;
  const row = await prisma.billablesConnection.findUnique({ where: { organizationId } });
  if (row) {
    await new BillablesClient("").revoke({
      clientId: row.clientId,
      apiKey: decryptSecret(row.apiKeyCipher),
    });
    await prisma.$transaction(async (tx) => {
      const removed = await tx.billablesConnection.deleteMany({
        where: { organizationId, clientId: row.clientId },
      });
      if (removed.count)
        await tx.reimbursementSettings.updateMany({
          where: { entityId: organizationId, source: "billables" },
          data: { source: "in_house" },
        });
    });
  }
  res.json({ connected: false });
});
export default router;
