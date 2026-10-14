import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import type { CompOffRequest, LeaveRequest } from "../lib/types";
import LoadingMark from "../ui/LoadingMark";

type Pane = "leave" | "comp-off";

const titleStatus = (status: string) => status.charAt(0).toUpperCase() + status.slice(1);

const formatRange = (start: string, end: string) => {
  const from = formatDmy(start);
  const to = formatDmy(end);
  return from === to ? from : `${from} – ${to}`;
};

const statusClass = (status: string) => {
  if (status === "approved") return "is-approved";
  if (status === "pending") return "is-pending";
  if (status === "rejected") return "is-rejected";
  return "is-neutral";
};

export default function OrgMyRequestsPage() {
  const [pane, setPane] = useState<Pane>("leave");
  const [loading, setLoading] = useState(true);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [compOffs, setCompOffs] = useState<CompOffRequest[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/requests?mine=true").catch(
        () => ({ success: true as const, data: [] as LeaveRequest[] }),
      ),
      api<{ success: true; data: CompOffRequest[] }>(
        "/api/org/leave/comp-off/requests?mine=true",
      ).catch(() => ({ success: true as const, data: [] as CompOffRequest[] })),
    ])
      .then(([leaveBody, compBody]) => {
        if (cancelled) return;
        setLeaves(leaveBody.data);
        setCompOffs(compBody.data);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="org-stack my-requests-page">
      <header className="people-page-head">
        <div>
          <h1>My Requests</h1>
        </div>
      </header>

      <div className="la-switch la-pill-switch" role="tablist" aria-label="Request type">
        <button
          type="button"
          role="tab"
          aria-selected={pane === "leave"}
          className={`la-switch-btn${pane === "leave" ? " is-active" : ""}`}
          onClick={() => setPane("leave")}
        >
          Leave ({leaves.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pane === "comp-off"}
          className={`la-switch-btn${pane === "comp-off" ? " is-active" : ""}`}
          onClick={() => setPane("comp-off")}
        >
          Comp off ({compOffs.length})
        </button>
      </div>

      {loading ? (
        <LoadingMark label="Loading requests" />
      ) : pane === "leave" ? (
        leaves.length ? (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Leave type</th>
                  <th>Dates</th>
                  <th>Days</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {leaves.map((row) => (
                  <tr key={row.id}>
                    <td>{row.leaveType?.name ?? "Leave"}</td>
                    <td>{formatRange(row.startDate, row.endDate)}</td>
                    <td>{row.dayCount}</td>
                    <td>
                      <span className={`la-status ${statusClass(row.status)}`}>
                        {titleStatus(row.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">You have not submitted a leave request yet.</p>
        )
      ) : compOffs.length ? (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Worked on</th>
                <th>Portion</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {compOffs.map((row) => (
                <tr key={row.id}>
                  <td>{row.workDate.slice(0, 10)}</td>
                  <td>{row.dayPortion === "half" ? "Half day" : "Full day"}</td>
                  <td>
                    <span className={`la-status ${statusClass(row.status)}`}>
                      {titleStatus(row.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">You have not submitted a comp off request yet.</p>
      )}
    </div>
  );
}
