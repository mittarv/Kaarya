import { isSupportedCountry } from "../../../lib/countries.js";
import {
  HOLIDAY_CALENDAR_MESSAGES,
  HOLIDAY_TYPES,
  isHolidayType,
  type HolidayType,
} from "./holiday-calendar.constants.js";

const ISO2 = /^[A-Z]{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type FieldErrors = Record<string, string>;

export type CalendarInput = {
  name: string;
  year: number;
  country: string;
  status: "active" | "inactive";
};

export type HolidayInput = {
  name: string;
  date: string;
  holidayType: HolidayType;
  description: string | null;
};

const asRecord = (body: unknown): Record<string, unknown> =>
  body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};

const trimString = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const parseCalendarName = (value: unknown): string | null => {
  const name = trimString(value);
  if (!name || name.length > 120) return null;
  return name;
};

/** Move a holiday onto another calendar year, clamping invalid days such as Feb 29. */
export const shiftHolidayDateToYear = (isoDate: string, year: number): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (candidate.getUTCMonth() !== month - 1) {
    return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  }
  return candidate.toISOString().slice(0, 10);
};

export const parseYear = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d{4}$/.test(value.trim())) return Number(value.trim());
  return null;
};

export const parseStatus = (
  value: unknown,
  fallback: "active" | "inactive" | null = null,
): "active" | "inactive" | null => {
  if (value === undefined || value === null || value === "") return fallback;
  if (value === "active" || value === "inactive") return value;
  return null;
};

export const normalizeCountry = (value: unknown): string => trimString(value).toUpperCase();

