import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockBlobStorage, mockWriteAuditLog, mockNotifyPublished } = vi.hoisted(() => ({
  mockPrisma: {
    membership: { findFirst: vi.fn() },
    announcement: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    announcementExposure: { createMany: vi.fn(), updateMany: vi.fn() },
    announcementRead: { upsert: vi.fn() },
  },
  mockBlobStorage: {
    getObject: vi.fn(),
    putObject: vi.fn(),
    deleteObject: vi.fn(),
  },
  mockWriteAuditLog: vi.fn(),
  mockNotifyPublished: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: () => mockBlobStorage,
}));
vi.mock("./knowledge.service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./knowledge.service.js")>();
  return { ...actual, promoteDueAnnouncements: vi.fn() };
});
vi.mock("../notifications/events/knowledge.js", () => ({
  notifyAnnouncementPublished: mockNotifyPublished,
}));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: vi.fn(() => "HR Admin"),
  writeAuditLog: mockWriteAuditLog,
}));

import announcementsRouter from "./announcements.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (method: string, path: string) => {
  const route = (announcementsRouter.stack as Layer[]).find(
    (layer) => layer.route?.path === path && layer.route.methods[method.toLowerCase()],
  );
  return route?.route?.stack.at(-1)?.handle;
};

const makeRes = () => {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    body: null as unknown,
    headers,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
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
  };
  return res;
};

const announcementRow = (overrides: Record<string, unknown> = {}) => ({
  id: "0192a9b0-1111-7111-8111-111111111111",
  title: "Office update",
  content: "A dynamic announcement body.",
  status: "published",
  publishedAt: new Date("2026-12-01T00:00:00.000Z"),
  scheduledFor: null,
  expiresAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  targets: [],
  reads: [],
  exposures: [],
  ...overrides,
});

const makeReq = (body: unknown = {}) =>
  ({
    body,
    params: {},
    organizationId: "org-1",
    membershipId: "membership-1",
    permissions: ["announcements.view", "announcements.create"],
  }) as unknown as Request;

