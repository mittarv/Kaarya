import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    membership: { findFirst: vi.fn() },
    announcement: { findMany: vi.fn(), findFirst: vi.fn() },
    announcementExposure: { createMany: vi.fn(), updateMany: vi.fn() },
    announcementRead: { upsert: vi.fn() },
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("./knowledge.service.js", () => ({ promoteDueAnnouncements: vi.fn() }));
vi.mock("../notifications/events/knowledge.js", () => ({ notifyAnnouncementPublished: vi.fn() }));
vi.mock("../../lib/audit.js", () => ({ actorDisplayName: vi.fn(), writeAuditLog: vi.fn() }));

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
});
