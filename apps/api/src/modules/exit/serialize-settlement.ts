import type { SettlementCaseRecord } from "./settlement.types.js";

const personName = (user: { firstName: string; lastName: string; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

export const serializeSettlementCase = (settlement: SettlementCaseRecord) => ({
  id: settlement.id,
  exitCaseId: settlement.exitCaseId,
  status: settlement.status,
  notes: settlement.notes,
  amounts: settlement.amountsJson ?? null,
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
