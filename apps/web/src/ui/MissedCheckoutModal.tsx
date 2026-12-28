import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { expectedMissedCheckoutDate, todayInTimeZone } from "../lib/attendance-time";
import { formatDmy } from "../lib/dates";
import {
  missedCheckoutCheckIns,
  missedCheckoutDaysLeft,
  missedCheckoutFormError,
  missedCheckoutPunchLabel,
  missedCheckoutTime,
} from "../lib/missed-checkout";
import { formatShiftTime } from "../lib/shift-time";
import type { MissedCheckoutPrompt } from "../lib/types";
import FormModal from "./FormModal";
import Select from "./Select";

const twoDigitOptions = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => {
    const value = String(from + index).padStart(2, "0");
    return { value, label: value };
  });
const HOUR_OPTIONS = twoDigitOptions(1, 12);
const MINUTE_OPTIONS = twoDigitOptions(0, 59);
const PERIOD_OPTIONS = ["AM", "PM"].map((value) => ({ value, label: value }));

type Props = {
  prompt: MissedCheckoutPrompt | null;
  onSubmitted: () => Promise<void> | void;
};

const zonedWallTimeToIso = (date: string, time: string, timeZone: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day!, hour!, minute!, 0));
  if (Number.isNaN(utc.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone.trim() || "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(utc);
    const read = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value ?? "0");
    const zonedAsUtc = Date.UTC(
      read("year"),
      read("month") - 1,
      read("day"),
      read("hour"),
      read("minute"),
      read("second"),
    );
    return new Date(utc.getTime() - (zonedAsUtc - utc.getTime())).toISOString();
  } catch {
    const local = new Date(`${date}T${time}`);
    return Number.isNaN(local.getTime()) ? null : local.toISOString();
  }
};

const formatClock = (iso: string, timeZone: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return date.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timeZone.trim() || undefined,
    });
  } catch {
    return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  }
};

export default function MissedCheckoutModal({ prompt, onSubmitted }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [checkOutDate, setCheckOutDate] = useState("");
  const [hour, setHour] = useState("");
  const [minute, setMinute] = useState("");
  const [period, setPeriod] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const recordId = prompt?.record.id ?? "";
  const workDate = prompt?.record.workDate ?? "";
  const expectedDate = workDate
    ? expectedMissedCheckoutDate(workDate, prompt?.record.shiftType)
    : "";

  // Reset only for a different record, so a background re-check does not wipe what was typed.
  useEffect(() => {
    if (!recordId) return;
    setCheckOutDate(expectedDate);
    // Left empty on purpose: a pre-filled shift end gets saved as if the employee entered it.
    setHour("");
    setMinute("");
    setPeriod("");
    setReason("");
    setError("");
  }, [recordId, expectedDate]);

  if (!prompt) {
    return null;
  }

  const shift = prompt.record.shiftType;
  const shiftHours =
    shift?.startTime && shift.endTime
      ? `${formatShiftTime(shift.startTime.slice(0, 5))} – ${formatShiftTime(shift.endTime.slice(0, 5))}`
      : "";

  const { dayCheckIn, openSessionStart } = missedCheckoutCheckIns(
    prompt.record,
    prompt.openCheckIn,
  );
  const daysLeft = missedCheckoutDaysLeft(prompt.fixBy, todayInTimeZone(prompt.timeZone));
  const punches = prompt.punches ?? [];

  const onSubmit = async () => {
    const checkOutTime = missedCheckoutTime(hour, minute, period);
    const trimmedReason = reason.trim();
    const formError = missedCheckoutFormError({ checkOutTime, reason });
    if (formError || !checkOutDate) {
      setError(formError ?? "Enter your actual check-out date and time.");
      return;
    }
    const iso = zonedWallTimeToIso(checkOutDate, checkOutTime, prompt.timeZone);
    if (!iso) {
      setError("Enter a valid check-out date and time.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await api("/api/org/attendance/missed-checkout", {
        method: "POST",
        body: JSON.stringify({
          attendanceRecordId: prompt.record.id,
          checkOut: iso,
          reason: trimmedReason,
        }),
      });
      showSuccess(`Check-out recorded for ${formatDmy(workDate)}.`);
      await onSubmitted();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not save missed check-out. Try again.";
      setError(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      className="missed-checkout-modal"
      title="Complete missed check-out"
      description={
        prompt.remainingCount > 1
          ? `You have ${prompt.remainingCount} missed check-outs to complete before continuing (oldest first).`
          : "Enter your actual check-out time for the previous working day to continue."
      }
      icon={<Clock size={18} aria-hidden />}
      submitLabel={busy ? "Saving…" : "Save check-out"}
      busy={busy}
      hideCancel
      hideCloseButton
      pinned
      portal
      onClose={() => undefined}
      onSubmit={onSubmit}
    >
      <dl className="missed-checkout-facts">
        <div>
          <dt>Work date</dt>
          <dd>{formatDmy(workDate)}</dd>
        </div>
        <div>
          <dt>Check-in</dt>
          <dd>{formatClock(dayCheckIn, prompt.timeZone)}</dd>
        </div>
        {openSessionStart ? (
          <div>
            <dt>Open since</dt>
            <dd>{formatClock(openSessionStart, prompt.timeZone)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{shift?.name ?? "Shift"}</dt>
          <dd>{shift ? shiftHours || "—" : "No shift assigned"}</dd>
        </div>
        {daysLeft !== null ? (
          <div>
            <dt>Fix by</dt>
            <dd>
              {formatDmy(prompt.fixBy ?? "")}{" "}
              <span>({daysLeft === 1 ? "last day" : `${daysLeft} days left`})</span>
            </dd>
          </div>
        ) : null}
      </dl>

      {punches.length ? (
        <div className="policy-form-field">
          <span>Device punches that day</span>
          <ul className="missed-checkout-punches">
            {punches.map((punch, index) => (
              <li key={`${punch.punchedAt}-${index}`}>
                {formatClock(punch.punchedAt, prompt.timeZone)} ·{" "}
                {missedCheckoutPunchLabel(punch.status)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="missed-checkout-when">
        <label className="policy-form-field">
          <span>Check-out date</span>
          <input type="text" value={formatDmy(checkOutDate)} readOnly aria-readonly="true" />
        </label>

        <div className="field" role="group" aria-label="Check-out time">
          <span>
            Check-out time <span className="req">*</span>
          </span>
          <div className="missed-checkout-time">
            <Select
              aria-label="Hour"
              placeholder="Hour"
              value={hour}
              onChange={setHour}
              options={HOUR_OPTIONS}
              searchPlaceholder="Type"
              disabled={busy}
            />
            <Select
              aria-label="Minutes"
              placeholder="Min"
              value={minute}
              onChange={setMinute}
              options={MINUTE_OPTIONS}
              searchPlaceholder="Type"
              disabled={busy}
            />
            <Select
              aria-label="AM or PM"
              placeholder="AM/PM"
              value={period}
              onChange={setPeriod}
              options={PERIOD_OPTIONS}
              disabled={busy}
            />
          </div>
        </div>
      </div>

      <label className="policy-form-field">
        <span>Reason</span>
        <textarea
          rows={3}
          maxLength={500}
          placeholder="Explain why you missed checking out (optional)…"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>

      {error ? (
        <p role="alert" className="missed-checkout-error">
          {error}
        </p>
      ) : null}
    </FormModal>
  );
}
