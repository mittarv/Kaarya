import {
  allocationMatchesCtc,
  calculateCompensation,
  type CalcLineInput,
  type CalcResult,
} from "./calculation-engine.js";

/** Calculate and reject structures that do not allocate earnings + employer contributions to CTC. */
export const reviewCompensation = (annualCtc: number, lines: CalcLineInput[]): CalcResult => {
  const calc = calculateCompensation(annualCtc, lines);
  if (!calc.ok) return calc;
  if (!allocationMatchesCtc(calc.allocationTotal, annualCtc)) {
    return {
      ok: false,
      code: "template_allocation_invalid",
      message: `Earnings plus employer contributions (${calc.allocationTotal}) do not equal CTC (${annualCtc}).`,
    };
  }
  return calc;
};

import { addDays } from "./payroll.helpers.js";

export type CompensationVersion = {
  id: string;
  status: "current" | "scheduled" | "historical";
  effectiveFrom: Date;
  effectiveTo?: Date | null;
};

export type RevisionPlan =
  | { ok: false; code: "effective_date_invalid" | "replacement_changed"; message: string }
  | {
      ok: true;
      status: "current" | "scheduled" | "historical";
      supersedesId: string | null;
      replaceVersionId?: string;
      /** A backdated version stops before the next existing version starts. */
      newEffectiveTo?: Date;
      /** Close current immediately (status → historical). */
      closeCurrentId: string | null;
      /**
       * When scheduling a future version, bound the version it follows (the latest
       * scheduled one that stays, else the current one) to the day before D, so
       * two versions never claim the same day. Statuses change only when
       * promoteDueCompensations runs on/after D.
       */
      boundPreviousId: string | null;
      boundPreviousEffectiveTo: Date | null;
      removeScheduledIds: string[];
    };

/**
 * Decide how a new compensation version interacts with current and scheduled rows.
 * Callers must apply this inside a transaction so concurrent revisions see locked rows.
 */
export const planCompensationRevision = (
  versions: CompensationVersion[],
  effectiveFrom: Date,
  today: Date,
  replaceVersionId?: string,
  keepScheduledVersions = false,
): RevisionPlan => {
  const current = versions.find((row) => row.status === "current") ?? null;
  const sameDate = versions.find((row) => row.effectiveFrom.getTime() === effectiveFrom.getTime());
  if (replaceVersionId && sameDate?.id !== replaceVersionId) {
    return {
      ok: false,
      code: "replacement_changed",
      message: "The CTC version for this date changed. Preview the correction again.",
    };
  }
  if (sameDate && !replaceVersionId) {
    return {
      ok: false,
      code: "effective_date_invalid",
      message: "A CTC version already starts on this date. Preview and confirm the replacement.",
    };
  }
  if (sameDate) {
    const next = versions
      .filter((row) => row.effectiveFrom > effectiveFrom)
      .toSorted((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime())[0];
    const nextBoundary = next ? addDays(next.effectiveFrom, -1) : undefined;
    const newEffectiveTo =
      sameDate.effectiveTo && (!nextBoundary || sameDate.effectiveTo < nextBoundary)
        ? sameDate.effectiveTo
        : nextBoundary;
    return {
      ok: true,
      status: sameDate.status,
      supersedesId: sameDate.id,
      replaceVersionId: sameDate.id,
      newEffectiveTo,
      closeCurrentId: null,
      boundPreviousId: null,
      boundPreviousEffectiveTo: null,
      removeScheduledIds: [],
    };
  }

  if (current && effectiveFrom.getTime() < current.effectiveFrom.getTime()) {
    const timeline = versions
      .filter((row) => row.status !== "scheduled")
      .toSorted((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
    const previous = timeline.findLast(
      (row) => row.effectiveFrom.getTime() < effectiveFrom.getTime(),
    );
    const next = timeline.find((row) => row.effectiveFrom.getTime() > effectiveFrom.getTime());
    const overlapsPrevious =
      previous &&
      (!previous.effectiveTo || previous.effectiveTo.getTime() >= effectiveFrom.getTime());
    return {
      ok: true,
      status: "historical",
      supersedesId: previous?.id ?? null,
      closeCurrentId: null,
      boundPreviousId: overlapsPrevious ? previous.id : null,
      boundPreviousEffectiveTo: overlapsPrevious ? addDays(effectiveFrom, -1) : null,
      newEffectiveTo: next ? addDays(next.effectiveFrom, -1) : undefined,
      removeScheduledIds: [],
    };
  }

  const isFuture = effectiveFrom.getTime() > today.getTime();
  const removeScheduled = versions.filter(
    (row) =>
      !keepScheduledVersions &&
      row.status === "scheduled" &&
      row.effectiveFrom.getTime() >= effectiveFrom.getTime(),
  );
  const keptScheduled = versions
    .filter(
      (row) => row.status === "scheduled" && row.effectiveFrom.getTime() < effectiveFrom.getTime(),
    )
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  const previous = isFuture ? (keptScheduled[0] ?? current) : null;
  const nextScheduled = keepScheduledVersions
    ? versions
        .filter((row) => row.status === "scheduled" && row.effectiveFrom > effectiveFrom)
        .toSorted((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime())[0]
    : undefined;
  return {
    ok: true,
    status: isFuture ? "scheduled" : "current",
    supersedesId: current?.id ?? null,
    closeCurrentId: current && !isFuture ? current.id : null,
    ...(nextScheduled ? { newEffectiveTo: addDays(nextScheduled.effectiveFrom, -1) } : {}),
    boundPreviousId: previous?.id ?? null,
    boundPreviousEffectiveTo: previous ? addDays(effectiveFrom, -1) : null,
    removeScheduledIds: removeScheduled.map((row) => row.id),
  };
};
