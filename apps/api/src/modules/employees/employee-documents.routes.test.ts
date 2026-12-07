import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const mockEmployeeDocument = {
    id: "doc-1",
    organizationId: "org-1",
    membershipId: "mem-1",
    documentType: "other",
    title: "Existing Title",
    fileName: "doc.pdf",
    mimeType: "application/pdf",
    fileSize: 2048,
    storageKey: "storage-1.pdf",
    uploadedByUserId: "user-1",
    expiresOn: null as Date | null,
    verificationStatus: "unverified",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    uploadedBy: {
      id: "user-1",
      firstName: "Alice",
      lastName: "Smith",
      email: "alice@example.com",
    },
  };

  const mockPrisma = {
    membership: {
      findFirst: vi.fn().mockResolvedValue({
        id: "mem-1",
        userId: "u-1",
        departmentId: null,
        reportsToMembershipId: null,
      }),
      count: vi.fn().mockResolvedValue(1),
    },
    employeeDocument: {
      findFirst: vi.fn().mockResolvedValue({ ...mockEmployeeDocument }),
      delete: vi.fn().mockResolvedValue({ ...mockEmployeeDocument }),
      update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...mockEmployeeDocument,
          ...data,
        }),
      ),
    },
    employeeIdentityDocument: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    auditLog: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 1n }),
    },
    organization: {
      findUnique: vi.fn().mockResolvedValue({ name: "Acme Corp" }),
    },
  };

  const mockDeleteBlobObject = vi.fn().mockResolvedValue(undefined);
  const mockReplaceFile = vi.fn().mockImplementation((input: { verificationStatus?: string }) =>
    Promise.resolve({
      ...mockEmployeeDocument,
      verificationStatus: input.verificationStatus ?? "pending",
    }),
  );

  return { mockDeleteBlobObject, mockEmployeeDocument, mockPrisma, mockReplaceFile };
});

const { mockDeleteBlobObject, mockEmployeeDocument, mockPrisma, mockReplaceFile } = mocks;

vi.mock("../../lib/prisma.js", () => ({
  prisma: mocks.mockPrisma,
  Prisma: {},
}));

vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: () => ({
    deleteObject: mocks.mockDeleteBlobObject,
  }),
}));

vi.mock("../../lib/employee-documents.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/employee-documents.js")>();
  return {
    ...actual,
    replaceEmployeeDocumentFile: mocks.mockReplaceFile,
  };
});

vi.mock("../notifications/in-app.js", () => ({
  notifyOrgAdmins: vi.fn().mockResolvedValue(undefined),
  notifyUser: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../lib/employee-access.js", () => ({
  ensureMemberAccessible: vi.fn().mockResolvedValue(true),
}));

import { writeAuditLog } from "../../lib/audit.js";
import { notifyUser } from "../notifications/in-app.js";
import documentRouter from "./employee-documents.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const patchHandler = (() => {
  const layer = (documentRouter.stack as Layer[]).find(
    (row) => row.route?.path === "/:documentId" && row.route.methods.patch,
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
})();

const callPatch = async (
  body: Record<string, unknown>,
  currentDoc = mockEmployeeDocument,
  permissions = ["people.edit"],
) => {
  mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({ ...currentDoc });
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  await patchHandler(
    {
      body,
      params: { userId: "u-1", documentId: "doc-1" },
      organizationId: "org-1",
      permissions,
      user: { id: "user-1", firstName: "Alice", lastName: "Smith" },
    } as never,
    res as never,
  );
  return res;
};

