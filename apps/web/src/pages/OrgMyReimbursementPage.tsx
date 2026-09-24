import { useCallback, useEffect, useState } from "react";
import { Plus, Receipt, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";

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

export default function OrgMyReimbursementPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [detail, setDetail] = useState<Claim | null>(null);
  const [showForm, setShowForm] = useState(false);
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

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  return (
    <div className="page-stack">
      <header className="app-hero salary-structure-hero">
        <div className="salary-structure-hero-copy">
          <p className="eyebrow">My Space</p>
          <h1>Reimbursement</h1>
          <p>Submit expense claims and track approval through to payout.</p>
        </div>
        <Button type="button" onClick={() => setShowForm(true)}>
          <Plus size={16} /> New claim
        </Button>
      </header>

      {claims.length === 0 ? (
        <div className="structure-empty">
          <Receipt size={28} />
          <h3>No claims yet</h3>
          <p>Submit your first expense when you have a receipt ready.</p>
        </div>
      ) : (
        <section className="panel">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {claims.map((row) => (
                <tr key={row.id}>
                  <td>{row.expenseDate}</td>
                  <td>{row.category?.name ?? "—"}</td>
                  <td>{money(row.amountClaimed, row.currency)}</td>
                  <td>
                    <span className="status-pill">{statusLabel(row.status)}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => void openDetail(row.id)}
                    >
                      View
                    </button>
                    {row.status === "rejected" ? (
                      <button
                        type="button"
                        className="text-btn"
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
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {showForm ? (
        <div className="modal-backdrop" role="dialog">
          <div className="modal-card">
            <header className="modal-header">
              <h2>{form.resubmittedFromId ? "Resubmit claim" : "New claim"}</h2>
              <button type="button" className="icon-btn" onClick={() => setShowForm(false)}>
                <X size={18} />
              </button>
            </header>
            <div className="modal-body form-grid">
              <div>
                <FieldLabel>Category</FieldLabel>
                <select
                  value={form.categoryId}
                  onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))}
                >
                  <option value="">Select…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel>Expense date</FieldLabel>
                <input
                  type="date"
                  value={form.expenseDate}
                  onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))}
                />
              </div>
              <div>
                <FieldLabel>Amount</FieldLabel>
                <input
                  inputMode="decimal"
                  value={form.amountClaimed}
                  onChange={(e) => setForm((f) => ({ ...f, amountClaimed: e.target.value }))}
                />
              </div>
              <div>
                <FieldLabel>Description</FieldLabel>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                />
              </div>
              <div>
                <FieldLabel>Receipt (PDF / JPG / PNG)</FieldLabel>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/*"
                  onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
            <footer className="modal-footer">
              <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  saving ||
                  !form.categoryId ||
                  !form.expenseDate ||
                  !form.description.trim() ||
                  !form.amountClaimed
                }
                onClick={() => void submitClaim()}
              >
                {saving ? "Submitting…" : "Submit claim"}
              </Button>
            </footer>
          </div>
        </div>
      ) : null}

      {detail ? (
        <div className="modal-backdrop" role="dialog">
          <div className="modal-card">
            <header className="modal-header">
              <h2>Claim detail</h2>
              <button type="button" className="icon-btn" onClick={() => setDetail(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="modal-body">
              <p>
                <strong>{detail.category?.name}</strong> · {statusLabel(detail.status)}
              </p>
              <p>
                Claimed {money(detail.amountClaimed, detail.currency)}
                {detail.amountApproved
                  ? ` · Approved ${money(detail.amountApproved, detail.currency)}`
                  : ""}
              </p>
              <p>{detail.description}</p>
              {detail.reviewerComment ? <p>Reviewer: {detail.reviewerComment}</p> : null}
              <p>Receipt: {detail.hasReceipt ? detail.receiptFileName || "Attached" : "None"}</p>
              {detail.events && detail.events.length > 0 ? (
                <ul className="timeline">
                  {detail.events.map((ev) => (
                    <li key={ev.id}>
                      <strong>{ev.action}</strong>
                      {ev.toStatus ? ` → ${statusLabel(ev.toStatus)}` : ""}
                      <span className="muted"> · {new Date(ev.createdAt).toLocaleString()}</span>
                      {ev.comment ? <div>{ev.comment}</div> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <footer className="modal-footer">
              {detail.status === "submitted" || detail.status === "under_review" ? (
                <Button type="button" variant="ghost" onClick={() => void withdraw(detail.id)}>
                  Withdraw
                </Button>
              ) : null}
              <Button type="button" onClick={() => setDetail(null)}>
                Close
              </Button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}
