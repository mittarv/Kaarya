import { prisma } from "../../lib/prisma.js";
import type { SettlementAmounts, SettlementCaseRecord } from "./settlement.types.js";

export const getOrInitSettlementCase = async (
  exitCaseId: string,
): Promise<SettlementCaseRecord> => {
  const existing = await prisma.exitSettlementCase.findUnique({
    where: { exitCaseId },
    include: {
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
    },
  });

  if (existing) {
    return existing as unknown as SettlementCaseRecord;
  }

  const created = await prisma.exitSettlementCase.create({
    data: {
      exitCaseId,
      status: "open",
    },
    include: {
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
    },
  });

  return created as unknown as SettlementCaseRecord;
};

export const updateSettlementCase = async (
  exitCaseId: string,
  input: {
    status?: "open" | "completed";
    notes?: string;
    amounts?: SettlementAmounts;
    documentId?: string | null;
  },
  actorMembershipId: string,
): Promise<SettlementCaseRecord> => {
  const current = await getOrInitSettlementCase(exitCaseId);

  const nextStatus = input.status ?? current.status;
  const isCompleting = nextStatus === "completed";

  const updated = await prisma.exitSettlementCase.update({
    where: { id: current.id },
    data: {
      status: nextStatus,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.amounts !== undefined ? { amountsJson: input.amounts } : {}),
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      completedAt: isCompleting ? new Date() : null,
      completedByMembershipId: isCompleting ? actorMembershipId : null,
    },
    include: {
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
    },
  });

  return updated as unknown as SettlementCaseRecord;
};

export const checkSettlementGating = async (
  exitCaseId: string,
): Promise<{ canProceed: boolean; status: string }> => {
  const settlement = await prisma.exitSettlementCase.findUnique({
    where: { exitCaseId },
    select: { status: true },
  });

  if (!settlement || settlement.status !== "completed") {
    return { canProceed: false, status: settlement?.status ?? "not_started" };
  }

  return { canProceed: true, status: "completed" };
};
