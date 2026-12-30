import { formatDateTime12 } from "../lib/shift-time";
import { Check, ChevronRight, Eye, History, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import BillablesClaimForm from "./BillablesClaimForm";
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

type ReviewAction = "approve" | "reject";
type Receipt = { id: string; filename: string; mimetype: string; downloadable: boolean };
type ReviewAccess = { status: string; stage: string | null; canReview: boolean; actions: string[] };
type LiveClaim = ReviewAccess & { attachments: Receipt[] };
const claimPath = (id: string) => "/api/org/payroll/billables/claims/" + id;

function allowedActions(access?: ReviewAccess) {
  return access?.canReview &&
    access.stage === "Finance" &&
    access.status.toLowerCase() === "pending"
    ? access.actions
    : [];
}

function ClaimRowActions({
  claim,
  onOpen,
  refreshKey,
}: {
  claim: Claim;
  onOpen: (action?: ReviewAction) => void;
  refreshKey: number;
}) {
  const [access, setAccess] = useState<ReviewAccess>();
  const { id, title, status } = claim;

  useEffect(() => {
    setAccess(undefined);
    if (status.toLowerCase() !== "pending") return;
    const controller = new AbortController();
    void api<ReviewAccess>(claimPath(id) + "?finance=true", { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) setAccess(result);
      },
      () => {
        /* Details can still be opened if Billables is unavailable. */
      },
    );
    return () => controller.abort();
  }, [id, status, refreshKey]);

  const actions = allowedActions(access);
  const name = title || "claim";
  return (
    <div className="billables-row-actions">
      <button
        type="button"
        className="reim-link-action is-primary"
        aria-label={`View ${name}`}
        onClick={() => onOpen()}
      >
        <Eye size={16} aria-hidden />
        View
      </button>
      {(actions.includes("approve") || actions.includes("reject")) && (
        <div className="reim-actions-row billables-review-actions">
          {actions.includes("approve") && (
            <button
              type="button"
              className="reim-icon-btn is-check"
              aria-label={`Approve ${name}`}
              title="Review and approve"
              onClick={() => onOpen("approve")}
            >
              <Check size={16} aria-hidden />
            </button>
          )}
          {actions.includes("reject") && (
            <button
              type="button"
              className="reim-icon-btn is-cross"
              aria-label={`Reject ${name}`}
              title="Review and reject"
              onClick={() => onOpen("reject")}
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ClaimReceipt({ receipt, path, query }: { receipt: Receipt; path: string; query: string }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const { id, downloadable, mimetype, filename } = receipt;

  useEffect(() => {
    if (!downloadable) return;
    const controller = new AbortController();
    const endpoint = path + "/attachments/" + encodeURIComponent(id) + "/download" + query;
    void api<{ url: string }>(endpoint, { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) setUrl(result.url);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [id, downloadable, path, query, retry]);

  const isImage = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimetype);
  return (
    <li>
      <div className="myr-file-meta">
        <strong>{filename}</strong>
        {url ? (
          <>
            {isImage && !imageFailed && (
              <img
                src={url}
                alt={filename}
                referrerPolicy="no-referrer"
                loading="lazy"
                className="block max-h-80 max-w-full object-contain"
                onError={() => setImageFailed(true)}
              />
            )}
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open original receipt: ${filename}`}
            >
              Open original receipt
            </a>
          </>
        ) : failed ? (
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              setFailed(false);
              setRetry((value) => value + 1);
            }}
          >
            Retry loading receipt
          </button>
        ) : downloadable ? (
          <small role="status">Loading receipt…</small>
        ) : (
          <small>Receipt access unavailable</small>
        )}
      </div>
    </li>
  );
}

function ClaimDetails({
  claim,
  finance,
  claimUrl,
  initialAction,
  onChanged,
  onClose,
}: {
  claim: Claim;
  finance: boolean;
  claimUrl?: string | null;
  initialAction?: ReviewAction;
  onChanged: (status: string) => void;
  onClose: () => void;
}) {
  const path = claimPath(claim.id);
  const query = finance ? "?finance=true" : "";
  const [live, setLive] = useState<LiveClaim>();
  const [unavailable, setUnavailable] = useState(false);
  const [pending, setPending] = useState<string>();
  const [rejecting, setRejecting] = useState(initialAction === "reject");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void api<NonNullable<typeof live>>(path + query, { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) {
          setLive(result);
          setUnavailable(false);
        }
      },
      () => {
        if (!controller.signal.aborted) setUnavailable(true);
      },
    );
    return () => controller.abort();
  }, [path, query, refresh]);

  const canReview =
    finance &&
    live?.canReview &&
    live.stage === "Finance" &&
    live.status.toLowerCase() === "pending";

  async function review(action: "approve" | "reject") {
    if (pending || !canReview || !live?.actions.includes(action)) return;
    setPending(action);
    setError("");
    try {
      const result = await api<{ status: string; stage?: string | null }>(path + "/actions", {
        method: "POST",
        body: JSON.stringify({
          action,
          expectedStage: live.stage,
          ...(action === "reject" ? { comment: reason.trim() } : {}),
        }),
      });
      setLive({ ...live, status: result.status, stage: result.stage ?? null, actions: [] });
      setRejecting(false);
      setRefresh((value) => value + 1);
      onChanged(result.status);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update the claim.");
      setRefresh((value) => value + 1);
    } finally {
      setPending(undefined);
    }
  }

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
            <StatusBadge status={live?.status ?? claim.status} outline />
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
        <div className="myr-detail-block">
          <span>Receipts</span>
          {live ? (
            live.attachments.length ? (
              <ul className="myr-picked billables-receipts">
                {live.attachments.map((receipt) => (
                  <ClaimReceipt key={receipt.id} receipt={receipt} path={path} query={query} />
                ))}
              </ul>
            ) : (
              <p>No receipts available for this claim.</p>
            )
          ) : unavailable ? (
            <>
              <p>Receipts couldn’t be loaded for your Billables account.</p>
              {claimUrl && (
                <a href={claimUrl} target="_blank" rel="noopener noreferrer">
                  Open Billables
                </a>
              )}
            </>
          ) : (
            <p role="status">Loading receipts…</p>
          )}
        </div>
        {canReview && live.actions.includes("reject") && rejecting && (
          <label className="myr-field">
            <span className="myr-label">Rejection reason</span>
            <textarea
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        )}
        {finance &&
          live?.canReview &&
          live.status.toLowerCase() === "pending" &&
          (!canReview || live.actions.length === 0) && (
            <p className="muted">
              {canReview
                ? "Billables hasn’t granted approval or rejection for this claim."
                : live.stage
                  ? `Current approval stage in Billables: ${live.stage}.`
                  : "Waiting for the approval stage from Billables."}
            </p>
          )}
        {error && (
          <p className="myr-inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="myr-dialog-actions">
          {canReview && live.actions.includes("approve") && !rejecting && (
            <Button
              type="button"
              disabled={Boolean(pending)}
              onClick={() => void review("approve")}
            >
              {pending === "approve"
                ? "Approving…"
                : initialAction === "approve"
                  ? "Confirm approval"
                  : "Approve"}
            </Button>
          )}
          {canReview && live.actions.includes("reject") && (
            <button
              type="button"
              className="myr-btn myr-btn-ghost"
              disabled={Boolean(pending) || (rejecting && !reason.trim())}
              onClick={() => (rejecting ? void review("reject") : setRejecting(true))}
            >
              {pending === "reject" ? "Rejecting…" : rejecting ? "Confirm rejection" : "Reject"}
            </button>
          )}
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
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimSubmitted, setClaimSubmitted] = useState(false);
  const [initialAction, setInitialAction] = useState<ReviewAction>();
  const openDetail = (claim: Claim, action?: ReviewAction) => {
    setInitialAction(action);
    setDetail(claim);
  };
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
    <div className={finance ? "reim-page billables-page" : "myr-page billables-page"}>
      <header className={finance ? "reim-header billables-header" : "myr-header billables-header"}>
        <div>
          <h1 className={finance ? "reim-title" : undefined}>
            {finance ? "Reimbursements" : "My Reimbursements"}
          </h1>
          <p className={finance ? "reim-subtitle" : undefined}>{syncText}</p>
        </div>
        {finance && (
          <Button
            className="billables-toolbar-button"
            variant="ghost"
            disabled={loading}
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            <RefreshCw size={16} aria-hidden />
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        )}
      </header>
      {status?.syncFailed ? (
        <p role="status">Updates from Billables are delayed. Kaarya will retry automatically.</p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}

      {!finance && (
        <div className="billables-employee-toolbar">
          <Button
            type="button"
            className="billables-toolbar-button"
            onClick={() => {
              setClaimSubmitted(false);
              setClaimFormOpen(true);
            }}
          >
            <Plus size={16} aria-hidden />
            <span>Claim Reimbursement</span>
          </Button>
          <Button
            className="billables-toolbar-button"
            variant="ghost"
            disabled={loading}
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            <RefreshCw size={16} aria-hidden />
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      )}
      {claimSubmitted && (
        <p role="status">Claim submitted to Billables. It will appear after the next sync.</p>
      )}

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

      <section
        className={finance ? "reim-card billables-list" : "myr-card myr-list-card billables-list"}
        aria-busy={loading}
      >
        <div className="myr-list-head">
          <div className="myr-list-copy">
            <h2>{active.title}</h2>
            <p>{active.subtitle}</p>
          </div>
        </div>
        <div className="myr-filters billables-filters">
          <SearchField
            containerClassName="myr-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder={finance ? "Search by employee or claim…" : "Search by title or type…"}
            aria-label={finance ? "Search by employee or claim" : "Search by title or type"}
          />
          {finance && categories.length > 0 ? (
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
          <label className="myr-filter-date billables-date-filter">
            <span>From</span>
            <input
              type="date"
              aria-label="Expense date from"
              value={draftDates.from}
              max={draftDates.to || undefined}
              onChange={(event) => setDraftDates({ ...draftDates, from: event.target.value })}
            />
          </label>
          <label className="myr-filter-date billables-date-filter">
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
                    <th className="billables-claim-category">{finance ? "Claim" : "Type"}</th>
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
                      onClick={finance ? undefined : () => openDetail(claim)}
                      onKeyDown={
                        finance
                          ? undefined
                          : (event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                openDetail(claim);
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
                              {claim.title || "Untitled reimbursement"}
                            </small>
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
                        {finance ? claim.title || "Untitled reimbursement" : claim.category || "—"}
                        {finance && claim.category && (
                          <small className="muted">{claim.category}</small>
                        )}
                      </td>
                      <td className="myr-amount-cell">
                        {formatFinanceMoneyExact(claim.amount, claim.currency)}
                        {claim.paid ? (
                          <small className="billables-claim-paid">
                            Paid {formatFinanceMoneyExact(claim.paid.amount, claim.paid.currency)}{" "}
                            in {claim.paid.period}
                          </small>
                        ) : null}
                      </td>
                      <td>
                        <StatusBadge status={claim.status} />
                      </td>
                      {finance ? (
                        <td>
                          <ClaimRowActions
                            claim={claim}
                            refreshKey={refreshKey}
                            onOpen={(action) => openDetail(claim, action)}
                          />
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

      {claimFormOpen && (
        <BillablesClaimForm
          onClose={() => setClaimFormOpen(false)}
          onSaved={() => {
            setClaimFormOpen(false);
            setClaimSubmitted(true);
            setRefreshKey((value) => value + 1);
          }}
        />
      )}

      {detail ? (
        <ClaimDetails
          key={detail.id}
          claim={detail}
          initialAction={initialAction}
          finance={finance}
          claimUrl={status?.claimUrl}
          onChanged={(updatedStatus) => {
            setClaims(
              (rows) =>
                rows?.map((row) =>
                  row.id === detail.id ? { ...row, status: updatedStatus } : row,
                ) ?? null,
            );
            setDetail({ ...detail, status: updatedStatus });
          }}
          onClose={() => setDetail(null)}
        />
      ) : null}
    </div>
  );
}
