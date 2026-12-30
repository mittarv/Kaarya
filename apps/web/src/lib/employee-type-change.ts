import type { OffboardBlocker } from "./types";
import type { LeaveTreatment } from "../ui/LeaveTreatmentChoice";

type Snapshot = {
  type: string | null;
  department: string | null;
  jobTitle: string | null;
  shift: string | null;
};

export type ChangeReview = {
  /** The date is still ahead, so the change waits for it. */
  future: boolean;
  blockers: OffboardBlocker[];
  before: Snapshot;
  after: Snapshot;
  noticeDays: { before: number; after: number };
  leave: Array<{
    leaveTypeId: string;
    name: string;
    balance: string;
    after: string;
    /** The new type does not have this leave. */
    ends: boolean;
    /** Its balance needs another leave type, or a "do not carry". */
    needsTarget: boolean;
  }>;
};

export type TypeChange = {
  id: string;
  effectiveOn: string;
  status: "scheduled" | "applied" | "cancelled";
  from: string | null;
  to: string;
  leaveTreatment: LeaveTreatment;
  reason: string;
  /** What stopped it on the day, until that is fixed. */
  failure: string | null;
  changedBy: string | null;
};

/** The choice "Do not carry", which is an answer. Empty text is not. */
export const NO_TARGET = "none";

export type ChangeForm = {
  employmentType: string;
  effectiveOn: string;
  designationId: string;
  leaveTreatment: LeaveTreatment | "";
  leaveTargets: Record<string, string>;
  reason: string;
};

export const emptyChangeForm = (designationId: string, effectiveOn: string): ChangeForm => ({
  employmentType: "",
  effectiveOn,
  designationId,
  leaveTreatment: "",
  leaveTargets: {},
  reason: "",
});

/** What stops the form from going on, or null. The server checks everything again. */
export const changeFormProblem = (form: ChangeForm, review: ChangeReview | null): string | null => {
  if (!form.employmentType) return "Choose the new employee type.";
  if (!form.effectiveOn) return "Choose the date it starts.";
  if (review?.leave.length && !form.leaveTreatment) return "Choose what happens to their leave.";
  const open =
    form.leaveTreatment === "carry"
      ? review?.leave.find((row) => row.needsTarget && !form.leaveTargets[row.leaveTypeId])
      : undefined;
  if (open) return `Choose what happens to their ${open.name} balance.`;
  if (!form.reason.trim()) return "Enter a reason.";
  return null;
};

/** What the review and the change are asked with. An unchanged role is null, so it stays as it is. */
export const changeRequest = (form: ChangeForm, person: { designationId: string }) => ({
  employmentType: form.employmentType,
  effectiveOn: form.effectiveOn,
  designationId: form.designationId === person.designationId ? null : form.designationId || null,
  // Before the choice is made, the review shows what carrying forward would do.
  leaveTreatment: form.leaveTreatment || ("carry" as const),
  leaveTargets: Object.entries(form.leaveTargets)
    .filter(([, to]) => to)
    .map(([leaveTypeId, to]) => ({ leaveTypeId, toLeaveTypeId: to === NO_TARGET ? null : to })),
});

const BLOCKER_LINKS: Record<string, { section: string; label: string }> = {
  no_shift: { section: "leave?tab=configuration", label: "Open configuration" },
  no_leave_days: { section: "leave?tab=configuration", label: "Open configuration" },
  pending_leave: { section: "approvals?pane=leave", label: "Open approvals" },
  move_scheduled: { section: "people?tab=move", label: "Open moves" },
  locked_period: { section: "payroll-locks", label: "Open payroll locks" },
};

/** Where a blocker is fixed. Null for what is fixed in this window. */
export const changeBlockerLink = (id: string) => BLOCKER_LINKS[id] ?? null;
