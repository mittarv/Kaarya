import Select from "../ui/Select";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, RotateCcw, X } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  COMP_OFF_STATUS_LABELS,
  compOffDurationLabel,
  filterCompOffRequests,
  formatCompOffDays,
  workedTimeLabel,
  type CompOffFilters,
} from "../lib/comp-off";
import type { CompOffRequest } from "../lib/types";
import CompactTableDetails from "../ui/CompactTableDetails";
import ConfirmDialog from "../ui/ConfirmDialog";
import PagedTable from "../ui/PagedTable";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import SearchField from "../ui/SearchField";

const formatDay = (iso: string | null | undefined) => formatDmy(iso);

const weekday = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long" });

const attendanceLabel = (status: string) =>
  status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

type Pane = "pending" | "history";

/**
 * Team comp-off requests. `approvals` is the review queue (pending, then history);
 * `tracker` lists every request in scope with balances and expiry for HR.
 */
export default function CompOffTeamPanel({
  mode,
  canApprove,
  onChanged,
}: {
  mode: "approvals" | "tracker";
  canApprove: boolean;
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [pane, setPane] = useState<Pane>("pending");
  const [rows, setRows] = useState<CompOffRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<CompOffFilters>({ query: "", status: "", state: "" });
  const [range, setRange] = useState({ from: "", to: "" });
  const [selected, setSelected] = useState<string[]>([]);
  const [approving, setApproving] = useState<CompOffRequest[] | null>(null);
  const [rejecting, setRejecting] = useState<CompOffRequest[] | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [busy, setBusy] = useState(false);

  const reviewQueue = mode === "approvals" && pane === "pending";

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (reviewQueue) params.set("status", "pending");
    if (range.from) params.set("from", range.from);
    if (range.to) params.set("to", range.to);
    try {
      const body = await api<{ success: true; data: CompOffRequest[] }>(
        `/api/org/leave/comp-off/requests?${params}`,
      );
      setRows(
        mode === "approvals" && pane === "history"
          ? body.data.filter((row) => row.status === "approved" || row.status === "rejected")
          : body.data,
      );
      setSelected([]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load comp-off requests.");
    } finally {
      setLoading(false);
    }
  }, [mode, pane, range.from, range.to, reviewQueue, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => filterCompOffRequests(rows, filters), [rows, filters]);
  const pendingVisible = visible.filter((row) => row.status === "pending");
  const allSelected =
    pendingVisible.length > 0 && pendingVisible.every((row) => selected.includes(row.id));

  const stats = useMemo(() => {
    let pending = 0;
    let active = 0;
    let used = 0;
    let expired = 0;
    for (const row of rows) {
      if (row.status === "pending") pending += 1;
      if (!row.credit) continue;
      const open = Number(row.credit.amount) - Number(row.credit.used);
      used += Number(row.credit.used);
      if (row.credit.state === "active") active += open;
      if (row.credit.state === "expired") expired += Math.max(0, open);
    }
    return { pending, active, used, expired };
  }, [rows]);

  const decide = async (
    targets: CompOffRequest[],
    action: "approve" | "reject",
    decisionNote?: string,
  ) => {
    setBusy(true);
    let done = 0;
    const failures: string[] = [];
    for (const row of targets) {
      try {
        await api(`/api/org/leave/comp-off/requests/${row.id}/${action}`, {
          method: "POST",
          body: JSON.stringify(decisionNote ? { decisionNote } : {}),
        });
        done += 1;
      } catch (err) {
        failures.push(
          `${row.membership?.name ?? "Employee"}: ${err instanceof Error ? err.message : "failed"}`,
        );
      }
    }
    setBusy(false);
    setApproving(null);
    setRejecting(null);
    setRejectNote("");
    if (done) {
      showSuccess(
        `${action === "approve" ? "Approved" : "Rejected"} ${done} comp-off request${done === 1 ? "" : "s"}.`,
      );
    }
    if (failures.length) showError(failures.join(" "));
    await load();
    onChanged?.();
  };

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );

  const selectedRows = pendingVisible.filter((row) => selected.includes(row.id));
  const showSelection = canApprove && pendingVisible.length > 0;
  const showReview = mode === "tracker" || pane === "history";

  return (
    <section
      className={`la-comp-off-team ${mode === "tracker" ? "la-panel" : "la-comp-off-queue"}`}
    >
      {mode === "approvals" ? (
        <div className="la-switch la-pill-switch" role="tablist" aria-label="Comp-off view">
          {(["pending", "history"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={pane === value}
              className={`la-switch-btn${pane === value ? " is-active" : ""}`}
              onClick={() => {
                setPane(value);
                setFilters({ query: "", status: "", state: "" });
              }}
            >
              {value === "pending" ? "Pending" : "History"}
            </button>
          ))}
        </div>
      ) : (
        <div className="la-comp-off-stats">
          <div className="la-comp-off-stat">
            <strong>{stats.pending}</strong>
            <span>Waiting for approval</span>
          </div>
          <div className="la-comp-off-stat">
            <strong>{formatCompOffDays(stats.active)}</strong>
            <span>Active, not yet used</span>
          </div>
          <div className="la-comp-off-stat">
            <strong>{formatCompOffDays(stats.used)}</strong>
            <span>Used as leave</span>
          </div>
          <div className="la-comp-off-stat">
            <strong>{formatCompOffDays(stats.expired)}</strong>
            <span>Expired unused</span>
          </div>
        </div>
      )}

      {rows.length > 0 ||
      filters.query ||
      filters.status ||
      filters.state ||
      range.from ||
      range.to ? (
        <div className="la-filterbar">
          <SearchField
            containerClassName="la-search-wrap"

            type="text"
            value={filters.query}
            placeholder={
              mode === "tracker"
                ? "Search by employee or ID"
                : "Search by employee, ID, department or remarks..."
            }
            aria-label="Search comp-off requests"
            onChange={(event) => setFilters((c) => ({ ...c, query: event.target.value }))}
          />
          {mode === "tracker" ? (
            <div className="la-select-wrap">
              <Select
                compact
                aria-label="Filter by approval status"
                className="approvals-filter-select"
                value={filters.status}
                onChange={(next) =>
                  setFilters((current) => ({
                    ...current,
                    status: next as CompOffFilters["status"],
                  }))
                }
                options={[
                  { value: "", label: "All approval status" },
                  { value: "pending", label: "Pending" },
                  { value: "approved", label: "Approved" },
                  { value: "rejected", label: "Rejected" },
                  { value: "cancelled", label: "Withdrawn" },
                ]}
              />
            </div>
          ) : null}
          {showReview ? (
            <div className="la-select-wrap">
              <Select
                compact
                aria-label="Filter by comp-off status"
                className="approvals-filter-select"
                value={filters.state}
                onChange={(next) =>
                  setFilters((current) => ({ ...current, state: next as CompOffFilters["state"] }))
                }
                options={[
                  { value: "", label: "All comp-off status" },
                  { value: "active", label: "Active" },
                  { value: "used", label: "Used" },
                  { value: "expired", label: "Expired" },
                ]}
              />
            </div>
          ) : null}
          <label className="comp-off-range-field">
            <span>From</span>
            <input
              type="date"
              value={range.from}
              aria-label="Worked on or after"
              max={range.to || undefined}
              onChange={(event) => setRange((c) => ({ ...c, from: event.target.value }))}
            />
          </label>
          <label className="comp-off-range-field">
            <span>To</span>
            <input
              type="date"
              value={range.to}
              aria-label="Worked on or before"
              min={range.from || undefined}
              onChange={(event) => setRange((c) => ({ ...c, to: event.target.value }))}
            />
          </label>
          {filters.query || filters.status || filters.state || range.from || range.to ? (
            <button
              type="button"
              className="att-range-reset-btn"
              onClick={() => {
                setFilters({ query: "", status: "", state: "" });
                setRange({ from: "", to: "" });
              }}
              title="Reset all filters"
            >
              <RotateCcw size={13} aria-hidden /> Reset filters
            </button>
          ) : null}
          {showSelection && selectedRows.length ? (
            <div className="la-comp-off-bulk">
              <span>{selectedRows.length} selected</span>
              <button
                type="button"
                className="la-action-btn is-approve"
                aria-label="Approve selected comp-off requests"
                onClick={() => setApproving(selectedRows)}
              >
                <Check size={18} strokeWidth={2.5} />
              </button>
              <button
                type="button"
                className="la-action-btn is-reject"
                aria-label="Reject selected comp-off requests"
                onClick={() => {
                  setRejecting(selectedRows);
                  setRejectNote("");
                }}
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <LoadingMark label="Loading comp-off requests" />
      ) : visible.length ? (
        <PagedTable
          items={visible}
          resetKey={`${filters.query}|${filters.status}|${filters.state}|${range.from}|${range.to}`}
          itemLabel="requests"
          className="data-table-wrap comp-off-team-table-wrap"
        >
          {(pageRows) => (
            <table className="data-table la-table comp-off-team-table">
              <thead>
                <tr>
                  {showSelection ? (
                    <th className="comp-off-select-column">
                      <input
                        type="checkbox"
                        aria-label="Select all pending requests"
                        checked={allSelected}
                        onChange={() =>
                          setSelected(allSelected ? [] : pendingVisible.map((row) => row.id))
                        }
                      />
                    </th>
                  ) : null}
                  <th>Employee</th>
                  <th className="comp-off-date-column comp-off-detail-on-small">Worked on</th>
                  <th className="comp-off-duration-column comp-off-detail-on-small">Duration</th>
                  <th className="comp-off-attendance-column comp-off-detail-on-medium">
                    Attendance
                  </th>
                  <th className="comp-off-detail-on-medium">Remarks</th>
                  <th className="comp-off-date-column comp-off-detail-on-small">Requested on</th>
                  {showReview ? (
                    <>
                      <th className="comp-off-status-column">Approval</th>
                      <th className="comp-off-reviewer-column comp-off-detail-column">
                        Decision by
                      </th>
                      <th className="comp-off-date-column comp-off-detail-column">Valid till</th>
                      <th className="comp-off-credit-column comp-off-detail-column">
                        Credit / used
                      </th>
                    </>
                  ) : null}
                  <th className="comp-off-actions-column">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => {
                  const isPending = row.status === "pending";
                  const workedOn = (
                    <span className="la-date-cell">
                      <span className="la-date-main">{formatDay(row.workDate)}</span>
                      <span className="la-date-sub">{weekday(row.workDate)}</span>
                    </span>
                  );
                  const duration = compOffDurationLabel(row.dayPortion);
                  const attendance = row.attendance ? (
                    <span className="la-comp-off-attendance">
                      <span>{attendanceLabel(row.attendance.status)}</span>
                      <span>{workedTimeLabel(row.attendance.workedMinutes)}</span>
                    </span>
                  ) : (
                    <span className="la-date-sub">No attendance recorded</span>
                  );
                  const requestedOn = formatDay(row.createdAt);
                  const validTill = formatDay(row.credit?.expiresOn);
                  const credit = row.credit
                    ? formatCompOffDays(row.credit.amount) +
                      " / " +
                      formatCompOffDays(row.credit.used)
                    : "—";
                  const decisionBy = row.reviewedByName ?? "—";
                  const decisionDetails = [
                    { label: "Decision by", value: decisionBy },
                    ...(row.decisionNote
                      ? [{ label: "Decision note", value: row.decisionNote }]
                      : []),
                  ];
                  const creditDetails = [
                    { label: "Valid till", value: validTill },
                    { label: "Credit / used", value: credit },
                  ];
                  return (
                    <tr key={row.id}>
                      {showSelection ? (
                        <td>
                          {isPending ? (
                            <input
                              type="checkbox"
                              aria-label={`Select ${row.membership?.name ?? "request"}`}
                              checked={selected.includes(row.id)}
                              onChange={() => toggle(row.id)}
                            />
                          ) : null}
                        </td>
                      ) : null}
                      <td>
                        <strong className="la-employee-name">{row.membership?.name ?? "—"}</strong>
                        <CompactTableDetails
                          items={[
                            {
                              label: "Worked on",
                              value: workedOn,
                              className: "comp-off-small-detail",
                            },
                            {
                              label: "Duration",
                              value: duration,
                              className: "comp-off-small-detail",
                            },
                            {
                              label: "Attendance",
                              value: attendance,
                              className: "comp-off-medium-detail",
                            },
                            {
                              label: "Remarks",
                              value: row.reason,
                              className: "comp-off-medium-detail",
                            },
                            {
                              label: "Requested on",
                              value: requestedOn,
                              className: "comp-off-small-detail",
                            },
                            ...(showReview
                              ? [...decisionDetails, ...creditDetails].map((detail) => ({
                                  ...detail,
                                  className: "comp-off-medium-detail",
                                }))
                              : []),
                          ]}
                        />
                      </td>
                      <td className="comp-off-date-column comp-off-detail-on-small">{workedOn}</td>
                      <td className="comp-off-duration-column comp-off-detail-on-small">
                        {duration}
                      </td>
                      <td className="comp-off-attendance-column comp-off-detail-on-medium">
                        {attendance}
                      </td>
                      <td className="la-reason-cell comp-off-detail-on-medium" title={row.reason}>
                        {row.reason}
                        {showReview ? <CompactTableDetails items={decisionDetails} /> : null}
                      </td>
                      <td className="comp-off-date-column comp-off-detail-on-small comp-off-requested-column">
                        {requestedOn}
                        {showReview ? <CompactTableDetails items={creditDetails} /> : null}
                      </td>
                      {showReview ? (
                        <>
                          <td className="comp-off-status-column">
                            <span className={"la-status-badge is-" + row.status}>
                              {COMP_OFF_STATUS_LABELS[row.status]}
                            </span>
                          </td>
                          <td className="comp-off-reviewer-column comp-off-detail-column">
                            {decisionBy}
                            {row.decisionNote ? (
                              <div className="la-date-sub">{row.decisionNote}</div>
                            ) : null}
                          </td>
                          <td className="comp-off-date-column comp-off-detail-column">
                            {validTill}
                          </td>
                          <td className="comp-off-credit-column comp-off-detail-column">
                            {credit}
                          </td>
                        </>
                      ) : null}
                      <td className="comp-off-actions-column">
                        {isPending && canApprove ? (
                          <div className="la-action-buttons">
                            <button
                              type="button"
                              className="la-action-btn is-approve"
                              aria-label={`Approve comp off for ${row.membership?.name ?? "employee"}`}
                              onClick={() => setApproving([row])}
                            >
                              <Check size={18} strokeWidth={2.5} />
                            </button>
                            <button
                              type="button"
                              className="la-action-btn is-reject"
                              aria-label={`Reject comp off for ${row.membership?.name ?? "employee"}`}
                              onClick={() => {
                                setRejecting([row]);
                                setRejectNote("");
                              }}
                            >
                              <X size={18} strokeWidth={2.5} />
                            </button>
                          </div>
                        ) : (
                          <span className="la-date-sub">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </PagedTable>
      ) : (
        <div className="la-empty-state">
          <CalendarDays
            size={28}
            strokeWidth={1.6}
            aria-hidden
            className="muted"
            style={{ marginBottom: "0.4rem" }}
          />
          <p className="la-empty-message">
            {rows.length
              ? "No comp-off requests match your filters."
              : reviewQueue
                ? "No comp-off requests waiting for review."
                : "No comp-off requests yet."}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(approving)}
        title={
          approving && approving.length > 1
            ? `Approve ${approving.length} comp-off requests?`
            : "Approve comp off?"
        }
        description={
          approving && approving.length === 1
            ? `${approving[0]!.membership?.name ?? "The employee"} gets ${formatCompOffDays(approving[0]!.amount)} of comp off for ${formatDay(approving[0]!.workDate)}.`
            : "Each employee gets comp off for the day they worked."
        }
        confirmLabel="Approve"
        busy={busy}
        onClose={() => !busy && setApproving(null)}
        onConfirm={() => void decide(approving ?? [], "approve")}
      />

      <FormModal
        open={Boolean(rejecting)}
        title={
          rejecting && rejecting.length > 1
            ? `Reject ${rejecting.length} comp-off requests`
            : "Reject comp off"
        }
        description="The employee sees this reason."
        submitLabel="Reject"
        busy={busy}
        onClose={() => !busy && setRejecting(null)}
        onSubmit={() => {
          if (!rejectNote.trim()) {
            showError("Add a reason so the employee knows why it was rejected.");
            return;
          }
          void decide(rejecting ?? [], "reject", rejectNote.trim());
        }}
      >
        <label>
          Reason
          <textarea
            rows={3}
            maxLength={500}
            value={rejectNote}
            onChange={(event) => setRejectNote(event.target.value)}
            required
          />
        </label>
      </FormModal>
    </section>
  );
}
