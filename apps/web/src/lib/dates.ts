const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const fromParts = (year: number, monthIndex: number, day: number) =>
  `${day} ${MONTHS[monthIndex]} ${year}`;

/** A real YYYY-MM-DD date from a link, or null. */
export const calendarDayParam = (value: string | null | undefined) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value ? value : null;
};

/** Calendar dates shown to people, for example 13 Oct 2026. */
export const formatDmy = (value: string | Date | null | undefined) => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (match) return fromParts(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return fromParts(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  }
  if (Number.isNaN(value.getTime())) return "—";
  return fromParts(value.getFullYear(), value.getMonth(), value.getDate());
};
