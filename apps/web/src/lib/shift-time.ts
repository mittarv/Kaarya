import { formatDmy } from "./dates";

export const IDENTICAL_SHIFT_TIMES_MESSAGE = "Start time and end time cannot be the same.";
export const DUPLICATE_SHIFT_TIMINGS_MESSAGE =
  "A shift with these timings already exists. Please choose different shift timings.";
export const DUPLICATE_SHIFT_NAME_MESSAGE = "A shift with this name already exists.";
export const DUPLICATE_SHIFT_CODE_MESSAGE = "A shift with this code already exists.";

const normalizeShiftNameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export const formatShiftTime = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const hours24 = Number.parseInt(match[1]!, 10);
  const minutes = match[2]!;
  if (!Number.isFinite(hours24) || hours24 < 0 || hours24 > 23) return value;
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${String(hours12).padStart(2, "0")}:${minutes} ${period}`;
};

/** "28 Dec 2026, 06:30 PM", whatever the computer's own clock format is. */
export const formatDateTime12 = (value: string | Date, seconds = false) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${formatDmy(date)}, ${date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" as const } : {}),
  })}`;
};

export const hasDuplicateShiftTiming = (
  shifts: ReadonlyArray<{ id: string; startTime: string; endTime: string }>,
  startTime: string,
  endTime: string,
  editingShiftId: string | null = null,
) =>
  shifts.some(
    (item) =>
      item.id !== editingShiftId && item.startTime === startTime && item.endTime === endTime,
  );

export const validateShiftFormInput = (
  shifts: ReadonlyArray<{
    id: string;
    name: string;
    code: string;
    startTime: string;
    endTime: string;
  }>,
  input: { name: string; code: string; startTime: string; endTime: string },
  editingShiftId: string | null = null,
): string | null => {
  if (input.startTime === input.endTime) {
    return IDENTICAL_SHIFT_TIMES_MESSAGE;
  }
  const otherShifts = shifts.filter((item) => item.id !== editingShiftId);
  const nameKey = normalizeShiftNameKey(input.name);
  if (otherShifts.some((item) => normalizeShiftNameKey(item.name) === nameKey)) {
    return DUPLICATE_SHIFT_NAME_MESSAGE;
  }
  const codeKey = input.code.trim().toUpperCase();
  if (otherShifts.some((item) => item.code.trim().toUpperCase() === codeKey)) {
    return DUPLICATE_SHIFT_CODE_MESSAGE;
  }
  if (hasDuplicateShiftTiming(shifts, input.startTime, input.endTime, editingShiftId)) {
    return DUPLICATE_SHIFT_TIMINGS_MESSAGE;
  }
  return null;
};
