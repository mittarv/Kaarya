import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../lib/prisma.js";
import {
  billablesPayslipLabel,
  loadBillablesPayments,
  loadBillablesPayouts,
  readBillablesPayout,
} from "./billables-payroll.js";

const approved = {
  title: "Train ticket",
  description: null,
  amount: 1250,
  currency: "INR",
  status: "Approved for Payment",
  payoutStatus: null,
};

describe("Billables payroll eligibility", () => {
  it("queues only approved, unpaid, positive claims", () => {
    expect(readBillablesPayout(approved)).toEqual(approved);
    expect(readBillablesPayout({ ...approved, status: "Approved" })).toBeNull();
    expect(readBillablesPayout({ ...approved, status: "Rejected" })).toBeNull();
    expect(readBillablesPayout({ ...approved, payoutStatus: "Paid" })).toBeNull();
    expect(readBillablesPayout({ ...approved, amount: 0 })).toBeNull();
  });

  it("reuses a draft's payout and omits settled or ambiguously assigned claims", async () => {
    const syncedClaim = {
      externalId: "claim",
      employeeEmail: "employee@example.test",
      expenseDate: "2026-12-15",
      details: approved,
    };
    const findClaims = vi.fn().mockResolvedValue([syncedClaim]);
    const existing = {
      billablesPayoutKey: "provider:claim",
      id: "payout",
      entityId: "entity",
      membershipId: "member",
      status: "queued_for_payroll",
      payrollRecordId: "draft",
      category: { name: "Billables Reimbursement", taxable: true },
    };
    const findExisting = vi.fn().mockResolvedValue([existing]);
    const findOtherMembers = vi.fn().mockResolvedValue([]);
    const tx = {
      billablesConnection: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ organizationId: "connection", providerOrgId: "provider" }),
      },
      billablesClaim: { findMany: findClaims },
      reimbursementClaim: { findMany: findExisting },
      reimbursementCategory: {
        findUnique: vi.fn().mockResolvedValue({ name: "Billables Reimbursement", taxable: false }),
      },
      membership: { findMany: findOtherMembers },
    } as unknown as Prisma.TransactionClient;
    const load = () =>
      loadBillablesPayouts(
        tx,
        "entity",
        [{ id: "member", user: { email: " Employee@Example.test " } }],
        ["draft"],
        "2026-12-31",
      );
    expect((await load()).payouts).toMatchObject([
      { id: "payout", membershipId: "member", amountApproved: 1250 },
    ]);
    expect(findClaims).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "connection",
          employeeEmail: { in: ["employee@example.test"] },
          expenseDate: { lte: "2026-12-31" },
        }),
      }),
    );
    findExisting.mockResolvedValueOnce([{ ...existing, status: "paid" }]);
    expect((await load()).payouts).toEqual([]);
    findOtherMembers.mockResolvedValueOnce([{ user: { email: "employee@example.test" } }]);
    expect(await load()).toEqual({ payouts: [], ambiguousMemberIds: new Set(["member"]) });
    findExisting.mockResolvedValueOnce([{ ...existing, entityId: "other" }]);
    expect((await load()).payouts).toEqual([]);
    findExisting.mockResolvedValueOnce([]);
    expect((await load()).payouts).toMatchObject([{ category: { taxable: false } }]);
  });
});

describe("Billables payslip label", () => {
  it("shows the claim's title in brackets", () => {
    expect(billablesPayslipLabel(" Train ticket ")).toBe("Reimbursement (Train ticket)");
    expect(billablesPayslipLabel("  ")).toBe("Reimbursement");
  });

  it("shortens a title that would not fit the saved 160-character label", () => {
    const longest = "a".repeat(144);
    expect(billablesPayslipLabel(longest)).toBe(`Reimbursement (${longest})`);
    const label = billablesPayslipLabel("a".repeat(160));
    expect(label).toHaveLength(160);
    expect(label.endsWith("a…)")).toBe(true);
  });
});

it("reports what payroll paid this employee for a claim, in the payslip's currency", async () => {
  const findClaims = vi.fn().mockResolvedValue([
    { billablesPayoutKey: "provider:hotel", amountApproved: 1500, payrollRecordId: "p1" },
    { billablesPayoutKey: "provider:gone", amountApproved: 10, payrollRecordId: "deleted" },
  ]);
  const findPayslips = vi
    .fn()
    .mockResolvedValue([{ id: "p1", currency: "INR", run: { periodYear: 2026, periodMonth: 12 } }]);
  const db = {
    reimbursementClaim: { findMany: findClaims },
    payslip: { findMany: findPayslips },
  } as unknown as Prisma.TransactionClient;
  const paid = await loadBillablesPayments(db, "entity", "member", [
    "provider:hotel",
    "provider:gone",
  ]);
  expect([...paid]).toEqual([
    ["provider:hotel", { amount: 1500, currency: "INR", period: "December 2026" }],
  ]);
  expect(findClaims.mock.calls[0]![0].where).toMatchObject({
    entityId: "entity",
    membershipId: "member",
    status: "paid",
  });
  expect(findPayslips.mock.calls[0]![0].where).toMatchObject({
    entityId: "entity",
    membershipId: "member",
    status: "published",
  });
});
