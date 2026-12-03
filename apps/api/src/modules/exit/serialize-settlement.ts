import { readExitJson } from "./exit-json.js";
import type { SettlementAmounts, SettlementCaseRecord } from "./settlement.types.js";

const personName = (user: { firstName: string; lastName: string; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

const readSettlementAmounts = (value: unknown): SettlementAmounts | null => {
  const amounts = readExitJson(value);
  return amounts && typeof amounts === "object" && !Array.isArray(amounts)
    ? (amounts as SettlementAmounts)
    : null;
};

export const serializeSettlementCase = (settlement: SettlementCaseRecord) => ({
  id: settlement.id,
  exitCaseId: settlement.exitCaseId,
  status: settlement.status,
  notes: settlement.notes,
  amounts: readSettlementAmounts(settlement.amountsJson),
  completedAt: settlement.completedAt?.toISOString() ?? null,
  completedByMembershipId: settlement.completedByMembershipId,
  completedByName: settlement.completedBy?.user ? personName(settlement.completedBy.user) : null,
  documentId: settlement.documentId,
  document: settlement.document
    ? {
        id: settlement.document.id,
        title: settlement.document.title,
        fileName: settlement.document.fileName,
        fileSize: settlement.document.fileSize,
        mimeType: settlement.document.mimeType,
      }
    : null,
  createdAt: settlement.createdAt.toISOString(),
  updatedAt: settlement.updatedAt.toISOString(),
});
