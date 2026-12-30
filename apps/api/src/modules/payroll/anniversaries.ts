export const MAX_ALERT_MONTHS = 600;

/** The org's saved alert months; null (never set) means the 12-month anniversary only. */
export const alertMonths = (saved: unknown): number[] => {
  if (!Array.isArray(saved)) return [12];
  const months = saved.filter(
    (value): value is number => Number.isInteger(value) && value >= 1 && value <= MAX_ALERT_MONTHS,
  );
  return [...new Set(months)].sort((a, b) => a - b);
};

export type Anniversary = { membershipId: string; name: string; months: number; on: string };

/** People whose months of service since joining reach one of `months` in the given calendar month. */
export const anniversariesInMonth = (
  people: Array<{ membershipId: string; name: string; joinedOn: Date | null }>,
  months: number[],
  year: number,
  month: number,
): Anniversary[] => {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const found: Anniversary[] = [];
  for (const person of people) {
    if (!person.joinedOn) continue;
    const served =
      (year - person.joinedOn.getUTCFullYear()) * 12 + (month - 1 - person.joinedOn.getUTCMonth());
    if (!months.includes(served)) continue;
    const day = Math.min(person.joinedOn.getUTCDate(), lastDay);
    const on = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    found.push({ membershipId: person.membershipId, name: person.name, months: served, on });
  }
  return found.sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name));
};
