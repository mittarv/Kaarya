import type { Prisma } from "../../lib/prisma.js";
import { holidayCalendarDisplayName } from "../instance/holiday-calendar/serialize-holiday-calendar.js";

export type AttachedHolidayDto = {
  id: string;
  name: string;
  date: string;
  holidayType: string;
  description: string | null;
};

export type AttachedHolidayCalendarDto = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  isDefault: boolean;
  holidays?: AttachedHolidayDto[];
};

type AttachmentRow = {
  isDefault: boolean;
  calendar: {
    id: string;
    name: string;
    year: number;
    country: string;
    status: string;
    holidays?: Array<{
      id: string;
      name: string;
      date: Date;
      holidayType: string;
      description: string | null;
    }>;
  };
};

const toDateOnly = (value: Date): string => value.toISOString().slice(0, 10);

export const serializeAttachedHolidayCalendar = (
  row: AttachmentRow,
): AttachedHolidayCalendarDto => {
  const dto: AttachedHolidayCalendarDto = {
    id: row.calendar.id,
    name: holidayCalendarDisplayName(row.calendar.country, row.calendar.year, row.calendar.name),
    year: row.calendar.year,
    country: row.calendar.country,
    status: row.calendar.status,
    isDefault: row.isDefault,
  };
  if (row.calendar.holidays) {
    dto.holidays = row.calendar.holidays.map((holiday) => ({
      id: holiday.id,
      name: holiday.name,
      date: toDateOnly(holiday.date),
      holidayType: holiday.holidayType,
      description: holiday.description,
    }));
  }
  return dto;
};

export const holidayCalendarAttachmentInclude = {
  holidayCalendars: {
    include: {
      calendar: {
        select: {
          id: true,
          name: true,
          year: true,
          country: true,
          status: true,
        },
      },
    },
    orderBy: [{ isDefault: "desc" as const }, { createdAt: "asc" as const }],
  },
} satisfies Prisma.OrganizationInclude;

/** Deduplicate while preserving first-seen order (first id becomes default). */
export const normalizeHolidayCalendarIds = (ids: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
};

/**
 * Validate attach ids: every id must exist; new attaches must be active.
 * Already-attached inactive calendars may stay attached (avoids edit wipe on deactivate).
 */
export const validateHolidayCalendarAttachIds = (
  requestedIds: string[],
  found: Array<{ id: string; status: string }>,
  currentlyAttachedIds: string[],
): { ok: true } | { ok: false; message: string } => {
  const uniqueIds = normalizeHolidayCalendarIds(requestedIds);
  if (uniqueIds.length === 0) return { ok: true };

  const byId = new Map(found.map((row) => [row.id, row]));
  const attached = new Set(currentlyAttachedIds);
  for (const id of uniqueIds) {
    const row = byId.get(id);
    if (!row) {
      return {
        ok: false,
        message: "One or more holiday calendars are missing or inactive.",
      };
    }
    if (row.status !== "active" && !attached.has(id)) {
      return {
        ok: false,
        message: "One or more holiday calendars are missing or inactive.",
      };
    }
  }
  return { ok: true };
};

/**
 * Replace-set entity ↔ calendar attachments.
 * First id in `holidayCalendarIds` is marked default.
 */
export const syncOrganizationHolidayCalendars = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  holidayCalendarIds: string[],
): Promise<{ ok: true } | { ok: false; message: string }> => {
  const uniqueIds = normalizeHolidayCalendarIds(holidayCalendarIds);

  const currentlyAttached = await tx.organizationHolidayCalendar.findMany({
    where: { organizationId },
    select: { calendarId: true },
  });
  const currentlyAttachedIds = currentlyAttached.map((row) => row.calendarId);

  if (uniqueIds.length > 0) {
    const found = await tx.holidayCalendar.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, status: true },
    });
    const validated = validateHolidayCalendarAttachIds(uniqueIds, found, currentlyAttachedIds);
    if (!validated.ok) return validated;
  }

  await tx.organizationHolidayCalendar.deleteMany({ where: { organizationId } });

  if (uniqueIds.length === 0) {
    return { ok: true };
  }

  await tx.organizationHolidayCalendar.createMany({
    data: uniqueIds.map((calendarId, index) => ({
      organizationId,
      calendarId,
      isDefault: index === 0,
    })),
  });

  return { ok: true };
};
