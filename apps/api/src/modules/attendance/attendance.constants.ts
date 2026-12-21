export const ATTENDANCE_SOURCE_MANUAL = "attendance_manual";
export const ATTENDANCE_SOURCE_PUNCH = "attendance_punch";
export const ATTENDANCE_SOURCE_MISSED_CHECKOUT = "missed_checkout";
export const BIOMETRIC_CHECKOUT_REQUIRED = "Check out using a biometric device.";
export const COMP_OFF_SOURCE = "comp_off_credit";

/** Days after a work date that an employee may still request regularization. */
export const DEFAULT_REGULARIZATION_WINDOW_DAYS = 7;

/**
 * "absent" stays in the database enum for old rows but is never written: a working day
 * that has passed without a check-in is recorded as on_leave with no leave request.
 */
export const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

export type AttendanceStatusValue = (typeof ATTENDANCE_STATUSES)[number];

/**
 * Statuses an employee may propose. Leave, holidays and weekly offs come from their own
 * modules; approving them here would bypass leave balances and the holiday calendar.
 */
export const REGULARIZATION_STATUSES = ["present", "late", "half_day"] as const;

/**
 * Holidays, weekly offs and days covered by an approved leave request never need a
 * correction. A day marked on leave only because nobody checked in can be corrected.
 */
export const isCorrectableDay = (record: { status: string; leaveRequestId: string | null }) =>
  record.status !== "holiday" && record.status !== "weekly_off" && !record.leaveRequestId;

export const ATTENDANCE_MESSAGES = {
  fieldsInvalid: "Check the highlighted fields and try again.",
  recordNotFound: "Attendance record not found.",
  membershipInactive: "Attendance cannot be recorded for an inactive or terminated employee.",
  payrollLocked: "These dates fall in a locked payroll period.",
  payrollOverrideRequired: "A reason is required to override a locked payroll period.",
  punchComplete: "You have already checked in and out for today.",
  regularizationNotFound: "Regularization request not found.",
  regularizationNotPending: "Only pending regularizations can be decided.",
  regularizationFutureDate: "You can only request a correction for today or an earlier day.",
  regularizationNotNeeded:
    "No correction is needed for a holiday, weekly off, or approved leave day.",
  regularizationWindowClosed:
    "This day is outside the regularization correction window. Contact HR if you need a correction.",
  bulkConfirmRequired: "Set confirm to true to apply bulk corrections.",
  bulkReasonRequired: "A reason is required for bulk corrections.",
  missedCheckoutReasonRequired: "Enter a reason for the missed check-out.",
  recordLocked: "This attendance record is locked.",
  compOffNotFound: "Comp-off credit not found.",
  compOffSourceRequired:
    "Comp-off credit requires a verified attendance record for holiday or overtime work.",
  leaveTypeRequired: "Leave type is required.",
  amountRequired: "Amount is required.",
} as const;

/** Overnight shifts use endTime before startTime on the same calendar day (end is next day). */
export const isOvernightShift = (startTime: string, endTime: string) => endTime < startTime;
