import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, db, deleteStagedFilesMock } = vi.hoisted(() => {
  const deleteStagedFilesMock = vi.fn();
  const tx = {
    taxDocument: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    taxDocumentRequest: {
      updateMany: vi.fn(),
    },
  };
  const db = {
    taxDocument: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    taxDocumentRequest: { findMany: vi.fn() },
    taxDocumentUploadBatch: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    taxDocumentUploadFile: {
      update: vi.fn(),
    },
    membership: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    $transaction: vi.fn((work: (client: typeof tx) => unknown) => work(tx)),
  };
  return { tx, db, deleteStagedFilesMock };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: db }));
vi.mock("./form16-upload.js", () => ({
  deleteStagedFiles: deleteStagedFilesMock,
}));

import {
  cancelForm16Batch,
  cancelStaleForm16Batches,
  confirmForm16Batch,
  deleteSafeStagedFiles,
  discardForm16Draft,
  listForm16Overview,
  publishForm16Drafts,
  withdrawForm16,
} from "./form16.service.js";

describe("deleteSafeStagedFiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not delete files that are referenced by existing tax documents", async () => {
    db.taxDocument.findMany.mockResolvedValueOnce([{ storageKey: "in-use-key" }]);

    await deleteSafeStagedFiles("org-1", ["in-use-key", "abandoned-key"]);

    expect(db.taxDocument.findMany).toHaveBeenCalledWith({
      where: { organizationId: "org-1", storageKey: { in: ["in-use-key", "abandoned-key"] } },
      select: { storageKey: true },
    });
    expect(deleteStagedFilesMock).toHaveBeenCalledWith("org-1", [{ storageKey: "abandoned-key" }]);
  });

  it("does nothing when list is empty", async () => {
    await deleteSafeStagedFiles("org-1", []);
    expect(db.taxDocument.findMany).not.toHaveBeenCalled();
    expect(deleteStagedFilesMock).not.toHaveBeenCalled();
  });
});

describe("listForm16Overview", () => {
  it("leaves offboarded employees out of the rows and the counts", async () => {
    const member = (id: string, employmentStatus: string) => ({
      id,
      employeeNumber: id,
      departmentId: null,
      joinedOn: new Date("2024-01-01T00:00:00Z"),
      lastWorkingDay: employmentStatus === "exited" ? new Date("2025-12-31T00:00:00Z") : null,
      employmentStatus,
      department: null,
      user: { firstName: id, lastName: "", email: `${id}@example.test` },
      profile: null,
    });
    db.membership.findMany.mockResolvedValueOnce([
      member("here", "active"),
      member("left", "exited"),
    ]);
    db.taxDocument.findMany.mockResolvedValueOnce([]);
    db.taxDocumentRequest.findMany.mockResolvedValueOnce([]);

    const overview = await listForm16Overview("org-1", "2025-26", {});

    expect(overview.rows.map((row) => row.membershipId)).toEqual(["here"]);
    expect(overview.summary.eligible).toBe(1);
    expect(overview.formerDrafts).toEqual([]);
  });

  it("keeps a draft publishable when the employee is offboarded after the upload", async () => {
    const draft = {
      id: "draft-1",
      organizationId: "org-1",
      membershipId: "m1",
      financialYear: "2025-26",
      documentType: "form16_combined",
      status: "draft",
      version: 1,
      createdAt: new Date("2026-06-01T00:00:00Z"),
    };
    const overviewFor = (employmentStatus: string, docs: object[]) => {
      db.membership.findMany.mockResolvedValueOnce([
        {
          id: "m1",
          employeeNumber: "E1",
          departmentId: null,
          joinedOn: new Date("2024-01-01T00:00:00Z"),
          lastWorkingDay: null,
          employmentStatus,
          department: null,
          user: { firstName: "Sample", lastName: "Person", email: "sample@example.test" },
          profile: null,
        },
      ]);
      db.taxDocument.findMany.mockResolvedValueOnce(docs);
      db.taxDocumentRequest.findMany.mockResolvedValueOnce([]);
      return listForm16Overview("org-1", "2025-26", {});
    };

    const uploaded = await overviewFor("active", [draft]);
    expect(uploaded.rows[0]?.parts.form16_combined.draft?.id).toBe("draft-1");
    expect(uploaded.formerDrafts).toEqual([]);

    const offboarded = await overviewFor("exited", [draft]);
    expect(offboarded.rows).toEqual([]);
    expect(offboarded.summary.uploaded).toBe(0);
    expect(offboarded.formerDrafts).toEqual([
      { membershipId: "m1", name: "Sample Person", employeeNumber: "E1", documentIds: ["draft-1"] },
    ]);

    tx.taxDocument.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce(null);
    tx.taxDocument.findUnique.mockResolvedValueOnce(null);
    tx.taxDocument.updateMany.mockResolvedValueOnce({ count: 1 });
    const result = await publishForm16Drafts(
      "org-1",
      offboarded.formerDrafts.flatMap((row) => row.documentIds),
      "user-1",
    );
    expect(result.published.map((row) => row.id)).toEqual(["draft-1"]);

    const published = await overviewFor("exited", [{ ...draft, status: "published" }]);
    expect(published.formerDrafts).toEqual([]);
  });
});

