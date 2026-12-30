import { Readable, Writable } from "node:stream";
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const mockMembership = {
    id: "mem-1",
    userId: "user-1",
    departmentId: null,
    reportsToMembershipId: null,
  };

  const mockIdentityRow = {
    id: "ident-1",
    organizationId: "org-1",
    membershipId: "mem-1",
    documentType: "aadhaar",
    documentNumber: "123456789012",
    issuingCountry: "IN",
    expiresOn: null as Date | null,
    verificationStatus: "pending",
    documentId: "doc-1",
    createdAt: new Date("2026-12-01T08:52:09.528Z"),
    updatedAt: new Date("2026-12-01T08:52:09.528Z"),
    document: {
      id: "doc-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      documentType: "identity_document",
      title: "Aadhaar",
      fileName: "aadhaar.png",
      mimeType: "image/png",
      fileSize: 4096,
      storageKey: "aadhaar.png",
      uploadedByUserId: "user-1",
      expiresOn: null as Date | null,
      verificationStatus: "pending",
      rejectionReason: null,
      createdAt: new Date("2026-12-01T08:52:08.969Z"),
      updatedAt: new Date("2026-12-01T08:52:08.969Z"),
      uploadedBy: {
        id: "user-1",
        firstName: "Pavan",
        lastName: "Daravath",
        email: "pavan@example.com",
      },
    },
  };

  const mockSaveDocument = vi.fn().mockResolvedValue(mockIdentityRow.document);
  const mockReadDocumentFile = vi.fn(async () => ({
    stream: Readable.from([Buffer.from("png-bytes")]),
    size: 9,
  }));
  const mockDeleteDocumentFile = vi.fn().mockResolvedValue(undefined);

  const mockPrisma = {
    membership: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(mockMembership),
      count: vi.fn().mockResolvedValue(1),
      findUnique: vi.fn().mockResolvedValue({
        ...mockMembership,
        roleSlug: "member",
        user: { phone: null },
        profile: null,
      }),
      update: vi.fn().mockResolvedValue(mockMembership),
    },
    employeeIdentityDocument: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(mockIdentityRow),
    },
    employeeProfile: {
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      upsert: vi.fn().mockResolvedValue({}),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ phone: "+91 9000000000" }),
    },
    employeeDocument: {
      delete: vi.fn().mockResolvedValue(mockIdentityRow.document),
    },
  };

  (mockPrisma.membership as Record<string, unknown>).findUnique = vi
    .fn()
    .mockResolvedValue({ id: "mem-1", userId: "user-1", roleSlug: "employee" });
  (mockPrisma.membership as Record<string, unknown>).update = vi.fn().mockResolvedValue({});

  return {
    mockDeleteDocumentFile,
    mockIdentityRow,
    mockMembership,
    mockPrisma,
    mockReadDocumentFile,
    mockSaveDocument,
  };
});

vi.mock("../../lib/prisma.js", () => ({
  prisma: mocks.mockPrisma,
  Prisma: {},
}));

vi.mock("../../lib/employee-documents.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/employee-documents.js")>();
  return {
    ...actual,
    saveEmployeeDocument: mocks.mockSaveDocument,
    openEmployeeDocumentFile: mocks.mockReadDocumentFile,
    deleteEmployeeDocumentFile: mocks.mockDeleteDocumentFile,
  };
});

vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Pavan Daravath",
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./request-index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./request-index.js")>();
  return {
    ...actual,
    reindexRequestSource: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../../lib/employee-access.js", () => ({
  ensureMemberAccessible: vi.fn().mockResolvedValue({ viewer: {}, scope: "organization" }),
}));