describe("employee announcement routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.membership.findFirst.mockResolvedValue({
      id: "membership-1",
      departmentId: "department-1",
      designationId: null,
      workLocation: null,
    });
    mockPrisma.announcement.findFirst.mockResolvedValue(null);
  });

  it("returns the employee audience feed even when the employee can create announcements", async () => {
    mockPrisma.announcement.findMany.mockResolvedValue([announcementRow()]);
    const res = makeRes();

    await handlerFor("get", "/employee-feed")!(makeReq() as Request, res as unknown as Response);

    expect(mockPrisma.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          status: "published",
          OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
        }),
      }),
    );
    expect((res.body as { data: { unreadCount: number; unseenCount: number } }).data).toMatchObject(
      {
        unreadCount: 1,
        unseenCount: 1,
      },
    );
  });

  it("filters expired announcements out of unread and unseen counts", async () => {
    mockPrisma.announcement.findMany.mockResolvedValue([announcementRow()]);
    const res = makeRes();

    await handlerFor("get", "/unread-count")!(makeReq() as Request, res as unknown as Response);

    expect(mockPrisma.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "published",
          OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
        }),
      }),
    );
    expect((res.body as { data: { unread: number; unseen: number } }).data).toEqual({
      unread: 1,
      unseen: 1,
    });
  });

  it("records shown status for automatic popup items without creating read records", async () => {
    mockPrisma.announcement.findMany.mockResolvedValue([announcementRow()]);
    const res = makeRes();

    await handlerFor("post", "/employee-popup")!(makeReq() as Request, res as unknown as Response);

    expect(mockPrisma.announcementExposure.createMany).toHaveBeenCalledWith({
      data: [
        {
          organizationId: "org-1",
          announcementId: "0192a9b0-1111-7111-8111-111111111111",
          membershipId: "membership-1",
        },
      ],
      skipDuplicates: true,
    });
    expect(mockPrisma.announcementRead.upsert).not.toHaveBeenCalled();
  });

  it("does not auto-show announcements that were already shown or read", async () => {
    mockPrisma.announcement.findMany.mockResolvedValue([
      announcementRow({ exposures: [{ firstShownAt: new Date(), dismissedAt: new Date() }] }),
      announcementRow({
        id: "0192a9b0-2222-7222-8222-222222222222",
        reads: [{ readAt: new Date() }],
      }),
    ]);
    const res = makeRes();

    await handlerFor("post", "/employee-popup")!(makeReq() as Request, res as unknown as Response);

    expect(mockPrisma.announcementExposure.createMany).not.toHaveBeenCalled();
    expect((res.body as { data: { announcements: unknown[] } }).data.announcements).toEqual([]);
  });

  it("dismisses shown announcements without marking them read", async () => {
    const res = makeRes();

    await handlerFor("post", "/employee-dismiss")!(
      makeReq({ announcementIds: ["0192a9b0-1111-7111-8111-111111111111"] }) as Request,
      res as unknown as Response,
    );

    expect(mockPrisma.announcementExposure.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org-1", membershipId: "membership-1" }),
        data: { dismissedAt: expect.any(Date) },
      }),
    );
    expect(mockPrisma.announcementRead.upsert).not.toHaveBeenCalled();
  });

  it("records explicit reads for employee-admin memberships", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(announcementRow());
    mockPrisma.announcementRead.upsert.mockResolvedValue({
      readAt: new Date("2026-12-11T00:00:00Z"),
    });
    const res = makeRes();

    await handlerFor("post", "/employee-read")!(
      makeReq({ announcementId: "0192a9b0-1111-7111-8111-111111111111" }) as Request,
      res as unknown as Response,
    );

    expect(mockPrisma.announcementRead.upsert).toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it("does not allow an employee to mark an out-of-audience announcement read", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({ targets: [{ targetType: "department", targetValue: "department-2" }] }),
    );
    const res = makeRes();

    await handlerFor("post", "/employee-read")!(
      makeReq({ announcementId: "0192a9b0-1111-7111-8111-111111111111" }) as Request,
      res as unknown as Response,
    );

    expect(res.statusCode).toBe(404);
    expect(mockPrisma.announcementRead.upsert).not.toHaveBeenCalled();
  });

  it("keeps expired announcements out of employee detail while preserving admin access", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({ expiresAt: new Date(Date.now() - 60_000) }),
    );
    const employeeRes = makeRes();
    const employeeReq = {
      ...makeReq(),
      permissions: ["announcements.view"],
      params: { id: "0192a9b0-1111-7111-8111-111111111111" },
    } as unknown as Request;

    await handlerFor("get", "/:id")!(employeeReq, employeeRes as unknown as Response);

    expect(employeeRes.statusCode).toBe(404);
    expect(mockPrisma.announcementRead.upsert).not.toHaveBeenCalled();

    mockPrisma.announcement.findMany.mockResolvedValue([
      announcementRow({ expiresAt: new Date(Date.now() - 60_000) }),
    ]);
    const adminRes = makeRes();

    await handlerFor("get", "/")!(makeReq() as Request, adminRes as unknown as Response);

    expect(mockPrisma.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: "org-1", status: { not: "deleted" } } }),
    );
    expect(adminRes.statusCode).toBe(200);
  });

  it("includes optional image metadata in the employee feed and serves the image to eligible employees", async () => {
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    mockPrisma.announcement.findMany.mockResolvedValue([
      announcementRow({
        imageStorageKey: "abc.png",
        imageFileName: "celebration.png",
        imageMimeType: "image/png",
        imageFileSize: 4,
      }),
    ]);
    const feedRes = makeRes();
    await handlerFor("get", "/employee-feed")!(
      makeReq() as Request,
      feedRes as unknown as Response,
    );
    expect(
      (
        feedRes.body as {
          data: { announcements: Array<{ hasImage: boolean; imageFileName: string | null }> };
        }
      ).data.announcements[0],
    ).toMatchObject({ hasImage: true, imageFileName: "celebration.png" });

    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({
        imageStorageKey: "abc.png",
        imageFileName: "celebration.png",
        imageMimeType: "image/png",
        imageFileSize: 4,
      }),
    );
    mockBlobStorage.getObject.mockResolvedValue(imgBuf);
    const imgRes = makeRes();
    const imgReq = {
      ...makeReq(),
      permissions: ["announcements.view"],
      params: { id: "0192a9b0-1111-7111-8111-111111111111" },
    } as unknown as Request;

    await handlerFor("get", "/:id/image")!(imgReq, imgRes as unknown as Response);

    expect(imgRes.statusCode).toBe(200);
    expect(imgRes.headers["content-type"]).toBe("image/png");
    expect(imgRes.body).toEqual(imgBuf);
  });

  it("blocks announcement image access for out-of-audience or expired announcements", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({
        imageStorageKey: "abc.png",
        imageMimeType: "image/png",
        targets: [{ targetType: "department", targetValue: "department-2" }],
      }),
    );
    const outOfAudienceRes = makeRes();
    const req = {
      ...makeReq(),
      permissions: ["announcements.view"],
      params: { id: "0192a9b0-1111-7111-8111-111111111111" },
    } as unknown as Request;

    await handlerFor("get", "/:id/image")!(req, outOfAudienceRes as unknown as Response);
    expect(outOfAudienceRes.statusCode).toBe(404);
    expect(mockBlobStorage.getObject).not.toHaveBeenCalled();

    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({
        imageStorageKey: "abc.png",
        imageMimeType: "image/png",
        expiresAt: new Date(Date.now() - 60_000),
      }),
    );
    const expiredRes = makeRes();
    await handlerFor("get", "/:id/image")!(req, expiredRes as unknown as Response);
    expect(expiredRes.statusCode).toBe(404);
  });

  it("returns the earliest upcoming expiresAt across active announcements and keeps no-expiry items active", async () => {
    const sooner = new Date(Date.now() + 60_000);
    const later = new Date(Date.now() + 3_600_000);
    mockPrisma.announcement.findMany.mockResolvedValue([
      announcementRow({ id: "0192a9b0-1111-7111-8111-111111111111", expiresAt: null }),
      announcementRow({
        id: "0192a9b0-2222-7222-8222-222222222222",
        expiresAt: later,
        reads: [{ readAt: new Date() }],
      }),
      announcementRow({
        id: "0192a9b0-3333-7333-8333-333333333333",
        expiresAt: sooner,
      }),
    ]);

    const feedRes = makeRes();
    await handlerFor("get", "/employee-feed")!(
      makeReq() as Request,
      feedRes as unknown as Response,
    );
    expect(feedRes.body).toMatchObject({
      success: true,
      data: {
        unreadCount: 2,
        unseenCount: 2,
        nextExpiresAt: sooner.toISOString(),
      },
    });
    expect(
      (feedRes.body as { data: { announcements: unknown[] } }).data.announcements,
    ).toHaveLength(3);

    const popupRes = makeRes();
    await handlerFor("post", "/employee-popup")!(
      makeReq() as Request,
      popupRes as unknown as Response,
    );
    expect(popupRes.body).toMatchObject({
      success: true,
      data: {
        unreadCount: 2,
        unseenCount: 0,
        nextExpiresAt: sooner.toISOString(),
      },
    });
  });

  it("never triggers popup or unread count once expired announcements are excluded by the backend query", async () => {
    mockPrisma.announcement.findMany.mockResolvedValue([]);

    const popupRes = makeRes();
    await handlerFor("post", "/employee-popup")!(
      makeReq() as Request,
      popupRes as unknown as Response,
    );
    expect(mockPrisma.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          status: "published",
          OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
        }),
      }),
    );
    expect(mockPrisma.announcementExposure.createMany).not.toHaveBeenCalled();
    expect(popupRes.body).toEqual({
      success: true,
      data: {
        announcements: [],
        unreadCount: 0,
        unseenCount: 0,
        nextExpiresAt: null,
        nextScheduledAt: null,
      },
    });

    const unreadRes = makeRes();
    await handlerFor("get", "/unread-count")!(
      makeReq() as Request,
      unreadRes as unknown as Response,
    );
    expect(unreadRes.body).toEqual({
      success: true,
      data: { unread: 0, unseen: 0 },
    });
  });

  it("soft-deletes an announcement scoped to the organization and records a DELETE audit log", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(
      announcementRow({ status: "published", title: "Holiday notice" }),
    );
    mockPrisma.announcement.update.mockResolvedValue(
      announcementRow({ status: "deleted", title: "Holiday notice" }),
    );
    const res = makeRes();
    const req = {
      ...makeReq(),
      user: { id: "user-1", firstName: "HR", lastName: "Admin", email: "hr@example.com" },
      permissions: ["announcements.view", "announcements.delete"],
      params: { id: "0192a9b0-1111-7111-8111-111111111111" },
    } as unknown as Request;

    await handlerFor("delete", "/:id")!(req, res as unknown as Response);

    expect(mockPrisma.announcement.findFirst).toHaveBeenCalledWith({
      where: { id: "0192a9b0-1111-7111-8111-111111111111", organizationId: "org-1" },
    });
    expect(mockPrisma.announcement.update).toHaveBeenCalledWith({
      where: { id: "0192a9b0-1111-7111-8111-111111111111" },
      data: { status: "deleted", updatedByUserId: "user-1" },
    });
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        organizationId: "org-1",
        actorUserId: "user-1",
        action: "DELETE",
        entityType: "announcement",
        entityId: "0192a9b0-1111-7111-8111-111111111111",
        feature: "announcements",
        metadata: { previousStatus: "published" },
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, message: "Announcement deleted." });
  });

  it("rejects cross-entity or repeated deletion attempts with 404 without modifying records", async () => {
    mockPrisma.announcement.findFirst.mockResolvedValue(null);
    const crossOrgRes = makeRes();
    const req = {
      ...makeReq(),
      user: { id: "user-1" },
      permissions: ["announcements.delete"],
      params: { id: "0192a9b0-9999-7999-8999-999999999999" },
    } as unknown as Request;

    await handlerFor("delete", "/:id")!(req, crossOrgRes as unknown as Response);
    expect(crossOrgRes.statusCode).toBe(404);
    expect(mockPrisma.announcement.update).not.toHaveBeenCalled();
    expect(mockWriteAuditLog).not.toHaveBeenCalled();

    mockPrisma.announcement.findFirst.mockResolvedValue(announcementRow({ status: "deleted" }));
    const repeatRes = makeRes();
    await handlerFor("delete", "/:id")!(req, repeatRes as unknown as Response);
    expect(repeatRes.statusCode).toBe(404);
    expect(mockPrisma.announcement.update).not.toHaveBeenCalled();
  });

  it("stores future scheduled announcements as scheduled without notifying, and rejects past scheduledFor", async () => {
    const futureIso = new Date(Date.now() + 600_000).toISOString();
    mockPrisma.announcement.create.mockResolvedValue(
      announcementRow({
        status: "scheduled",
        publishedAt: null,
        scheduledFor: new Date(futureIso),
      }),
    );
    const futureReq = {
      ...makeReq({
        title: "Future notice",
        content: "Will publish later",
        publish: false,
        scheduledFor: futureIso,
      }),
      user: { id: "user-1" },
      permissions: ["announcements.create", "announcements.schedule"],
    } as unknown as Request;
    const futureRes = makeRes();

    await handlerFor("post", "/")!(futureReq, futureRes as unknown as Response);
    expect(futureRes.statusCode).toBe(201);
    expect(mockPrisma.announcement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "scheduled",
          publishedAt: null,
          scheduledFor: new Date(futureIso),
        }),
      }),
    );
    expect(mockNotifyPublished).not.toHaveBeenCalled();

    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const pastReq = {
      ...makeReq({
        title: "Past notice",
        content: "Invalid schedule",
        publish: false,
        scheduledFor: pastIso,
      }),
      user: { id: "user-1" },
      permissions: ["announcements.create", "announcements.schedule"],
    } as unknown as Request;
    const pastRes = makeRes();

    await handlerFor("post", "/")!(pastReq, pastRes as unknown as Response);
    expect(pastRes.statusCode).toBe(400);
    expect(pastRes.body).toMatchObject({
      success: false,
      message: "Scheduled publication time must be in the future.",
    });
  });

  it("returns nextScheduledAt in employee-feed when a future scheduled announcement exists", async () => {
    const nextSched = new Date(Date.now() + 120_000);
    mockPrisma.announcement.findMany.mockResolvedValue([]);
    mockPrisma.announcement.findFirst.mockResolvedValue({ scheduledFor: nextSched });
    const feedRes = makeRes();

    await handlerFor("get", "/employee-feed")!(
      makeReq() as Request,
      feedRes as unknown as Response,
    );

    expect(feedRes.body).toEqual({
      success: true,
      data: {
        announcements: [],
        unreadCount: 0,
        unseenCount: 0,
        nextExpiresAt: null,
        nextScheduledAt: nextSched.toISOString(),
      },
    });
  });
});
