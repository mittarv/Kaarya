import { Plus, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { CostCenter, ManagerOption } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type FormState = {
  name: string;
  code: string;
  ownerMembershipId: string;
  budgetAmount: string;
  status: "active" | "inactive";
};

const emptyForm: FormState = {
  name: "",
  code: "",
  ownerMembershipId: "",
  budgetAmount: "",
  status: "active",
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
  const [rows, setRows] = useState<CostCenter[] | null>(null);
  const [managers, setManagers] = useState<ManagerOption[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [modal, setModal] = useState<"create" | CostCenter | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const loadRequestId = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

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
      if (requestId !== loadRequestId.current) return;
      setRows(res.data);
    } catch (err) {
      if (requestId !== loadRequestId.current) return;
      showError(err instanceof Error ? err.message : "Could not load cost centers.");
    }
  };

  useEffect(() => {
    void load(debouncedSearch, statusFilter);
  }, [debouncedSearch, statusFilter]);

  const openCreate = async () => {
    try {
      const options = await api<{ success: true; data: { managers?: ManagerOption[] } }>(
        "/api/org/employees/options",
      );
      setManagers(options.data.managers || []);
    } catch {
      setManagers([]);
    }
    setForm(emptyForm);
    setModal("create");
  };

  const openEdit = async (row: CostCenter) => {
    try {
      const options = await api<{ success: true; data: { managers?: ManagerOption[] } }>(
        "/api/org/employees/options",
      );
      setManagers(options.data.managers || []);
    } catch {
      setManagers([]);
    }
    setForm({
      name: row.name,
      code: row.code,
      ownerMembershipId: row.ownerMembershipId || "",
      budgetAmount:
        row.budgetAmount !== null && row.budgetAmount !== undefined ? String(row.budgetAmount) : "",
      status: row.status === "inactive" ? "inactive" : "active",
    });
    setModal(row);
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
        budgetAmount: form.budgetAmount.trim() ? Number(form.budgetAmount) : null,
        status: form.status,
      };
      if (modal === "create") {
        await api("/api/org/cost-centers", { method: "POST", body: JSON.stringify(payload) });
        showSuccess("Cost center created.");
      } else {
        await api(`/api/org/cost-centers/${(modal as CostCenter).id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        showSuccess("Cost center updated.");
      }
      setModal(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save cost center.");
    } finally {
      setSaving(false);
    }
  };

  if (rows === null) {
    return <LoadingMark label="Loading cost centers…" />;
  }

  return (
    <div className="org-stack">
      <div className="struct-pane-head">
        <div>
          <p className="hint">
            Tag payroll and reporting costs by business unit (independent of department).
          </p>
        </div>
        {canManage ? (
          <Button type="button" onClick={() => void openCreate()}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add cost center
          </Button>
        ) : null}
      </div>

      <div className="people-directory-toolbar">
        <input
          type="search"
          placeholder="Search cost centers…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <div className="struct-empty-panel">
          <h3>No cost centers found</h3>
          <p>Create a cost center to assign employees for finance reporting.</p>
        </div>
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Owner</th>
                <th>Budget</th>
                <th>Assigned</th>
                <th>Status</th>
                {canManage ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.name}</strong>
                  </td>
                  <td>{row.code}</td>
                  <td>{row.owner?.name || "—"}</td>
                  <td>
                    {row.budgetAmount !== null && row.budgetAmount !== undefined
                      ? row.budgetAmount.toLocaleString()
                      : "—"}
                  </td>
                  <td>{row.assignedEmployees ?? 0}</td>
                  <td>{row.status === "inactive" ? "Inactive" : "Active"}</td>
                  {canManage ? (
                    <td>
                      <button
                        type="button"
                        className="workspace-icon-btn"
                        title="Edit"
                        onClick={() => void openEdit(row)}
                      >
                        <Pencil size={15} />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal ? (
        <div
          className="modal-overlay"
          role="presentation"
          onClick={() => !saving && setModal(null)}
        >
          <form
            className="modal card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSave(e)}
          >
            <div className="section-head">
              <h2>{modal === "create" ? "Add cost center" : "Edit cost center"}</h2>
              <button type="button" className="workspace-icon-btn" onClick={() => setModal(null)}>
                <X size={18} />
              </button>
            </div>
            <label>
              <FieldLabel required>Name</FieldLabel>
              <input
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </label>
            <label>
              <FieldLabel required>Code</FieldLabel>
              <input
                required
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
              />
            </label>
            <label>
              <FieldLabel>Owner</FieldLabel>
              <Select
                value={form.ownerMembershipId}
                onChange={(next) => setForm((f) => ({ ...f, ownerMembershipId: next }))}
                placeholder="None"
                options={[
                  { value: "", label: "None" },
                  ...managers.map((m) => ({
                    value: m.membershipId,
                    label: m.name || m.email,
                  })),
                ]}
              />
            </label>
            <label>
              <FieldLabel>Budget amount</FieldLabel>
              <input
                type="number"
                min={0}
                value={form.budgetAmount}
                onChange={(e) => setForm((f) => ({ ...f, budgetAmount: e.target.value }))}
              />
            </label>
            <label>
              <FieldLabel required>Status</FieldLabel>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((f) => ({ ...f, status: e.target.value as FormState["status"] }))
                }
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <div className="form-save-actions">
              <Button type="submit" disabled={saving}>
                Save
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setModal(null)}
                disabled={saving}
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
