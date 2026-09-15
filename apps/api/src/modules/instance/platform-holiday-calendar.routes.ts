import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireSuperadmin, type AuthedRequest } from "../../middleware/auth.js";
import { HOLIDAY_CALENDAR_MESSAGES } from "../organization/holiday-calendar/holiday-calendar.constants.js";
import {
  holidayDateMatchesYear,
  parseCalendarCreate,
  parseCalendarUpdate,
  parseHolidayCreate,
  parseHolidayUpdate,
  parseStatus,
  parseYear,
} from "../organization/holiday-calendar/holiday-calendar.validation.js";
import {
  serializeHoliday,
  serializeHolidayCalendar,
} from "../organization/holiday-calendar/serialize-holiday-calendar.js";

const router: Router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const fieldError = (res: Response, fields: Record<string, string>, message?: string) => {
  const first = Object.values(fields)[0];
  res.status(400).json({
    success: false,
    message: message ?? first ?? HOLIDAY_CALENDAR_MESSAGES.fieldsInvalid,
    fields,
    code: "validation_error",
  });
};

const notFound = (res: Response, message: string = HOLIDAY_CALENDAR_MESSAGES.notFound) => {
  res.status(404).json({ success: false, message, code: "not_found" });
};

const isUniqueConflict = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code: unknown }).code === "P2002";

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

const calendarSnapshot = (row: {
  name: string;
  year: number;
  country: string;
  status: string;
}) => ({
  name: row.name,
  year: row.year,
  country: row.country,
  status: row.status,
});

router.use(requireAuth, requireSuperadmin);

/** GET /api/platform/holiday-calendars */
router.get(
  "/",
  runAsync(async (req, res) => {
    const organizationId =
      typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status =
      typeof req.query.status === "string" && req.query.status !== "all"
        ? parseStatus(req.query.status, "active")
        : null;
    const year = parseYear(req.query.year);
    const country =
      typeof req.query.country === "string" ? req.query.country.trim().toUpperCase() : "";
    const includeHolidays =
      req.query.includeHolidays === "true" || req.query.includeHolidays === "1";

    if (typeof req.query.status === "string" && req.query.status !== "all" && status === null) {
      fieldError(res, { status: HOLIDAY_CALENDAR_MESSAGES.statusInvalid });
      return;
    }

    const rows = await prisma.holidayCalendar.findMany({
      where: {
        ...(organizationId ? { organizationId } : {}),
        ...(status ? { status } : {}),
        ...(year !== null ? { year } : {}),
        ...(country ? { country } : {}),
        ...(search
          ? {
              OR: [{ name: { contains: search } }, { country: { contains: search } }],
            }
          : {}),
      },
      include: {
        _count: { select: { holidays: true } },
        ...(includeHolidays ? { holidays: { orderBy: { date: "asc" as const } } } : {}),
      },
      orderBy: [{ year: "desc" }, { country: "asc" }, { name: "asc" }],
    });

    res.json({
      success: true,
      data: rows.map((row) => serializeHolidayCalendar(row, { includeHolidays })),
    });
  }),
);

/** POST /api/platform/holiday-calendars */
router.post(
  "/",
  runAsync(async (req, res) => {
    const organizationId =
      typeof req.body?.organizationId === "string" ? req.body.organizationId.trim() : "";
    if (!organizationId) {
      fieldError(res, { organizationId: "Entity is required." });
      return;
    }

    const parsed = parseCalendarCreate(req.body);
    if (!parsed.data) {
      fieldError(res, parsed.errors);
      return;
    }

    try {
      const row = await prisma.holidayCalendar.create({
        data: {
          organizationId,
          name: parsed.data.name,
          year: parsed.data.year,
          country: parsed.data.country,
          status: parsed.data.status,
        },
        include: { _count: { select: { holidays: true } } },
      });

      await writeAuditLog(prisma, {
        organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "HOLIDAY_CALENDAR_CREATED",
        entityType: "holiday_calendar",
        entityId: row.id,
        feature: "policies",
        description: `Created holiday calendar ${row.name} (${row.country} ${row.year}) via platform.`,
        updatedValues: calendarSnapshot(row),
      });

      res.status(201).json({
        success: true,
        message: "Holiday calendar created.",
        data: serializeHolidayCalendar(row),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.scopeExists,
          code: "calendar_scope_exists",
          fields: { country: HOLIDAY_CALENDAR_MESSAGES.scopeExists },
        });
        return;
      }
      throw error;
    }
  }),
);