describe("publishForm16Drafts CAS checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates previous published doc and draft doc atomically", async () => {
    tx.taxDocument.findFirst.mockResolvedValueOnce({
      id: "draft-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      financialYear: "2025-26",
      documentType: "combined",
      status: "draft",
    });
    // no conflict
    tx.taxDocument.findFirst.mockResolvedValueOnce(null);
    // previous published exists
    tx.taxDocument.findUnique.mockResolvedValueOnce({
      id: "pub-1",
      membershipId: "mem-1",
      financialYear: "2025-26",
      documentType: "combined",
      status: "published",
    });
    tx.taxDocument.updateMany
      .mockResolvedValueOnce({ count: 1 }) // superseded previous
      .mockResolvedValueOnce({ count: 1 }); // published draft

    const res = await publishForm16Drafts("org-1", ["draft-1"], "user-1");
    expect(res.published).toHaveLength(1);
    expect(res.failed).toHaveLength(0);

    expect(tx.taxDocument.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: "pub-1", status: "published" },
        data: expect.objectContaining({ status: "superseded" }),
      }),
    );
    expect(tx.taxDocument.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { id: "draft-1", status: "draft" },
        data: expect.objectContaining({ status: "published" }),
      }),
    );
  });

  it("fails if draft row was concurrently changed", async () => {
    tx.taxDocument.findFirst.mockResolvedValueOnce({
      id: "draft-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      financialYear: "2025-26",
      documentType: "combined",
      status: "draft",
    });
    tx.taxDocument.findFirst.mockResolvedValueOnce(null);
    tx.taxDocument.findUnique.mockResolvedValueOnce(null);
    // Concurrently updated count = 0
    tx.taxDocument.updateMany.mockResolvedValueOnce({ count: 0 });

    const res = await publishForm16Drafts("org-1", ["draft-1"], "user-1");
    expect(res.published).toHaveLength(0);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].message).toContain("Only drafts can be published");
  });
});

