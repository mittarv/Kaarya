import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import Select from "./Select";

type CenterOption = {
  id: string;
  name: string;
  code: string;
  status: string;
};

type SkippedItem = {
  membershipId: string;
  employeeNumber: string;
  name: string;
  reason: string;
};

type BulkResult = {
  updatedCount: number;
  skippedCount: number;
  skipped: SkippedItem[];
};

type Props = {
  open: boolean;
  onClose: () => void;
  selectedMemberIds: string[];
  onSuccess: () => void;
};

export default function OrgBulkCenterAssignModal({
  open,
  onClose,
  selectedMemberIds,
  onSuccess,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [costCenters, setCostCenters] = useState<CenterOption[]>([]);
  const [revCenters, setRevCenters] = useState<CenterOption[]>([]);
  const [loadingCenters, setLoadingCenters] = useState(false);

  const [costCenterId, setCostCenterId] = useState("");
  const [revenueCenterId, setRevenueCenterId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setCostCenterId("");
      setRevenueCenterId("");
      setEffectiveFrom(new Date().toISOString().slice(0, 10));
      return;
    }

    let active = true;
    setLoadingCenters(true);

    Promise.all([
      api<{ items?: CenterOption[]; costCenters?: CenterOption[] }>("/api/org/cost-centers"),
      api<{ items?: CenterOption[]; revenueCenters?: CenterOption[] }>("/api/org/revenue-centers"),
    ])
      .then(([costRes, revRes]) => {
        if (!active) return;
        const cItems = costRes.items || costRes.costCenters || [];
        const rItems = revRes.items || revRes.revenueCenters || [];
        setCostCenters(cItems.filter((c) => c.status === "active"));
        setRevCenters(rItems.filter((r) => r.status === "active"));
      })
      .catch((err) => {
        if (active) {
          showError(err instanceof Error ? err.message : "Failed to load centers.");
        }
      })
      .finally(() => {
        if (active) setLoadingCenters(false);
      });

    return () => {
      active = false;
    };
  }, [open, showError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveFrom) {
      showError("Please enter an effective date.");
      return;
    }
    if (!costCenterId && !revenueCenterId) {
      showError("Please select a Cost Center or Revenue Center action to apply.");
      return;
    }

    setSubmitting(true);
    try {
      const payload: {
        membershipIds: string[];
        effectiveFrom: string;
        costCenterId?: string | null;
        revenueCenterId?: string | null;
      } = {
        membershipIds: selectedMemberIds,
        effectiveFrom,
      };

      if (costCenterId === "__unassign__") {
        payload.costCenterId = null;
      } else if (costCenterId) {
        payload.costCenterId = costCenterId;
      }

      if (revenueCenterId === "__unassign__") {
        payload.revenueCenterId = null;
      } else if (revenueCenterId) {
        payload.revenueCenterId = revenueCenterId;
      }

      const res = await api<{
        success: boolean;
        message: string;
        data: BulkResult;
      }>("/api/org/employees/bulk-center-assignment", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (res.data.skippedCount > 0) {
        setResult(res.data);
      } else {
        showSuccess(res.message);
        onSuccess();
        onClose();
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Bulk assignment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const handleClose = () => {
    if (result) onSuccess();
    onClose();
  };

  return (
    <div className="guide-overlay" role="presentation" onClick={handleClose}>
      <div
        className="guide-modal"
        role="dialog"
        aria-modal="true"
        style={{
          width: "min(36rem, 95vw)",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          padding: "1.5rem",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="guide-modal-head"
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            borderBottom: "1px solid var(--border)",
            paddingBottom: "0.75rem",
            marginBottom: "1rem",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700 }}>
              {result ? "Bulk Assignment Summary" : "Assign Cost / Revenue Center"}
            </h2>
            <p
              className="hint"
              style={{ margin: "0.2rem 0 0", fontSize: "0.85rem", color: "var(--muted)" }}
            >
              {result
                ? "Results of the bulk center assignment."
                : `Assign centers for ${selectedMemberIds.length} selected employee${
                    selectedMemberIds.length === 1 ? "" : "s"
                  }.`}
            </p>
          </div>
          <button
            type="button"
            className="guide-modal-close"
            aria-label="Close"
            onClick={handleClose}
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }}
          >
            <X size={18} />
          </button>
        </div>
        {result ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.75rem 1rem",
                backgroundColor: "#f0fdf4",
                border: "1px solid #bbf7d0",
                borderRadius: "0.375rem",
                color: "#166534",
              }}
            >
              <CheckCircle2 size={18} />
              <span>
                Successfully updated <strong>{result.updatedCount}</strong> employee
                {result.updatedCount === 1 ? "" : "s"}.
              </span>
            </div>

            {result.skippedCount > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    color: "#991b1b",
                    fontWeight: 600,
                    fontSize: "0.9rem",
                  }}
                >
                  <AlertCircle size={16} />
                  <span>
                    {result.skippedCount} employee{result.skippedCount === 1 ? "" : "s"} skipped:
                  </span>
                </div>
                <div
                  style={{
                    maxHeight: "180px",
                    overflowY: "auto",
                    border: "1px solid var(--border)",
                    borderRadius: "0.375rem",
                    fontSize: "0.85rem",
                  }}
                >
                  <table className="data-table" style={{ width: "100%", margin: 0 }}>
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.skipped.map((s) => (
                        <tr key={s.membershipId}>
                          <td>
                            <strong>{s.name}</strong>
                            {s.employeeNumber ? ` (${s.employeeNumber})` : ""}
                          </td>
                          <td style={{ color: "var(--muted)" }}>{s.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  onSuccess();
                  onClose();
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            style={{ display: "flex", flexDirection: "column", gap: "1rem" }}
          >
            <div>
              <label
                htmlFor="bulk-effective-date"
                style={{ display: "block", marginBottom: "0.25rem", fontWeight: 500 }}
              >
                Effective From <span style={{ color: "#ef4444" }}>*</span>
              </label>
              <input
                id="bulk-effective-date"
                type="date"
                required
                className="form-input"
                style={{ width: "100%" }}
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
              />
              <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                The date from which the new center assignment takes effect.
              </span>
            </div>

            <div>
              <label
                htmlFor="bulk-cost-center"
                style={{ display: "block", marginBottom: "0.25rem", fontWeight: 500 }}
              >
                Cost Center
              </label>
              <Select
                id="bulk-cost-center"
                value={costCenterId}
                onChange={setCostCenterId}
                disabled={loadingCenters}
                options={[
                  { value: "", label: "— No change (keep existing) —" },
                  { value: "__unassign__", label: "None (Unassigned)" },
                  ...costCenters.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${c.code})`,
                  })),
                ]}
              />
            </div>

            <div>
              <label
                htmlFor="bulk-revenue-center"
                style={{ display: "block", marginBottom: "0.25rem", fontWeight: 500 }}
              >
                Revenue Center
              </label>
              <Select
                id="bulk-revenue-center"
                value={revenueCenterId}
                onChange={setRevenueCenterId}
                disabled={loadingCenters}
                options={[
                  { value: "", label: "— No change (keep existing) —" },
                  { value: "__unassign__", label: "None (Unassigned)" },
                  ...revCenters.map((r) => ({
                    value: r.id,
                    label: `${r.name} (${r.code})`,
                  })),
                ]}
              />
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.75rem",
                marginTop: "1rem",
              }}
            >
              <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={submitting || loadingCenters}>
                {submitting ? "Assigning…" : `Assign to ${selectedMemberIds.length} Employees`}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
