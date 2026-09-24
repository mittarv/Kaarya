import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Receipt, X } from "lucide-react";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";

type Category = {
  id: string;
  name: string;
  policyLimit: string | null;
  limitType: string;
  excessPolicy: string;
  receiptRequired: boolean;
  taxable: boolean;
  status: string;
  description: string | null;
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
  membership?: { name: string; email: string; employeeNumber: string | null };
  category?: { name: string; taxable: boolean };
};

const money = (value: string | null | undefined, currency = "INR") => {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return `${currency} ${value}`;
  return `${currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
};

const statusLabel = (status: string) => status.replace(/_/g, " ");

export default function OrgReimbursementPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("reimbursement.categories.manage");
  const canReview = permissions.includes("reimbursement.claims.review");
  const canFinance = permissions.includes("reimbursement.claims.finance_approve");
  const canDisburse = permissions.includes("reimbursement.disbursement.manage");
  const canView =
    canManage ||
    canReview ||
    canFinance ||
    canDisburse ||
    permissions.includes("reimbursement.reports.view");

  const [tab, setTab] = useState<"categories" | "review" | "disbursement">(
    canManage ? "categories" : canReview ? "review" : "disbursement",
  );
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [threshold, setThreshold] = useState<number | null>(null);
  const [thresholdDraft, setThresholdDraft] = useState("");
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [categoryForm, setCategoryForm] = useState({
    name: "",
    policyLimit: "",
    limitType: "per_claim",
    excessPolicy: "block",
    receiptRequired: true,
    taxable: true,
  });
  const [reviewClaim, setReviewClaim] = useState<Claim | null>(null);
  const [reviewAmount, setReviewAmount] = useState("");
  const [reviewComment, setReviewComment] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catRes, claimRes] = await Promise.all([
        api<{ success: true; data: Category[] }>("/api/org/payroll/reimbursement-categories"),
        api<{ success: true; data: Claim[] }>("/api/org/payroll/reimbursement-claims"),
      ]);
      setCategories(catRes.data);
      setClaims(claimRes.data);
      if (canManage) {
        try {
          const settings = await api<{ success: true; data: { financeThreshold: number | null } }>(
            "/api/org/payroll/reimbursement-categories/settings",
          );
          setThreshold(settings.data.financeThreshold);
          setThresholdDraft(
            settings.data.financeThreshold !== null && settings.data.financeThreshold !== undefined
              ? String(settings.data.financeThreshold)
              : "",
          );
        } catch {
          /* optional */
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load reimbursement.");
    } finally {
      setLoading(false);
    }
  }, [canManage, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const reviewQueue = useMemo(
    () => claims.filter((c) => c.status === "submitted" || c.status === "under_review"),
    [claims],
  );
  const financeQueue = useMemo(
    () => claims.filter((c) => c.status === "approved" || c.status === "partially_approved"),
    [claims],
  );
  const disbursementQueue = useMemo(
    () =>
      claims.filter((c) =>
        ["ready_for_payout", "queued_for_payroll", "paid", "payment_failed"].includes(c.status),
      ),
    [claims],
  );

  if (!canView) {
    return <p className="muted">You do not have permission to view reimbursement.</p>;
  }

  if (loading) {
    return <LoadingMark label="Loading reimbursement" />;
  }

  const createCategory = async () => {
    try {
      await api("/api/org/payroll/reimbursement-categories", {
        method: "POST",
        body: JSON.stringify({
          name: categoryForm.name,
          policyLimit: categoryForm.policyLimit ? Number(categoryForm.policyLimit) : null,
          limitType: categoryForm.limitType,
          excessPolicy: categoryForm.excessPolicy,
          receiptRequired: categoryForm.receiptRequired,
          taxable: categoryForm.taxable,
        }),
      });
      showSuccess("Category created.");
      setShowCategoryForm(false);
      setCategoryForm({
        name: "",
        policyLimit: "",
        limitType: "per_claim",
        excessPolicy: "block",
        receiptRequired: true,
        taxable: true,
      });
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not create category.");
    }
  };

  const toggleCategory = async (row: Category) => {
    try {
      await api(`/api/org/payroll/reimbursement-categories/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: row.status === "active" ? "inactive" : "active" }),
      });
      showSuccess(row.status === "active" ? "Category deactivated." : "Category activated.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update category.");
    }
  };

  const saveThreshold = async () => {
    try {
      const res = await api<{ success: true; data: { financeThreshold: number | null } }>(
        "/api/org/payroll/reimbursement-categories/settings",
        {
          method: "PUT",
          body: JSON.stringify({
            financeThreshold: thresholdDraft.trim() ? Number(thresholdDraft) : null,
          }),
        },
      );
      setThreshold(res.data.financeThreshold);
      showSuccess("Finance threshold saved.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save threshold.");
    }
  };

  const openReceipt = async (claim: Claim) => {
    try {
      const token = getToken();
      const organizationId = localStorage.getItem("hrms_org");
      const res = await fetch(`/api/org/payroll/reimbursement-claims/${claim.id}/receipt`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(organizationId ? { "x-organization-id": organizationId } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error("Could not load receipt.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not open receipt.");
    }
  };

  const openReview = async (row: Claim) => {
    setReviewClaim(row);
    setReviewAmount(row.amountClaimed);
    setReviewComment("");
    try {
      // Triggers submitted → under_review on first Ops open.
      const body = await api<{ success: true; data: Claim }>(
        `/api/org/payroll/reimbursement-claims/${row.id}`,
      );
      setReviewClaim(body.data);
      setReviewAmount(body.data.amountClaimed);
    } catch {
      // Keep list snapshot if detail fetch fails.
    }
  };

  const runReview = async (action: "approve" | "partial" | "reject") => {
    if (!reviewClaim) return;
    if (action === "partial") {
      const amount = Number(reviewAmount);
      const claimed = Number(reviewClaim.amountClaimed);
      if (!Number.isFinite(amount) || amount <= 0 || amount >= claimed) {
        showError("Enter a partial amount greater than 0 and less than claimed.");
        return;
      }
    }
    try {
      await api(`/api/org/payroll/reimbursement-claims/${reviewClaim.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          amountApproved: action === "partial" ? Number(reviewAmount) : undefined,
          comment: reviewComment || null,
        }),
      });
      showSuccess("Claim reviewed.");
      setReviewClaim(null);
      setReviewComment("");
      setReviewAmount("");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not review claim.");
    }
  };

  const financeApprove = async (claim: Claim) => {
    try {
      await api(`/api/org/payroll/reimbursement-claims/${claim.id}/finance-approve`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Finance approved.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not finance-approve.");
    }
  };

  const disburse = async (
    claim: Claim,
    action: "mark_ready" | "queue" | "mark_paid" | "mark_failed",
  ) => {
    try {
      await api(`/api/org/payroll/reimbursement-claims/${claim.id}/disbursement`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      showSuccess("Disbursement updated.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update disbursement.");
    }
  };

  return (
    <div className="page-stack">
      <header className="app-hero salary-structure-hero">
        <div className="salary-structure-hero-copy">
          <p className="eyebrow">Payroll</p>
          <h1>Reimbursement</h1>
          <p>Configure expense categories, review claims, and prepare the payroll payout queue.</p>
        </div>
      </header>

      <div className="tab-row" role="tablist">
        {canManage ? (
          <button
            type="button"
            className={tab === "categories" ? "tab active" : "tab"}
            onClick={() => setTab("categories")}
          >
            Categories
          </button>
        ) : null}
        {canReview || canFinance ? (
          <button
            type="button"
            className={tab === "review" ? "tab active" : "tab"}
            onClick={() => setTab("review")}
          >
            Review
          </button>
        ) : null}
        {canDisburse || permissions.includes("reimbursement.reports.view") ? (
          <button
            type="button"
            className={tab === "disbursement" ? "tab active" : "tab"}
            onClick={() => setTab("disbursement")}
          >
            Disbursement
          </button>
        ) : null}
      </div>

      {tab === "categories" && canManage ? (
        <section className="panel">
          <div className="panel-toolbar">
            <h2>Categories</h2>
            <Button type="button" onClick={() => setShowCategoryForm(true)}>
              <Plus size={16} /> Add category
            </Button>
          </div>
          <div className="panel-toolbar" style={{ gap: 12, alignItems: "end" }}>
            <div>
              <FieldLabel>Finance approval threshold</FieldLabel>
              <input
                value={thresholdDraft}
                onChange={(e) => setThresholdDraft(e.target.value)}
                placeholder="Leave blank for none"
                inputMode="decimal"
              />
            </div>
            <Button type="button" variant="ghost" onClick={() => void saveThreshold()}>
              Save threshold
            </Button>
            <span className="muted">
              Current: {threshold === null ? "No second-level approval" : money(String(threshold))}
            </span>
          </div>
          {categories.length === 0 ? (
            <div className="structure-empty">
              <Receipt size={28} />
              <h3>No categories yet</h3>
              <p>Create Travel, Food, or any expense bucket your entity reimburses.</p>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Limit</th>
                  <th>Receipt</th>
                  <th>Taxable</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {categories.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>
                      {row.policyLimit
                        ? `${money(row.policyLimit)} / ${row.limitType.replace("_", " ")}`
                        : "No limit"}
                    </td>
                    <td>{row.receiptRequired ? "Required" : "Optional"}</td>
                    <td>{row.taxable ? "Yes" : "No"}</td>
                    <td>{row.status}</td>
                    <td>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void toggleCategory(row)}
                      >
                        {row.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      {tab === "review" ? (
        <section className="panel">
          <h2>Pending review</h2>
          {reviewQueue.length === 0 ? (
            <div className="structure-empty">
              <h3>Nothing to review</h3>
              <p>Submitted claims from your team will appear here.</p>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Category</th>
                  <th>Date</th>
                  <th>Claimed</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reviewQueue.map((row) => (
                  <tr key={row.id}>
                    <td>{row.membership?.name ?? "—"}</td>
                    <td>{row.category?.name ?? "—"}</td>
                    <td>{row.expenseDate}</td>
                    <td>
                      {money(row.amountClaimed, row.currency)}
                      {row.exceededLimit ? " · flagged" : ""}
                    </td>
                    <td>{statusLabel(row.status)}</td>
                    <td>
                      {canReview ? (
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void openReview(row)}
                        >
                          Review
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {canFinance && financeQueue.length > 0 ? (
            <>
              <h2 style={{ marginTop: 28 }}>Awaiting finance</h2>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Approved</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {financeQueue.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name ?? "—"}</td>
                      <td>{money(row.amountApproved, row.currency)}</td>
                      <td>{statusLabel(row.status)}</td>
                      <td>
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void financeApprove(row)}
                        >
                          Finance approve
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
        </section>
      ) : null}

      {tab === "disbursement" ? (
        <section className="panel">
          <h2>Payout queue</h2>
          {disbursementQueue.length === 0 ? (
            <div className="structure-empty">
              <h3>Queue is empty</h3>
              <p>Approved claims ready for payroll will show here for HRMS-45 pull.</p>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Category</th>
                  <th>Approved</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {disbursementQueue.map((row) => (
                  <tr key={row.id}>
                    <td>{row.membership?.name ?? "—"}</td>
                    <td>{row.category?.name ?? "—"}</td>
                    <td>{money(row.amountApproved, row.currency)}</td>
                    <td>{statusLabel(row.status)}</td>
                    <td style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {canDisburse && row.status === "ready_for_payout" ? (
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void disburse(row, "queue")}
                        >
                          Queue
                        </button>
                      ) : null}
                      {canDisburse &&
                      (row.status === "ready_for_payout" || row.status === "queued_for_payroll") ? (
                        <>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void disburse(row, "mark_paid")}
                          >
                            Mark paid
                          </button>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void disburse(row, "mark_failed")}
                          >
                            Mark failed
                          </button>
                        </>
                      ) : null}
                      {canDisburse && row.status === "payment_failed" ? (
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void disburse(row, "mark_ready")}
                        >
                          Re-open
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      {showCategoryForm ? (
        <div className="modal-backdrop" role="dialog">
          <div className="modal-card">
            <header className="modal-header">
              <h2>New category</h2>
              <button type="button" className="icon-btn" onClick={() => setShowCategoryForm(false)}>
                <X size={18} />
              </button>
            </header>
            <div className="modal-body form-grid">
              <div>
                <FieldLabel>Name</FieldLabel>
                <input
                  value={categoryForm.name}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, name: e.target.value }))}
                />
              </div>
              <div>
                <FieldLabel>Policy limit (optional)</FieldLabel>
                <input
                  value={categoryForm.policyLimit}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, policyLimit: e.target.value }))}
                  inputMode="decimal"
                />
              </div>
              <div>
                <FieldLabel>Limit type</FieldLabel>
                <select
                  value={categoryForm.limitType}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, limitType: e.target.value }))}
                >
                  <option value="per_claim">Per claim</option>
                  <option value="per_month">Per month</option>
                </select>
              </div>
              <div>
                <FieldLabel>Excess policy</FieldLabel>
                <select
                  value={categoryForm.excessPolicy}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, excessPolicy: e.target.value }))}
                >
                  <option value="block">Block</option>
                  <option value="allow_with_flag">Allow with flag</option>
                </select>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={categoryForm.receiptRequired}
                  onChange={(e) =>
                    setCategoryForm((c) => ({ ...c, receiptRequired: e.target.checked }))
                  }
                />
                Receipt required
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={categoryForm.taxable}
                  onChange={(e) => setCategoryForm((c) => ({ ...c, taxable: e.target.checked }))}
                />
                Taxable
              </label>
            </div>
            <footer className="modal-footer">
              <Button type="button" variant="ghost" onClick={() => setShowCategoryForm(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => void createCategory()}
                disabled={!categoryForm.name.trim()}
              >
                Create
              </Button>
            </footer>
          </div>
        </div>
      ) : null}

      {reviewClaim ? (
        <div className="modal-backdrop" role="dialog">
          <div className="modal-card">
            <header className="modal-header">
              <h2>Review claim</h2>
              <button type="button" className="icon-btn" onClick={() => setReviewClaim(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="modal-body form-grid">
              <p>
                <strong>{reviewClaim.membership?.name}</strong> · {reviewClaim.category?.name}
              </p>
              <p>
                Claimed {money(reviewClaim.amountClaimed, reviewClaim.currency)} on{" "}
                {reviewClaim.expenseDate}
              </p>
              <p>{reviewClaim.description}</p>
              <p>
                Receipt:{" "}
                {reviewClaim.hasReceipt ? (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => void openReceipt(reviewClaim)}
                  >
                    View {reviewClaim.receiptFileName || "attachment"}
                  </button>
                ) : (
                  <span className="muted">None attached</span>
                )}
              </p>
              <div>
                <FieldLabel>Approved amount (partial)</FieldLabel>
                <input value={reviewAmount} onChange={(e) => setReviewAmount(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Comment</FieldLabel>
                <textarea
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                />
              </div>
            </div>
            <footer className="modal-footer">
              <Button type="button" variant="ghost" onClick={() => void runReview("reject")}>
                Reject
              </Button>
              <Button type="button" variant="ghost" onClick={() => void runReview("partial")}>
                Partial approve
              </Button>
              <Button type="button" onClick={() => void runReview("approve")}>
                Approve full
              </Button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}
