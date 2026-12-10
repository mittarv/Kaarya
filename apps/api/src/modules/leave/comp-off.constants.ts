export const COMP_OFF_DAY_PORTIONS = ["full", "half"] as const;
export type CompOffDayPortion = (typeof COMP_OFF_DAY_PORTIONS)[number];

export const COMP_OFF_AMOUNTS: Record<CompOffDayPortion, string> = {
  full: "1.00",
  half: "0.50",
};

/** Ledger source for the row that removes an expired credit's unused days. */
export const COMP_OFF_EXPIRY_SOURCE = "comp_off_expiry";

export const COMP_OFF_MESSAGES = {
  notConfigured:
    "Comp off isn't set up for your organization yet. Ask HR to turn on comp off for a leave type.",
  futureDate: "Comp off can only be requested for a day you have already worked.",
  tooOld: (days: number) =>
    `This day is older than the ${days}-day comp-off validity, so it can no longer be claimed.`,
  leaveOnDay: "You have leave on this day, so it can't be claimed as comp off.",
  duplicate: "Comp off has already been requested for this day.",
  notFound: "Comp-off request not found.",
  notPending: "Only pending comp-off requests can be approved or rejected.",
  notCancellable: "Only pending comp-off requests can be withdrawn.",
  selfReview: "You cannot approve or reject your own comp-off request.",
  expiredBeforeApproval: (expiresOn: string) =>
    `This comp off would have expired on ${expiresOn}, so it can't be approved now.`,
  reasonRequired: "Add remarks for your approver.",
  proofNotAttachable: "Proof can only be attached to a pending comp-off request.",
  proofNotFound: "No proof was attached to this comp-off request.",
  rejectNoteRequired: "Add a reason so the employee knows why it was rejected.",
} as const;
