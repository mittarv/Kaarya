/** First problem with the missed check-out form, or null when it can be saved. */
export const missedCheckoutFormError = (form: { checkOutTime: string; reason: string }) => {
  if (!form.checkOutTime) return "Enter your actual check-out time.";
  if (!form.reason.trim()) return "Enter a reason for the missed check-out.";
  return null;
};

/** The day's first check-in, plus the open session's start when a later session is the one left open. */
export const missedCheckoutCheckIns = (record: { checkIn: string | null }, openCheckIn: string) => {
  const dayCheckIn = record.checkIn ?? openCheckIn;
  return {
    dayCheckIn,
    openSessionStart: Date.parse(dayCheckIn) === Date.parse(openCheckIn) ? null : openCheckIn,
  };
};

/** Days left to fix it, today included; null when unknown. */
export const missedCheckoutDaysLeft = (fixBy: string | undefined, today: string) => {
  if (!fixBy) return null;
  const days = (Date.parse(`${fixBy}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return Math.max(0, days + 1);
};

export const missedCheckoutPunchLabel = (status: string) => {
  if (status === "processed") return "Counted";
  if (status === "pending") return "Waiting";
  return "Not counted";
};
