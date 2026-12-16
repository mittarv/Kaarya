import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { api } from "../lib/api";

type AverageHours = {
  averageMinutes: number | null;
  daysCounted: number;
  shiftMinutes: number | null;
  belowShift: boolean;
};

const pad2 = (value: number) => String(value).padStart(2, "0");

export const formatWorkedMinutes = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${pad2(minutes % 60)}m`;

type AverageHoursQuery = {
  /** Omit for the signed-in employee. */
  membershipId?: string;
  scope?: "team";
  year: number;
  /** 0-based, like Date#getMonth. */
  month: number;
  refreshKey?: number;
};

/** Average hours per completed working day in the month; null data while loading. */
export function useAverageHours({
  membershipId,
  scope,
  year,
  month,
  refreshKey = 0,
}: AverageHoursQuery) {
  const [data, setData] = useState<AverageHours | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const from = `${year}-${pad2(month + 1)}-01`;
    const to = `${year}-${pad2(month + 1)}-${pad2(new Date(year, month + 1, 0).getDate())}`;
    setData(null);
    setFailed(false);
    const params = new URLSearchParams({ from, to });
    if (membershipId) params.set("membershipId", membershipId);
    if (scope) params.set("scope", scope);
    api<{ success: true; data: AverageHours }>(`/api/org/attendance/average-hours?${params}`)
      .then((body) => {
        if (active) setData(body.data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [membershipId, scope, year, month, refreshKey]);

  return { data, failed };
}

/** Average hours per completed working day in the selected month. */
export default function AverageWorkingHoursCard({
  compact = false,
  showShiftWarning,
  ...query
}: AverageHoursQuery & { compact?: boolean; showShiftWarning: boolean }) {
  const { year, month } = query;
  const { data, failed } = useAverageHours(query);

  return (
    <div className={compact ? "average-hours-card is-compact" : "card average-hours-card"}>
      <h2>Average Working Hours</h2>
      {failed ? (
        <p className="muted">Unable to load working hours.</p>
      ) : !data ? (
        <p className="muted">Loading…</p>
      ) : data.averageMinutes === null ? (
        <p className="muted">No completed working days in this month yet.</p>
      ) : (
        <>
          <p className="average-hours-value">
            {formatWorkedMinutes(data.averageMinutes)}
            <span className="muted"> / day</span>
          </p>
          {compact ? (
            <p className="muted">
              {new Date(year, month, 1).toLocaleString("en-US", { month: "long", year: "numeric" })}
            </p>
          ) : (
            <p className="muted">
              Across {data.daysCounted} worked {data.daysCounted === 1 ? "day" : "days"}. Leave,
              absences and days without a check-out are not included.
            </p>
          )}
          {showShiftWarning && data.belowShift && data.shiftMinutes !== null ? (
            <p className="average-hours-warning" role="status">
              <TriangleAlert size={16} aria-hidden />
              Below the {formatWorkedMinutes(data.shiftMinutes)} shift.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
