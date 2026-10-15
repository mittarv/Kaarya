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

export type OpenCompensationVersion = {
  id: string;
  status: "current" | "scheduled";
  effectiveFrom: Date;
};

export type RevisionPlan =
  | { ok: false; code: "effective_date_invalid"; message: string }
  | {
      ok: true;
      status: "current" | "scheduled";
      supersedesId: string | null;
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
  versions: OpenCompensationVersion[],
  effectiveFrom: Date,
  today: Date,
): RevisionPlan => {
  const current = versions.find((row) => row.status === "current") ?? null;
  if (current && effectiveFrom.getTime() <= current.effectiveFrom.getTime()) {
    return {
      ok: false,
      code: "effective_date_invalid",
      message: "Effective date must be after the current version start date.",
    };
  }

  const isFuture = effectiveFrom.getTime() > today.getTime();
  const removeScheduled = versions.filter(
    (row) => row.status === "scheduled" && row.effectiveFrom.getTime() >= effectiveFrom.getTime(),
  );
  const keptScheduled = versions
    .filter(
      (row) => row.status === "scheduled" && row.effectiveFrom.getTime() < effectiveFrom.getTime(),
    )
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  const previous = isFuture ? (keptScheduled[0] ?? current) : null;
  return {
    ok: true,
    status: isFuture ? "scheduled" : "current",
    supersedesId: current?.id ?? null,
    closeCurrentId: current && !isFuture ? current.id : null,
    boundPreviousId: previous?.id ?? null,
    boundPreviousEffectiveTo: previous ? addDays(effectiveFrom, -1) : null,
    removeScheduledIds: removeScheduled.map((row) => row.id),
  };
};
