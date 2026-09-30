import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, CircleCheck, Plus, Receipt } from "lucide-react";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FieldLabel from "../ui/FieldLabel";
import FormModal from "../ui/FormModal";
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
  const [pendingCategory, setPendingCategory] = useState<Category | null>(null);
  const [categoryBusy, setCategoryBusy] = useState(false);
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
    setCategoryBusy(true);
    try {
      await api(`/api/org/payroll/reimbursement-categories/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: row.status === "active" ? "inactive" : "active" }),
      });
      showSuccess(row.status === "active" ? "Category deactivated." : "Category activated.");
      setPendingCategory(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update category.");
    } finally {
      setCategoryBusy(false);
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

  const activeCategoryCount = categories.filter((row) => row.status === "active").length;

  return (
    <div className="salary-structure-page">
      <header className="salary-structure-hero">
        <div className="salary-structure-hero-copy">
          <h1>Reimbursement</h1>
          <p className="lede">
            Configure expense categories, review claims, and prepare the payroll payout queue.
          </p>
        </div>
      </header>

      <div className="salary-tabs" role="tablist">
        {canManage ? (
          <button
            type="button"
            className={tab === "categories" ? "active" : ""}
            onClick={() => setTab("categories")}
          >
            Categories
          </button>
        ) : null}
        {canReview || canFinance ? (
          <button
            type="button"
            className={tab === "review" ? "active" : ""}
            onClick={() => setTab("review")}
          >
            Review
          </button>
        ) : null}
        {canDisburse || permissions.includes("reimbursement.reports.view") ? (
          <button
            type="button"
            className={tab === "disbursement" ? "active" : ""}
            onClick={() => setTab("disbursement")}
          >
            Disbursement
          </button>
        ) : null}
      </div>

      {tab === "categories" && canManage ? (
        <section className="stack">
          <div className="salary-toolbar">
            <div className="salary-toolbar-lead">
              <div>
                <h2>Categories</h2>
                <p className="salary-toolbar-meta">
                  {activeCategoryCount} active{" "}
                  {activeCategoryCount === 1 ? "category" : "categories"}
                </p>
              </div>
            </div>
            <div className="salary-toolbar-actions">
              <Button type="button" onClick={() => setShowCategoryForm(true)}>
                <Plus size={16} /> Add category
              </Button>
            </div>
          </div>
          <div className="salary-toolbar salary-threshold-bar">
            <div className="salary-toolbar-lead">
              <label className="salary-threshold">
                <FieldLabel>Finance approval threshold</FieldLabel>
                <input
                  value={thresholdDraft}
                  onChange={(e) => setThresholdDraft(e.target.value)}
                  placeholder="Leave blank for none"
                  inputMode="decimal"
                />
              </label>
            </div>
            <div className="salary-toolbar-actions">
              <span className="muted">
                Current:{" "}
                {threshold === null ? "No second-level approval" : money(String(threshold))}
              </span>
              <Button type="button" variant="ghost" onClick={() => void saveThreshold()}>
                Save threshold
              </Button>
            </div>
          </div>
          {categories.length === 0 ? (
            <div className="structure-empty">
              <Receipt size={28} />
              <h3>No categories yet</h3>
              <p>Create Travel, Food, or any expense bucket your entity reimburses.</p>
            </div>
          ) : (
            <div className="salary-table-card">
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Limit</th>
                      <th>Receipt</th>
                      <th>Taxable</th>
                      <th>Status</th>
                      <th className="is-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{row.name}</td>
                        <td>
                          {row.policyLimit
                            ? `${money(row.policyLimit)} / ${row.limitType.replace("_", " ")}`
                            : "No limit"}
                        </td>
                        <td>{row.receiptRequired ? "Required" : "Optional"}</td>
                        <td>{row.taxable ? "Yes" : "No"}</td>
                        <td>
                          <span
                            className={`salary-badge${row.status === "active" ? "" : " is-inactive"}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td>
                          <div className="salary-row-actions">
                            <button
                              type="button"
                              className={`salary-icon-btn${row.status === "active" ? " is-danger" : " is-ok"}`}
                              aria-label={
                                row.status === "active"
                                  ? `Deactivate ${row.name}`
                                  : `Activate ${row.name}`
                              }
                              onClick={() => setPendingCategory(row)}
                            >
                              {row.status === "active" ? (
                                <Ban size={16} />
                              ) : (
                                <CircleCheck size={16} />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {tab === "review" ? (
        <section className="stack">
          <div className="salary-toolbar">
            <div className="salary-toolbar-lead">
              <h2>Pending review</h2>
            </div>
          </div>
          {reviewQueue.length === 0 ? (
            <div className="structure-empty">
              <h3>Nothing to review</h3>
              <p>Submitted claims from your team will appear here.</p>
            </div>
          ) : (
            <div className="salary-table-card">
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Category</th>
                      <th>Date</th>
                      <th>Claimed</th>
                      <th>Status</th>
                      <th className="is-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviewQueue.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{row.membership?.name ?? "—"}</td>
                        <td>{row.category?.name ?? "—"}</td>
                        <td>{row.expenseDate}</td>
                        <td>
                          {money(row.amountClaimed, row.currency)}
                          {row.exceededLimit ? " · flagged" : ""}
                        </td>
                        <td>
                          <span className="salary-badge">{statusLabel(row.status)}</span>
                        </td>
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
              </div>
            </div>
          )}

          {canFinance && financeQueue.length > 0 ? (
            <>
              <div className="salary-toolbar">
                <div className="salary-toolbar-lead">
                  <h2>Awaiting finance</h2>
                </div>
              </div>
              <div className="salary-table-card">
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Approved</th>
                        <th>Status</th>
                        <th className="is-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financeQueue.map((row) => (
                        <tr key={row.id}>
                          <td className="is-strong">{row.membership?.name ?? "—"}</td>
                          <td>{money(row.amountApproved, row.currency)}</td>
                          <td>
                            <span className="salary-badge">{statusLabel(row.status)}</span>
                          </td>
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
                </div>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {tab === "disbursement" ? (
        <section className="stack">
          <div className="salary-toolbar">
            <div className="salary-toolbar-lead">
              <h2>Payout queue</h2>
            </div>
          </div>
          {disbursementQueue.length === 0 ? (
            <div className="structure-empty">
              <h3>Queue is empty</h3>
            </div>
          ) : (
            <div className="salary-table-card">
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Category</th>
                      <th>Approved</th>
                      <th>Status</th>
                      <th className="is-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {disbursementQueue.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{row.membership?.name ?? "—"}</td>
                        <td>{row.category?.name ?? "—"}</td>
                        <td>{money(row.amountApproved, row.currency)}</td>
                        <td>
                          <span className="salary-badge">{statusLabel(row.status)}</span>
                        </td>
                        <td className="row-actions">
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
                          (row.status === "ready_for_payout" ||
                            row.status === "queued_for_payroll") ? (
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
              </div>
            </div>
          )}
        </section>
      ) : null}

      <FormModal
        open={showCategoryForm}
        title="New category"
        submitLabel="Create"
        onClose={() => setShowCategoryForm(false)}
        onSubmit={() => void createCategory()}
      >
        <label>
          <FieldLabel>Name</FieldLabel>
          <input
            value={categoryForm.name}
            required
            onChange={(e) => setCategoryForm((c) => ({ ...c, name: e.target.value }))}
          />
        </label>
        <label>
          <FieldLabel>Policy limit (optional)</FieldLabel>
          <input
            value={categoryForm.policyLimit}
            onChange={(e) => setCategoryForm((c) => ({ ...c, policyLimit: e.target.value }))}
            inputMode="decimal"
          />
        </label>
        <label>
          <FieldLabel>Limit type</FieldLabel>
          <select
            value={categoryForm.limitType}
            onChange={(e) => setCategoryForm((c) => ({ ...c, limitType: e.target.value }))}
          >
            <option value="per_claim">Per claim</option>
            <option value="per_month">Per month</option>
          </select>
        </label>
        <label>
          <FieldLabel>Excess policy</FieldLabel>
          <select
            value={categoryForm.excessPolicy}
            onChange={(e) => setCategoryForm((c) => ({ ...c, excessPolicy: e.target.value }))}
          >
            <option value="block">Block</option>
            <option value="allow_with_flag">Allow with flag</option>
          </select>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={categoryForm.receiptRequired}
            onChange={(e) => setCategoryForm((c) => ({ ...c, receiptRequired: e.target.checked }))}
          />
          Receipt required
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={categoryForm.taxable}
            onChange={(e) => setCategoryForm((c) => ({ ...c, taxable: e.target.checked }))}
          />
          Taxable
        </label>
      </FormModal>

      <FormModal
        open={Boolean(reviewClaim)}
        title="Review claim"
        submitLabel="Approve full"
        onClose={() => setReviewClaim(null)}
        onSubmit={() => void runReview("approve")}
      >
        {reviewClaim ? (
          <>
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
            <label>
              <FieldLabel>Approved amount (partial)</FieldLabel>
              <input value={reviewAmount} onChange={(e) => setReviewAmount(e.target.value)} />
            </label>
            <label>
              <FieldLabel>Comment</FieldLabel>
              <textarea value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} />
            </label>
            <div className="row-actions">
              <Button type="button" variant="ghost" onClick={() => void runReview("reject")}>
                Reject
              </Button>
              <Button type="button" variant="ghost" onClick={() => void runReview("partial")}>
                Partial approve
              </Button>
            </div>
          </>
        ) : null}
      </FormModal>

      <ConfirmDialog
        open={Boolean(pendingCategory)}
        title={pendingCategory?.status === "active" ? "Deactivate category?" : "Activate category?"}
        description={
          pendingCategory
            ? pendingCategory.status === "active"
              ? `${pendingCategory.name} will no longer be available for new claims.`
              : `${pendingCategory.name} will be available for new claims again.`
            : undefined
        }
        confirmLabel={pendingCategory?.status === "active" ? "Deactivate" : "Activate"}
        danger={pendingCategory?.status === "active"}
        busy={categoryBusy}
        onClose={() => !categoryBusy && setPendingCategory(null)}
        onConfirm={() => {
          if (pendingCategory) void toggleCategory(pendingCategory);
        }}
      />
    </div>
  );
}
