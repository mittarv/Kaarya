const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DMY_DATE = /^(\d{2})[-/](\d{2})[-/](\d{4})$/;
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T/;
const DATE_KEYS = ["joinedOn", "dateOfBirth", "lastWorkingDay"] as const;

/** YYYY-MM-DD for "now" in an IANA timezone. */
export const todayInTimeZone = (timeZone: string, now: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

const offsetMinutes = (timeZone: string, at: Date) => {
  const label =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(label);
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0));
};

/** The last millisecond of a YYYY-MM-DD calendar day in an IANA timezone. */
export const endOfDayInTimeZone = (date: string, timeZone: string) => {
  const nextMidnightUtc = Date.parse(`${date}T00:00:00.000Z`) + 86_400_000;
  const guess = nextMidnightUtc - offsetMinutes(timeZone, new Date(nextMidnightUtc)) * 60_000;
  const exact = nextMidnightUtc - offsetMinutes(timeZone, new Date(guess)) * 60_000;
  return new Date(exact - 1);
};

export const looksMaskedValue = (value: unknown) =>
  typeof value === "string" && value.includes("*");

export const JOINING_DATE_REQUIRED_MESSAGE = "Joining date is required.";

export const isValidIsoDate = (value: string) => {
  if (!ISO_DATE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day
  );
};

export const coerceDateOnly = (value: unknown) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (ISO_DATE.test(trimmed)) {
    return trimmed;
  }
  const dmy = DMY_DATE.exec(trimmed);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    return isValidIsoDate(iso) ? iso : trimmed;
  }
  const iso = ISO_DATETIME.exec(trimmed);
  if (iso) {
    return iso[1];
  }
  return trimmed;
};

export const normalizeEmployeeUpdateBody = (body: unknown) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return body;
  }
  const next: Record<string, unknown> = { ...(body as Record<string, unknown>) };

  for (const key of DATE_KEYS) {
    if (!(key in next)) {
      continue;
    }
    if (looksMaskedValue(next[key])) {
      delete next[key];
      continue;
    }
    next[key] = coerceDateOnly(next[key]);
  }

  for (const [key, value] of Object.entries(next)) {
    if (key === "customFields") {
      continue;
    }
    if (looksMaskedValue(value)) {
      delete next[key];
    }
  }

  if (
    next.customFields &&
    typeof next.customFields === "object" &&
    !Array.isArray(next.customFields)
  ) {
    next.customFields = Object.fromEntries(
      Object.entries(next.customFields as Record<string, unknown>).filter(
        ([, value]) => !looksMaskedValue(value),
      ),
    );
  }

  return next;
};
