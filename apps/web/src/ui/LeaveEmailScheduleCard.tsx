import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";

const DEFAULT_TIMES = ["11:00", "23:00"];

const formatClock = (value: string) => {
  const [hourText, minute] = value.split(":");
  const hour = Number(hourText);
  const suffix = hour >= 12 ? "PM" : "AM";
  const twelve = hour % 12 || 12;
  return `${twelve}:${minute} ${suffix}`;
};

export const leaveEmailCheckLabel = (times: string[]) => {
  const labels = times.map(formatClock);
  if (labels.length === 1) return labels[0];
  return `${labels[0]} and ${labels[1]}`;
};

export default function LeaveEmailScheduleCard({ canEdit }: { canEdit: boolean }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [times, setTimes] = useState<string[]>(DEFAULT_TIMES);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void api<{ success: true; data: { pollTimes?: string[] } }>("/api/org/leave-by-email/settings")
      .then(({ data }) => {
        if (!active) return;
        const saved = (data.pollTimes ?? []).filter(Boolean);
        setTimes(saved.length ? saved.slice(0, 2) : DEFAULT_TIMES);
      })
      .catch((error: unknown) => {
        if (active) {
          showError(
            "Could not load leave email check times",
            error instanceof Error ? error.message : undefined,
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showError]);

  const save = async () => {
    const chosen = times.filter(Boolean);
    if (!chosen.length || chosen.length > 2) {
      showError("Choose one or two check times");
      return;
    }
    if (chosen.length === 2 && chosen[0] === chosen[1]) {
      showError("Choose two different check times");
      return;
    }
    setSaving(true);
    try {
      const response = await api<{ success: true; data: { pollTimes: string[] } }>(
        "/api/org/leave-by-email/schedule",
        { method: "PATCH", body: JSON.stringify({ pollTimes: chosen }) },
      );
      setTimes(response.data.pollTimes);
      showSuccess(
        "Check times saved",
        `Kaarya reads the leave mailbox at ${leaveEmailCheckLabel(response.data.pollTimes)}.`,
      );
    } catch (error) {
      showError(
        "Could not save check times",
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="leave-auto-approval-card" aria-label="Leave email check times">
      <div className="leave-auto-approval-header">
        <div className="leave-auto-approval-title">
          <Clock3 size={18} className="leave-auto-approval-icon" aria-hidden />
          <h3>Leave email check times</h3>
        </div>
        <p className="leave-auto-approval-desc">
          Kaarya reads the leave mailbox at these times in this entity&apos;s timezone. Choose one
          time, or add a second. If nothing else is saved, checks run at 11:00 AM and 11:00 PM.
        </p>
      </div>
      {loading ? <p>Loading check times…</p> : null}
      {!loading ? (
        <div className="leave-email-time-row">
          <label>
            <span>First check</span>
            <input
              type="time"
              value={times[0] ?? "11:00"}
              disabled={!canEdit || saving}
              onChange={(event) =>
                setTimes((current) => [event.target.value, ...current.slice(1)].slice(0, 2))
              }
            />
          </label>
          {times.length > 1 ? (
            <label>
              <span>Second check</span>
              <input
                type="time"
                value={times[1] ?? "23:00"}
                disabled={!canEdit || saving}
                onChange={(event) =>
                  setTimes((current) => [current[0] || "11:00", event.target.value])
                }
              />
            </label>
          ) : null}
          {canEdit ? (
            <div className="leave-email-time-actions">
              {times.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => setTimes((current) => [current[0] || "11:00"])}
                >
                  Use one time
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => setTimes((current) => [current[0] || "11:00", "23:00"])}
                >
                  Add a second time
                </Button>
              )}
              <Button type="button" disabled={saving} onClick={() => void save()}>
                {saving ? "Saving…" : "Save times"}
              </Button>
            </div>
          ) : (
            <p>Checks run at {leaveEmailCheckLabel(times)}.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
