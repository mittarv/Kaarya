export const ATTENDANCE_SOURCE_MANUAL = "attendance_manual";
export const ATTENDANCE_SOURCE_PUNCH = "attendance_punch";
export const COMP_OFF_SOURCE = "comp_off_credit";

/** Days after a work date that an employee may still request regularization. */
export const DEFAULT_REGULARIZATION_WINDOW_DAYS = 7;

export const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "absent",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

export type AttendanceStatusValue = (typeof ATTENDANCE_STATUSES)[number];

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
  regularizationWindowClosed:
    "This day is outside the regularization correction window. Contact HR if you need a correction.",
  bulkConfirmRequired: "Set confirm to true to apply bulk corrections.",
  bulkReasonRequired: "A reason is required for bulk corrections.",
  recordLocked: "This attendance record is locked.",
  compOffNotFound: "Comp-off credit not found.",
  compOffSourceRequired:
    "Comp-off credit requires a verified attendance record for holiday or overtime work.",
  leaveTypeRequired: "Leave type is required.",
  amountRequired: "Amount is required.",
} as const;

/** Overnight shifts use endTime before startTime on the same calendar day (end is next day). */
export const isOvernightShift = (startTime: string, endTime: string) => endTime < startTime;
