import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, createEvent, findClaim, reindex } = vi.hoisted(() => ({
  findMany: vi.fn(),
  createEvent: vi.fn(),
  findClaim: vi.fn(),
  reindex: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    membership: { findMany },
    reimbursementClaim: { findUnique: findClaim },
    reimbursementClaimEvent: { create: createEvent },
  },
}));

vi.mock("../employees/request-index.js", () => ({
  reindexRequestSources: reindex,
}));

import { appendEvent, loadClaimActors } from "./reimbursement-claim-helpers.js";

beforeEach(() => {
  findMany.mockReset();
  createEvent.mockReset();
  findClaim.mockReset();
  reindex.mockReset();
});

describe("loadClaimActors", () => {
  it("stays inside the organization and skips people with no name", async () => {
    findMany.mockResolvedValue([
      {
        userId: "u1",
        user: { firstName: "Ada", lastName: "Lovelace" },
        designation: { name: "Finance lead" },
        department: { name: "Finance" },
      },
      {
        userId: "u2",
        user: { firstName: "", lastName: "" },
        designation: null,
        department: { name: "HR" },
      },
    ]);

    const actors = await loadClaimActors("org-1", ["u1", null, "u1", "u2"]);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", userId: { in: ["u1", "u2"] } },
      }),
    );
    expect(actors.get("u1")).toEqual({ name: "Ada Lovelace", role: "Finance lead" });
    expect(actors.has("u2")).toBe(false);
  });

  it("uses the department when there is no job title, and no role slug", async () => {
    findMany.mockResolvedValue([
      {
        userId: "u1",
        user: { firstName: "Grace", lastName: "Hopper" },
        designation: { name: "  " },
        department: { name: "Payroll" },
      },
    ]);

    const actors = await loadClaimActors("org-1", ["u1"]);
    expect(actors.get("u1")?.role).toBe("Payroll");
  });
});

describe("appendEvent", () => {
  it("creates event and reindexes claim inside the transaction", async () => {
    createEvent.mockResolvedValueOnce({ id: "evt-1" });
    findClaim.mockResolvedValueOnce({ entityId: "org-1" });

    const mockTx = {
      reimbursementClaimEvent: { create: createEvent },
      reimbursementClaim: { findUnique: findClaim },
    } as any;

    await appendEvent(mockTx, {
      claimId: "clm-123",
      actorUserId: "usr-1",
      action: "submit",
      fromStatus: "draft",
      toStatus: "submitted",
      amountClaimed: 500,
      comment: "Monthly travel",
    });

    expect(createEvent).toHaveBeenCalledWith({
      data: {
        claimId: "clm-123",
        actorUserId: "usr-1",
        action: "submit",
        fromStatus: "draft",
        toStatus: "submitted",
        amountClaimed: 500,
        amountApproved: null,
        comment: "Monthly travel",
      },
    });

    expect(findClaim).toHaveBeenCalledWith({
      where: { id: "clm-123" },
      select: { entityId: true },
    });

    expect(reindex).toHaveBeenCalledWith("org-1", "reimbursement", ["clm-123"], mockTx);
  });

  it("reindexes even when status does not change (e.g. receipt uploaded or edited)", async () => {
    createEvent.mockResolvedValueOnce({ id: "evt-2" });
    findClaim.mockResolvedValueOnce({ entityId: "org-1" });

    const mockTx = {
      reimbursementClaimEvent: { create: createEvent },
      reimbursementClaim: { findUnique: findClaim },
    } as any;

    await appendEvent(mockTx, {
      claimId: "clm-456",
      actorUserId: "usr-1",
      action: "receipt_upload",
      fromStatus: "draft",
      toStatus: "draft",
      comment: "receipt.pdf",
    });

    expect(reindex).toHaveBeenCalledWith("org-1", "reimbursement", ["clm-456"], mockTx);
  });
});
