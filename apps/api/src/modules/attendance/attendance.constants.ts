export const ATTENDANCE_SOURCE_MANUAL = "attendance_manual";
export const ATTENDANCE_SOURCE_PUNCH = "attendance_punch";
export const COMP_OFF_SOURCE = "comp_off_credit";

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
  bulkConfirmRequired: "Set confirm to true to apply bulk corrections.",
  bulkReasonRequired: "A reason is required for bulk corrections.",
  recordLocked: "This attendance record is locked.",
  compOffNotFound: "Comp-off credit not found.",
  leaveTypeRequired: "Leave type is required.",
  amountRequired: "Amount is required.",
} as const;

/** Overnight shifts use endTime before startTime on the same calendar day (end is next day). */
export const isOvernightShift = (startTime: string, endTime: string) => endTime < startTime;
