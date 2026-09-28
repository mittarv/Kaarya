import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  Paperclip,
  Plus,
  Search,
  Tag,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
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
  category?: { name: string; receiptRequired: boolean };
  events?: ClaimEvent[];
};

const money = (value: string | null | undefined, currency = "INR") => {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return `${currency} ${value}`;
  return `${currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
};

const statusLabel = (status: string) => status.replace(/_/g, " ");

const ITEMS_PER_PAGE = 10;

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

  const [form, setForm] = useState({
    categoryId: "",
    expenseDate: "",
    description: "",
    amountClaimed: "",
    resubmittedFromId: "" as string | "",
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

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
    setSaving(true);
    try {
      const created = await api<{ success: true; data: Claim }>(
        "/api/org/me/reimbursement-claims",
        {
          method: "POST",
          body: JSON.stringify({
            categoryId: form.categoryId,
            expenseDate: form.expenseDate,
            description: form.description,
            amountClaimed: Number(form.amountClaimed),
            resubmittedFromId: form.resubmittedFromId || null,
            submit: false,
          }),
        },
      );

      const category = categories.find((c) => c.id === form.categoryId);
      if (receiptFile) {
        const body = new FormData();
        body.append("receipt", receiptFile);
        await api(`/api/org/me/reimbursement-claims/${created.data.id}/receipt`, {
          method: "POST",
          body,
        });
      } else if (category?.receiptRequired) {
        showError("This category requires a receipt before submit.");
        setSaving(false);
        await load();
        return;
      }

      await api(`/api/org/me/reimbursement-claims/${created.data.id}/submit`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      showSuccess("Claim submitted.");
      setShowForm(false);
      setForm({
        categoryId: "",
        expenseDate: "",
        description: "",
        amountClaimed: "",
        resubmittedFromId: "",
      });
      setReceiptFile(null);
      await load();
    } catch (err) {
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
    () => categories.map((c) => ({ value: c.id, label: c.name })),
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

  const totalPages = Math.max(1, Math.ceil(filteredClaims.length / ITEMS_PER_PAGE));
  const paginatedClaims = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return filteredClaims.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredClaims, page]);

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  return (
    <div className="myreim-page">
      {/* Header matching Screenshot 1 */}
      <header className="myreim-header">
        <div className="myreim-header-copy">
          <h1 className="myreim-title">Reimbursement</h1>
          <p className="myreim-subtitle">
            Submit expense claim and track approval through to payout.
          </p>
        </div>
        <button
          type="button"
          className="myreim-btn-primary"
          onClick={() => {
            setForm({
              categoryId: categories[0]?.id ?? "",
              expenseDate: new Date().toISOString().slice(0, 10),
              description: "",
              amountClaimed: "",
              resubmittedFromId: "",
            });
            setReceiptFile(null);
            setShowForm(true);
          }}
        >
          <Plus size={16} /> New Claim
        </button>
      </header>

      {/* Main Content Area */}
      {claims.length === 0 ? (
        <section className="myreim-card">
          <div className="myreim-empty-box">
            <div className="myreim-empty-icon-wrap">
              <FileText size={32} className="myreim-empty-icon" />
              <span className="myreim-empty-badge">
                <Plus size={12} strokeWidth={3} />
              </span>
            </div>
            <h3 className="myreim-empty-title">No Claims Yet</h3>
            <p className="myreim-empty-sub">
              Submit your first expense when you have a receipt ready.
            </p>
          </div>
        </section>
      ) : (
        <section className="myreim-card">
          {/* Toolbar */}
          <div className="myreim-toolbar">
            <div className="myreim-search-box">
              <Search className="myreim-search-icon" size={16} />
              <input
                className="myreim-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search claims..."
              />
            </div>

            <div style={{ width: 170 }}>
              <Select
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: "all", label: "All statuses" },
                  { value: "submitted", label: "Submitted" },
                  { value: "under_review", label: "Under review" },
                  { value: "approved", label: "Approved" },
                  { value: "paid", label: "Paid" },
                  { value: "rejected", label: "Rejected" },
                  { value: "withdrawn", label: "Withdrawn" },
                ]}
              />
            </div>
          </div>

          {filteredClaims.length === 0 ? (
            <div className="myreim-empty-box" style={{ padding: "3rem 1.5rem" }}>
              <h3 className="myreim-empty-title">No claims found</h3>
              <p className="myreim-empty-sub">No claims match your search or filter criteria.</p>
            </div>
          ) : (
            <>
              <div className="myreim-table-wrap">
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
                        <td>{money(row.amountClaimed, row.currency)}</td>
                        <td>
                          <span
                            className={`myreim-badge ${
                              row.status === "paid"
                                ? "is-paid"
                                : row.status === "approved"
                                  ? "is-approved"
                                  : row.status === "rejected"
                                    ? "is-rejected"
                                    : row.status === "withdrawn"
                                      ? "is-withdrawn"
                                      : "is-pending"
                            }`}
                          >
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
                                  setForm({
                                    categoryId: "",
                                    expenseDate: row.expenseDate,
                                    description: row.description,
                                    amountClaimed: row.amountClaimed,
                                    resubmittedFromId: row.id,
                                  });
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
              <div className="myreim-pagination-bar">
                <span>
                  Showing {filteredClaims.length === 0 ? 0 : (page - 1) * ITEMS_PER_PAGE + 1}
                  {" - "}
                  {Math.min(page * ITEMS_PER_PAGE, filteredClaims.length)} of{" "}
                  {filteredClaims.length} claims
                </span>
                <div className="myreim-pagination-nav">
                  <button
                    type="button"
                    className="myreim-page-btn"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`myreim-page-btn${page === p ? " is-active" : ""}`}
                      onClick={() => setPage(p)}
                    >
                      {p}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="myreim-page-btn"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Modal: New claim / Resubmit claim matching Screenshot 2 */}
      {showForm && (
        <div className="myreim-modal-overlay" role="presentation">
          <div className="myreim-modal-card" role="dialog" aria-modal>
            <div className="myreim-modal-head">
              <div>
                <h2 className="myreim-modal-title">
                  {form.resubmittedFromId ? "Resubmit claim" : "New claim"}
                </h2>
                <p className="myreim-modal-sub">
                  Submit your expense details with a valid receipt.
                </p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setShowForm(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="myreim-modal-body">
              {/* Category */}
              <div className="myreim-form-group">
                <label className="myreim-form-label">
                  Category <span className="myreim-req">*</span>
                </label>
                <div style={{ position: "relative" }}>
                  <Tag
                    size={16}
                    style={{
                      position: "absolute",
                      left: "0.85rem",
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--muted)",
                      pointerEvents: "none",
                      zIndex: 2,
                    }}
                  />
                  <div style={{ paddingLeft: "1.6rem" }}>
                    <Select
                      value={form.categoryId}
                      onChange={(val) => setForm((f) => ({ ...f, categoryId: val }))}
                      placeholder="Select category"
                      options={categoryOptions}
                    />
                  </div>
                </div>
              </div>

              {/* Expense Date */}
              <div className="myreim-form-group">
                <label className="myreim-form-label">
                  Expense date <span className="myreim-req">*</span>
                </label>
                <div className="myreim-input-wrap">
                  <Calendar size={16} className="myreim-field-icon" />
                  <input
                    type="date"
                    className="myreim-form-input"
                    value={form.expenseDate}
                    onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))}
                  />
                </div>
              </div>

              {/* Amount */}
              <div className="myreim-form-group">
                <label className="myreim-form-label">
                  Amount <span className="myreim-req">*</span>
                </label>
                <div className="myreim-input-wrap">
                  <span className="myreim-field-currency">₹</span>
                  <input
                    className="myreim-form-input"
                    inputMode="decimal"
                    value={form.amountClaimed}
                    onChange={(e) => setForm((f) => ({ ...f, amountClaimed: e.target.value }))}
                    placeholder="Enter amount"
                  />
                </div>
              </div>

              {/* Description */}
              <div className="myreim-form-group">
                <label className="myreim-form-label">
                  Description <span className="myreim-req">*</span>
                </label>
                <div className="myreim-input-wrap">
                  <FileText size={16} className="myreim-field-icon is-top" />
                  <textarea
                    className="myreim-form-textarea"
                    value={form.description}
                    maxLength={500}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Enter description"
                  />
                </div>
                <span className="myreim-counter">{form.description.length}/500</span>
              </div>

              {/* Receipt */}
              <div className="myreim-form-group">
                <label className="myreim-form-label">
                  Receipt (PDF / JPG / PNG) <span className="myreim-req">*</span>
                </label>
                <div className="myreim-upload-box">
                  <div className="myreim-upload-left">
                    <Paperclip size={18} className="myreim-upload-clip" />
                    <label className="myreim-choose-btn">
                      Choose file
                      <input
                        type="file"
                        hidden
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/*"
                        onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    <span className="myreim-filename" title={receiptFile?.name}>
                      {receiptFile ? receiptFile.name : "No file chosen"}
                    </span>
                  </div>
                  <div className="myreim-upload-right">
                    <Info size={14} />
                    <span>Supported formats: PDF, JPG, PNG</span>
                  </div>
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
                disabled={
                  saving ||
                  !form.categoryId ||
                  !form.expenseDate ||
                  !form.description.trim() ||
                  !form.amountClaimed
                }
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
          <div className="myreim-modal-card" role="dialog" aria-modal>
            <div className="myreim-modal-head">
              <div>
                <h2 className="myreim-modal-title">Claim Detail</h2>
                <p className="myreim-modal-sub">
                  {detail.category?.name ?? "General"} · {statusLabel(detail.status)}
                </p>
              </div>
              <button
                type="button"
                className="myreim-modal-close"
                onClick={() => setDetail(null)}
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
                      {money(detail.amountClaimed, detail.currency)}
                    </span>
                  </div>
                  <div className="myreim-detail-row">
                    <span className="myreim-detail-label">Approved</span>
                    <span className="myreim-detail-val">
                      {detail.amountApproved
                        ? money(detail.amountApproved, detail.currency)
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

                <div style={{ marginTop: "1rem", paddingTop: "0.75rem", borderTop: "1px solid var(--line)" }}>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginBottom: "0.25rem" }}>
                    Description
                  </div>
                  <div style={{ fontSize: "0.85rem", color: "var(--text)", lineHeight: 1.45 }}>
                    {detail.description}
                  </div>
                </div>

                {detail.reviewerComment && (
                  <div style={{ marginTop: "0.75rem", paddingTop: "0.75rem", borderTop: "1px solid var(--line)" }}>
                    <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginBottom: "0.25rem" }}>
                      Reviewer Comment
                    </div>
                    <div style={{ fontSize: "0.85rem", color: "var(--text)" }}>
                      {detail.reviewerComment}
                    </div>
                  </div>
                )}
              </div>

              {detail.events && detail.events.length > 0 && (
                <div style={{ marginTop: "0.5rem" }}>
                  <div style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--text)", marginBottom: "0.5rem" }}>
                    History
                  </div>
                  <ul className="myreim-timeline">
                    {detail.events.map((ev) => (
                      <li key={ev.id} className="myreim-timeline-item">
                        <strong style={{ color: "var(--text)" }}>{ev.action}</strong>
                        {ev.toStatus && ` → ${statusLabel(ev.toStatus)}`}
                        <span style={{ color: "var(--muted)", marginLeft: "0.5rem" }}>
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                        {ev.comment && (
                          <div style={{ color: "var(--muted)", marginTop: "0.15rem" }}>
                            {ev.comment}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="myreim-modal-actions">
              {(detail.status === "submitted" || detail.status === "under_review") && (
                <button
                  type="button"
                  className="myreim-btn-cancel"
                  style={{ color: "#ef4444" }}
                  onClick={() => void withdraw(detail.id)}
                >
                  Withdraw
                </button>
              )}
              <button
                type="button"
                className="myreim-btn-cancel"
                onClick={() => setDetail(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