/** GET /api/platform/holiday-calendars/:id */
router.get(
  "/:id",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const row = await prisma.holidayCalendar.findUnique({
      where: { id },
      include: {
        _count: { select: { holidays: true } },
        holidays: { orderBy: { date: "asc" } },
      },
    });
    if (!row) {
      notFound(res);
      return;
    }
    res.json({ success: true, data: serializeHolidayCalendar(row, { includeHolidays: true }) });
  }),
);

/** PUT /api/platform/holiday-calendars/:id */
router.put(
  "/:id",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await prisma.holidayCalendar.findUnique({
      where: { id },
      include: { _count: { select: { holidays: true } } },
    });
    if (!existing) {
      notFound(res);
      return;
    }

    const parsed = parseCalendarUpdate(req.body);
    if (!parsed.data) {
      fieldError(res, parsed.errors);
      return;
    }

    const nextCountry = parsed.data.country;
    if (nextCountry && nextCountry !== existing.country) {
      const holidayCount = existing._count.holidays;
      if (holidayCount > 0 && !parsed.data.confirmCountryChange) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.countryLocked,
          code: "country_change_blocked",
          fields: { country: HOLIDAY_CALENDAR_MESSAGES.countryLocked },
        });
        return;
      }
    }

    try {
      const row = await prisma.holidayCalendar.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.year !== undefined ? { year: parsed.data.year } : {}),
          ...(parsed.data.country !== undefined ? { country: parsed.data.country } : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        },
        include: {
          _count: { select: { holidays: true } },
          holidays: { orderBy: { date: "asc" } },
        },
      });

      const previous = calendarSnapshot(existing);
      const updated = calendarSnapshot(row);
      const diff = snapshotDiff(previous, updated);

      await writeAuditLog(prisma, {
        organizationId: row.organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "HOLIDAY_CALENDAR_UPDATED",
        entityType: "holiday_calendar",
        entityId: row.id,
        feature: "policies",
        description: `Updated holiday calendar ${row.name} via platform.`,
        changedFields: diff.changedFields,
        previousValues: diff.previousValues,
        updatedValues: diff.updatedValues,
      });

      res.json({
        success: true,
        message: "Holiday calendar updated.",
        data: serializeHolidayCalendar(row, { includeHolidays: true }),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.scopeExists,
          code: "calendar_scope_exists",
          fields: { country: HOLIDAY_CALENDAR_MESSAGES.scopeExists },
        });
        return;
      }
      throw error;
    }
  }),
);

/** PATCH /api/platform/holiday-calendars/:id/status */
router.patch(
  "/:id/status",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await prisma.holidayCalendar.findUnique({
      where: { id },
    });
    if (!existing) {
      notFound(res);
      return;
    }

    const status = parseStatus(req.body?.status, "active");
    if (status === null) {
      fieldError(res, { status: HOLIDAY_CALENDAR_MESSAGES.statusInvalid });
      return;
    }

    const row = await prisma.holidayCalendar.update({
      where: { id: existing.id },
      data: { status },
      include: { _count: { select: { holidays: true } } },
    });

    await writeAuditLog(prisma, {
      organizationId: row.organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "HOLIDAY_CALENDAR_STATUS_CHANGED",
      entityType: "holiday_calendar",
      entityId: row.id,
      feature: "policies",
      description: `Set holiday calendar ${row.name} to ${status} via platform.`,
      previousValues: { status: existing.status },
      updatedValues: { status: row.status },
    });

    res.json({
      success: true,
      message:
        status === "active" ? "Holiday calendar activated." : "Holiday calendar deactivated.",
      data: serializeHolidayCalendar(row),
    });
  }),
);

/** DELETE /api/platform/holiday-calendars/:id */
router.delete(
  "/:id",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await prisma.holidayCalendar.findUnique({
      where: { id },
    });
    if (!existing) {
      notFound(res);
      return;
    }

    await prisma.holidayCalendar.delete({ where: { id: existing.id } });

    await writeAuditLog(prisma, {
      organizationId: existing.organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "HOLIDAY_CALENDAR_DELETED",
      entityType: "holiday_calendar",
      entityId: existing.id,
      feature: "policies",
      description: `Deleted holiday calendar ${existing.name} via platform.`,
      previousValues: calendarSnapshot(existing),
    });

    res.json({ success: true, message: "Holiday calendar deleted." });
  }),
);

