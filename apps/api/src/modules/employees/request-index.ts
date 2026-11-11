import { logger } from "../../lib/logger.js";
import type { Prisma } from "../../lib/prisma.js";
import { prisma } from "../../lib/prisma.js";
import type { CollectRequestsFilter, UnifiedRequestItem } from "./employee-requests.service.js";

type SourceType = UnifiedRequestItem["sourceType"];

// Loaded on use: feature modules import this file, and the request service imports them.
const collectUnifiedRequests = async (filter: CollectRequestsFilter) =>
  (await import("./employee-requests.service.js")).collectUnifiedRequests(filter);

const toIndexRow = (organizationId: string, item: UnifiedRequestItem) => ({
  organizationId,
  sourceType: item.sourceType,
  sourceId: item.sourceId,
  reference: item.reference.slice(0, 64),
  membershipId: item.membershipId,
  category: item.category,
  requestTypeLabel: item.requestTypeLabel.slice(0, 128),
  commonStatus: item.commonStatus,
  nativeStatus: item.nativeStatus.slice(0, 64),
  assignedToMembershipId: item.assignedToMembershipId ?? null,
  submittedAt: new Date(item.submittedAt),
});

type Db = Prisma.TransactionClient;

const writeRows = async (db: Db, organizationId: string, items: UnifiedRequestItem[]) => {
  for (const item of items) {
    const row = toIndexRow(organizationId, item);
    await db.requestIndex.upsert({
      where: { sourceType_sourceId: { sourceType: row.sourceType, sourceId: row.sourceId } },
      create: row,
      update: {
        reference: row.reference,
        category: row.category,
        requestTypeLabel: row.requestTypeLabel,
        commonStatus: row.commonStatus,
        nativeStatus: row.nativeStatus,
        assignedToMembershipId: row.assignedToMembershipId,
      },
    });
  }
};

/**
 * Brings the request index in line with the current state of these records. Call it after
 * a status change has committed. Records that no longer exist are dropped from the index.
 * Never throws: the index must not break the feature that changed the record.
 */
export const reindexRequestSources = async (
  organizationId: string,
  sourceType: SourceType,
  sourceIds: Array<string | null | undefined>,
  /** Pass the open transaction to update the index inside it. */
  db: Db = prisma,
) => {
  const ids = [...new Set(sourceIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  try {
    const items = await collectUnifiedRequests({
      organizationId,
      sourceIds: { [sourceType]: ids },
      db,
    });
    await writeRows(db, organizationId, items);
    const present = new Set(items.map((item) => item.sourceId));
    const missing = ids.filter((id) => !present.has(id));
    if (missing.length > 0) {
      await db.requestIndex.deleteMany({
        where: { sourceType, sourceId: { in: missing } },
      });
    }
  } catch (error) {
    logger.warn({ err: error, sourceType, count: ids.length }, "Failed to update request index");
  }
};

export const reindexRequestSource = (
  organizationId: string,
  sourceType: SourceType,
  sourceId: string | null | undefined,
) => reindexRequestSources(organizationId, sourceType, [sourceId]);

type IndexTarget = { organizationId: string; ids: Array<unknown> };

/** Request services take one args object with organizationId and return the record. */
const recordTarget = (params: unknown[], result: unknown): IndexTarget => {
  const args = (params[0] ?? {}) as Record<string, unknown>;
  const record = (result ?? {}) as Record<string, unknown>;
  return {
    organizationId: String(args.organizationId ?? record.organizationId ?? ""),
    ids: [record.id, args.requestId, args.regularizationId],
  };
};

/**
 * Wraps a service write so the request index is refreshed once it has fully finished —
 * after its transaction committed and whichever branch returned.
 */
export const withRequestIndex =
  <P extends unknown[], R>(
    sourceType: SourceType,
    write: (...params: P) => Promise<R>,
    target: (params: P, result: R) => IndexTarget = recordTarget,
  ) =>
  async (...params: P): Promise<R> => {
    const result = await write(...params);
    const { organizationId, ids } = target(params, result);
    if (organizationId) {
      void reindexRequestSources(
        organizationId,
        sourceType,
        ids.filter((id): id is string => typeof id === "string"),
      );
    }
    return result;
  };

/** Fills the index for one organization; the release backfill covers the last 12 months. */
export const backfillRequestIndex = async (
  organizationId: string,
  since?: CollectRequestsFilter["since"],
) => {
  const items = await collectUnifiedRequests({ organizationId, since });
  await writeRows(prisma, organizationId, items);
  return items.length;
};
