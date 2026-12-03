import { prisma, type Prisma } from "../../lib/prisma.js";
import type { SettlementAmounts, SettlementCaseRecord } from "./settlement.types.js";

const settlementInclude = {
  completedBy: {
    select: {
      id: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
  document: {
    select: {
      id: true,
      title: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
    },
  },
} as const;

/** Fail if the exit case is missing or not in this organization. */
export const assertExitCaseInOrg = async (organizationId: string, exitCaseId: string) => {
  const exitCase = await prisma.exitCase.findFirst({
    where: { id: exitCaseId, organizationId },
    select: { id: true, membershipId: true, status: true },
  });
  if (!exitCase) {
    throw new Error("Exit case not found.");
  }
  return exitCase;
};

// Serialize settlement writes with closing or returning the case to an earlier stage.
export const lockExitCaseStage = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  exitCaseId: string,
) => {
  const [exitCase] = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status FROM hrms_ce_exit_cases
    WHERE id = ${exitCaseId} AND organizationId = ${organizationId}
    FOR UPDATE
  `;
  return exitCase?.status;
};

export const getSettlementCase = async (
  organizationId: string,
  exitCaseId: string,
): Promise<SettlementCaseRecord | null> => {
  await assertExitCaseInOrg(organizationId, exitCaseId);
  const existing = await prisma.exitSettlementCase.findUnique({
    where: { exitCaseId },
    include: settlementInclude,
  });
  return existing as unknown as SettlementCaseRecord | null;
};

export const getOrInitSettlementCase = async (
  organizationId: string,
  exitCaseId: string,
): Promise<SettlementCaseRecord> => {
  await assertExitCaseInOrg(organizationId, exitCaseId);

  const existing = await prisma.exitSettlementCase.findUnique({
    where: { exitCaseId },
    include: settlementInclude,
  });

  if (existing) {
    return existing as unknown as SettlementCaseRecord;
  }

  const created = await prisma.exitSettlementCase.create({
    data: {
      exitCaseId,
      status: "open",
    },
    include: settlementInclude,
  });

  return created as unknown as SettlementCaseRecord;
};

export const updateSettlementCase = async (
  organizationId: string,
  exitCaseId: string,
  input: {
    status?: "open" | "completed";
    notes?: string;
    amounts?: SettlementAmounts;
    documentId?: string | null;
  },
  actorMembershipId: string | null,
): Promise<SettlementCaseRecord> => {
  return prisma.$transaction(async (tx) => {
    if ((await lockExitCaseStage(tx, organizationId, exitCaseId)) !== "settlement") {
      throw new Error("Settlement can only be edited while the case is in Settlement.");
    }
    const current = await tx.exitSettlementCase.upsert({
      where: { exitCaseId },
      create: { exitCaseId, status: "open" },
      update: {},
    });

    const nextStatus = input.status ?? current.status;
    const isCompleting = nextStatus === "completed";

    const updated = await tx.exitSettlementCase.update({
      where: { id: current.id },
      data: {
        status: nextStatus,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.amounts !== undefined ? { amountsJson: input.amounts } : {}),
        ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
        completedAt: isCompleting ? new Date() : null,
        completedByMembershipId: isCompleting ? actorMembershipId : null,
      },
      include: settlementInclude,
    });

    return updated as unknown as SettlementCaseRecord;
  });
};

export const checkSettlementGating = async (
  exitCaseId: string,
  db: Pick<Prisma.TransactionClient, "exitSettlementCase"> = prisma,
): Promise<{ canProceed: boolean; status: string }> => {
  const settlement = await db.exitSettlementCase.findUnique({
    where: { exitCaseId },
    select: { status: true },
  });

  if (!settlement || settlement.status !== "completed") {
    return { canProceed: false, status: settlement?.status ?? "not_started" };
  }

  return { canProceed: true, status: "completed" };
};