/** POST /api/platform/holiday-calendars/:id/holidays */
router.post(
  "/:id/holidays",
  runAsync(async (req, res) => {
    const calendar = await prisma.holidayCalendar.findUnique({
      where: { id: paramId(req.params.id) },
    });
    if (!calendar) {
      notFound(res);
      return;
    }

    const parsed = parseHolidayCreate(req.body);
    if (!parsed.data) {
      fieldError(res, parsed.errors);
      return;
    }

    if (!holidayDateMatchesYear(parsed.data.date, calendar.year)) {
      fieldError(res, { date: HOLIDAY_CALENDAR_MESSAGES.holidayDateYearMismatch });
      return;
    }

    try {
      const row = await prisma.holiday.create({
        data: {
          calendarId: calendar.id,
          name: parsed.data.name,
          date: toDate(parsed.data.date),
          holidayType: parsed.data.holidayType,
          description: parsed.data.description,
        },
      });

      await writeAuditLog(prisma, {
        organizationId: calendar.organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "HOLIDAY_CREATED",
        entityType: "holiday",
        entityId: row.id,
        feature: "policies",
        description: `Added holiday ${row.name} on ${parsed.data.date} via platform.`,
        updatedValues: {
          name: row.name,
          date: parsed.data.date,
          holidayType: row.holidayType,
        },
        metadata: { calendarId: calendar.id },
      });

      res.status(201).json({
        success: true,
        message: "Holiday added.",
        data: serializeHoliday(row),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.holidayDateExists,
          code: "holiday_date_exists",
          fields: { date: HOLIDAY_CALENDAR_MESSAGES.holidayDateExists },
        });
        return;
      }
      throw error;
    }
  }),
);

/** PUT /api/platform/holiday-calendars/holidays/:id */
router.put(
  "/holidays/:id",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const holiday = await prisma.holiday.findUnique({
      where: { id },
      include: { calendar: true },
    });
    if (!holiday) {
      notFound(res, HOLIDAY_CALENDAR_MESSAGES.holidayNotFound);
      return;
    }

    const parsed = parseHolidayUpdate(req.body);
    if (!parsed.data) {
      fieldError(res, parsed.errors);
      return;
    }

    const nextDate = parsed.data.date;
    if (nextDate && !holidayDateMatchesYear(nextDate, holiday.calendar.year)) {
      fieldError(res, { date: HOLIDAY_CALENDAR_MESSAGES.holidayDateYearMismatch });
      return;
    }

    try {
      const row = await prisma.holiday.update({
        where: { id: holiday.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.date !== undefined ? { date: toDate(parsed.data.date) } : {}),
          ...(parsed.data.holidayType !== undefined
            ? { holidayType: parsed.data.holidayType }
            : {}),
          ...(parsed.data.description !== undefined
            ? { description: parsed.data.description }
            : {}),
        },
      });

      const previous = {
        name: holiday.name,
        date: holiday.date.toISOString().slice(0, 10),
        holidayType: holiday.holidayType,
        description: holiday.description,
      };
      const updated = {
        name: row.name,
        date: row.date.toISOString().slice(0, 10),
        holidayType: row.holidayType,
        description: row.description,
      };
      const diff = snapshotDiff(previous, updated);

      await writeAuditLog(prisma, {
        organizationId: holiday.calendar.organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "HOLIDAY_UPDATED",
        entityType: "holiday",
        entityId: row.id,
        feature: "policies",
        description: `Updated holiday ${row.name} via platform.`,
        changedFields: diff.changedFields,
        previousValues: diff.previousValues,
        updatedValues: diff.updatedValues,
        metadata: { calendarId: holiday.calendarId },
      });

      res.json({
        success: true,
        message: "Holiday updated.",
        data: serializeHoliday(row),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.holidayDateExists,
          code: "holiday_date_exists",
          fields: { date: HOLIDAY_CALENDAR_MESSAGES.holidayDateExists },
        });
        return;
      }
      throw error;
    }
  }),
);

/** DELETE /api/platform/holiday-calendars/holidays/:id */
router.delete(
  "/holidays/:id",
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const holiday = await prisma.holiday.findUnique({
      where: { id },
      include: { calendar: true },
    });
    if (!holiday) {
      notFound(res, HOLIDAY_CALENDAR_MESSAGES.holidayNotFound);
      return;
    }

    await prisma.holiday.delete({ where: { id: holiday.id } });

    await writeAuditLog(prisma, {
      organizationId: holiday.calendar.organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "HOLIDAY_DELETED",
      entityType: "holiday",
      entityId: holiday.id,
      feature: "policies",
      description: `Removed holiday ${holiday.name} via platform.`,
      previousValues: {
        name: holiday.name,
        date: holiday.date.toISOString().slice(0, 10),
        holidayType: holiday.holidayType,
      },
      metadata: { calendarId: holiday.calendarId },
    });

    res.json({ success: true, message: "Holiday removed." });
  }),
);

export default router;