describe("PATCH /:documentId validation", () => {
  it("rejects titles under 2 characters with 400", async () => {
    const res = await callPatch({ title: "a" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Document name must be at least 2 characters.",
    });
  });

  it("rejects empty titles with 400", async () => {
    const res = await callPatch({ title: "   " });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Document name must be at least 2 characters.",
    });
  });

  it("rejects unallowlisted document types with 400", async () => {
    const res = await callPatch({ documentType: "unsupported_type" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Select a valid document type.",
    });
  });

  it("rejects malformed expiry dates with 400", async () => {
    const res = await callPatch({ expiresOn: "invalid-date" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Enter a valid expiry date.",
    });
  });

  it("rejects missing expiry when changing to an expiry-requiring document type", async () => {
    const res = await callPatch(
      { documentType: "id_proof" },
      { ...mockEmployeeDocument, expiresOn: null },
    );
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Expiry date is required for this document type.",
    });
  });

  it("rejects clearing expiry when document type requires expiry", async () => {
    const res = await callPatch(
      { expiresOn: null },
      { ...mockEmployeeDocument, documentType: "id_proof", expiresOn: new Date("2028-01-01") },
    );
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Expiry date is required for this document type.",
    });
  });

  it("accepts valid title and valid expiry for expiry-requiring document type", async () => {
    const res = await callPatch({
      title: "Passport",
      documentType: "id_proof",
      expiresOn: "2029-05-15",
    });
    expect(res.statusCode).toBe(200);
    expect(
      (res.body as { success: boolean; data: { title: string; expiresOn: string } }).data.title,
    ).toBe("Passport");
  });

  it("rejects metadata edit with 403 when user is not admin and didn't upload the document", async () => {
    const res = await callPatch(
      { title: "Renamed Letter" },
      { ...mockEmployeeDocument, uploadedByUserId: "other-user" },
      [],
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      message: "You can only edit documents you uploaded.",
    });
  });

  it("resets verification status to pending when employee updates a verified document", async () => {
    mockPrisma.employeeDocument.update.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      uploadedByUserId: "user-1",
      verificationStatus: "pending",
      title: "Updated Passport",
    });
    const res = await callPatch(
      { title: "Updated Passport" },
      { ...mockEmployeeDocument, uploadedByUserId: "user-1", verificationStatus: "verified" },
      [],
    );
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.employeeDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verificationStatus: "pending" }),
      }),
    );
  });
  it("resets verification status to pending and clears rejection reason when employee updates a rejected document", async () => {
    mockPrisma.employeeDocument.update.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      uploadedByUserId: "user-1",
      verificationStatus: "pending",
      rejectionReason: null,
      title: "Fixed Passport",
    });
    const res = await callPatch(
      { title: "Fixed Passport" },
      {
        ...mockEmployeeDocument,
        uploadedByUserId: "user-1",
        verificationStatus: "rejected",
        rejectionReason: "Blurry image",
      },
      [],
    );
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.employeeDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          verificationStatus: "pending",
          rejectionReason: null,
        }),
      }),
    );
  });

  it("resets verification status to pending when admin updates their own verified document", async () => {
    mockPrisma.membership.findFirst.mockResolvedValueOnce({
      id: "mem-1",
      userId: "user-1",
      departmentId: null,
      reportsToMembershipId: null,
    });
    mockPrisma.employeeDocument.update.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      uploadedByUserId: "user-1",
      verificationStatus: "pending",
      title: "Admin Own Doc",
    });
    const res = await callPatch(
      { title: "Admin Own Doc" },
      { ...mockEmployeeDocument, uploadedByUserId: "user-1", verificationStatus: "verified" },
      ["people.edit"],
    );
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.employeeDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verificationStatus: "pending" }),
      }),
    );
  });
});

describe("POST /:documentId/replace", () => {
  const replaceHandler = (() => {
    const layer = (documentRouter.stack as Layer[]).find(
      (row) => row.route?.path === "/:documentId/replace" && row.route.methods.post,
    );
    const stack = layer?.route?.stack ?? [];
    return stack[stack.length - 1]!.handle;
  })();

  const callReplace = async (
    upload: Record<string, unknown> | undefined,
    currentDoc = mockEmployeeDocument,
    permissions = ["people.edit"],
    membershipUserId = "u-1",
  ) => {
    mockPrisma.membership.findFirst.mockResolvedValueOnce({
      id: "mem-1",
      userId: membershipUserId,
      departmentId: null,
      reportsToMembershipId: null,
    });
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({ ...currentDoc });
    const res = {
      statusCode: 200,
      body: null as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
    await replaceHandler(
      {
        documentUpload: upload,
        params: { userId: "u-1", documentId: "doc-1" },
        organizationId: "org-1",
        permissions,
        user: { id: "user-1", firstName: "Alice", lastName: "Smith" },
      } as never,
      res as never,
    );
    return res;
  };

  it("returns 400 when no document upload is attached", async () => {
    const res = await callReplace(undefined);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Choose a document file.",
    });
  });

  it("returns 400 when expiry is required and missing on replace", async () => {
    const res = await callReplace({
      documentType: "id_proof",
      title: "New ID",
      fileName: "id.pdf",
      mime: "application/pdf",
      buffer: Buffer.from("test-content"),
      expiresOn: "",
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Expiry date is required for this document type.",
    });
  });

  it("returns 403 when non-admin replaces a document uploaded by someone else", async () => {
    const res = await callReplace(
      {
        documentType: "other",
        title: "Replace Doc",
        fileName: "doc.pdf",
        mime: "application/pdf",
        buffer: Buffer.from("test-content"),
      },
      { ...mockEmployeeDocument, uploadedByUserId: "other-user" },
      [],
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      message: "You can only edit documents you uploaded.",
    });
  });

  it("sets verification status to pending when admin replaces their own verified document", async () => {
    const res = await callReplace(
      {
        documentType: "other",
        title: "Replace Own Doc",
        fileName: "doc.pdf",
        mime: "application/pdf",
        buffer: Buffer.from("test-content"),
      },
      { ...mockEmployeeDocument, uploadedByUserId: "user-1", verificationStatus: "verified" },
      ["people.edit"],
      "user-1",
    );
    expect(res.statusCode).toBe(200);
    expect(mockReplaceFile).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationStatus: "pending",
      }),
    );
  });
});

