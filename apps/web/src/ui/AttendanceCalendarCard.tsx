import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";

export type CalendarAttendanceRecord = {
  id: string;
  membershipId?: string;
  workDate: string;
  status: string;
  checkIn?: string | null;
  checkOut?: string | null;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  workedMinutes?: number;
};

export type CalendarLeaveRequest = {
  id: string;
  membershipId?: string;
  startDate: string;
  endDate: string;
  status: string;
  isHalfDay?: boolean;
  halfDayPortion?: string | null;
  reason?: string | null;
  leaveType?: { id: string; name: string; color?: string | null } | null;
};

export type DayLeave = {
  type: string;
  reason: string;
  portion: "am" | "pm" | null;
};

export const formatDmy = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}-${m}-${y}`;
};

export const formatDisplayDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

export const formatTime = (iso?: string | null) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
};

export const formatDuration = (minutes?: number) => {
  if (!minutes || minutes <= 0) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
};

const dateOnly = (value: string) => value.slice(0, 10);

const halfPortion = (row: CalendarLeaveRequest, iso: string): "am" | "pm" | null => {
  if (!row.isHalfDay) return null;
  if (row.halfDayPortion === "am" || row.halfDayPortion === "pm") return row.halfDayPortion;
  if (dateOnly(row.startDate) === dateOnly(row.endDate) && iso === dateOnly(row.startDate)) {
    return "am";
  }
  return null;
};

export const leaveOnDay = (rows: CalendarLeaveRequest[], iso: string): DayLeave | null => {
  const match = rows.find((row) => {
    if (row.status !== "approved") return false;
    return iso >= dateOnly(row.startDate) && iso <= dateOnly(row.endDate);
  });
  if (!match) return null;
  return {
    type: match.leaveType?.name ?? "Leave",
    reason: match.reason?.trim() ?? "",
    portion: halfPortion(match, iso),
  };
};

export const eventsForDay = (
  record: CalendarAttendanceRecord | undefined,
  holidayName: string,
  leave: DayLeave | null,
) => {
  const status = record?.status;
  const isHoliday = Boolean(holidayName) || status === "holiday";
  const portion = leave?.portion ?? null;
  const isHalfDay = !isHoliday && (status === "half_day" || (!status && Boolean(portion)));
  const isLeave =
    !isHoliday &&
    !isHalfDay &&
    (status === "on_leave" || status === "leave" || (!status && Boolean(leave) && !portion));
  const isPresent =
    !isHoliday &&
    !isHalfDay &&
    !isLeave &&
    (status === "present" || status === "working" || status === "late");

  const events: Array<{ label: string; value: string }> = [];
  if (isHoliday) events.push({ label: "Holiday", value: holidayName || "Holiday" });
  if (leave && (isLeave || isHalfDay)) {
    events.push({ label: portion ? "Half day" : "Leave", value: leave.type });
  } else if (isHalfDay) {
    events.push({ label: "Half day", value: "Half day" });
  } else if (isLeave) {
    events.push({ label: "Leave", value: "Leave" });
  } else if (isPresent) {
    events.push({ label: "Status", value: "Working" });
  }

  const mark = isHoliday
    ? "is-holiday"
    : isHalfDay
      ? portion === "pm"
        ? "is-half-pm"
        : "is-half-am"
      : isLeave
        ? "is-leave"
        : isPresent
          ? "is-present"
          : "";
  return { mark, events };
};

export default function AttendanceCalendarCard({
  calMonth,
  onChangeMonth,
  selectedDay,
  onSelectDay,
  todayKey,
  recordsByDate,
  holidayByDate,
  leaveRequests,
  busy = false,
  neutralMode = false,
}: {
  calMonth: { year: number; month: number };
  onChangeMonth: (next: { year: number; month: number }) => void;
  selectedDay: string;
  onSelectDay: (iso: string) => void;
  todayKey: string;
  recordsByDate: Map<string, CalendarAttendanceRecord>;
  holidayByDate: Map<string, string>;
  leaveRequests: CalendarLeaveRequest[];
  busy?: boolean;
  neutralMode?: boolean;
}) {
  const calLaneRef = useRef<HTMLDivElement | null>(null);
  const [calTip, setCalTip] = useState<{ text: string; left: number } | null>(null);

  const firstWeekday = new Date(calMonth.year, calMonth.month, 1).getDay();
  const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
  const prevMonthDaysCount = new Date(calMonth.year, calMonth.month, 0).getDate();
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const trailingCount = totalCells - (firstWeekday + daysInMonth);

  const selectedRecord = recordsByDate.get(selectedDay);
  const selectedHoliday = holidayByDate.get(selectedDay) ?? "";
  const selectedLeave = leaveOnDay(leaveRequests, selectedDay);
  const selectedFacts = eventsForDay(selectedRecord, selectedHoliday, selectedLeave);

  return (
    <div className={`att-card-box${busy ? " is-busy" : ""}`}>
      <div className="att-cal-header">
        <div className="att-cal-header-title">
          <span className="att-cal-month-name">
            {new Date(calMonth.year, calMonth.month, 1).toLocaleString("en-US", {
              month: "long",
            })}
          </span>
          <span className="att-cal-year">{calMonth.year}</span>
        </div>
        <div className="att-cal-nav">
          {selectedDay !== todayKey ||
          calMonth.year !== Number(todayKey.slice(0, 4)) ||
          calMonth.month !== Number(todayKey.slice(5, 7)) - 1 ? (
            <button
              type="button"
              className="att-cal-today-btn"
              onClick={() => {
                onChangeMonth({
                  year: Number(todayKey.slice(0, 4)),
                  month: Number(todayKey.slice(5, 7)) - 1,
                });
                onSelectDay(todayKey);
                setCalTip(null);
              }}
            >
              <RotateCcw size={14} aria-hidden />
              Reset
            </button>
          ) : null}
          <button
            type="button"
            className="att-cal-nav-btn"
            aria-label="Previous month"
            onClick={() => {
              setCalTip(null);
              const d = new Date(calMonth.year, calMonth.month - 1, 1);
              onChangeMonth({ year: d.getFullYear(), month: d.getMonth() });
            }}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="att-cal-nav-btn"
            aria-label="Next month"
            onClick={() => {
              setCalTip(null);
              const d = new Date(calMonth.year, calMonth.month + 1, 1);
              onChangeMonth({ year: d.getFullYear(), month: d.getMonth() });
            }}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      </div>

      <div className="att-cal-tip-lane" ref={calLaneRef}>
        {calTip ? (
          <div className="att-cal-tip is-open" style={{ left: calTip.left }} role="tooltip">
            {calTip.text}
          </div>
        ) : null}
      </div>

      <div className="att-cal-grid-new" onMouseLeave={() => setCalTip(null)}>
        {["S", "M", "T", "W", "T", "F", "S"].map((dow, idx) => (
          <div key={`dow-${idx}`} className="att-cal-dow" onMouseEnter={() => setCalTip(null)}>
            {dow}
          </div>
        ))}

        {Array.from({ length: firstWeekday }).map((_, i) => {
          const dayNum = prevMonthDaysCount - firstWeekday + 1 + i;
          return (
            <div
              key={`prev-${dayNum}`}
              className="att-cal-cell is-other-month"
              onMouseEnter={() => setCalTip(null)}
            >
              <span>{dayNum}</span>
            </div>
          );
        })}

        {Array.from({ length: daysInMonth }).map((_, i) => {
          const day = i + 1;
          const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const holidayName = holidayByDate.get(iso) ?? "";
          const facts = neutralMode
            ? {
                mark: holidayName ? "is-holiday" : "",
                events: holidayName ? [{ label: "Holiday", value: holidayName }] : [],
              }
            : eventsForDay(recordsByDate.get(iso), holidayName, leaveOnDay(leaveRequests, iso));
          const isToday = iso === todayKey;
          const selected = iso === selectedDay;

          const tipText = facts.events
            .map((event) =>
              event.value && event.value !== event.label
                ? `${event.label}: ${event.value}`
                : event.value || event.label,
            )
            .join(" · ");

          return (
            <button
              key={iso}
              type="button"
              className={`att-cal-cell${facts.mark ? ` ${facts.mark}` : ""}${isToday ? " is-today" : ""}${selected ? " is-selected" : ""}`}
              aria-pressed={selected}
              onClick={() => onSelectDay(iso)}
              onMouseEnter={(event) => {
                if (neutralMode || !tipText || !calLaneRef.current) {
                  setCalTip(null);
                  return;
                }
                const lane = calLaneRef.current.getBoundingClientRect();
                const cell = event.currentTarget.getBoundingClientRect();
                const center = cell.left + cell.width / 2 - lane.left;
                const half = Math.min(120, Math.max(40, tipText.length * 3.5));
                const left = Math.max(half, Math.min(lane.width - half, center));
                setCalTip({ text: tipText, left });
              }}
            >
              <span>{day}</span>
            </button>
          );
        })}

        {Array.from({ length: trailingCount }).map((_, i) => (
          <div
            key={`next-${i + 1}`}
            className="att-cal-cell is-other-month"
            onMouseEnter={() => setCalTip(null)}
          >
            <span>{i + 1}</span>
          </div>
        ))}
      </div>

      <div
        className="att-cal-legend"
        style={{
          marginTop: "0.75rem",
          display: "flex",
          flexWrap: "wrap",
          gap: "0.75rem",
          fontSize: "0.78rem",
        }}
      >
        {!neutralMode ? (
          <>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
              <span
                className="att-cal-dot is-present"
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "#10b981",
                  display: "inline-block",
                }}
              />
              Working
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
              <span
                className="att-cal-dot is-half-am"
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "#f59e0b",
                  display: "inline-block",
                }}
              />
              Half day
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
              <span
                className="att-cal-dot is-leave"
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "#ef4444",
                  display: "inline-block",
                }}
              />
              On leave
            </span>
          </>
        ) : null}
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
          <span
            className="att-cal-dot is-holiday"
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              background: "#6366f1",
              display: "inline-block",
            }}
          />
          Holiday
        </span>
        {!neutralMode ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                border: "2px solid currentColor",
                display: "inline-block",
              }}
            />
            Today
          </span>
        ) : null}
      </div>

      {selectedDay ? (
        <div
          className="att-cal-selected-detail"
          style={{
            marginTop: "0.75rem",
            paddingTop: "0.75rem",
            borderTop: "1px solid var(--border-subtle, #e2e8f0)",
            fontSize: "0.85rem",
          }}
        >
          <strong>{formatDmy(selectedDay)}</strong>
          {selectedFacts.events.length > 0 ? (
            <span> — {selectedFacts.events.map((e) => e.value || e.label).join(" · ")}</span>
          ) : (
            <span className="muted"> — No recorded status</span>
          )}
        </div>
      ) : null}
    </div>
  );
}
