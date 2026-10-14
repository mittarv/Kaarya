const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const DATE_FORMAT = (value: Date | string) => {
  if (typeof value === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (match) return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};

/** Date-only columns are stored as UTC midnight, so format them in UTC. */
export const formatDay = (value: Date | string) => DATE_FORMAT(value);

export const formatRange = (start: Date | string, end: Date | string) => {
  const from = formatDay(start);
  const to = formatDay(end);
  return from === to ? from : `${from} – ${to}`;
};

export const dayCountLabel = (dayCount: string | number) => {
  const value = Number(dayCount);
  return `${value} day${value === 1 ? "" : "s"}`;
};

export const personName = (
  user:
    | { firstName?: string | null; lastName?: string | null; email?: string | null }
    | null
    | undefined,
  fallback = "A teammate",
) => [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || fallback;

export const withNote = (text: string, label: string, note?: string | null) =>
  note?.trim() ? `${text} ${label}: ${note.trim()}` : text;
