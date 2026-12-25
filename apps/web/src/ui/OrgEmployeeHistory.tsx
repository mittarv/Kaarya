import { Download } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { attendanceExportParams } from "../lib/attendance-export";
import { formatDmy } from "../lib/dates";
import { EXIT_STAGES, EXIT_TYPE_LABELS } from "../lib/exit-pipeline";
import { historyMonths, latestExitCase, monthRange, tenureLabel } from "../lib/offboarded-history";
import { downloadFromApi } from "../lib/payroll";
import { attendanceStatusLabel, formatClockTime } from "../lib/regularization";
import { localIsoDate } from "../lib/salary-structure";
import { MAX_TABLE_PAGE_SIZE } from "../lib/table-page";
import type {
  AttendanceRecord,
  ExitCase,
  ExitSettlementAmounts,
  LeaveBalance,
  LeaveRequest,
  PersonRecord,
} from "../lib/types";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import Callout from "./Callout";
import FromEntityTag from "./FromEntityTag";
import PagedTable from "./PagedTable";
import LoadingMark from "./LoadingMark";
import Select from "./Select";
import TablePagination from "./TablePagination";

type StatusCounts = { present: number; half_day: number; on_leave: number; not_checked_in: number };

type Loaded<T> = { data: T | null; error: string | null };

type LeavePage = {
  data: LeaveRequest[];
  pagination: { total: number; totalPages: number };
  approvedDays: number;
};

const leavePageUrl = (membershipId: string, page: number, perPage: number) =>
  `/api/org/leave/requests?membershipId=${encodeURIComponent(membershipId)}&page=${page}&perPage=${perPage}`;

const flatten = <T,>(row: Loaded<T | null>): Loaded<T> => row as Loaded<T>;

export type OffboardedHistory = {
  loading: boolean;
  exitCase: Loaded<ExitCase>;
  /** Server totals across the whole leave history. */
  leave: Loaded<{ approvedDays: number; total: number }>;
  attendance: Loaded<StatusCounts>;
};

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : "Could not load this information.";

const settle = async <T,>(load: () => Promise<T>): Promise<Loaded<T>> => {
  try {
    return { data: await load(), error: null };
  } catch (err) {
    return { data: null, error: errorText(err) };
  }
};

/** Loads an offboarded employee's exit case, leave requests and attendance totals. */
export function useOffboardedHistory(membershipId: string | undefined, enabled: boolean) {
  const [history, setHistory] = useState<OffboardedHistory | null>(null);
  useEffect(() => {
    if (!enabled || !membershipId) {
      setHistory(null);
      return;
    }
    let cancelled = false;
    const id = encodeURIComponent(membershipId);
    setHistory((current) => current && { ...current, loading: true });
    void Promise.all([
      settle(async () => {
        const list = await api<{ data: ExitCase[] }>(`/api/org/exit/cases?membershipIds=${id}`);
        const picked = latestExitCase(list.data.filter((row) => row.membershipId === membershipId));
        if (!picked) return null;
        const detail = await api<{ data: ExitCase }>(`/api/org/exit/cases/${picked.id}`);
        return detail.data;
      }),
      settle(async () => {
        const body = await api<LeavePage>(leavePageUrl(membershipId, 1, 1));
        return { approvedDays: body.approvedDays, total: body.pagination.total };
      }),
      settle(async () => {
        const body = await api<{ statusCounts?: StatusCounts }>(
          `/api/org/attendance?membershipId=${id}&perPage=1&includeStatusCounts=true`,
        );
        return body.statusCounts ?? null;
      }),
    ]).then(([exitCase, leave, attendance]) => {
      if (!cancelled)
        setHistory({
          loading: false,
          exitCase: flatten(exitCase),
          leave,
          attendance: flatten(attendance),
        });
    });
    return () => {
      cancelled = true;
    };
  }, [membershipId, enabled]);
  return history;
}

const formatDays = (days: number) => `${Number.isInteger(days) ? days : days.toFixed(1)} d`;

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="offboarded-metric">
      <span className="offboarded-metric-label">{label}</span>
      <strong className="offboarded-metric-value">{value}</strong>
      {detail ? <span className="offboarded-metric-detail">{detail}</span> : null}
    </div>
  );
}

const noAccess = (error: string | null) => (error ? "Not available" : undefined);

