import { describe, expect, it, vi } from "vitest";
import {
  consumeCompOffCredits,
  expireCompOffCredits,
  restoreCompOffCredits,
} from "./comp-off.service.js";
import { parseCompOffReject, parseCreateCompOffRequest } from "./comp-off.validation.js";
import { sumBalance } from "./leave.service.js";
import { compOffCreditState, serializeCompOffRequest } from "./serialize-comp-off.js";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const todayIso = () => new Date().toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

type Credit = {
  id: string;
  membershipId: string;
  leaveTypeId: string;
  amount: string;
  consumedAmount: string;
  status: "available" | "consumed" | "expired";
  expiresOn: Date | null;
  sourceWorkDate: Date;
};

const fakeDb = (credits: Credit[]) => {
  const usages: Array<{ compOffCreditId: string; leaveRequestId: string; amount: string }> = [];
  const ledger: Array<Record<string, unknown>> = [];
  const db = {
    compOffCredit: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        credits
          .filter((c) => c.status === where.status)
          .filter((c) =>
            where.expiresOn && typeof where.expiresOn === "object" && "lt" in where.expiresOn
              ? c.expiresOn !== null && c.expiresOn < (where.expiresOn as { lt: Date }).lt
              : true,
          )
          .toSorted((a, b) => (a.expiresOn?.getTime() ?? 0) - (b.expiresOn?.getTime() ?? 0)),
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Credit> }) => {
        const credit = credits.find((c) => c.id === where.id)!;
        Object.assign(credit, data);
        return credit;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: Partial<Credit>;
        }) => {
          const credit = credits.find((c) => c.id === where.id && c.status === where.status);
          if (!credit) return { count: 0 };
          Object.assign(credit, data);
          return { count: 1 };
        },
      ),
    },
    compOffUsage: {
      create: vi.fn(async ({ data }: { data: (typeof usages)[number] }) => {
        usages.push(data);
        return data;
      }),
      findMany: vi.fn(async ({ where }: { where: { leaveRequestId: string } }) =>
        usages
          .filter((u) => u.leaveRequestId === where.leaveRequestId)
          .map((u) => ({ ...u, credit: credits.find((c) => c.id === u.compOffCreditId)! })),
      ),
      deleteMany: vi.fn(async ({ where }: { where: { leaveRequestId: string } }) => {
        const before = usages.length;
        for (let i = usages.length - 1; i >= 0; i -= 1) {
          if (usages[i]!.leaveRequestId === where.leaveRequestId) usages.splice(i, 1);
        }
        return { count: before - usages.length };
      }),
    },
    leaveBalanceLedger: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        ledger.push(data);
        return data;
      }),
    },
  };
  return { db: db as never, usages, ledger };
};

const credit = (overrides: Partial<Credit>): Credit => ({
  id: "c1",
  membershipId: "m1",
  leaveTypeId: "t1",
  amount: "1.00",
  consumedAmount: "0.00",
  status: "available",
  expiresOn: day(shift(30)),
  sourceWorkDate: day(shift(-10)),
  ...overrides,
});

describe("consumeCompOffCredits", () => {
  it("spends the soonest-expiring credits first and records each usage", async () => {
    const credits = [
      credit({ id: "late", expiresOn: day(shift(60)) }),
      credit({ id: "soon", amount: "0.50", expiresOn: day(shift(5)) }),
    ];
    const { db, usages } = fakeDb(credits);
    await consumeCompOffCredits(db, {
      organizationId: "o1",
      membershipId: "m1",
      leaveTypeId: "t1",
      leaveRequestId: "lr1",
      dayCount: "1.00",
    });
    expect(usages).toEqual([
      expect.objectContaining({ compOffCreditId: "soon", amount: "0.50" }),
      expect.objectContaining({ compOffCreditId: "late", amount: "0.50" }),
    ]);
    expect(credits.find((c) => c.id === "soon")).toMatchObject({
      status: "consumed",
      consumedAmount: "0.50",
    });
    expect(credits.find((c) => c.id === "late")).toMatchObject({
      status: "available",
      consumedAmount: "0.50",
    });
  });

  it("does not fail when the balance came from a manual adjustment with no credit", async () => {
    const { db, usages } = fakeDb([]);
    await consumeCompOffCredits(db, {
      organizationId: "o1",
      membershipId: "m1",
      leaveTypeId: "t1",
      leaveRequestId: "lr1",
      dayCount: "2.00",
    });
    expect(usages).toEqual([]);
  });
});

describe("restoreCompOffCredits", () => {
  it("returns used days to a credit that is still valid", async () => {
    const credits = [credit({ status: "consumed", consumedAmount: "1.00" })];
    const { db, usages, ledger } = fakeDb(credits);
    usages.push({ compOffCreditId: "c1", leaveRequestId: "lr1", amount: "1.00" });
    await restoreCompOffCredits(db, { organizationId: "o1", leaveRequestId: "lr1" });
    expect(credits[0]).toMatchObject({ status: "available", consumedAmount: "0.00" });
    expect(usages).toEqual([]);
    expect(ledger).toEqual([]);
  });

  it("expires days returned to a credit that lapsed in the meantime", async () => {
    const credits = [
      credit({ status: "consumed", consumedAmount: "1.00", expiresOn: day(shift(-2)) }),
    ];
    const { db, usages, ledger } = fakeDb(credits);
    usages.push({ compOffCreditId: "c1", leaveRequestId: "lr1", amount: "1.00" });
    await restoreCompOffCredits(db, { organizationId: "o1", leaveRequestId: "lr1" });
    expect(credits[0]).toMatchObject({ status: "expired", consumedAmount: "0.00" });
    expect(ledger).toEqual([
      expect.objectContaining({
        amount: "-1.00",
        entryType: "comp_off",
        sourceType: "comp_off_expiry",
        sourceId: "c1:lr1",
      }),
    ]);
  });
});

