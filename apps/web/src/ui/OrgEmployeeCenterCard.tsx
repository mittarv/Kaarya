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
    <div className="employee-center-card">
      <div className="employee-center-card-head">
        <div className="employee-center-card-title">
          <Wallet size={18} aria-hidden />
          <h3>Cost &amp; Revenue Centers</h3>
        </div>
        <div className="employee-center-card-actions">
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

      <div className="employee-center-grid">
        <div className="employee-center-tile">
          <div className="employee-center-tile-label">
            <Wallet size={12} aria-hidden /> Cost Center
          </div>
          <div className="employee-center-tile-value">{costCenterLabel}</div>
          {data?.currentCostCenter?.effectiveFrom && (
            <div className="employee-center-tile-meta">
              Since {data.currentCostCenter.effectiveFrom}
            </div>
          )}
        </div>

        <div className="employee-center-tile">
          <div className="employee-center-tile-label">
            <TrendingUp size={12} aria-hidden /> Revenue Center
          </div>
          <div className="employee-center-tile-value">{revCenterLabel}</div>
          {data?.currentRevenueCenter?.effectiveFrom && (
            <div className="employee-center-tile-meta">
              Since {data.currentRevenueCenter.effectiveFrom}
            </div>
          )}
        </div>
      </div>

      {/* Change Assignment Modal */}
      <FormModal
        open={changeModalOpen}
        portal
        className="center-assignment-modal"
        title="Change Center Assignment"
        description="Assign this employee to active cost and revenue centers. The new assignment will be effective from the specified date."
        submitLabel={saving ? "Saving…" : "Save Assignment"}
        busy={saving}
        onClose={() => setChangeModalOpen(false)}
        onSubmit={() => void handleSave()}
      >
        <div className="center-assignment-fields">
          <label className="center-assignment-field">
            <span>Cost Center</span>
            <Select
              value={costCenterId}
              onChange={setCostCenterId}
              options={costOptions}
              placeholder="Select Cost Center"
              className="profile-select"
              menuClassName="profile-select-menu"
              boundarySelector=".center-assignment-modal"
            />
          </label>

          <label className="center-assignment-field">
            <span>Revenue Center</span>
            <Select
              value={revenueCenterId}
              onChange={setRevenueCenterId}
              options={revOptions}
              placeholder="Select Revenue Center"
              className="profile-select"
              menuClassName="profile-select-menu"
              boundarySelector=".center-assignment-modal"
            />
          </label>

          <label className="center-assignment-field">
            <span>Effective From</span>
            <input
              className="employee-profile-input"
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              min={joiningDate ? joiningDate.slice(0, 10) : undefined}
            />
            {joiningDate && (
              <span className="center-assignment-hint">
                Employee joined on: {joiningDate.slice(0, 10)}
              </span>
            )}
          </label>
        </div>
      </FormModal>

      {/* History Modal */}
      <FormModal
        open={historyModalOpen}
        portal
        className="center-history-modal"
        title="Center Assignment History"
        description="Historical log of past and current center assignments."
        submitLabel="Close"
        hideCancel
        onClose={() => setHistoryModalOpen(false)}
        onSubmit={() => setHistoryModalOpen(false)}
      >
        {allHistory.length === 0 ? (
          <p className="center-history-empty">No history recorded.</p>
        ) : (
          <PagedTable
            items={allHistory}
            resetKey={allHistory.length}
            itemLabel="assignments"
            className="data-table-wrap center-history-table-wrap"
          >
            {(pageRows) => (
              <table className="data-table center-history-table">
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
                          className={`center-history-badge ${
                            item.type === "Cost Center" ? "is-cost" : "is-revenue"
                          }`}
                        >
                          {item.type}
                        </span>
                      </td>
                      <td>
                        <strong>{item.center.name}</strong>{" "}
                        <span className="center-history-code">({item.center.code})</span>
                      </td>
                      <td className="center-history-date">{item.effectiveFrom}</td>
                      <td className="center-history-date">
                        {item.effectiveTo ?? (
                          <span className="center-history-present">Present</span>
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
