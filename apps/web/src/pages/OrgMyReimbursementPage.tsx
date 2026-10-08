import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  Paperclip,
  Plus,
  Search,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type Category = {
  id: string;
  name: string;
  status: string;
  receiptRequired: boolean;
  policyLimit: string | null;
};

type ClaimEvent = {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  comment: string | null;
  createdAt: string;
};

type Claim = {
  id: string;
  status: string;
  expenseDate: string;
  description: string;
  currency: string;
  amountClaimed: string;
  amountApproved: string | null;
  exceededLimit: boolean;
  hasReceipt: boolean;
  receiptFileName: string | null;
  reviewerComment: string | null;
  /** categoryId is included in list serialization so resubmit can prefill it. */
  categoryId?: string | null;
  category?: { id?: string; name: string; receiptRequired: boolean };
  events?: ClaimEvent[];
};

const getCurrencySymbol = (curr: string) => {
  try {
    return (
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: curr,
        currencyDisplay: "narrowSymbol",
      })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value || curr
    );
  } catch {
    return curr;
  }
};

const money = (value: string | number | null | undefined, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return `${currency} ${value}`;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};

/** Build a local YYYY-MM-DD string without UTC offset shift. */
const localDateString = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

/** Validate the amount field: must be a positive number with ≤ 2 decimal places. */
const parseAmount = (raw: string): number | null => {
  const trimmed = raw.trim();
  // Reject comma-formatted numbers like "1,000"
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n > 0 ? n : null;
};

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  partially_approved: "Partially approved",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  ready_for_payout: "Ready for payout",
  queued_for_payroll: "Queued for payroll",
  paid: "Paid",
  payment_failed: "Payment failed",
};

const statusLabel = (status: string) => STATUS_LABELS[status] ?? status.replace(/_/g, " ");

const badgeClass = (status: string) => {
  switch (status) {
    case "paid":
      return "is-paid";
    case "approved":
      return "is-approved";
    case "partially_approved":
      return "is-partially-approved";
    case "ready_for_payout":
    case "queued_for_payroll":
      return "is-queued";
    case "rejected":
      return "is-rejected";
    case "payment_failed":
      return "is-failed";
    case "draft":
      return "is-draft";
    case "withdrawn":
      return "is-withdrawn";
    case "submitted":
    case "under_review":
    default:
      return "is-pending";
  }
};

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "submitted", label: "Submitted" },
  { value: "under_review", label: "Under review" },
  { value: "partially_approved", label: "Partially approved" },
  { value: "approved", label: "Approved" },
  { value: "ready_for_payout", label: "Ready for payout" },
  { value: "queued_for_payroll", label: "Queued for payroll" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
  { value: "payment_failed", label: "Payment failed" },
  { value: "withdrawn", label: "Withdrawn" },
];

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB — matches server