describe("POST /:documentId/decision", () => {
  const decisionHandler = (() => {
    const layer = (documentRouter.stack as Layer[]).find(
      (row) => row.route?.path === "/:documentId/decision" && row.route.methods.post,
    );
    const stack = layer?.route?.stack ?? [];
    return stack[stack.length - 1]!.handle;
  })();

  const callDecision = async (reqOverrides: Record<string, unknown> = {}) => {
    const res = {
      statusCode: 200,
      body: null as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
    await decisionHandler(
      {
        params: { documentId: "doc-1" },
        organizationId: "org-1",
        membershipId: "mem-1",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["documents.verify"],
        user: { id: "u-1", firstName: "Admin", lastName: "One", isPlatformSuperadmin: false },
        body: { decision: "approved" },
        ...reqOverrides,
      } as never,
      res as never,
    );
    return res;
  };

  it("allows sole Entity Admin to approve or reject their own pending document", async () => {
    mockPrisma.membership.count.mockResolvedValueOnce(1);
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      verificationStatus: "pending",
    });

    const res = await callDecision({ body: { decision: "approved" } });
    expect(res.statusCode).toBe(200);
  });

  it("blocks Entity Admin from approving or rejecting their own document when 2+ active admins exist", async () => {
    mockPrisma.membership.count.mockResolvedValueOnce(2);

    const res = await callDecision({ body: { decision: "rejected", reason: "No" } });
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      message: "You cannot approve or reject your own document.",
    });
  });

  it("allows eligible Platform SuperAdmin to verify another user's document", async () => {
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      verificationStatus: "pending",
    });

    const res = await callDecision({
      membershipId: "mem-sa",
      platformEntityAccessActive: true,
      user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
    });
    expect(res.statusCode).toBe(200);
  });

  it("removes a brand-new rejected pending document completely so it reverts to initial state", async () => {
    mockDeleteBlobObject.mockClear();
    mockPrisma.employeeDocument.delete.mockClear();
    mockPrisma.auditLog.findFirst.mockResolvedValueOnce(null);
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      documentType: "bank_statutory",
      title: "PAN",
      storageKey: "new-pan.png",
      verificationStatus: "pending",
    });

    const res = await callDecision({
      membershipId: "mem-sa",
      platformEntityAccessActive: true,
      user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
      body: { decision: "rejected", reason: "Wrong PAN" },
    });
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.employeeDocument.delete).toHaveBeenCalledWith({
      where: { id: mockEmployeeDocument.id },
    });
    expect(mockDeleteBlobObject).toHaveBeenCalledWith(expect.stringContaining("new-pan.png"));
  });

  it("restores prior committed file when rejecting a replacement upload", async () => {
    mockDeleteBlobObject.mockClear();
    mockPrisma.employeeDocument.update.mockClear();
    mockPrisma.auditLog.findFirst.mockResolvedValueOnce({
      resourceType: "employee_document_backup",
      previousValues: {
        title: "PAN",
        documentType: "bank_statutory",
        fileName: "verified-pan.pdf",
        mimeType: "application/pdf",
        fileSize: 4096,
        storageKey: "verified-pan.pdf",
        uploadedByUserId: "u-1",
        expiresOn: null,
        verificationStatus: "verified",
      },
    });
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      documentType: "bank_statutory",
      title: "PAN",
      fileName: "bad-pan.png",
      storageKey: "bad-pan.png",
      verificationStatus: "pending",
    });

    const res = await callDecision({
      membershipId: "mem-sa",
      platformEntityAccessActive: true,
      user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
      body: { decision: "rejected", reason: "Blurry" },
    });
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.employeeDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fileName: "verified-pan.pdf",
          storageKey: "verified-pan.pdf",
          verificationStatus: "verified",
          rejectionReason: null,
        }),
      }),
    );
    expect(mockDeleteBlobObject).toHaveBeenCalledWith(expect.stringContaining("bad-pan.png"));
  });

  it.each(["approved", "rejected"] as const)(
    "rejects direct %s decision on a withdrawn document",
    async (decision) => {
      mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
        ...mockEmployeeDocument,
        verificationStatus: "withdrawn",
      });

      const res = await callDecision({
        membershipId: "mem-admin",
        user: { id: "u-admin", firstName: "Admin", lastName: "User" },
        body: { decision, reason: decision === "rejected" ? "Reason" : undefined },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Only pending documents can be reviewed.",
      });
    },
  );

  it("does not write rejection audit, decision notice, or notification if document revert/delete fails", async () => {
    vi.mocked(writeAuditLog).mockClear();
    vi.mocked(notifyUser).mockClear();
    mockPrisma.auditLog.create.mockClear();
    mockPrisma.auditLog.findFirst.mockResolvedValueOnce(null);
    mockPrisma.employeeDocument.findFirst.mockResolvedValueOnce({
      ...mockEmployeeDocument,
      documentType: "bank_statutory",
      title: "PAN",
      storageKey: "new-pan.png",
      verificationStatus: "pending",
    });
    mockPrisma.employeeDocument.delete.mockRejectedValueOnce(new Error("DB delete failed"));

    await expect(
      callDecision({
        membershipId: "mem-sa",
        platformEntityAccessActive: true,
        user: { id: "u-sa", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
        body: { decision: "rejected", reason: "Wrong PAN" },
      }),
    ).rejects.toThrow("DB delete failed");

    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    expect(notifyUser).not.toHaveBeenCalled();
  });
});