describe("expireCompOffCredits", () => {
  it("expires lapsed credits once and reverses only the unused part", async () => {
    const credits = [
      credit({ id: "lapsed", consumedAmount: "0.50", expiresOn: day(shift(-1)) }),
      credit({ id: "valid", expiresOn: day(todayIso()) }),
    ];
    const { db, ledger } = fakeDb(credits);
    await expireCompOffCredits(db, { organizationId: "o1" });
    await expireCompOffCredits(db, { organizationId: "o1" });
    expect(credits.find((c) => c.id === "lapsed")?.status).toBe("expired");
    expect(credits.find((c) => c.id === "valid")?.status).toBe("available");
    expect(ledger).toEqual([
      expect.objectContaining({
        amount: "-0.50",
        sourceType: "comp_off_expiry",
        sourceId: "lapsed",
      }),
    ]);
  });
});

describe("sumBalance for comp-off leave types", () => {
  it("counts a credit earned last year in this year's balance", async () => {
    const rows = [
      {
        amount: "1.00",
        entryType: "comp_off",
        effectiveFrom: day("2026-12-20"),
        effectiveTo: day("2027-03-20"),
        createdAt: day("2026-12-21"),
      },
      {
        amount: "-1.00",
        entryType: "request_debit",
        effectiveFrom: day("2026-12-28"),
        effectiveTo: day("2026-12-28"),
        createdAt: day("2026-12-22"),
      },
    ];
    const db = (compOff: boolean) =>
      ({
        leaveBalanceLedger: { findMany: vi.fn().mockResolvedValue(rows) },
        leaveType: { findFirst: vi.fn().mockResolvedValue({ compOff }) },
      }) as never;
    // Spent in 2026, so nothing is left in 2027 for a comp-off type...
    expect(await sumBalance(db(true), "o1", "m1", "t1", 2027)).toBe("0.00");
    // ...whereas year-scoped types would count the credit again in 2027.
    expect(await sumBalance(db(false), "o1", "m1", "t1", 2027)).toBe("1.00");
  });
});

describe("compOffCreditState", () => {
  const today = "2026-10-08";
  const base = { id: "c1", amount: "1.00", consumedAmount: "0.00", status: "available" };

  it("reads active, used and expired", () => {
    expect(compOffCreditState({ ...base, expiresOn: day("2026-10-08") }, today)).toBe("active");
    expect(compOffCreditState({ ...base, expiresOn: day("2026-10-07") }, today)).toBe("expired");
    expect(
      compOffCreditState(
        { ...base, consumedAmount: "1.00", status: "consumed", expiresOn: day("2026-01-01") },
        today,
      ),
    ).toBe("used");
    expect(compOffCreditState(null, today)).toBeNull();
  });
});

describe("comp-off validation", () => {
  it("requires a date, a half or full day, and a reason", () => {
    expect(
      parseCreateCompOffRequest({ workDate: "2026-10-04", dayPortion: "half", reason: "Release" }),
    ).toEqual({
      ok: true,
      values: { workDate: "2026-10-04", dayPortion: "half", reason: "Release" },
    });
    expect(
      parseCreateCompOffRequest({ workDate: "2026-10-04", dayPortion: "quarter", reason: "x" }).ok,
    ).toBe(false);
    expect(
      parseCreateCompOffRequest({ workDate: "04/10/2026", dayPortion: "full", reason: "x" }).ok,
    ).toBe(false);
    expect(
      parseCreateCompOffRequest({ workDate: "2026-10-04", dayPortion: "full", reason: "  " }).ok,
    ).toBe(false);
  });

  it("requires a reason to reject", () => {
    expect(parseCompOffReject({}).ok).toBe(false);
    expect(parseCompOffReject({ decisionNote: "No attendance that day" })).toEqual({
      ok: true,
      values: { decisionNote: "No attendance that day" },
    });
  });
});

describe("comp-off proof serialization", () => {
  const base = {
    id: "req-1",
    membershipId: "m-1",
    leaveTypeId: "lt-1",
    workDate: day("2026-10-04"),
    dayPortion: "full",
    amount: "1",
    reason: "Release",
    status: "pending",
    reviewedAt: null,
    decisionNote: null,
    cancelledAt: null,
    createdAt: day("2026-10-05"),
  };

  it("exposes proof details but never the storage key", () => {
    const out = serializeCompOffRequest({
      ...base,
      proofStorageKey: "abc.pdf",
      proofFileName: "ticket.pdf",
      proofMimeType: "application/pdf",
      proofFileSize: 2048,
    });
    expect(out.proof).toEqual({
      fileName: "ticket.pdf",
      mimeType: "application/pdf",
      fileSize: 2048,
    });
    expect(JSON.stringify(out)).not.toContain("abc.pdf");
  });

  it("reports no proof when none was attached", () => {
    expect(serializeCompOffRequest(base).proof).toBeNull();
  });
});
