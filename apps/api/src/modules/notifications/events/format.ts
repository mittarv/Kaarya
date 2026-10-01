const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Date-only columns are stored as UTC midnight, so format them in UTC. */
export const formatDay = (value: Date | string) =>
  DATE_FORMAT.format(
    typeof value === "string" ? new Date(`${value.slice(0, 10)}T00:00:00Z`) : value,
  );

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
