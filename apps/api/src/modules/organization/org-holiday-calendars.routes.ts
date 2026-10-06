import { Router, type NextFunction, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { serializeAttachedHolidayCalendar } from "./org-holiday-calendars.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

/**
 * GET /api/org/holiday-calendars
 * Read-only list of calendars attached to this entity (for leave/attendance).
 * Calendar CRUD stays in superadmin /api/platform/holiday-calendars.
 */
router.get(
  "/",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "leave.view",
    "leave.create",
    "attendance.view",
    "people.read",
    "structure.view",
    "policies.configure",
  ),
  runAsync(async (req, res) => {
    const includeHolidays =
      req.query.includeHolidays !== "false" && req.query.includeHolidays !== "0";

    const rows = await prisma.organizationHolidayCalendar.findMany({
      where: { organizationId: req.organizationId! },
      include: {
        calendar: {
          select: {
            id: true,
            name: true,
            year: true,
            country: true,
            status: true,
            ...(includeHolidays
              ? {
                  holidays: {
                    orderBy: { date: "asc" as const },
                    select: {
                      id: true,
                      name: true,
                      date: true,
                      holidayType: true,
                      description: true,
                    },
                  },
                }
              : {}),
          },
        },
      },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });

    res.json({
      success: true,
      data: rows.map(serializeAttachedHolidayCalendar),
    });
  }),
);

export default router;
