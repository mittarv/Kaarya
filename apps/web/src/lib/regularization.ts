import { localTodayIso } from "./leave";

/** Matches DEFAULT_REGULARIZATION_WINDOW_DAYS in the API. */
export const REGULARIZATION_WINDOW_DAYS = 7;

const shiftIsoDate = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** Days an employee may still correct: the last week up to and including today. */
export const regularizationDateBounds = (today: string = localTodayIso()) => ({
  min: shiftIsoDate(today, -(REGULARIZATION_WINDOW_DAYS - 1)),
  max: today,
});

/** Combine a picked day and a wall-clock time into the ISO instant the API expects. */
export const proposedInstant = (workDate: string, time: string): string | null => {
  if (!workDate || !time) return null;
  const local = new Date(`${workDate}T${time}`);
  return Number.isNaN(local.getTime()) ? null : local.toISOString();
};