import { writeAuditLog } from "../../lib/audit.js";
import { badRequest } from "../../lib/errors.js";
import identityDocumentsRouter from "./identity-documents.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const findRouteHandler = (method: "get" | "post", path = "/") => {
  const layer = (identityDocumentsRouter.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const getHandler = findRouteHandler("get");
const postHandler = findRouteHandler("post");
const downloadHandler = findRouteHandler("get", "/:identityId/download");

const callGet = async (overrides: Record<string, unknown> = {}) => {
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
  await getHandler(
    {
      params: {},
      organizationId: "org-1",
      membershipId: "mem-1",
      permissions: ["profile.edit"],
      user: { id: "user-1", firstName: "Pavan", lastName: "Daravath" },
      ...overrides,
    } as never,
    res as never,
  );
  return res;
};

describe("GET /identity-documents", () => {
  beforeEach(() => {
    mocks.mockPrisma.membership.findFirst.mockReset().mockResolvedValue(mocks.mockMembership);
    mocks.mockPrisma.employeeIdentityDocument.findMany.mockReset().mockResolvedValue([]);
  });

  it("returns 200 with an empty array for /me/profile/identity-documents when no rows exist", async () => {
    const res = await callGet();
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, data: [] });
    expect(mocks.mockPrisma.employeeIdentityDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          verificationStatus: { not: "rejected" },
        }),
      }),
    );
  });

  it("returns full document numbers for the profile owner", async () => {
    mocks.mockPrisma.employeeIdentityDocument.findMany.mockResolvedValueOnce([
      mocks.mockIdentityRow,
    ]);
    const res = await callGet();
    expect(res.statusCode).toBe(200);
    const payload = res.body as {
      success: boolean;
      data: Array<{ documentNumber: string | null; file: { fileName: string } | null }>;
    };
    expect(payload.success).toBe(true);
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0]?.documentNumber).toBe("123456789012");
    expect(payload.data[0]?.file?.fileName).toBe("aadhaar.png");
  });

  it("masks document numbers when a viewer without people.edit views another employee", async () => {
    mocks.mockPrisma.employeeIdentityDocument.findMany.mockResolvedValueOnce([
      mocks.mockIdentityRow,
    ]);
    const res = await callGet({
      params: { userId: "user-1" },
      permissions: ["people.read"],
      user: { id: "viewer-2", firstName: "Viewer", lastName: "Two" },
    });
    expect(res.statusCode).toBe(200);
    const payload = res.body as {
      data: Array<{ documentNumber: string | null }>;
    };
    expect(payload.data[0]?.documentNumber).toBe("********9012");
  });

  it("returns 403 when self profile has no membershipId", async () => {
    const res = await callGet({ membershipId: undefined });
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      message: "Employee profile not found.",
    });
  });
});