/** Banner and totals shown above an offboarded employee's record. */
export function OffboardedSummary({
  person,
  history,
  onOpenExitCase,
}: {
  person: PersonRecord;
  history: OffboardedHistory | null;
  onOpenExitCase: () => void;
}) {
  const exitCase = history?.exitCase.data ?? null;
  const lastDay = person.lastWorkingDay ?? exitCase?.lastWorkingDay ?? null;
  const counts = history?.attendance.data ?? null;
  const leave = history?.leave.data ?? null;
  const settlement = exitCase?.settlementCase ?? null;
  const pending = !history || history.loading;
  return (
    <section className="offboarded-summary" aria-label="Offboarded employee summary">
      <Callout
        tone="warning"
        title={
          person.movedTo
            ? `Moved to ${person.movedTo.entity} on ${formatDmy(person.movedTo.effectiveOn)}`
            : "Offboarded employee"
        }
        dismissible={false}
      >
        <span>
          {lastDay ? `Last working day ${formatDmy(lastDay)}` : "Last working day not recorded"}
          {exitCase ? ` · ${EXIT_TYPE_LABELS[exitCase.exitType] ?? exitCase.exitType}` : ""} · This
          record is read-only.
        </span>{" "}
        {exitCase ? (
          <button type="button" className="text-btn" onClick={onOpenExitCase}>
            View exit case
          </button>
        ) : null}
      </Callout>
      <div className="offboarded-metrics">
        <Metric
          label="Tenure"
          value={tenureLabel(person.joinedOn, lastDay) ?? "—"}
          detail={
            person.joinedOn && lastDay
              ? `${formatDmy(person.joinedOn)} – ${formatDmy(lastDay)}`
              : "Joining or last day missing"
          }
        />
        <Metric
          label="Present days"
          value={pending ? "…" : counts ? String(counts.present) : "—"}
          detail={
            counts?.half_day
              ? `and ${counts.half_day} half day${counts.half_day === 1 ? "" : "s"}`
              : noAccess(history?.attendance.error ?? null)
          }
        />
        <Metric
          label="Leave taken"
          value={pending ? "…" : leave ? formatDays(leave.approvedDays) : "—"}
          detail={leave ? "Approved leave" : noAccess(history?.leave.error ?? null)}
        />
        <Metric
          label="Final settlement"
          value={
            pending
              ? "…"
              : settlement
                ? settlement.status === "completed"
                  ? "Completed"
                  : "Open"
                : "—"
          }
          detail={
            settlement?.completedAt
              ? formatDmy(settlement.completedAt)
              : exitCase
                ? settlement
                  ? undefined
                  : "Not started"
                : noAccess(history?.exitCase.error ?? null)
          }
        />
      </div>
    </section>
  );
}

const statusTone = (status: string) =>
  status === "present" || status === "approved" || status === "done" || status === "completed"
    ? "is-success"
    : status === "rejected" || status === "absent"
      ? "is-danger"
      : status === "half_day" || status === "pending" || status === "open"
        ? "is-attention"
        : "is-neutral";

const Pill = ({ status, label }: { status: string; label?: string }) => (
  <span className={`status-pill ${statusTone(status)}`}>
    {label ?? attendanceStatusLabel(status)}
  </span>
);

const hoursText = (minutes: number | null | undefined) =>
  minutes === null || minutes === undefined ? "—" : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;

const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });

export function AttendanceHistoryPanel({
  person,
  permissions,
}: {
  person: PersonRecord;
  permissions: string[];
}) {
  const { showError } = useAppSnackbar();
  const months = useMemo(
    () => historyMonths(person.joinedOn, person.lastWorkingDay ?? localIsoDate(new Date())),
    [person.joinedOn, person.lastWorkingDay],
  );
  const [month, setMonth] = useState("all");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AttendanceRecord[] | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const range = month === "all" ? {} : monthRange(month);

  useEffect(() => {
    const controller = new AbortController();
    const params = attendanceExportParams(
      month === "all" ? {} : monthRange(month),
      person.membershipId,
    );
    params.set("page", String(page));
    params.set("perPage", String(MAX_TABLE_PAGE_SIZE));
    setError(null);
    api<{
      data: AttendanceRecord[];
      pagination: { total: number; totalPages: number };
    }>(`/api/org/attendance?${params}`, { signal: controller.signal })
      .then((body) => {
        setRows(body.data);
        setTotal(body.pagination.total);
        setTotalPages(body.pagination.totalPages);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRows([]);
        setTotal(0);
        setError(errorText(err));
      });
    return () => controller.abort();
  }, [person.membershipId, month, page]);

  const onExport = async () => {
    setExporting(true);
    try {
      await downloadFromApi(
        `/api/org/attendance/export?${attendanceExportParams(range, person.membershipId)}`,
        `attendance-${person.employeeNumber || person.membershipId}.csv`,
      );
    } catch (err) {
      showError(errorText(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="offboarded-history-panel">
      <div className="employee-profile-panel-head">
        <h2>Attendance history</h2>
        <div className="employee-profile-panel-actions">
          <Select
            className="people-filter-control"
            aria-label="Attendance month"
            value={month}
            onChange={(next) => {
              setMonth(next);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All months" },
              ...months.map((value) => ({ value, label: monthLabel(value) })),
            ]}
          />
          {permissions.includes("attendance.export") ? (
            <Button
              type="button"
              variant="ghost"
              className="btn-sm"
              disabled={exporting || !total}
              onClick={() => void onExport()}
            >
              <Download size={15} aria-hidden /> {exporting ? "Exporting…" : "Export"}
            </Button>
          ) : null}
        </div>
      </div>
      {rows === null ? (
        <LoadingMark label="Loading attendance" />
      ) : error ? (
        <p className="hint">{error}</p>
      ) : !rows.length ? (
        <p className="hint offboarded-empty">No attendance recorded for this period.</p>
      ) : (
        <>
          <div className="data-table-wrap" data-paginated-table>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Shift</th>
                  <th>Check in</th>
                  <th>Check out</th>
                  <th>Hours</th>
                  <th>Status</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {formatDmy(row.workDate)} <FromEntityTag name={row.fromEntity} />
                    </td>
                    <td>{row.shiftType?.name || "—"}</td>
                    <td>{formatClockTime(row.checkIn) ?? "—"}</td>
                    <td>{formatClockTime(row.checkOut) ?? "—"}</td>
                    <td>{hoursText(row.workedMinutes)}</td>
                    <td>
                      <Pill status={row.status} />
                    </td>
                    <td>{row.statusNote || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={page}
            pageSize={MAX_TABLE_PAGE_SIZE}
            totalItems={total}
            totalPages={totalPages}
            onPageChange={setPage}
            itemLabel="days"
          />
        </>
      )}
    </div>
  );
}

const leaveDecision = (row: LeaveRequest) => {
  if (row.status === "cancelled")
    return [row.cancelledByName && `By ${row.cancelledByName}`, row.cancelReason]
      .filter(Boolean)
      .join(" · ");
  return [row.approvedByName && `By ${row.approvedByName}`, row.decisionNote]
    .filter(Boolean)
    .join(" · ");
};

const halfDayText = (half: string | null) =>
  half === "am" ? " (first half)" : half === "pm" ? " (second half)" : "";

export function LeaveHistoryPanel({ membershipId }: { membershipId: string }) {
  const [page, setPage] = useState(1);
  const [requests, setRequests] = useState<Loaded<LeavePage> | null>(null);
  const [balances, setBalances] = useState<Loaded<LeaveBalance[]> | null>(null);

  // Pages come from the server (newest leave first), so a long history is never cut off.
  useEffect(() => {
    let cancelled = false;
    void settle(() => api<LeavePage>(leavePageUrl(membershipId, page, MAX_TABLE_PAGE_SIZE))).then(
      (next) => {
        if (!cancelled) setRequests(next);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [membershipId, page]);

  useEffect(() => {
    let cancelled = false;
    void settle(async () => {
      const body = await api<{ data: LeaveBalance[] }>(
        `/api/org/leave/balances?membershipId=${encodeURIComponent(membershipId)}`,
      );
      return body.data;
    }).then((next) => {
      if (!cancelled) setBalances(next);
    });
    return () => {
      cancelled = true;
    };
  }, [membershipId]);

  const pageRows = requests?.data?.data ?? [];

  return (
    <div className="offboarded-history-panel">
      <div className="employee-profile-panel-head">
        <h2>Leave history</h2>
      </div>
      {!requests ? (
        <LoadingMark label="Loading leave" />
      ) : requests.error ? (
        <p className="hint">{requests.error}</p>
      ) : !requests.data?.pagination.total ? (
        <p className="hint offboarded-empty">No leave requests on record.</p>
      ) : (
        <>
          <div className="data-table-wrap" data-paginated-table>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Leave type</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Days</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.leaveType?.name || "—"} <FromEntityTag name={row.fromEntity} />
                    </td>
                    <td>
                      {formatDmy(row.startDate)}
                      {halfDayText(row.startHalfDay)}
                    </td>
                    <td>
                      {formatDmy(row.endDate)}
                      {halfDayText(row.endHalfDay)}
                    </td>
                    <td>{row.dayCount}</td>
                    <td>
                      <Pill status={row.status} />
                    </td>
                    <td>{row.reason || "—"}</td>
                    <td>{leaveDecision(row) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={page}
            pageSize={MAX_TABLE_PAGE_SIZE}
            totalItems={requests.data.pagination.total}
            totalPages={requests.data.pagination.totalPages}
            onPageChange={setPage}
            itemLabel="requests"
          />
        </>
      )}

      <h3 className="offboarded-subhead">Leave balances</h3>
      {!balances ? (
        <LoadingMark label="Loading balances" />
      ) : balances.error ? (
        <p className="hint">{balances.error}</p>
      ) : !balances.data?.length ? (
        <p className="hint offboarded-empty">No leave balances on record.</p>
      ) : (
        <div className="data-table-wrap" data-paginated-table>
          <table className="data-table">
            <thead>
              <tr>
                <th>Leave type</th>
                <th>Leave year</th>
                <th>Entitlement</th>
                <th>Used</th>
                <th>Available</th>
              </tr>
            </thead>
            <tbody>
              {balances.data.map((row) => (
                <tr key={row.leaveTypeId}>
                  <td>{row.leaveTypeName}</td>
                  <td>
                    {row.cycleStart && row.cycleEnd
                      ? `${formatDmy(row.cycleStart)} – ${formatDmy(row.cycleEnd)}`
                      : "—"}
                  </td>
                  <td>{row.entitlement ?? "—"}</td>
                  <td>{row.used ?? "—"}</td>
                  <td>{row.available ?? row.balance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type HistoryClaim = {
  id: string;
  title?: string | null;
  category?: { name: string } | null;
  expenseDate: string;
  amountClaimed: string;
  currency: string;
  status: string;
  fromEntity?: string | null;
};

/** Claims of someone who moved here, including those an earlier entity handled. */
export function ClaimsHistoryPanel({ membershipId }: { membershipId: string }) {
  const [claims, setClaims] = useState<Loaded<HistoryClaim[]> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void settle(async () => {
      const body = await api<{ data: HistoryClaim[] }>(
        `/api/org/payroll/reimbursement-claims?membershipId=${encodeURIComponent(membershipId)}`,
      );
      return body.data;
    }).then((next) => {
      if (!cancelled) setClaims(next);
    });
    return () => {
      cancelled = true;
    };
  }, [membershipId]);

  return (
    <div className="offboarded-history-panel">
      <div className="employee-profile-panel-head">
        <h2>Claims history</h2>
      </div>
      {!claims ? (
        <LoadingMark label="Loading claims" />
      ) : claims.error ? (
        <p className="hint">{claims.error}</p>
      ) : !claims.data?.length ? (
        <p className="hint offboarded-empty">No claims on record.</p>
      ) : (
        <PagedTable items={claims.data} itemLabel="claims">
          {(rows) => (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Claim</th>
                  <th>Category</th>
                  <th>Expense date</th>
                  <th>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.title || "—"} <FromEntityTag name={row.fromEntity} />
                    </td>
                    <td>{row.category?.name || "—"}</td>
                    <td>{formatDmy(row.expenseDate)}</td>
                    <td>{money(Number(row.amountClaimed), row.currency)}</td>
                    <td>
                      <Pill status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}
    </div>
  );
}

const SETTLEMENT_LABELS: Array<[keyof ExitSettlementAmounts, string]> = [
  ["pendingSalary", "Pending salary"],
  ["leaveEncashment", "Leave encashment"],
  ["gratuity", "Gratuity"],
  ["severance", "Severance"],
  ["deductions", "Deductions"],
  ["netPayable", "Net payable"],
];

const money = (value: number, currency?: string) => {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: currency ? "currency" : "decimal",
      currency: currency || undefined,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return value.toFixed(2);
  }
};

const stageLabel = (status: string) =>
  EXIT_STAGES.find((stage) => stage.key === status)?.label ?? attendanceStatusLabel(status);

const dateTime = (iso: string | null | undefined) => (iso ? formatDmy(iso) : null);

export function ExitCaseHistoryPanel({ history }: { history: OffboardedHistory | null }) {
  if (!history || history.loading) return <LoadingMark label="Loading exit case" />;
  if (history.exitCase.error) return <p className="hint">{history.exitCase.error}</p>;
  const exitCase = history.exitCase.data;
  if (!exitCase) {
    return <p className="hint offboarded-empty">No exit case is recorded for this employee.</p>;
  }
  const facts: Array<[string, string | null | undefined]> = [
    ["Exit type", EXIT_TYPE_LABELS[exitCase.exitType] ?? exitCase.exitType],
    ["Stage", stageLabel(exitCase.status)],
    ["Last working day", dateTime(exitCase.lastWorkingDay)],
    [
      "Notice period",
      exitCase.noticeApplicable
        ? `${exitCase.noticeDays} days${exitCase.noticeStartsOn ? ` from ${formatDmy(exitCase.noticeStartsOn)}` : ""}`
        : "Not applicable",
    ],
    ["Initiated by", exitCase.initiatedBy?.name],
    ["Initiated on", dateTime(exitCase.createdAt)],
    // Company-initiated offboarding has no employee acknowledgement, so show it only when recorded.
    ...(exitCase.acknowledgedAt
      ? ([
          [
            "Acknowledged",
            [exitCase.acknowledgedBy?.name, formatDmy(exitCase.acknowledgedAt)]
              .filter(Boolean)
              .join(" · "),
          ],
        ] as Array<[string, string]>)
      : []),
    [
      "Closed",
      exitCase.closedAt
        ? [exitCase.closedBy?.name, formatDmy(exitCase.closedAt)].filter(Boolean).join(" · ")
        : null,
    ],
    ...(exitCase.bypassedStages?.length
      ? ([["Skipped stages", exitCase.bypassedStages.map(stageLabel).join(", ")]] as Array<
          [string, string]
        >)
      : []),
  ];
  const clearance = exitCase.clearanceRun;
  const settlement = exitCase.settlementCase;
  const amounts = settlement?.amounts ?? null;

  return (
    <div className="offboarded-history-panel">
      <div className="employee-profile-panel-head">
        <h2>Exit case</h2>
      </div>
      <dl className="offboarded-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
        {(exitCase.fieldValues ?? []).map((fv) => (
          <div key={fv.id}>
            <dt>{fv.definition.label}</dt>
            <dd>
              {fv.valueText ||
                (fv.valueNumber !== null ? String(fv.valueNumber) : null) ||
                (fv.valueDate ? formatDmy(fv.valueDate) : null) ||
                (fv.valueBool !== null ? (fv.valueBool ? "Yes" : "No") : null) ||
                fv.document?.title ||
                fv.document?.fileName ||
                "—"}
            </dd>
          </div>
        ))}
      </dl>

      <h3 className="offboarded-subhead">Clearance</h3>
      {!clearance ? (
        <p className="hint offboarded-empty">No clearance checklist was run.</p>
      ) : (
        <>
          <p className="hint">
            {clearance.status === "completed"
              ? `Completed${clearance.completedAt ? ` on ${formatDmy(clearance.completedAt)}` : ""}${clearance.completedByName ? ` by ${clearance.completedByName}` : ""}`
              : "Open"}
          </p>
          {clearance.items.length ? (
            <div className="data-table-wrap" data-paginated-table>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Required</th>
                    <th>Status</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {clearance.items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.title}</td>
                      <td>{item.required ? "Yes" : "No"}</td>
                      <td>
                        <Pill status={item.status} />
                      </td>
                      <td>{item.actionNote || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}

      <h3 className="offboarded-subhead">Final settlement</h3>
      {!settlement ? (
        <p className="hint offboarded-empty">No final settlement was recorded.</p>
      ) : (
        <dl className="offboarded-facts">
          <div>
            <dt>Status</dt>
            <dd>
              <Pill
                status={settlement.status}
                label={settlement.status === "completed" ? "Completed" : "Open"}
              />
            </dd>
          </div>
          {settlement.completedAt ? (
            <div>
              <dt>Completed</dt>
              <dd>
                {[settlement.completedByName, formatDmy(settlement.completedAt)]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
          ) : null}
          {SETTLEMENT_LABELS.filter(([key]) => typeof amounts?.[key] === "number").map(
            ([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{money(amounts![key] as number, amounts?.currency)}</dd>
              </div>
            ),
          )}
          {settlement.document ? (
            <div>
              <dt>Document</dt>
              <dd>{settlement.document.title || settlement.document.fileName}</dd>
            </div>
          ) : null}
          {settlement.notes ? (
            <div className="offboarded-facts-wide">
              <dt>Notes</dt>
              <dd>{settlement.notes}</dd>
            </div>
          ) : null}
        </dl>
      )}
    </div>
  );
}