export const parseHolidayDate = (value: unknown): string | null => {
  const raw = trimString(value);
  if (!DATE_RE.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return raw;
};

export const holidayDateMatchesYear = (isoDate: string, year: number): boolean =>
  Number(isoDate.slice(0, 4)) === year;

export const parseCalendarCreate = (
  body: unknown,
): { data?: CalendarInput; errors: FieldErrors } => {
  const raw = asRecord(body);
  const errors: FieldErrors = {};
  const name = parseCalendarName(raw.name);
  const year = parseYear(raw.year);
  const country = normalizeCountry(raw.country);
  const status = parseStatus(raw.status, "active");
  const currentYear = new Date().getFullYear();

  if (!trimString(raw.name)) errors.name = HOLIDAY_CALENDAR_MESSAGES.nameRequired;
  else if (!name) errors.name = "Use 120 characters or fewer.";

  if (year === null) errors.year = HOLIDAY_CALENDAR_MESSAGES.yearRequired;
  else if (year < 2000 || year > 2100) errors.year = HOLIDAY_CALENDAR_MESSAGES.yearInvalid;
  else if (year < currentYear) errors.year = HOLIDAY_CALENDAR_MESSAGES.yearNotCurrentOrFuture;

  if (!country) errors.country = HOLIDAY_CALENDAR_MESSAGES.countryRequired;
  else if (!ISO2.test(country) || !isSupportedCountry(country)) {
    errors.country = HOLIDAY_CALENDAR_MESSAGES.countryInvalid;
  }

  if (status === null) errors.status = HOLIDAY_CALENDAR_MESSAGES.statusInvalid;

  if (Object.keys(errors).length) return { errors };
  return {
    data: { name: name!, year: year!, country, status: status! },
    errors: {},
  };
};

export const parseCalendarUpdate = (
  body: unknown,
): { data?: Partial<CalendarInput> & { confirmCountryChange?: boolean }; errors: FieldErrors } => {
  const raw = asRecord(body);
  const errors: FieldErrors = {};
  const data: Partial<CalendarInput> & { confirmCountryChange?: boolean } = {};

  if ("name" in raw) {
    if (!trimString(raw.name)) errors.name = HOLIDAY_CALENDAR_MESSAGES.nameRequired;
    else {
      const name = parseCalendarName(raw.name);
      if (!name) errors.name = "Use 120 characters or fewer.";
      else data.name = name;
    }
  }

  if ("year" in raw) {
    const year = parseYear(raw.year);
    if (year === null) errors.year = HOLIDAY_CALENDAR_MESSAGES.yearRequired;
    else if (year < 2000 || year > 2100) errors.year = HOLIDAY_CALENDAR_MESSAGES.yearInvalid;
    else data.year = year;
  }

  if ("country" in raw) {
    const country = normalizeCountry(raw.country);
    if (!country) errors.country = HOLIDAY_CALENDAR_MESSAGES.countryRequired;
    else if (!ISO2.test(country) || !isSupportedCountry(country)) {
      errors.country = HOLIDAY_CALENDAR_MESSAGES.countryInvalid;
    } else data.country = country;
  }

  if ("status" in raw) {
    const status = parseStatus(raw.status);
    if (status === null) errors.status = HOLIDAY_CALENDAR_MESSAGES.statusInvalid;
    else data.status = status;
  }

  if ("confirmCountryChange" in raw) {
    data.confirmCountryChange = raw.confirmCountryChange === true;
  }

  if (Object.keys(errors).length) return { errors };
  if (!Object.keys(data).length) {
    return { errors: { _form: HOLIDAY_CALENDAR_MESSAGES.fieldsInvalid } };
  }
  return { data, errors: {} };
};

export const parseHolidayCreate = (body: unknown): { data?: HolidayInput; errors: FieldErrors } => {
  const raw = asRecord(body);
  const errors: FieldErrors = {};
  const name = trimString(raw.name);
  const date = parseHolidayDate(raw.date);
  const typeRaw = trimString(raw.holidayType || raw.type).toLowerCase();
  const descriptionRaw = trimString(raw.description);

  if (!name) errors.name = HOLIDAY_CALENDAR_MESSAGES.holidayNameRequired;
  else if (name.length > 120) errors.name = "Use 120 characters or fewer.";

  if (!date) errors.date = HOLIDAY_CALENDAR_MESSAGES.holidayDateInvalid;

  if (!typeRaw) errors.holidayType = HOLIDAY_CALENDAR_MESSAGES.holidayTypeRequired;
  else if (!isHolidayType(typeRaw))
    errors.holidayType = HOLIDAY_CALENDAR_MESSAGES.holidayTypeInvalid;

  if (descriptionRaw.length > 500) errors.description = "Use 500 characters or fewer.";

  if (Object.keys(errors).length) return { errors };
  return {
    data: {
      name,
      date: date!,
      holidayType: typeRaw as HolidayType,
      description: descriptionRaw || null,
    },
    errors: {},
  };
};

export const parseHolidayUpdate = (
  body: unknown,
): { data?: Partial<HolidayInput>; errors: FieldErrors } => {
  const raw = asRecord(body);
  const errors: FieldErrors = {};
  const data: Partial<HolidayInput> = {};

  if ("name" in raw) {
    const name = trimString(raw.name);
    if (!name) errors.name = HOLIDAY_CALENDAR_MESSAGES.holidayNameRequired;
    else if (name.length > 120) errors.name = "Use 120 characters or fewer.";
    else data.name = name;
  }

  if ("date" in raw) {
    const date = parseHolidayDate(raw.date);
    if (!date) errors.date = HOLIDAY_CALENDAR_MESSAGES.holidayDateInvalid;
    else data.date = date;
  }

  if ("holidayType" in raw || "type" in raw) {
    const typeRaw = trimString(raw.holidayType ?? raw.type).toLowerCase();
    if (!typeRaw) errors.holidayType = HOLIDAY_CALENDAR_MESSAGES.holidayTypeRequired;
    else if (!isHolidayType(typeRaw))
      errors.holidayType = HOLIDAY_CALENDAR_MESSAGES.holidayTypeInvalid;
    else data.holidayType = typeRaw;
  }

  if ("description" in raw) {
    const descriptionRaw = trimString(raw.description);
    if (descriptionRaw.length > 500) errors.description = "Use 500 characters or fewer.";
    else data.description = descriptionRaw || null;
  }

  if (Object.keys(errors).length) return { errors };
  if (!Object.keys(data).length) {
    return { errors: { _form: HOLIDAY_CALENDAR_MESSAGES.fieldsInvalid } };
  }
  return { data, errors: {} };
};

export const listHolidayTypes = () => [...HOLIDAY_TYPES];