export default function OrgMyReimbursementPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [detail, setDetail] = useState<Claim | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Search & Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const cardRef = useRef<HTMLElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const paginationRef = useRef<HTMLDivElement>(null);
  const [cardMinHeight, setCardMinHeight] = useState<number | undefined>(undefined);

  const calculateItemsPerPage = useCallback(() => {
    const vh = window.innerHeight;
    let availableHeightForRows: number;
    let rowHeight = 50;

    // Maintain consistent responsive card height so pagination stays bottom-aligned on all pages
    if (cardRef.current) {
      const cardRect = cardRef.current.getBoundingClientRect();
      const scrollParent = cardRef.current.closest(".workspace-content");
      let availableCardHeight: number;
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const topInsideParent = cardRect.top - parentRect.top + scrollParent.scrollTop;
        availableCardHeight = scrollParent.clientHeight - topInsideParent - 24;
      } else {
        availableCardHeight = vh - cardRect.top - 36;
      }

      if (availableCardHeight > 250) {
        setCardMinHeight((prev) =>
          prev === undefined || Math.abs(prev - availableCardHeight) > 2
            ? availableCardHeight
            : prev,
        );
      }
    }

    if (tableWrapRef.current) {
      const wrapRect = tableWrapRef.current.getBoundingClientRect();
      const thead = tableWrapRef.current.querySelector("thead");
      const theadHeight = thead ? thead.getBoundingClientRect().height : 42;

      const paginationEl = paginationRef.current;
      const paginationHeight = paginationEl ? paginationEl.getBoundingClientRect().height : 40;

      // Bottom clearance: pagination bar + card bottom padding/gap (48px) + container margin/buffer (24px)
      const bottomBuffer = paginationHeight + 72;

      // Check if container has a scroll parent (.workspace-content)
      const scrollParent = tableWrapRef.current.closest(".workspace-content");
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const topInsideParent = wrapRect.top - parentRect.top + scrollParent.scrollTop;
        const availableInsideParent =
          scrollParent.clientHeight - topInsideParent - theadHeight - bottomBuffer;
        availableHeightForRows =
          availableInsideParent > 0
            ? availableInsideParent
            : vh - wrapRect.top - theadHeight - bottomBuffer;
      } else {
        availableHeightForRows = vh - wrapRect.top - theadHeight - bottomBuffer;
      }

      const sampleRow = tableWrapRef.current.querySelector("tbody tr");
      if (sampleRow) {
        const h = sampleRow.getBoundingClientRect().height;
        if (h > 30 && h < 120) {
          rowHeight = h;
        }
      }
    } else {
      // Dynamic fallback before DOM table is mounted:
      availableHeightForRows = vh - 360;
    }

    const count = Math.floor(availableHeightForRows / rowHeight);
    // Dynamic row count with a minimum of 3, with no artificial upper limit on larger screens
    const calculated = Math.max(3, count);
    setItemsPerPage((prev) => (prev !== calculated ? calculated : prev));
  }, []);

  useEffect(() => {
    calculateItemsPerPage();

    const handleResize = () => {
      calculateItemsPerPage();
    };

    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        calculateItemsPerPage();
      });
      if (cardRef.current?.parentElement) {
        observer.observe(cardRef.current.parentElement);
      } else {
        observer.observe(document.body);
      }
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      if (observer) {
        observer.disconnect();
      }
    };
  }, [calculateItemsPerPage]);

  useEffect(() => {
    if (!loading) {
      const id = requestAnimationFrame(() => {
        calculateItemsPerPage();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [loading, calculateItemsPerPage]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const today = localDateString();

  const user = readUser();
  const orgCurrency =
    activeMembership(user)?.organization?.currency ||
    claims.find((c) => c.currency)?.currency ||
    "INR";
  const currencySymbol = useMemo(() => getCurrencySymbol(orgCurrency), [orgCurrency]);

  const [form, setForm] = useState({
    categoryId: "",
    expenseDate: today,
    description: "",
    amountClaimed: "",
    resubmittedFromId: "" as string | "",
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  /** Track the draft ID created during a failed submit so we can reuse it on retry. */
  const pendingDraftId = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [claimRes, catRes] = await Promise.all([
        api<{ success: true; data: Claim[] }>("/api/org/me/reimbursement-claims"),
        api<{ success: true; data: Category[] }>(
          "/api/org/payroll/reimbursement-categories?status=active",
        ),
      ]);
      setClaims(claimRes.data);
      setCategories(catRes.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load claims.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const openDetail = async (id: string) => {
    try {
      const res = await api<{ success: true; data: Claim }>(
        `/api/org/me/reimbursement-claims/${id}`,
      );
      setDetail(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load claim.");
    }
  };

  const submitClaim = async () => {
    // --- Client-side validation before touching the server ---
    const category = categories.find((c) => c.id === form.categoryId);
    if (!form.categoryId || !category) {
      showError("Please select a category.");
      return;
    }
    if (!form.expenseDate) {
      showError("Please select an expense date.");
      return;
    }
    if (form.expenseDate > today) {
      showError("Expense date cannot be in the future.");
      return;
    }
    const amount = parseAmount(form.amountClaimed);
    if (amount === null) {
      showError(
        "Enter a valid amount (positive number with at most 2 decimal places, e.g. 150.50).",
      );
      return;
    }
    const desc = form.description.trim();
    if (desc.length < 3 || desc.length > 500) {
      showError("Description must be between 3 and 500 characters.");
      return;
    }
    if (receiptFile) {
      if (receiptFile.size > MAX_FILE_BYTES) {
        showError("File must be 10 MB or smaller.");
        return;
      }
      const allowedExtensions = [".jpg", ".jpeg", ".png", ".pdf"];
      const hasValidExt = allowedExtensions.some((ext) =>
        receiptFile.name.toLowerCase().endsWith(ext),
      );
      if (!hasValidExt) {
        showError("Receipt must be a JPG, PNG, or PDF file.");
        return;
      }
    }

    setSaving(true);
    try {
      // Reuse an existing draft ID on retry; create a new one otherwise.
      let draftId = pendingDraftId.current;
      if (!draftId) {
        const created = await api<{ success: true; data: Claim }>(
          "/api/org/me/reimbursement-claims",
          {
            method: "POST",
            body: JSON.stringify({
              categoryId: form.categoryId,
              expenseDate: form.expenseDate,
              description: form.description.trim(),
              amountClaimed: amount,
              currency: orgCurrency,
              resubmittedFromId: form.resubmittedFromId || null,
              submit: false,
            }),
          },
        );
        draftId = created.data.id;
        pendingDraftId.current = draftId;
      } else {
        await api(`/api/org/me/reimbursement-claims/${draftId}`, {
          method: "PUT",
          body: JSON.stringify({
            categoryId: form.categoryId,
            expenseDate: form.expenseDate,
            description: form.description.trim(),
            amountClaimed: amount,
            currency: orgCurrency,
            resubmittedFromId: form.resubmittedFromId || null,
            submit: false,
          }),
        });
      }

      if (receiptFile) {
        const body = new FormData();
        body.append("receipt", receiptFile);
        await api(`/api/org/me/reimbursement-claims/${draftId}/receipt`, {
          method: "POST",
          body,
        });
      }

      await api(`/api/org/me/reimbursement-claims/${draftId}/submit`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      // Success — clear pending draft reference and reset form
      pendingDraftId.current = null;
      showSuccess("Claim submitted.");
      setShowForm(false);
      setForm({
        categoryId: "",
        expenseDate: today,
        description: "",
        amountClaimed: "",
        resubmittedFromId: "",
      });
      setReceiptFile(null);
      await load();
    } catch (err) {
      // pendingDraftId.current is kept so the user can retry without creating another draft
      showError(err instanceof Error ? err.message : "Could not submit claim.");
    } finally {
      setSaving(false);
    }
  };

  const withdraw = async (id: string) => {
    try {
      await api(`/api/org/me/reimbursement-claims/${id}/withdraw`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Claim withdrawn.");
      setDetail(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not withdraw.");
    }
  };

  // Category options for dropdown
  const categoryOptions = useMemo(
    () => [
      { value: "", label: "Select category" },
      ...categories.map((c) => ({ value: c.id, label: c.name })),
    ],
    [categories],
  );

  // Filtered and paginated claims
  const filteredClaims = useMemo(() => {
    let list = claims;
    if (statusFilter !== "all") {
      list = list.filter((c) => c.status === statusFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.description.toLowerCase().includes(q) ||
          (c.category?.name && c.category.name.toLowerCase().includes(q)) ||
          c.expenseDate.includes(q) ||
          c.amountClaimed.includes(q),
      );
    }
    return list;
  }, [claims, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredClaims.length / itemsPerPage));

  // Clamp page when the list shrinks (e.g. after a withdraw)
  useEffect(() => {
    setPage((p) => Math.min(p, totalPages));
  }, [totalPages]);

  const paginatedClaims = useMemo(() => {
    const start = (page - 1) * itemsPerPage;
    return filteredClaims.slice(start, start + itemsPerPage);
  }, [filteredClaims, page, itemsPerPage]);

  const amountValid = parseAmount(form.amountClaimed) !== null;
  const canSubmit =
    !saving &&
    Boolean(form.categoryId) &&
    Boolean(form.expenseDate) &&
    form.expenseDate <= today &&
    form.description.trim().length >= 3 &&
    form.description.trim().length <= 500 &&
    amountValid;

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  return (
    <div className="myreim-page">
      <header className="myreim-header">
        <div className="myreim-header-copy">
          <h1 className="myreim-title">My Reimbursements</h1>
          <p className="myreim-subtitle">View and manage your expense reimbursements</p>
        </div>
        {categories.length > 0 && (
          <button
            type="button"
            className="myreim-btn-primary"
            onClick={() => {
              pendingDraftId.current = null;
              setForm({
                categoryId: "",
                expenseDate: today,
                description: "",
                amountClaimed: "",
                resubmittedFromId: "",
              });
              setReceiptFile(null);
              setShowForm(true);
            }}
          >
            <Plus size={16} aria-hidden /> New Claim
          </button>
        )}
      </header>

      {claims.length === 0 ? (
        <section className="myreim-card">
          <div className="myreim-empty-box">
            <div className="myreim-empty-icon-wrap">
              <FileText size={32} className="myreim-empty-icon" aria-hidden />
              {categories.length > 0 && (
                <span className="myreim-empty-badge" aria-hidden>
                  <Plus size={12} strokeWidth={3} />
                </span>
              )}
            </div>
            {categories.length === 0 ? (
              <>
                <h3 className="myreim-empty-title">Reimbursement Not Configured</h3>
                <p className="myreim-empty-sub">
                  Reimbursement is not configured for your organization yet.
                </p>
              </>
            ) : (
              <>
                <h3 className="myreim-empty-title">No reimbursements found</h3>
                <p className="myreim-empty-sub">No reimbursements match your current filters.</p>
                <button
                  type="button"
                  className="myreim-btn-primary"
                  onClick={() => {
                    pendingDraftId.current = null;
                    setForm({
                      categoryId: "",
                      expenseDate: today,
                      description: "",
                      amountClaimed: "",
                      resubmittedFromId: "",
                    });
                    setReceiptFile(null);
                    setShowForm(true);
                  }}
                >
                  <Plus size={16} aria-hidden /> Submit a Claim
                </button>
              </>
            )}
          </div>
        </section>
      ) : (
        <section
          className="myreim-card"
          ref={cardRef}
          style={{ minHeight: cardMinHeight ? `${cardMinHeight}px` : undefined }}
        >
          {/* Toolbar */}
          <div className="myreim-toolbar">
            <div className="myreim-search-box">
              <Search className="myreim-search-icon" size={16} aria-hidden />
              <input
                className="myreim-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search claims..."
              />
            </div>

            <div className="myreim-filter-unit">
              <Select
                matchTrigger
                value={statusFilter}
                onChange={setStatusFilter}
                options={STATUS_OPTIONS}
              />
            </div>
          </div>

          {filteredClaims.length === 0 ? (
            <div className="myreim-empty-box myreim-empty-box-filter">
              <h3 className="myreim-empty-title">No reimbursements found</h3>
              <p className="myreim-empty-sub">No reimbursements match your current filters.</p>
            </div>
          ) : (
            <>
              <div className="myreim-table-wrap" ref={tableWrapRef}>
                <table className="myreim-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Category</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedClaims.map((row) => (
                      <tr key={row.id}>
                        <td>{row.expenseDate}</td>
                        <td className="myreim-cell-bold">{row.category?.name ?? "—"}</td>
                        <td>{money(row.amountClaimed, row.currency || orgCurrency)}</td>
                        <td>
                          <span className={`myreim-badge ${badgeClass(row.status)}`}>
                            {statusLabel(row.status)}
                          </span>
                        </td>
                        <td>
                          <div className="myreim-actions-row">
                            <button
                              type="button"
                              className="myreim-link-action"
                              onClick={() => void openDetail(row.id)}
                            >
                              View
                            </button>
                            {row.status === "rejected" && (
                              <button
                                type="button"
                                className="myreim-link-action"
                                onClick={() => {
                                  pendingDraftId.current = null;
                                  setForm({
                                    categoryId: row.categoryId ?? row.category?.id ?? "",
                                    expenseDate: row.expenseDate,
                                    description: row.description,
                                    amountClaimed: row.amountClaimed,
                                    resubmittedFromId: row.id,
                                  });
                                  setReceiptFile(null);
                                  setShowForm(true);
                                }}
                              >
                                Resubmit
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="myreim-pagination-bar" ref={paginationRef}>
                <span>
                  Showing {filteredClaims.length === 0 ? 0 : (page - 1) * itemsPerPage + 1}
                  {" – "}
                  {Math.min(page * itemsPerPage, filteredClaims.length)} of{" "}
                  {filteredClaims.length} claims
                </span>
                {filteredClaims.length > itemsPerPage && (
                  <div className="myreim-pagination-nav">
                    <button
                      type="button"
                      className="myreim-page-btn"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="myreim-page-btn is-active"
                      aria-current="page"
                    >
                      {page}
                    </button>
                    <button
                      type="button"
                      className="myreim-page-btn"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* Modal: New claim / Resubmit claim */}
      {showForm && (
        <div className="myreim-modal-overlay" role="presentation">
          <div
            className="myreim-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="myreim-form-title"
          >
            <div className="myreim-modal-head">
              <div>
                <h2 id="myreim-form-title" className="myreim-modal-title">
                  {form.resubmittedFromId ? "Resubmit claim" : "New claim"}
                </h2>
                <p className="myreim-modal-sub">Submit your expense details.</p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setShowForm(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="myreim-modal-body">
              {/* Category */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-category">
                  <span>Category</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <Select
                  id="myreim-category"
                  matchTrigger
                  value={form.categoryId}
                  onChange={(val) => setForm((f) => ({ ...f, categoryId: val }))}
                  placeholder="Select category"
                  options={categoryOptions}
                />
              </div>

              {/* Expense Date */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-expense-date">
                  <span>Expense date</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <Calendar size={16} className="myreim-field-icon" aria-hidden />
                  <input
                    id="myreim-expense-date"
                    type="date"
                    className="myreim-form-input"
                    value={form.expenseDate}
                    max={today}
                    onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))}
                  />
                </div>
              </div>

              {/* Amount */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-amount">
                  <span>Amount ({orgCurrency})</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <span className="myreim-field-currency" aria-hidden="true">
                    {currencySymbol}
                  </span>
                  <input
                    id="myreim-amount"
                    className="myreim-form-input"
                    inputMode="decimal"
                    value={form.amountClaimed}
                    onChange={(e) => setForm((f) => ({ ...f, amountClaimed: e.target.value }))}
                    placeholder="0.00"
                    aria-invalid={form.amountClaimed !== "" && !amountValid}
                  />
                </div>
                {form.amountClaimed !== "" && !amountValid && (
                  <span className="field-error">Enter a valid positive amount (e.g. 150.50)</span>
                )}
              </div>

              {/* Description */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-description">
                  <span>Description</span>
                  <span className="myreim-req" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="myreim-input-wrap">
                  <FileText size={16} className="myreim-field-icon is-top" aria-hidden />
                  <textarea
                    id="myreim-description"
                    className="myreim-form-textarea"
                    value={form.description}
                    maxLength={500}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Enter description (3-500 characters)"
                  />
                </div>
                <span className="myreim-counter">{form.description.length}/500</span>
              </div>

              {/* Receipt — label and required marker shown only when required */}
              <div className="myreim-form-group">
                <label className="myreim-form-label" htmlFor="myreim-receipt-file">
                  <span>Receipt (PDF / JPG / PNG)</span>
                </label>
                <div className="myreim-upload-box">
                  <label className="myreim-choose-btn" htmlFor="myreim-receipt-file">
                    <Paperclip size={15} aria-hidden />
                    Choose file
                    <input
                      id="myreim-receipt-file"
                      type="file"
                      hidden
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        if (file && file.size > MAX_FILE_BYTES) {
                          showError("File must be 10 MB or smaller.");
                          e.target.value = "";
                          return;
                        }
                        setReceiptFile(file);
                      }}
                    />
                  </label>
                  <span className="myreim-filename" title={receiptFile?.name}>
                    {receiptFile ? receiptFile.name : "No file chosen"}
                  </span>
                  <span className="myreim-upload-right">
                    <Info size={14} aria-hidden />
                    Optional · PDF, JPG, PNG · Max 10 MB
                  </span>
                </div>
              </div>
            </div>

            <div className="myreim-modal-actions">
              <button
                type="button"
                className="myreim-btn-cancel"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="myreim-btn-save"
                disabled={!canSubmit}
                onClick={() => void submitClaim()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Claim Detail */}
      {detail && (
        <div className="myreim-modal-overlay" role="presentation">
          <div
            className="myreim-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="myreim-detail-title"
          >
            <div className="myreim-modal-head">
              <div>
                <h2 id="myreim-detail-title" className="myreim-modal-title">
                  Claim Detail
                </h2>
                <p className="myreim-modal-sub">
                  {detail.category?.name ?? "General"} · {statusLabel(detail.status)}
                </p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setDetail(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="myreim-modal-body">
              <div className="myreim-detail-box">
                <div className="myreim-detail-grid">
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Claimed</span>
                    <span className="myreim-detail-val">
                      {money(detail.amountClaimed, detail.currency || orgCurrency)}
                    </span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Approved</span>
                    <span className="myreim-detail-val">
                      {detail.amountApproved
                        ? money(detail.amountApproved, detail.currency || orgCurrency)
                        : "Pending"}
                    </span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Expense Date</span>
                    <span className="myreim-detail-val">{detail.expenseDate}</span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Receipt</span>
                    <span className="myreim-detail-val">
                      {detail.hasReceipt ? detail.receiptFileName || "Attached" : "None"}
                    </span>
                  </div>
                </div>

                <div className="myreim-detail-section">
                  <div className="myreim-detail-section-label">Description</div>
                  <div className="myreim-detail-section-text">{detail.description}</div>
                </div>

                {detail.reviewerComment && (
                  <div className="myreim-detail-section">
                    <div className="myreim-detail-section-label">Reviewer Comment</div>
                    <div className="myreim-detail-section-text">{detail.reviewerComment}</div>
                  </div>
                )}
              </div>
            </div>

            <div className="myreim-modal-actions">
              {detail.status === "rejected" && (
                <button
                  type="button"
                  className="myreim-btn-save"
                  onClick={() => {
                    const d = detail;
                    setDetail(null);
                    pendingDraftId.current = null;
                    setForm({
                      categoryId: d.categoryId ?? d.category?.id ?? "",
                      expenseDate: d.expenseDate,
                      description: d.description,
                      amountClaimed: d.amountClaimed,
                      resubmittedFromId: d.id,
                    });
                    setReceiptFile(null);
                    setShowForm(true);
                  }}
                >
                  Resubmit
                </button>
              )}
              {(detail.status === "submitted" || detail.status === "under_review") && (
                <button
                  type="button"
                  className="myreim-btn-cancel myreim-btn-danger"
                  onClick={() => void withdraw(detail.id)}
                >
                  Withdraw
                </button>
              )}
              <button type="button" className="myreim-btn-cancel" onClick={() => setDetail(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
