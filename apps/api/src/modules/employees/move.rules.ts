import { normalizeCustomValue } from "../../lib/custom-field-placement.js";

const DAY_MS = 86_400_000;

export const dayBefore = (isoDate: string) =>
  new Date(Date.parse(`${isoDate}T00:00:00.000Z`) - DAY_MS).toISOString().slice(0, 10);

export type LeaveRange = {
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
};

/** The parts of an approved leave on each side of the move, or null when none of it moves. */
export const splitLeave = (
  leave: LeaveRange,
  effectiveOn: string,
): { stays: LeaveRange | null; moves: LeaveRange } | null => {
  if (leave.endDate < effectiveOn) return null;
  if (leave.startDate >= effectiveOn) return { stays: null, moves: leave };
  return {
    stays: { ...leave, endDate: dayBefore(effectiveOn), endHalfDay: null },
    moves: { ...leave, startDate: effectiveOn, startHalfDay: null },
  };
};

export const moveDateProblem = (input: {
  effectiveOn: string;
  today: string;
  /** First day of the current stint in the entity they are leaving. */
  stintStart: string | null;
  /** Set when they worked in the new entity before. */
  lastDayInDestination: string | null;
}) => {
  if (input.effectiveOn > input.today) {
    return "The first day in the new entity cannot be in the future. Make the move on or after that day.";
  }
  if (input.stintStart && input.effectiveOn <= input.stintStart) {
    return `The first day in the new entity must be after their first day here (${input.stintStart}).`;
  }
  if (input.lastDayInDestination && input.effectiveOn <= input.lastDayInDestination) {
    return `They last worked in the new entity on ${input.lastDayInDestination}. Choose a day after that.`;
  }
  return null;
};

type Field = Parameters<typeof normalizeCustomValue>[0] & { id: string };

const nameKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/** Values whose field also exists, by name, in the new entity and is valid there. */
export const copyableCustomFields = (
  values: ReadonlyArray<{ value: string; definition: Field }>,
  target: ReadonlyArray<Field>,
) => {
  const byName = new Map(target.map((field) => [nameKey(field.label), field]));
  return values.flatMap((row) => {
    const field = byName.get(nameKey(row.definition.label));
    if (!field) return [];
    const checked = normalizeCustomValue(field, row.value);
    return "value" in checked && checked.value
      ? [{ definitionId: field.id, value: checked.value }]
      : [];
  });
};
