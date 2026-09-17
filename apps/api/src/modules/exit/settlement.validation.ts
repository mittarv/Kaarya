import type { SettlementAmounts } from "./settlement.types.js";

export type UpdateSettlementParsed = {
  ok: true;
  data: {
    status?: "open" | "completed";
    notes?: string;
    amounts?: SettlementAmounts;
    documentId?: string | null;
  };
};

export type UpdateSettlementError = {
  ok: false;
  message: string;
};

export const parseUpdateSettlement = (
  raw: unknown,
): UpdateSettlementParsed | UpdateSettlementError => {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  let status: "open" | "completed" | undefined = undefined;
  if (payload.status !== undefined && payload.status !== null) {
    const s = String(payload.status).trim().toLowerCase();
    if (s !== "open" && s !== "completed") {
      return { ok: false, message: "Status must be 'open' or 'completed'." };
    }
    status = s;
  }

  const notes = typeof payload.notes === "string" ? payload.notes.trim() : undefined;

  let amounts: SettlementAmounts | undefined = undefined;
  if (payload.amounts !== undefined && payload.amounts !== null) {
    if (typeof payload.amounts !== "object" || Array.isArray(payload.amounts)) {
      return { ok: false, message: "Amounts must be an object." };
    }
    const amt = payload.amounts as Record<string, unknown>;
    const num = (v: unknown) =>
      v !== undefined && v !== null && !isNaN(Number(v)) ? Number(v) : undefined;

    amounts = {
      severance: num(amt.severance),
      gratuity: num(amt.gratuity),
      pendingSalary: num(amt.pendingSalary),
      leaveEncashment: num(amt.leaveEncashment),
      deductions: num(amt.deductions),
      netPayable: num(amt.netPayable),
      currency: typeof amt.currency === "string" ? amt.currency.trim() : "INR",
    };
  }

  const documentId =
    typeof payload.documentId === "string" && payload.documentId.trim()
      ? payload.documentId.trim()
      : payload.documentId === null
        ? null
        : undefined;

  return {
    ok: true,
    data: {
      status,
      notes,
      amounts,
      documentId,
    },
  };
};
