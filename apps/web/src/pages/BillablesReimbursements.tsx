import { LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { MAX_TABLE_PAGE_SIZE as pageSize } from "../lib/table-page";
import Button from "../ui/Button";
import TablePagination from "../ui/TablePagination";
import LoadingMark from "../ui/LoadingMark";

type Status = { connected: boolean; lastSync: string | null; syncFailed: boolean };
type Claim = {
  id: string;
  billablesEmployee?: string | null;
  employee?: { name: string; employeeNumber: string | null } | null;
  title: string;
  expenseDate: string;
  amount: number;
  currency: string;
  status: string;
  description: string | null;
};
type Page = { total: number; page: number; claims: Claim[] };

const emptyFilters = { q: "", status: "", from: "", to: "" };

function currentMonthFilters() {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return { ...emptyFilters, from: `${prefix}-01`, to: `${prefix}-${lastDay}` };
}

export default function BillablesReimbursements({
  finance = false,
  children,
}: {
  finance?: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(currentMonthFilters);
  const [filters, setFilters] = useState(draft);
  const [settledFilters, setSettledFilters] = useState(draft);
  const invalidDateRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const [applying, setApplying] = useState(false);
  const filtersPending = !invalidDateRange && (applying || draft !== settledFilters);
  const filterActive = Object.values(filters).some(Boolean);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (draft === filters || invalidDateRange) return;
    const timer = setTimeout(() => {
      setPage(1);
      setFilters(draft);
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, filters, invalidDateRange]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      setLoading(true);
      try {
        const result = await api<Status>("/api/org/payroll/billables/status");
        if (!live) return;
        setStatus(result);
        if (result.connected) {
          const query = new URLSearchParams({ page: String(page), size: String(pageSize) });
          for (const [key, value] of Object.entries(filters)) {
            if (value.trim()) query.set(key, value.trim());
          }
          const claims = await api<Page>(
            `/api/org/payroll/billables/${finance ? "finance" : "me"}?${query}`,
          );
          if (!live) return;
          setData(claims);
          setPage(claims.page);
        } else {
          setData(null);
          setPage(1);
        }
        setError("");
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : "Could not load reimbursements.");
      } finally {
        if (live) {
          setSettledFilters(filters);
          setApplying(false);
          setLoading(false);
          timer = setTimeout(() => void load(), 20000);
        }
      }
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [finance, page, filters, refreshKey]);

  if (!status && !error) return <LoadingMark label="Loading reimbursements" />;
  if (status && !status.connected) return <>{children}</>;

  return (
    <section className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>{finance ? "Reimbursements" : "My Reimbursements"}</h1>
          {status && (
            <p>
              {status.lastSync
                ? `Last updated from Billables: ${new Date(status.lastSync).toLocaleString()}`
                : "Waiting for the first update from Billables."}
            </p>
          )}
        </div>
        <Button variant="ghost" disabled={loading} onClick={() => setRefreshKey((key) => key + 1)}>
          <RefreshCw size={16} aria-hidden />
          {loading && !filtersPending ? "Refreshing…" : "Refresh"}
        </Button>
      </header>
      {status?.syncFailed && (
        <p role="status">Updates from Billables are delayed. Kaarya will retry automatically.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <form
        className="billables-claim-filters"
        aria-label="Filter reimbursements"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setFilters(draft);
          setApplying(true);
          setRefreshKey((key) => key + 1);
        }}
      >
        <label className="field">
          Search
          <input
            type="search"
            maxLength={100}
            placeholder={finance ? "Claim title, name or employee ID" : "Search claims"}
            value={draft.q}
            onChange={(event) => setDraft({ ...draft, q: event.target.value })}
          />
        </label>
        <label className="field">
          Status
          <input
            maxLength={80}
            placeholder="e.g. Pending"
            value={draft.status}
            onChange={(event) => setDraft({ ...draft, status: event.target.value })}
          />
        </label>
        <label className="field">
          Expense date from
          <input
            type="date"
            max={draft.to || undefined}
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </label>
        <label className="field">
          Expense date to
          <input
            type="date"
            min={draft.from || undefined}
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </label>
        <div className="billables-filter-actions">
          <Button type="submit" disabled={filtersPending || invalidDateRange}>
            {filtersPending && (
              <LoaderCircle className="billables-filter-spinner" size={16} aria-hidden />
            )}
            {filtersPending ? "Applying filters…" : "Apply filters"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(emptyFilters);
              setFilters(emptyFilters);
              setPage(1);
            }}
          >
            Clear filters
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              const month = currentMonthFilters();
              setDraft(month);
              setFilters(month);
              setPage(1);
            }}
          >
            This month
          </Button>
        </div>
      </form>
      {invalidDateRange && (
        <p role="alert" className="field-error">
          The end date must be on or after the start date.
        </p>
      )}
      <span role="status" className="billables-filter-result muted">
        {!filtersPending && filterActive && data && !error
          ? `${data.total} matching ${data.total === 1 ? "claim" : "claims"}`
          : ""}
      </span>
      <div
        className="table-wrap billables-claim-results"
        data-paginated-table
        aria-busy={loading || filtersPending}
      >
        <table className="data-table billables-claim-table">
          <thead>
            <tr>
              {finance && <th>Employee name</th>}
              {finance && <th className="billables-claim-folded">Employee ID</th>}
              <th>Claim title</th>
              <th className="billables-claim-folded">Description</th>
              <th>Expense date</th>
              <th className="billables-claim-amount">Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data?.claims.map((c) => (
              <tr key={c.id}>
                {finance && (
                  <td>
                    {c.employee ? (
                      c.employee.name || "Name unavailable"
                    ) : (
                      <>
                        Unmatched employee
                        {c.billablesEmployee && (
                          <div className="muted billables-claim-text">{c.billablesEmployee}</div>
                        )}
                      </>
                    )}
                    {c.employee?.employeeNumber && (
                      <span className="billables-claim-inline muted">
                        {c.employee.employeeNumber}
                      </span>
                    )}
                  </td>
                )}
                {finance && (
                  <td className="billables-claim-folded billables-claim-short">
                    {c.employee?.employeeNumber || "—"}
                  </td>
                )}
                <td className="billables-claim-text">
                  {c.title || "Untitled reimbursement"}
                  {c.description && (
                    <span className="billables-claim-inline muted">{c.description}</span>
                  )}
                </td>
                <td className="billables-claim-text billables-claim-folded">
                  {c.description || "—"}
                </td>
                <td className="billables-claim-short">{c.expenseDate}</td>
                <td className="billables-claim-amount billables-claim-short">
                  {c.currency} {c.amount.toLocaleString()}
                </td>
                <td>{c.status}</td>
              </tr>
            ))}
            {!data?.claims.length && !error && (
              <tr>
                <td colSpan={finance ? 7 : 5}>
                  {data && filterActive ? (
                    "No claims match your filters."
                  ) : data && !finance ? (
                    <>
                      <strong>No reimbursement claims yet</strong>
                      <div className="muted">
                        Submit your claim in Billables. Once it syncs, you can track its status
                        here.
                      </div>
                    </>
                  ) : data ? (
                    "No Billables claims yet."
                  ) : (
                    "Loading claims…"
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {data && data.total > 0 && (
          <TablePagination
            page={data.page}
            pageSize={pageSize}
            totalItems={data.total}
            onPageChange={setPage}
            itemLabel="claims"
          />
        )}
      </div>
    </section>
  );
}
