import { prisma } from "../../lib/prisma.js";
import { decryptSecret } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import { BillablesClient, BillablesHttpError } from "./billables-client.js";

const client = new BillablesClient("");
const active = new Set<string>();
const eligible = {
  OR: [
    { legacyEntityId: null },
    {
      organization: {
        status: "ACTIVE" as const,
        modules: { some: { moduleId: "reimbursements", enabled: true } },
      },
    },
  ],
};

export async function pollBillables(organizationId: string, drain = false) {
  const row = await prisma.billablesConnection.findFirst({
    where: { organizationId, ...eligible, nextPoll: { lte: new Date() } },
  });
  if (!row) return;
  const lease = new Date(Date.now() + 120_000);
  const owner = { organizationId, clientId: row.clientId };
  const acquired = await prisma.billablesConnection.updateMany({
    where: { ...owner, nextPoll: row.nextPoll },
    data: { nextPoll: lease },
  });
  if (!acquired.count) return;
  const locked = { ...owner, nextPoll: lease };
  try {
    const auth = { clientId: row.clientId, apiKey: decryptSecret(row.apiKeyCipher) };
    const connection = await client.verify(
      auth,
      row.partnerEntityId ?? organizationId,
      row.providerOrgId,
    );
    if (!row.legacyEntityId && connection.scope !== "organization") {
      throw new Error("Shared Billables connection requires organization scope.");
    }
    const page = await client.claims(auth, row.cursor, row.lastSync && !drain ? 20 : 0);
    if (
      BigInt(page.nextCursor) < BigInt(row.cursor) ||
      (page.hasMore && BigInt(page.nextCursor) === BigInt(row.cursor))
    )
      throw new Error("Invalid cursor");
    await prisma.$transaction(
      async (tx) => {
        const updated = await tx.billablesConnection.updateMany({
          where: { ...locked, cursor: row.cursor },
          data: {
            cursor: page.nextCursor,
            failures: 0,
            lastSync: new Date(),
            nextPoll: new Date(),
          },
        });
        if (!updated.count) return;
        for (const claim of page.changes) {
          const key = { organizationId, externalId: claim.id };
          if (claim.deleted) {
            await tx.billablesClaim.deleteMany({ where: key });
          } else {
            const data = {
              employeeEmail: claim.employeeEmail?.trim().toLowerCase() || null,
              expenseDate: claim.expenseDate,
              details: claim,
            };
            await tx.billablesClaim.upsert({
              where: { organizationId_externalId: key },
              create: { ...key, ...data },
              update: data,
            });
          }
        }
      },
      { timeout: 30000 },
    );
    return page.hasMore;
  } catch (error) {
    const delay = Math.max(
      error instanceof BillablesHttpError ? error.retryAfterMs : 0,
      Math.min(300000, 5000 * 2 ** Math.min(row.failures, 6)),
    );
    await prisma.billablesConnection.updateMany({
      where: locked,
      data: {
        failures: { increment: 1 },
        nextPoll: new Date(Date.now() + delay),
      },
    });
  }
}

export function startBillablesSync() {
  let stopped = false;
  const tick = async () => {
    const instance = await prisma.instance.findUnique({
      where: { singleton: 1 },
      select: { id: true },
    });
    const shared =
      instance &&
      (await prisma.billablesConnection.findUnique({
        where: { organizationId: instance.id },
        select: { organizationId: true },
      }));
    const rows = await prisma.billablesConnection.findMany({
      where: {
        ...(shared ? { organizationId: shared.organizationId } : eligible),
        nextPoll: { lte: new Date() },
      },
      select: { organizationId: true },
      orderBy: { nextPoll: "asc" },
      take: 32,
    });
    for (const { organizationId } of rows) {
      if (stopped || active.has(organizationId)) continue;
      active.add(organizationId);
      void (async () => {
        let more = await pollBillables(organizationId);
        while (!stopped && more) more = await pollBillables(organizationId, true);
      })()
        .catch(() => logger.warn({ organizationId }, "Billables sync unavailable"))
        .finally(() => active.delete(organizationId));
    }
  };
  const timer = setInterval(
    () => void tick().catch(() => logger.warn("Billables scheduler unavailable")),
    3000,
  );
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
