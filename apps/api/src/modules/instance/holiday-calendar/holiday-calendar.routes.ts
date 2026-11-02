import { Router, type NextFunction, type Response } from "express";
import { Prisma, prisma } from "../../../lib/prisma.js";
import {
  requireAuth,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../../middleware/auth.js";
import { HOLIDAY_CALENDAR_MESSAGES } from "./holiday-calendar.constants.js";
import {
  holidayDateMatchesYear,
  parseCalendarCreate,
  parseCalendarUpdate,
  parseHolidayCreate,
  parseHolidayUpdate,
  parseStatus,
  parseYear,
  shiftHolidayDateToYear,
} from "./holiday-calendar.validation.js";
import { serializeHoliday, serializeHolidayCalendar } from "./serialize-holiday-calendar.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Organization (instance) superadmin only — calendars are not entity-scoped. */
const guards = [requireAuth, requireSuperadmin, requireInstancePanel("calendars")] as const;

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
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const loadCalendar = (id: string, includeHolidays = false) =>
  prisma.holidayCalendar.findFirst({
    where: { id },
    include: {
      _count: { select: { holidays: true, organizationAttachments: true } },
      ...(includeHolidays ? { holidays: { orderBy: { date: "asc" as const } } } : {}),
    },
  });

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

/** The row action copies a calendar into this year, including its holidays. */
const COPY_TARGET_YEAR = 2027;

/** GET /api/platform/holiday-calendars */
router.get(
  "/",
  ...guards,
  runAsync(async (req, res) => {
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
        ...(status ? { status } : {}),
        ...(year !== null ? { year } : {}),
        ...(country ? { country } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search } },
                { country: { contains: search } },
                ...(parseYear(search) !== null ? [{ year: parseYear(search)! }] : []),
              ],
            }
          : {}),
      },
      include: {
        _count: { select: { holidays: true, organizationAttachments: true } },
        ...(includeHolidays ? { holidays: { orderBy: { date: "asc" as const } } } : {}),
      },
      orderBy: [{ year: "desc" }, { country: "asc" }],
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
  ...guards,
  runAsync(async (req, res) => {
    const parsed = parseCalendarCreate(req.body);
    if (!parsed.data) {
      fieldError(res, parsed.errors);
      return;
    }

    try {
      const row = await prisma.holidayCalendar.create({
        data: {
          name: parsed.data.name,
          year: parsed.data.year,
          country: parsed.data.country,
          status: parsed.data.status,
        },
        include: { _count: { select: { holidays: true } } },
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
  ...guards,
  runAsync(async (req, res) => {
    const row = await loadCalendar(paramId(req.params.id), true);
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
  ...guards,
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await loadCalendar(id, false);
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

/** POST /api/platform/holiday-calendars/:id/copy — duplicate into 2027 */
router.post(
  "/:id/copy",
  ...guards,
  runAsync(async (req, res) => {
    const existing = await prisma.holidayCalendar.findFirst({
      where: { id: paramId(req.params.id) },
      include: {
        holidays: { orderBy: { date: "asc" } },
        organizationAttachments: true,
      },
    });
    if (!existing) {
      notFound(res);
      return;
    }
    const already = await prisma.holidayCalendar.findFirst({
      where: { country: existing.country, year: COPY_TARGET_YEAR },
      select: { id: true },
    });
    if (already) {
      res.status(409).json({
        success: false,
        message: HOLIDAY_CALENDAR_MESSAGES.copyExists,
        code: "calendar_scope_exists",
      });
      return;
    }

    const sourceYear = String(existing.year);
    const name = existing.name.includes(sourceYear)
      ? existing.name.replaceAll(sourceYear, String(COPY_TARGET_YEAR))
      : existing.name;
    const seenDates = new Set<string>();
    const holidays = existing.holidays.flatMap((holiday) => {
      const date = shiftHolidayDateToYear(
        holiday.date.toISOString().slice(0, 10),
        COPY_TARGET_YEAR,
      );
      if (seenDates.has(date)) return [];
      seenDates.add(date);
      return [
        {
          name: holiday.name,
          date: toDate(date),
          holidayType: holiday.holidayType,
          description: holiday.description,
        },
      ];
    });

    try {
      const row = await prisma.holidayCalendar.create({
        data: {
          name,
          year: COPY_TARGET_YEAR,
          country: existing.country,
          status: existing.status,
          holidays: { create: holidays },
          organizationAttachments: {
            create: existing.organizationAttachments.map((attachment) => ({
              organizationId: attachment.organizationId,
              isDefault: false,
            })),
          },
        },
        include: {
          _count: { select: { holidays: true, organizationAttachments: true } },
        },
      });
      res.status(201).json({
        success: true,
        message: `Copied to ${COPY_TARGET_YEAR}.`,
        data: serializeHolidayCalendar(row),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HOLIDAY_CALENDAR_MESSAGES.copyExists,
          code: "calendar_scope_exists",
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
  ...guards,
  runAsync(async (req, res) => {
    const existing = await loadCalendar(paramId(req.params.id), false);
    if (!existing) {
      notFound(res);
      return;
    }

    const status = parseStatus(req.body?.status);
    if (status === null) {
      fieldError(res, { status: HOLIDAY_CALENDAR_MESSAGES.statusInvalid });
      return;
    }

    const row = await prisma.holidayCalendar.update({
      where: { id: existing.id },
      data: { status },
      include: { _count: { select: { holidays: true } } },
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
  ...guards,
  runAsync(async (req, res) => {
    const existing = await loadCalendar(paramId(req.params.id), false);
    if (!existing) {
      notFound(res);
      return;
    }

    await prisma.holidayCalendar.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Holiday calendar deleted." });
  }),
);

/** POST /api/platform/holiday-calendars/:id/holidays */
router.post(
  "/:id/holidays",
  ...guards,
  runAsync(async (req, res) => {
    const calendar = await loadCalendar(paramId(req.params.id), false);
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
  ...guards,
  runAsync(async (req, res) => {
    const holiday = await prisma.holiday.findFirst({
      where: { id: paramId(req.params.id) },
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
  ...guards,
  runAsync(async (req, res) => {
    const holiday = await prisma.holiday.findFirst({
      where: { id: paramId(req.params.id) },
    });
    if (!holiday) {
      notFound(res, HOLIDAY_CALENDAR_MESSAGES.holidayNotFound);
      return;
    }

    await prisma.holiday.delete({ where: { id: holiday.id } });
    res.json({ success: true, message: "Holiday removed." });
  }),
);

export default router;
