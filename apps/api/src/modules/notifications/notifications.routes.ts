import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireOrgMember, type AuthedRequest } from "../../middleware/auth.js";
import { serializeNotification } from "./serialize-notification.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(191).optional(),
  unread: z
    .enum(["1", "0", "true", "false"])
    .optional()
    .transform((value) => value === "1" || value === "true"),
});

const actorInclude = {
  actor: {
    select: {
      user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
    },
  },
} as const;

/** Organization Superadmins act without a membership row, so they have no inbox. */
const inboxOwner = (req: AuthedRequest) =>
  req.membershipId
    ? { organizationId: req.organizationId!, recipientMembershipId: req.membershipId }
    : null;

const unreadCount = (owner: NonNullable<ReturnType<typeof inboxOwner>>) =>
  prisma.notification.count({ where: { ...owner, readAt: null } });

/** GET /api/org/notifications */
router.get(
  "/",
  requireAuth,
  requireOrgMember,
  runAsync(async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid notification query." });
      return;
    }
    const owner = inboxOwner(req);
    if (!owner) {
      res.json({ success: true, data: [], nextCursor: null, unreadCount: 0 });
      return;
    }
    const { limit, cursor, unread } = parsed.data;
    const cursorRow = cursor
      ? await prisma.notification.findFirst({
          where: { id: cursor, ...owner },
          select: { id: true, createdAt: true },
        })
      : null;
    const rows = await prisma.notification.findMany({
      where: {
        ...owner,
        ...(unread ? { readAt: null } : {}),
        ...(cursorRow
          ? {
              OR: [
                { createdAt: { lt: cursorRow.createdAt } },
                { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
              ],
            }
          : {}),
      },
      include: actorInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    res.json({
      success: true,
      data: page.map(serializeNotification),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      unreadCount: await unreadCount(owner),
    });
  }),
);

/** GET /api/org/notifications/unread-count */
router.get(
  "/unread-count",
  requireAuth,
  requireOrgMember,
  runAsync(async (req, res) => {
    const owner = inboxOwner(req);
    res.json({ success: true, data: { count: owner ? await unreadCount(owner) : 0 } });
  }),
);

/** POST /api/org/notifications/read-all */
router.post(
  "/read-all",
  requireAuth,
  requireOrgMember,
  runAsync(async (req, res) => {
    const owner = inboxOwner(req);
    if (owner) {
      await prisma.notification.updateMany({
        where: { ...owner, readAt: null },
        data: { readAt: new Date() },
      });
    }
    res.json({ success: true, data: { count: 0 } });
  }),
);

/** POST /api/org/notifications/:id/read */
router.post(
  "/:id/read",
  requireAuth,
  requireOrgMember,
  runAsync(async (req, res) => {
    const owner = inboxOwner(req);
    const id = String(req.params.id);
    const row = owner
      ? await prisma.notification.findFirst({ where: { id, ...owner }, select: { id: true } })
      : null;
    if (!owner || !row) {
      res.status(404).json({ success: false, message: "Notification not found." });
      return;
    }
    await prisma.notification.updateMany({
      where: { id: row.id, ...owner, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ success: true, data: { count: await unreadCount(owner) } });
  }),
);

export default router;