describe("POST /identity-documents error classification", () => {
  beforeEach(() => {
    mocks.mockPrisma.membership.findFirst.mockReset().mockResolvedValue(mocks.mockMembership);
    mocks.mockPrisma.employeeIdentityDocument.create
      .mockReset()
      .mockResolvedValue(mocks.mockIdentityRow);
    mocks.mockPrisma.employeeDocument.delete
      .mockReset()
      .mockResolvedValue(mocks.mockIdentityRow.document);
    mocks.mockSaveDocument.mockReset().mockResolvedValue(mocks.mockIdentityRow.document);
    mocks.mockDeleteDocumentFile.mockReset().mockResolvedValue(undefined);
  });

  const callPost = async (
    uploadOverrides: Record<string, unknown> = {},
    reqOverrides: Record<string, unknown> = {},
  ) => {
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
    await postHandler(
      {
        params: {},
        organizationId: "org-1",
        membershipId: "mem-1",
        permissions: ["profile.edit"],
        user: { id: "user-1", firstName: "Pavan", lastName: "Daravath" },
        ...reqOverrides,
        documentUpload: {
          identityDocumentType: "aadhaar",
          otherDocumentType: "",
          documentType: "aadhaar",
          documentNumber: "123456789012",
          issuingCountry: "IN",
          expiresOn: "",
          fileName: "aadhaar.png",
          mime: "image/png",
          buffer: Buffer.alloc(2048),
          ...uploadOverrides,
        },
      } as never,
      res as never,
    );
    return res;
  };

  it("returns 400 for domain validation HttpError without leaking server internals", async () => {
    mocks.mockSaveDocument.mockRejectedValueOnce(
      badRequest("Document must be a PDF, DOCX, JPG, or PNG."),
    );
    const res = await callPost();
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: "Document must be a PDF, DOCX, JPG, or PNG.",
    });
  });

  it("rolls back the uploaded document and rethrows Prisma errors instead of returning 400", async () => {
    mocks.mockPrisma.employeeIdentityDocument.create.mockRejectedValueOnce(
      new Error("The table `hrms_ce_employee_identity_documents` does not exist"),
    );
    await expect(callPost()).rejects.toThrow("hrms_ce_employee_identity_documents");
    expect(mocks.mockDeleteDocumentFile).toHaveBeenCalledTimes(1);
    expect(mocks.mockPrisma.employeeDocument.delete).toHaveBeenCalledWith({
      where: { id: mocks.mockIdentityRow.document.id },
    });
  });

  it("allows empty documentNumber and optional custom document name when type is other", async () => {
    mocks.mockPrisma.employeeIdentityDocument.create.mockResolvedValueOnce({
      ...mocks.mockIdentityRow,
      documentType: "other",
      documentNumber: null,
    } as never);

    const blankOtherRes = await callPost({
      identityDocumentType: "other",
      documentType: "other",
      otherDocumentType: " ",
      documentNumber: "",
    });
    expect(blankOtherRes.statusCode).toBe(201);
    const blankArgs = mocks.mockPrisma.employeeIdentityDocument.create.mock.calls.at(-1)?.[0] as {
      data: { documentType: string; documentNumber: string | null };
    };
    expect(blankArgs.data).toMatchObject({
      documentType: "other",
      documentNumber: null,
    });

    mocks.mockPrisma.employeeIdentityDocument.create.mockResolvedValueOnce({
      ...mocks.mockIdentityRow,
      documentType: "OCI Card",
      documentNumber: null,
    } as never);

    const okRes = await callPost({
      identityDocumentType: "other",
      documentType: "other",
      otherDocumentType: "OCI Card",
      documentNumber: "",
    });
    expect(okRes.statusCode).toBe(201);
    const createdArgs = mocks.mockPrisma.employeeIdentityDocument.create.mock.calls.at(-1)?.[0] as {
      data: {
        documentType: string;
        documentNumber: string | null;
      };
    };
    expect(createdArgs.data).toMatchObject({
      documentType: "OCI Card",
      documentNumber: null,
    });
  });

  it("auto-verifies identity document for eligible Platform SuperAdmin self-upload", async () => {
    mocks.mockSaveDocument.mockClear();
    mocks.mockPrisma.employeeIdentityDocument.create.mockClear();
    const res = await (async () => {
      const r = {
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
      await postHandler(
        {
          params: {},
          organizationId: "org-1",
          membershipId: "mem-1",
          permissions: ["profile.edit"],
          platformEntityAccessActive: true,
          user: {
            id: "user-1",
            firstName: "SA",
            lastName: "User",
            isPlatformSuperadmin: true,
          },
          documentUpload: {
            identityDocumentType: "aadhaar",
            documentType: "aadhaar",
            otherDocumentType: "",
            documentNumber: "123456789012",
            issuingCountry: "IN",
            expiresOn: "",
            fileName: "aadhaar.png",
            mime: "image/png",
            buffer: Buffer.alloc(2048),
          },
        } as never,
        r as never,
      );
      return r;
    })();

    expect(res.statusCode).toBe(201);
    expect(mocks.mockSaveDocument).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: "verified" }),
    );
    expect(mocks.mockPrisma.employeeIdentityDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verificationStatus: "verified" }),
      }),
    );
  });

  it("keeps verificationStatus pending for ineligible Platform SuperAdmin without Owner/uam gate", async () => {
    mocks.mockSaveDocument.mockClear();
    const r = {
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
    await postHandler(
      {
        params: {},
        organizationId: "org-1",
        membershipId: "mem-1",
        permissions: ["profile.edit"],
        platformEntityAccessActive: false,
        user: {
          id: "user-1",
          firstName: "SA",
          lastName: "User",
          isPlatformSuperadmin: true,
        },
        documentUpload: {
          identityDocumentType: "aadhaar",
          documentType: "aadhaar",
          otherDocumentType: "",
          documentNumber: "123456789012",
          issuingCountry: "IN",
          expiresOn: "",
          fileName: "aadhaar.png",
          mime: "image/png",
          buffer: Buffer.alloc(2048),
        },
      } as never,
      r as never,
    );

    expect(r.statusCode).toBe(201);
    expect(mocks.mockSaveDocument).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: "pending" }),
    );
  });
  it("marks regular employee and multi-admin self-uploads pending without overwriting EmployeeProfile while saving sole org_admin self-uploads directly as verified", async () => {
    mocks.mockPrisma.employeeProfile.upsert.mockClear();
    const employeeRes = await callPost({}, { membershipRole: "employee" });
    expect(employeeRes.statusCode).toBe(201);
    expect(mocks.mockSaveDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ verificationStatus: "pending" }),
    );
    expect(mocks.mockPrisma.employeeIdentityDocument.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verificationStatus: "pending" }),
      }),
    );
    expect(mocks.mockPrisma.employeeProfile.upsert).not.toHaveBeenCalled();

    mocks.mockPrisma.membership.count.mockResolvedValueOnce(1);
    mocks.mockPrisma.employeeIdentityDocument.findFirst.mockResolvedValueOnce({
      ...mocks.mockIdentityRow,
      verificationStatus: "verified",
    });
    const soleAdminRes = await callPost({}, { membershipRole: "org_admin" });
    expect(soleAdminRes.statusCode).toBe(201);
    expect(mocks.mockSaveDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ verificationStatus: "verified" }),
    );
    expect(mocks.mockPrisma.employeeIdentityDocument.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verificationStatus: "verified" }),
      }),
    );
    expect(mocks.mockPrisma.employeeProfile.upsert).toHaveBeenCalledTimes(1);

    mocks.mockPrisma.employeeProfile.upsert.mockClear();
    mocks.mockPrisma.membership.count.mockResolvedValueOnce(2);
    const multiAdminRes = await callPost({}, { membershipRole: "org_admin" });
    expect(multiAdminRes.statusCode).toBe(201);
    expect(mocks.mockSaveDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ verificationStatus: "pending" }),
    );
    expect(mocks.mockPrisma.employeeProfile.upsert).not.toHaveBeenCalled();
  });

  it("streams older identity documents with their file type for the owner and authorized admin", async () => {
    mocks.mockPrisma.employeeIdentityDocument.findFirst.mockResolvedValue({
      ...mocks.mockIdentityRow,
      document: { ...mocks.mockIdentityRow.document, mimeType: "application/octet-stream" },
    });
    const makeDownloadRes = () => {
      const headers = new Map<string, string>();
      const chunks: Buffer[] = [];
      const file = new Writable({
        write(chunk, _encoding, done) {
          chunks.push(chunk as Buffer);
          done();
        },
      });
      return Object.assign(file, {
        statusCode: 200,
        body: null as unknown,
        headers,
        sent: () => Buffer.concat(chunks).toString(),
        setHeader(key: string, value: string) {
          headers.set(key.toLowerCase(), value);
        },
        removeHeader(key: string) {
          headers.delete(key.toLowerCase());
        },
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(payload: unknown) {
          this.body = payload;
          return this;
        },
        send(payload: unknown) {
          this.body = payload;
          return this;
        },
      });
    };

    vi.mocked(writeAuditLog).mockClear();
    const ownerRes = makeDownloadRes();
    await downloadHandler(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        params: { identityId: "ident-1" },
        query: { inline: "1" },
        permissions: ["profile.edit"],
        user: { id: "user-1", firstName: "Pavan", lastName: "Daravath" },
      } as never,
      ownerRes as never,
    );
    expect(ownerRes.statusCode).toBe(200);
    expect(ownerRes.headers.get("content-type")).toBe("image/png");
    expect(ownerRes.headers.get("cache-control")).toBe("private, no-store");
    expect(ownerRes.headers.get("content-length")).toBe("9");
    expect(ownerRes.sent()).toBe("png-bytes");
    expect(ownerRes.headers.get("content-disposition")).toBe('inline; filename="Aadhaar.png"');

    expect(writeAuditLog).not.toHaveBeenCalled();

    const adminRes = makeDownloadRes();
    await downloadHandler(
      {
        organizationId: "org-1",
        membershipId: "mem-admin",
        params: { userId: "user-1", identityId: "ident-1" },
        query: { inline: "1" },
        permissions: ["people.read"],
        user: { id: "admin-1", firstName: "Admin", lastName: "User" },
      } as never,
      adminRes as never,
    );
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.headers.get("content-disposition")).toBe('inline; filename="Aadhaar.png"');

    expect(writeAuditLog).toHaveBeenCalledOnce();

    const stream = Readable.from([Buffer.from("png-bytes")]);
    mocks.mockReadDocumentFile.mockResolvedValueOnce({ stream, size: 9 });
    vi.mocked(writeAuditLog).mockRejectedValueOnce(new Error("Audit log is down"));
    const unloggedRes = makeDownloadRes();
    await expect(
      downloadHandler(
        {
          organizationId: "org-1",
          membershipId: "mem-admin",
          params: { userId: "user-1", identityId: "ident-1" },
          query: {},
          permissions: ["people.read"],
          user: { id: "admin-1", firstName: "Admin", lastName: "User" },
        } as never,
        unloggedRes as never,
      ),
    ).rejects.toThrow("Audit log is down");
    expect(stream.destroyed).toBe(true);
    expect(unloggedRes.sent()).toBe("");
    expect(unloggedRes.headers.has("content-type")).toBe(false);

    const forbiddenRes = makeDownloadRes();
    await downloadHandler(
      {
        organizationId: "org-1",
        membershipId: "mem-other",
        params: { userId: "user-1", identityId: "ident-1" },
        query: { inline: "1" },
        permissions: ["leave.read"],
        user: { id: "user-2", firstName: "Other", lastName: "User" },
      } as never,
      forbiddenRes as never,
    );
    expect(forbiddenRes.statusCode).toBe(403);
  });

  it("maps missing-object storage errors to 404 and rethrows AccessDenied client faults", async () => {
    mocks.mockPrisma.employeeIdentityDocument.findFirst.mockResolvedValue({
      ...mocks.mockIdentityRow,
      document: {
        id: "doc-1",
        fileName: "Aadhaar.png",
        mimeType: "image/png",
        storageKey: "aadhaar.png",
      },
    });
    const makeDownloadRes = () => ({
      statusCode: 200,
      headers: new Map<string, string>(),
      body: null as unknown,
      setHeader(name: string, value: string) {
        this.headers.set(name.toLowerCase(), value);
        return this;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
      send(payload: unknown) {
        this.body = payload;
        return this;
      },
    });

    mocks.mockReadDocumentFile.mockRejectedValueOnce(
      Object.assign(new Error("Missing"), { name: "NotFound" }),
    );
    const missingRes = makeDownloadRes();
    await downloadHandler(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        params: { identityId: "ident-1" },
        query: {},
        permissions: ["profile.edit"],
        user: { id: "user-1", firstName: "Pavan", lastName: "Daravath" },
      } as never,
      missingRes as never,
    );
    expect(missingRes.statusCode).toBe(404);

    mocks.mockReadDocumentFile.mockRejectedValueOnce(
      Object.assign(new Error("Access Denied"), { name: "AccessDenied", $fault: "client" }),
    );
    const deniedRes = makeDownloadRes();
    await expect(
      downloadHandler(
        {
          organizationId: "org-1",
          membershipId: "mem-1",
          params: { identityId: "ident-1" },
          query: {},
          permissions: ["profile.edit"],
          user: { id: "user-1", firstName: "Pavan", lastName: "Daravath" },
        } as never,
        deniedRes as never,
      ),
    ).rejects.toThrow("Access Denied");
  });
});
