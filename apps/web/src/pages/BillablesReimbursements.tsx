import { formatDateTime12 } from "../lib/shift-time";
import { ChevronRight, ExternalLink, History, RefreshCw, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import {
  billablesBucket,
  searchBillablesClaims,
  type BillablesClaim as Claim,
} from "../lib/billables-claims";
import { formatFinanceMoneyExact } from "../lib/finance-money";
import type { ReimbursementBucket } from "../lib/my-reimbursement";
import { MAX_TABLE_PAGE_SIZE as pageSize } from "../lib/table-page";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import { useModalLayer } from "../ui/modal-layer";
import { REIMBURSEMENT_BUCKETS } from "../ui/reimbursement-buckets";
import SearchField from "../ui/SearchField";
import Select from "../ui/Select";
import TablePagination from "../ui/TablePagination";

type Status = {
  connected: boolean;
  selected?: boolean;
  lastSync: string | null;
  syncFailed: boolean;
  claimUrl?: string | null;
};
type Dates = { from: string; to: string };

/** The most claims the API returns in one request. */
const FETCH_SIZE = 1000;

function currentMonth(): Dates {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return { from: `${prefix}-01`, to: `${prefix}-${lastDay}` };
}

const formatDate = (iso: string) => iso.split("-").toReversed().join("/");

/** Every claim in the dates, so the cards can count each status. */
async function fetchClaims(path: string, dates: Dates) {
  const claims = new Map<string, Claim>();
  for (let page = 1; ; page += 1) {
    const query = new URLSearchParams({ page: String(page), size: String(FETCH_SIZE) });
    if (dates.from) query.set("from", dates.from);
    if (dates.to) query.set("to", dates.to);
    const result = await api<{ total: number; claims: Claim[] }>(`${path}?${query}`);
    for (const claim of result.claims) claims.set(claim.id, claim);
    if (page * FETCH_SIZE >= result.total) return [...claims.values()];
  }
}

function StatusBadge({ status, outline = false }: { status: string; outline?: boolean }) {
  const bucket = billablesBucket(status);
  return (
    <span className={`myr-badge is-${bucket}${outline && bucket !== "paid" ? " is-outline" : ""}`}>
      {status || "Pending"}
    </span>
  );
}

function ClaimDetails({
  claim,
  finance,
  onClose,
}: {
  claim: Claim;
  finance: boolean;
  onClose: () => void;
}) {
  const isTopLayer = useModalLayer(true);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopLayer()) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isTopLayer, onClose]);

  return createPortal(
    <div className="myr-overlay" role="presentation" onClick={onClose}>
      <div
        className="myr-dialog billables-claim-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="billables-claim-heading"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="myr-dialog-head">
          <h2 id="billables-claim-heading">
            {finance ? "Reimbursement Claim" : "Reimbursement Details"}
          </h2>
          <button
            type="button"
            className="myr-icon-x"
            aria-label="Close"
            autoFocus
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="myr-detail-grid">
          <div className="myr-detail-main">
            <div>
              <span>Title</span>
              <strong>{claim.title || "Untitled reimbursement"}</strong>
            </div>
            <div>
              <span>Type</span>
              <strong>{claim.category || "—"}</strong>
            </div>
            <div>
              <span>Amount</span>
              <strong>{formatFinanceMoneyExact(claim.amount, claim.currency)}</strong>
            </div>
          </div>
          <div className="myr-detail-side">
            <StatusBadge status={claim.status} outline />
            {finance ? (
              <div className="myr-fact">
                <span>Employee</span>
                <strong>
                  {claim.employee?.name || "—"}
                  {claim.employee?.employeeNumber ? (
                    <small>{claim.employee.employeeNumber}</small>
                  ) : null}
                </strong>
              </div>
            ) : null}
            <div className="myr-fact">
              <span>Expense Date</span>
              <strong>{formatDate(claim.expenseDate)}</strong>
            </div>
          </div>
        </div>
        <div className="myr-detail-block">
          <span>Description</span>
          <p>{claim.description || "—"}</p>
        </div>
        <div className="myr-dialog-actions">
          <button type="button" className="myr-btn myr-btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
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
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [draftDates, setDraftDates] = useState(currentMonth);
  const [dates, setDates] = useState(draftDates);
  const [bucket, setBucket] = useState<ReimbursementBucket>("pending");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Claim | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const datesInvalid = Boolean(draftDates.from && draftDates.to && draftDates.from > draftDates.to);

  useEffect(() => {
    if (draftDates === dates || datesInvalid) return;
    const timer = setTimeout(() => {
      setPage(1);
      setDates(draftDates);
    }, 300);
    return () => clearTimeout(timer);
  }, [draftDates, dates, datesInvalid]);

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
          const rows = await fetchClaims(
            `/api/org/payroll/billables/${finance ? "finance" : "me"}`,
            dates,
          );
          if (!live) return;
          setClaims(rows);
        } else {
          setClaims(null);
        }
        setError("");
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : "Could not load reimbursements.");
      } finally {
        if (live) {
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
  }, [finance, dates, refreshKey]);

  if (!status && !error) return <LoadingMark label="Loading reimbursements" />;
  if (status && !status.connected) {
    if (status.selected)
      return (
        <p role="status">
          Billables is selected for this entity. Ask a Kaarya administrator to connect Billables in
          Superadmin.
        </p>
      );
    return <>{children}</>;
  }

  const inBucket = (claims ?? []).filter((claim) => billablesBucket(claim.status) === bucket);
  const visible = searchBillablesClaims(inBucket, { query: search, category });
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const rows = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const active = REIMBURSEMENT_BUCKETS.find((item) => item.id === bucket)!;
  const categories = [
    ...new Set([category, ...(claims ?? []).map((claim) => claim.category ?? "")]),
  ]
    .filter(Boolean)
    .toSorted((a, b) => a.localeCompare(b));
  const syncText = status?.lastSync
    ? `Last updated from Billables: ${formatDateTime12(status.lastSync)}`
    : "Waiting for the first update from Billables.";

  return (
    <div className="myr-page billables-page">
      <header className="myr-header billables-header">
        <div>
          <h1>{finance ? "Reimbursement" : "My Reimbursements"}</h1>
          <p>{finance ? syncText : "Track and manage your expense claims"}</p>
          {finance ? null : <p>{syncText}</p>}
        </div>
        <Button variant="ghost" disabled={loading} onClick={() => setRefreshKey((key) => key + 1)}>
          <RefreshCw size={16} aria-hidden />
          {loading ? "Refreshing…" : "Refresh"}
        </Button>
      </header>
      {status?.syncFailed ? (
        <p role="status">Updates from Billables are delayed. Kaarya will retry automatically.</p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}

      <div className="myr-stats">
        {REIMBURSEMENT_BUCKETS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`myr-stat is-${id}${bucket === id ? " is-on" : ""}`}
            aria-pressed={bucket === id}
            onClick={() => {
              setBucket(id);
              setPage(1);
            }}
          >
            <span className={`myr-stat-icon is-${id}`} aria-hidden="true">
              <Icon size={18} strokeWidth={2.2} />
            </span>
            <span className="myr-stat-copy">
              <span className="myr-stat-label">{label}</span>
              <strong>
                {claims
                  ? claims.filter((claim) => billablesBucket(claim.status) === id).length
                  : "—"}
              </strong>
            </span>
            <span className="myr-stat-go" aria-hidden="true">
              <ChevronRight size={16} />
            </span>
          </button>
        ))}
      </div>

      <section className="myr-card myr-list-card" aria-busy={loading}>
        <div className="myr-list-head">
          <div className="myr-list-copy">
            <h2>{active.title}</h2>
            <p>{active.subtitle}</p>
          </div>
          <div className="myr-filters billables-filters">
            <SearchField
              containerClassName="myr-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder={finance ? "Search by name or type..." : "Search by title or type..."}
              aria-label={finance ? "Search by name or type" : "Search by title or type"}
            />
            {finance ? (
              <div className="billables-category">
                <Select
                  value={category}
                  onChange={(value) => {
                    setCategory(value);
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: "All categories" },
                    ...categories.map((name) => ({ value: name, label: name })),
                  ]}
                  aria-label="Category"
                />
              </div>
            ) : null}
            <label className="myr-range">
              <span>From</span>
              <input
                type="date"
                aria-label="Expense date from"
                value={draftDates.from}
                max={draftDates.to || undefined}
                onChange={(event) => setDraftDates({ ...draftDates, from: event.target.value })}
              />
            </label>
            <label className="myr-range">
              <span>To</span>
              <input
                type="date"
                aria-label="Expense date to"
                value={draftDates.to}
                min={draftDates.from || undefined}
                onChange={(event) => setDraftDates({ ...draftDates, to: event.target.value })}
              />
            </label>
            <button
              type="button"
              className="myr-clear"
              onClick={() => {
                setSearch("");
                setCategory("");
                setDraftDates({ from: "", to: "" });
                setPage(1);
              }}
            >
              <History size={15} aria-hidden="true" />
              Clear all
            </button>
          </div>
        </div>
        {datesInvalid ? (
          <p className="myr-inline-error" role="alert">
            From date must be on or before the to date.
          </p>
        ) : null}

        {!claims ? (
          error ? null : (
            <LoadingMark label="Loading claims" />
          )
        ) : rows.length === 0 ? (
          <div className="myr-empty myr-empty-inline">
            <h2>No reimbursements found</h2>
            <p>
              {inBucket.length
                ? "No claims match your search."
                : dates.from || dates.to
                  ? "Nothing in this status for these dates."
                  : "Nothing in this status yet."}
            </p>
          </div>
        ) : (
          <>
            <div className="myr-table-wrap" data-paginated-table>
              <table className="myr-table billables-claim-table">
                <thead>
                  <tr>
                    <th className="myr-title-cell">{finance ? "Employee" : "Title"}</th>
                    <th className={finance ? "billables-claim-date" : undefined}>Expense Date</th>
                    <th className="billables-claim-category">{finance ? "Category" : "Type"}</th>
                    <th>Amount</th>
                    <th>Status</th>
                    {finance ? <th>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((claim) => (
                    <tr
                      key={claim.id}
                      tabIndex={finance ? undefined : 0}
                      onClick={() => setDetail(claim)}
                      onKeyDown={
                        finance
                          ? undefined
                          : (event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setDetail(claim);
                              }
                            }
                      }
                    >
                      <td className="myr-title-cell billables-claim-text">
                        {finance ? (
                          <>
                            {claim.employee?.name || "—"}
                            {claim.employee?.employeeNumber ? (
                              <small className="muted">{claim.employee.employeeNumber}</small>
                            ) : null}
                            <small className="muted billables-claim-inline-date">
                              {formatDate(claim.expenseDate)}
                            </small>
                          </>
                        ) : (
                          claim.title || "Untitled reimbursement"
                        )}
                      </td>
                      <td className={finance ? "billables-claim-date" : undefined}>
                        {formatDate(claim.expenseDate)}
                      </td>
                      <td className="billables-claim-category billables-claim-text">
                        {claim.category || "—"}
                      </td>
                      <td className="myr-amount-cell">
                        {formatFinanceMoneyExact(claim.amount, claim.currency)}
                      </td>
                      <td>
                        <StatusBadge status={claim.status} />
                      </td>
                      {finance ? (
                        <td>
                          <button
                            type="button"
                            className="text-btn"
                            aria-label={`View ${claim.title || "claim"}`}
                          >
                            View
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={currentPage}
              pageSize={pageSize}
              totalItems={visible.length}
              onPageChange={setPage}
              itemLabel="claims"
            />
          </>
        )}
      </section>

      {finance ? null : (
        <section className="myr-card myr-form-card">
          <div className="myr-form-head">
            <h2>Claim a Reimbursement</h2>
            <p>Submit your claim in Billables. Its status appears here.</p>
          </div>
          {status?.claimUrl ? (
            <a
              className="btn billables-claim-link"
              href={status.claimUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Claim on Billables
              <ExternalLink size={16} aria-label="(opens in a new tab)" />
            </a>
          ) : null}
        </section>
      )}

      {detail ? (
        <ClaimDetails claim={detail} finance={finance} onClose={() => setDetail(null)} />
      ) : null}
    </div>
  );
}
