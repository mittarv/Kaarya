import { countryByCode } from "../../../lib/countries.js";
import { HOLIDAY_TYPE_LABELS, type HolidayType } from "./holiday-calendar.constants.js";

export const holidayCalendarDisplayName = (country: string, year: number, name?: string | null) => {
  const generated = `${countryByCode(country)?.name ?? country} ${year}`;
  const custom = name?.trim();
  if (!custom || custom === `${country} ${year}`) return generated;
  return custom;
};

const toDateOnly = (value: Date): string => value.toISOString().slice(0, 10);

type HolidayRecord = {
  id: string;
  calendarId: string;
  name: string;
  date: Date;
  holidayType: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type HolidayCalendarRecord = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  holidays?: HolidayRecord[];
  _count?: { holidays: number; organizationAttachments?: number };
};

export type HolidayDto = {
  id: string;
  calendarId: string;
  name: string;
  date: string;
  holidayType: HolidayType;
  holidayTypeLabel: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

export type HolidayCalendarDto = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  holidayCount: number;
  entityCount?: number;
  holidays?: HolidayDto[];
  createdAt: string;
  updatedAt: string;
};

export const serializeHoliday = (row: HolidayRecord): HolidayDto => {
  const holidayType = (row.holidayType || "public") as HolidayType;
  return {
    id: row.id,
    calendarId: row.calendarId,
    name: row.name,
    date: toDateOnly(row.date),
    holidayType,
    holidayTypeLabel: HOLIDAY_TYPE_LABELS[holidayType] ?? holidayType,
    description: row.description ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
};

export const serializeHolidayCalendar = (
  row: HolidayCalendarRecord,
  opts?: { includeHolidays?: boolean },
): HolidayCalendarDto => {
  const holidayCount = row._count?.holidays ?? row.holidays?.length ?? 0;
  const dto: HolidayCalendarDto = {
    id: row.id,
    name: holidayCalendarDisplayName(row.country, row.year, row.name),
    year: row.year,
    country: row.country,
    status: row.status,
    holidayCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  if (row._count?.organizationAttachments !== undefined) {
    dto.entityCount = row._count.organizationAttachments;
  }
  if (opts?.includeHolidays && row.holidays) {
    dto.holidays = row.holidays.map(serializeHoliday);
  }
  return dto;
};