describe("withdrawForm16 CAS check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates status with atomic CAS and rejects if not published", async () => {
    tx.taxDocument.findFirst.mockResolvedValueOnce({
      id: "pub-1",
      organizationId: "org-1",
      status: "published",
    });
    tx.taxDocument.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.taxDocument.findUnique.mockResolvedValueOnce({ id: "pub-1", status: "withdrawn" });

    const res = await withdrawForm16("org-1", "pub-1", "Wrong PAN", "user-1");
    expect(res.status).toBe("withdrawn");
    expect(tx.taxDocument.updateMany).toHaveBeenCalledWith({
      where: { id: "pub-1", organizationId: "org-1", status: "published" },
      data: expect.objectContaining({ status: "withdrawn", withdrawnReason: "Wrong PAN" }),
    });
  });

  it("rejects if row was already withdrawn or superseded concurrently", async () => {
    tx.taxDocument.findFirst.mockResolvedValueOnce({
      id: "pub-1",
      organizationId: "org-1",
      status: "published",
    });
    tx.taxDocument.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(withdrawForm16("org-1", "pub-1", "Wrong PAN", "user-1")).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe("discardForm16Draft CAS and safe delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes draft atomically and preserves storageKey if still referenced", async () => {
    db.taxDocument.findFirst.mockResolvedValueOnce({
      id: "draft-1",
      organizationId: "org-1",
      storageKey: "shared-key",
      status: "draft",
    });
    db.taxDocument.deleteMany.mockResolvedValueOnce({ count: 1 });
    // Still in use by another document
    db.taxDocument.findMany.mockResolvedValueOnce([{ storageKey: "shared-key" }]);

    const res = await discardForm16Draft("org-1", "draft-1");
    expect(res.id).toBe("draft-1");
    expect(db.taxDocument.deleteMany).toHaveBeenCalledWith({
      where: { id: "draft-1", organizationId: "org-1", status: { in: ["draft", "withdrawn"] } },
    });
    // deleteStagedFiles should NOT be called because it's still in use
    expect(deleteStagedFilesMock).not.toHaveBeenCalled();
  });

  it("deletes withdrawn document atomically and cleans up file when unreferenced", async () => {
    db.taxDocument.findFirst.mockResolvedValueOnce({
      id: "withdrawn-1",
      organizationId: "org-1",
      storageKey: "unique-key",
      status: "withdrawn",
    });
    db.taxDocument.deleteMany.mockResolvedValueOnce({ count: 1 });
    db.taxDocument.findMany.mockResolvedValueOnce([]);

    const res = await discardForm16Draft("org-1", "withdrawn-1");
    expect(res.id).toBe("withdrawn-1");
    expect(db.taxDocument.deleteMany).toHaveBeenCalledWith({
      where: { id: "withdrawn-1", organizationId: "org-1", status: { in: ["draft", "withdrawn"] } },
    });
    expect(deleteStagedFilesMock).toHaveBeenCalledWith("org-1", [{ storageKey: "unique-key" }]);
  });
});

describe("confirmForm16Batch and cancelForm16Batch atomic CAS", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("confirm claims status atomically and rejects closed batches", async () => {
    db.taxDocumentUploadBatch.findFirst.mockResolvedValueOnce({
      id: "b-1",
      organizationId: "org-1",
      status: "uploaded",
      files: [],
      documentType: "combined",
      financialYear: "2025-26",
    });
    // Atomic claim fails (e.g. another concurrent confirm won)
    db.taxDocumentUploadBatch.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      confirmForm16Batch({ organizationId: "org-1", batchId: "b-1", actorUserId: "u-1" }),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("already been saved or cancelled"),
    });
  });

  it("cancel claims status atomically and uses deleteSafeStagedFiles", async () => {
    db.taxDocumentUploadBatch.findFirst.mockResolvedValueOnce({
      id: "b-1",
      organizationId: "org-1",
      status: "uploaded",
      files: [{ storageKey: "k-1" }, { storageKey: "k-2" }],
    });
    db.taxDocumentUploadBatch.updateMany.mockResolvedValueOnce({ count: 1 });
    // k-1 is referenced by a taxDocument, k-2 is not
    db.taxDocument.findMany.mockResolvedValueOnce([{ storageKey: "k-1" }]);

    const res = await cancelForm16Batch("org-1", "b-1");
    expect(res.status).toBe("cancelled");
    expect(deleteStagedFilesMock).toHaveBeenCalledWith("org-1", [{ storageKey: "k-2" }]);
  });

  it("cancelStaleForm16Batches claims status atomically and deletes safely", async () => {
    db.taxDocumentUploadBatch.findMany.mockResolvedValueOnce([
      { id: "stale-1", files: [{ storageKey: "k-1" }] },
    ]);
    db.taxDocumentUploadBatch.updateMany.mockResolvedValueOnce({ count: 1 });
    db.taxDocument.findMany.mockResolvedValueOnce([]);

    await cancelStaleForm16Batches("org-1");

    expect(db.taxDocumentUploadBatch.updateMany).toHaveBeenCalledWith({
      where: { id: "stale-1", organizationId: "org-1", status: "uploaded" },
      data: { status: "cancelled" },
    });
    expect(deleteStagedFilesMock).toHaveBeenCalledWith("org-1", [{ storageKey: "k-1" }]);
  });
});
