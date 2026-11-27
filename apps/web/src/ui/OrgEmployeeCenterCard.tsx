import { useCallback, useEffect, useState } from "react";
import { History, Pencil, TrendingUp, Wallet } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "./Button";
import PagedTable from "./PagedTable";
import FormModal from "./FormModal";
import Select from "./Select";

type CenterSummary = {
  id: string;
  name: string;
  code: string;
  status: string;
};

type AssignmentItem = {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  center: CenterSummary;
  changedBy?: string | null;
  changedAt?: string | null;
};

type CenterData = {
  currentCostCenter: AssignmentItem | null;
  currentRevenueCenter: AssignmentItem | null;
  costCenterHistory: AssignmentItem[];
  revenueCenterHistory: AssignmentItem[];
};

type Props = {
  membershipId: string;
  joiningDate?: string | null;
  permissions: string[];
  canEdit: boolean;
};

export default function OrgEmployeeCenterCard({
  membershipId,
  joiningDate,
  permissions,
  canEdit,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [data, setData] = useState<CenterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [costOptions, setCostOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [revOptions, setRevOptions] = useState<Array<{ value: string; label: string }>>([]);

  const [changeModalOpen, setChangeModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const todayIso = new Date().toISOString().slice(0, 10);
  const [costCenterId, setCostCenterId] = useState("");
  const [revenueCenterId, setRevenueCenterId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(todayIso);

  const canAssign =
    canEdit &&
    (permissions.includes("centers.assign") ||
      permissions.includes("people.edit") ||
      permissions.includes("cost_center.manage") ||
      permissions.includes("revenue_center.manage"));

  const loadAssignments = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: CenterData }>(
        `/api/org/employees/${membershipId}/center-assignments`,
      );
      setData(res.data);
    } catch {
      // Non-fatal if centers are not configured
    } finally {
      setLoading(false);
    }
  }, [membershipId]);

  const loadOptions = useCallback(async () => {
    try {
      const [costRes, revRes] = await Promise.all([
        api<{
          success: true;
          data: Array<{ id: string; name: string; code: string; status: string }>;
        }>("/api/org/cost-centers").catch(() => ({ data: [] })),
        api<{
          success: true;
          data: Array<{ id: string; name: string; code: string; status: string }>;
        }>("/api/org/revenue-centers").catch(() => ({ data: [] })),
      ]);

      setCostOptions([
        { value: "", label: "Not assigned" },
        ...(costRes.data || [])
          .filter((c) => c.status === "active")
          .map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })),
      ]);

      setRevOptions([
        { value: "", label: "Not assigned" },
        ...(revRes.data || [])
          .filter((r) => r.status === "active")
          .map((r) => ({ value: r.id, label: `${r.name} (${r.code})` })),
      ]);
    } catch {
      // Options loading fallback
    }
  }, []);

  useEffect(() => {
    void loadAssignments();
    void loadOptions();
  }, [loadAssignments, loadOptions]);

  const openChangeModal = () => {
    setCostCenterId(data?.currentCostCenter?.center.id ?? "");
    setRevenueCenterId(data?.currentRevenueCenter?.center.id ?? "");
    setEffectiveFrom(todayIso);
    setChangeModalOpen(true);
  };

  const handleSave = async () => {
    if (joiningDate && effectiveFrom < joiningDate.slice(0, 10)) {
      showError(
        `Effective date cannot be earlier than the joining date (${joiningDate.slice(0, 10)}).`,
      );
      return;
    }

    setSaving(true);
    try {
      await api(`/api/org/employees/${membershipId}/centers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          costCenterId: costCenterId || null,
          revenueCenterId: revenueCenterId || null,
          effectiveFrom,
        }),
      });

      showSuccess("Center assignments updated.");
      setChangeModalOpen(false);
      await loadAssignments();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update center assignments.");
    } finally {
      setSaving(false);
    }
  };

  const costCenterLabel = data?.currentCostCenter
    ? `${data.currentCostCenter.center.name} (${data.currentCostCenter.center.code})`
    : "Not assigned";

  const revCenterLabel = data?.currentRevenueCenter
    ? `${data.currentRevenueCenter.center.name} (${data.currentRevenueCenter.center.code})`
    : "Not assigned";

  const allHistory = [
    ...(data?.costCenterHistory ?? []).map((h) => ({ ...h, type: "Cost Center" as const })),
    ...(data?.revenueCenterHistory ?? []).map((h) => ({ ...h, type: "Revenue Center" as const })),
  ].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

  return (
    <div
      style={{
        marginTop: "1.5rem",
        padding: "1.25rem",
        background: "var(--surface, #ffffff)",
        border: "1px solid var(--line, #e2e8f0)",
        borderRadius: "0.75rem",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "1rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Wallet size={18} style={{ color: "var(--text-muted, #64748b)" }} />
          <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 600 }}>
            Cost &amp; Revenue Centers
          </h3>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          {canAssign && (
            <Button variant="ghost" className="btn-sm" onClick={openChangeModal} disabled={loading}>
              <Pencil size={14} aria-hidden /> Change
            </Button>
          )}
          <Button
            variant="ghost"
            className="btn-sm"
            onClick={() => setHistoryModalOpen(true)}
            disabled={loading || allHistory.length === 0}
            title={
              allHistory.length === 0 ? "No assignment history yet" : "View assignment history"
            }
          >
            <History size={14} aria-hidden /> History ({allHistory.length})
          </Button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "1rem",
        }}
      >
        <div
          style={{
            padding: "0.75rem 1rem",
            background: "var(--surface-raised, #f8fafc)",
            borderRadius: "0.5rem",
            border: "1px solid var(--line, #f1f5f9)",
          }}
        >
          <div
            style={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: "var(--text-muted, #64748b)",
              marginBottom: "0.25rem",
              display: "flex",
              alignItems: "center",
              gap: "0.35rem",
            }}
          >
            <Wallet size={12} /> Cost Center
          </div>
          <div style={{ fontWeight: 500, fontSize: "0.95rem", color: "var(--text, #0f172a)" }}>
            {costCenterLabel}
          </div>
          {data?.currentCostCenter?.effectiveFrom && (
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--text-muted, #64748b)",
                marginTop: "0.25rem",
              }}
            >
              Since {data.currentCostCenter.effectiveFrom}
            </div>
          )}
        </div>

        <div
          style={{
            padding: "0.75rem 1rem",
            background: "var(--surface-raised, #f8fafc)",
            borderRadius: "0.5rem",
            border: "1px solid var(--line, #f1f5f9)",
          }}
        >
          <div
            style={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: "var(--text-muted, #64748b)",
              marginBottom: "0.25rem",
              display: "flex",
              alignItems: "center",
              gap: "0.35rem",
            }}
          >
            <TrendingUp size={12} /> Revenue Center
          </div>
          <div style={{ fontWeight: 500, fontSize: "0.95rem", color: "var(--text, #0f172a)" }}>
            {revCenterLabel}
          </div>
          {data?.currentRevenueCenter?.effectiveFrom && (
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--text-muted, #64748b)",
                marginTop: "0.25rem",
              }}
            >
              Since {data.currentRevenueCenter.effectiveFrom}
            </div>
          )}
        </div>
      </div>

      {/* Change Assignment Modal */}
      <FormModal
        open={changeModalOpen}
        title="Change Center Assignment"
        description="Assign this employee to active cost and revenue centers. The new assignment will be effective from the specified date."
        submitLabel={saving ? "Saving…" : "Save Assignment"}
        busy={saving}
        onClose={() => setChangeModalOpen(false)}
        onSubmit={() => void handleSave()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            <span>Cost Center</span>
            <Select
              value={costCenterId}
              onChange={setCostCenterId}
              options={costOptions}
              placeholder="Select Cost Center"
              matchTrigger
            />
          </label>

          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            <span>Revenue Center</span>
            <Select
              value={revenueCenterId}
              onChange={setRevenueCenterId}
              options={revOptions}
              placeholder="Select Revenue Center"
              matchTrigger
            />
          </label>

          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            <span>Effective From</span>
            <input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              min={joiningDate ? joiningDate.slice(0, 10) : undefined}
              style={{
                padding: "0.5rem 0.75rem",
                borderRadius: "0.5rem",
                border: "1px solid var(--line, #cbd5e1)",
                fontSize: "0.875rem",
              }}
            />
            {joiningDate && (
              <span
                style={{
                  fontSize: "0.75rem",
                  color: "var(--text-muted, #64748b)",
                  fontWeight: 400,
                }}
              >
                Employee joined on: {joiningDate.slice(0, 10)}
              </span>
            )}
          </label>
        </div>
      </FormModal>

      {/* History Modal */}
      <FormModal
        open={historyModalOpen}
        title="Center Assignment History"
        description="Historical log of past and current center assignments."
        submitLabel="Close"
        onClose={() => setHistoryModalOpen(false)}
        onSubmit={() => setHistoryModalOpen(false)}
      >
        {allHistory.length === 0 ? (
          <p style={{ color: "var(--text-muted, #64748b)", textAlign: "center", padding: "1rem" }}>
            No history recorded.
          </p>
        ) : (
          <PagedTable
            items={allHistory}
            resetKey={allHistory.length}
            itemLabel="assignments"
            className="data-table-wrap"
          >
            {(pageRows) => (
              <table className="data-table" style={{ width: "100%", fontSize: "0.85rem" }}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Center</th>
                    <th>Effective From</th>
                    <th>Effective To</th>
                    <th>Changed By</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <span
                          style={{
                            fontSize: "0.75rem",
                            fontWeight: 600,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            background: item.type === "Cost Center" ? "#f1f5f9" : "#eff6ff",
                            color: item.type === "Cost Center" ? "#475569" : "#1d4ed8",
                          }}
                        >
                          {item.type}
                        </span>
                      </td>
                      <td>
                        <strong>{item.center.name}</strong> ({item.center.code})
                      </td>
                      <td>{item.effectiveFrom}</td>
                      <td>
                        {item.effectiveTo ?? (
                          <span style={{ color: "#16a34a", fontWeight: 600 }}>Present</span>
                        )}
                      </td>
                      <td>{item.changedBy ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        )}
      </FormModal>
    </div>
  );
}
