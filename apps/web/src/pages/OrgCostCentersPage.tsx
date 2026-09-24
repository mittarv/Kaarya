import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { CenterOption, CenterReportRow, CostCenter, DepartmentHead } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type CenterForm = {
  name: string;
  code: string;
  ownerMembershipId: string;
  budgetAmount: string;
  status: "active" | "inactive";
};

const emptyForm: CenterForm = {
  name: "",
  code: "",
  ownerMembershipId: "",
  budgetAmount: "",
  status: "active",
};

type CenterOptions = {
  owners: DepartmentHead[];
};

export default function OrgCostCentersPage({
  permissions,
  onChanged,
}: {
  permissions: string[];
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("cost_center.manage");
  const canReports = permissions.includes("cost_center.reports");
  const [centers, setCenters] = useState<CostCenter[] | null>(null);
  const [options, setOptions] = useState<CenterOptions | null>(null);
  const [reports, setReports] = useState<CenterReportRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [modal, setModal] = useState<"create" | CostCenter | null>(null);
  const [form, setForm] = useState<CenterForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState<CostCenter | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const loadRequestId = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadReports = async () => {
    if (!canReports) {
      return;
    }
    try {
      const res = await api<{ success: true; data: { rows: CenterReportRow[] } }>(
        "/api/org/cost-centers/reports",
      );
      setReports(res.data.rows);
    } catch {
      setReports([]);
    }
  };

  const loadOptions = async () => {
    if (!canManage) {
      return null;
    }
    const res = await api<{ success: true; data: CenterOptions & { centers: CenterOption[] } }>(
      "/api/org/cost-centers/options",
    );
    setOptions({ owners: res.data.owners });
    return res.data;
  };

  const load = async (searchTerm = debouncedSearch, status = statusFilter) => {
    const requestId = ++loadRequestId.current;
    try {
      const params = new URLSearchParams();
      if (searchTerm) params.set("search", searchTerm);
      params.set("status", status);
      const query = params.toString();
      const res = await api<{ success: true; data: CostCenter[] }>(
        `/api/org/cost-centers${query ? `?${query}` : ""}`,
      );
      if (requestId !== loadRequestId.current) {
        return;
      }
      setCenters(res.data);
      await loadReports();
    } catch (err) {
      if (requestId !== loadRequestId.current) {
        return;
      }
      showError(err instanceof Error ? err.message : "Could not load cost centers.");
    }
  };

  useEffect(() => {
    void load(debouncedSearch, statusFilter);
  }, [debouncedSearch, statusFilter]);

  useEffect(() => {
    if (canManage) {
      void loadOptions().catch(() => setOptions({ owners: [] }));
    }
  }, [canManage]);

  const openCreate = () => {
    setForm(emptyForm);
    setModal("create");
  };

  const openEdit = (center: CostCenter) => {
    setForm({
      name: center.name,
      code: center.code,
      ownerMembershipId: center.ownerMembershipId || center.owner?.id || "",
      budgetAmount: center.budgetAmount || "",
      status: center.status === "inactive" ? "inactive" : "active",
    });
    setModal(center);
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim(),
        ownerMembershipId: form.ownerMembershipId || null,
        budgetAmount: form.budgetAmount.trim() || null,
        status: form.status,
      };

      if (modal === "create") {
        await api("/api/org/cost-centers", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } else {
        await api(`/api/org/cost-centers/${(modal as CostCenter).id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      }

      showSuccess(modal !== "create" && modal ? "Cost center updated." : "Cost center added.");
      setModal(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save cost center.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivating) return;
    setDeactivateBusy(true);
    try {
      await api(`/api/org/cost-centers/${deactivating.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "inactive" }),
      });
      showSuccess("Cost center deactivated.");
      setDeactivating(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Failed to deactivate cost center.");
    } finally {
      setDeactivateBusy(false);
    }
  };

  const filtered = centers ?? [];

  if (centers === null) {
    return <LoadingMark label="Loading cost centers…" />;
  }

  return (
    <div className="structure-pane-stack">
      {canReports && reports && reports.length > 0 ? (
        <div className="structure-table-wrap">
          <h3 className="structure-subheading">Headcount by cost center</h3>
          <table className="structure-table">
            <thead>
              <tr>
                <th>Cost center</th>
                <th>Code</th>
                <th>Employees</th>
                <th>Budget</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((row) => (
                <tr key={row.costCenterId ?? row.name}>
                  <td>{row.name}</td>
                  <td className="is-muted-cell">{row.code}</td>
                  <td>{row.headcount ?? 0}</td>
                  <td className="is-muted-cell">{row.budgetAmount || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="structure-toolbar">
        <label className="structure-search">
          <Search size={16} strokeWidth={2} aria-hidden />
          <span className="sr-only">Search cost centers</span>
          <input
            type="search"
            placeholder="Search cost centers…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Select
          className="structure-status-filter"
          value={statusFilter}
          onChange={(next) => setStatusFilter((next as typeof statusFilter) || "all")}
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
            { value: "all", label: "All" },
          ]}
        />
        {canManage ? (
          <Button type="button" onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add cost center
          </Button>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="structure-empty">
          <div>
            <h3>No cost centers found</h3>
            <p>Create cost centers to tag payroll and reporting by business unit.</p>
          </div>
          {canManage ? (
            <Button type="button" onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add cost center
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="structure-table-wrap">
          <table className="structure-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Owner</th>
                <th>Budget</th>
                <th>Status</th>
                {canManage ? <th className="is-actions">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {filtered.map((center) => (
                <tr key={center.id}>
                  <td>
                    <span className="is-strong">{center.name}</span>
                  </td>
                  <td className="is-muted-cell">{center.code}</td>
                  <td className="is-muted-cell">{center.owner?.name || "—"}</td>
                  <td className="is-muted-cell">{center.budgetAmount || "—"}</td>
                  <td>
                    <span
                      className={`structure-status${center.status === "inactive" ? " is-inactive" : ""}`}
                    >
                      {center.status === "inactive" ? "INACTIVE" : "ACTIVE"}
                    </span>
                  </td>
                  {canManage ? (
                    <td className="is-actions">
                      <div className="structure-row-actions">
                        <button
                          type="button"
                          className="structure-icon-btn"
                          aria-label={`Edit ${center.name}`}
                          onClick={() => openEdit(center)}
                        >
                          <Pencil size={16} strokeWidth={2} />
                        </button>
                        {center.status === "active" ? (
                          <button
                            type="button"
                            className="structure-icon-btn is-danger"
                            aria-label={`Deactivate ${center.name}`}
                            onClick={() => setDeactivating(center)}
                          >
                            <Trash2 size={16} strokeWidth={2} />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && canManage ? (
        <div className="guide-overlay" role="presentation">
          <form className="guide-modal" role="dialog" aria-modal="true" onSubmit={handleSave}>
            <div className="guide-modal-head">
              <h2>{modal === "create" ? "Add cost center" : "Edit cost center"}</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={closeModal}
                disabled={saving}
              >
                <X size={16} />
              </button>
            </div>
            <fieldset className="grid-stack" disabled={saving}>
              <label>
                <FieldLabel required>Name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </label>
              <label>
                <FieldLabel required>Code</FieldLabel>
                <input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  required
                />
              </label>
              <label>
                <FieldLabel>Owner</FieldLabel>
                <Select
                  value={form.ownerMembershipId}
                  onChange={(next) => setForm({ ...form, ownerMembershipId: next })}
                  placeholder="Unassigned"
                  options={[
                    { value: "", label: "Unassigned" },
                    ...(options?.owners || []).map((row) => ({
                      value: row.id,
                      label: row.title ? `${row.name} — ${row.title}` : row.name,
                    })),
                  ]}
                />
              </label>
              <label>
                <FieldLabel>Budget amount</FieldLabel>
                <input
                  value={form.budgetAmount}
                  onChange={(e) => setForm({ ...form, budgetAmount: e.target.value })}
                  placeholder="Optional planned budget"
                />
              </label>
              <label>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={form.status}
                  onChange={(next) =>
                    setForm({ ...form, status: (next as CenterForm["status"]) || "active" })
                  }
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
              </label>
            </fieldset>
            <div className="form-save-actions">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : modal === "create" ? "Create" : "Save changes"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {deactivating ? (
        <div
          className="guide-overlay"
          role="presentation"
          onClick={() => !deactivateBusy && setDeactivating(null)}
        >
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2>Deactivate cost center</h2>
            </div>
            <p>Deactivate &ldquo;{deactivating.name}&rdquo;? Employees must be reassigned first.</p>
            <div className="form-save-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={deactivateBusy}
                onClick={() => setDeactivating(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={deactivateBusy}
                onClick={() => void handleDeactivate()}
              >
                {deactivateBusy ? "Deactivating…" : "Deactivate"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
