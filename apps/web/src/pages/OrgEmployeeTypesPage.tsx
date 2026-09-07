import { useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, X, Check } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeType } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";

type EmployeeTypeForm = {
  name: string;
  code: string;
  description: string;
  isDefault: boolean;
};

const emptyForm: EmployeeTypeForm = {
  name: "",
  code: "",
  description: "",
  isDefault: false,
};

export default function OrgEmployeeTypesPage({
  permissions,
  onChanged,
}: {
  permissions: string[];
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const [types, setTypes] = useState<EmployeeType[] | null>(null);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"create" | EmployeeType | null>(null);
  const [form, setForm] = useState<EmployeeTypeForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<EmployeeType | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api<{ success: true; data: EmployeeType[] }>("/api/org/employee-types");
      setTypes(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load employee types.");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openCreate = () => {
    setForm(emptyForm);
    setModal("create");
  };

  const openEdit = (type: EmployeeType) => {
    setForm({
      name: type.name,
      code: type.code || "",
      description: type.description || "",
      isDefault: type.isDefault,
    });
    setModal(type);
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim() || null,
        description: form.description.trim() || null,
        isDefault: form.isDefault,
      };

      if (modal === "create") {
        await api<{ success: true; message: string }>("/api/org/employee-types", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Employee type created.");
      } else if (modal && typeof modal === "object") {
        await api<{ success: true; message: string }>(`/api/org/employee-types/${modal.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        showSuccess("Employee type updated.");
      }
      setModal(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Failed to save employee type.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api<{ success: true; message: string }>(`/api/org/employee-types/${removing.id}`, {
        method: "DELETE",
      });
      showSuccess("Employee type removed.");
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Failed to remove employee type.");
    } finally {
      setRemoveBusy(false);
    }
  };

  const filtered = useMemo(() => {
    if (!types) return [];
    const q = search.trim().toLowerCase();
    if (!q) return types;
    return types.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.code && t.code.toLowerCase().includes(q)) ||
        (t.description && t.description.toLowerCase().includes(q)),
    );
  }, [types, search]);

  if (types === null) {
    return <LoadingMark label="Loading employee types…" />;
  }

  return (
    <div className="org-stack">
      <div className="struct-pane-head">
        <div>
          <p className="hint">
            Define categories of employees (e.g. User, Full-time, Part-time, Contractor, Intern).
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add employee type
          </Button>
        )}
      </div>

      <div className="people-directory-toolbar">
        <input
          type="search"
          placeholder="Search employee types…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="struct-empty-panel">
          <h3>No employee types found</h3>
          <p>Create your first employee type to categorize employment status.</p>
          {canManage && (
            <Button type="button" onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add employee type
            </Button>
          )}
        </div>
      ) : (
        <div className="struct-grid">
          {filtered.map((item) => (
            <div key={item.id} className="card struct-card">
              <div className="struct-card-head">
                <div>
                  <h3 className="struct-card-title">{item.name}</h3>
                  <div className="row-actions mt-1">
                    {item.code && <span className="badge">{item.code}</span>}
                    {item.isDefault && (
                      <span className="badge is-success">
                        <Check size={12} className="inline mr-1" /> Default
                      </span>
                    )}
                  </div>
                </div>
                {canManage && (
                  <div className="row-actions">
                    <button
                      type="button"
                      className="workspace-icon-btn"
                      title="Edit employee type"
                      onClick={() => openEdit(item)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="workspace-icon-btn"
                      title="Delete employee type"
                      onClick={() => setRemoving(item)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>
              {item.description && <p className="hint mt-2">{item.description}</p>}
            </div>
          ))}
        </div>
      )}

      {modal && (
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <form
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2>{modal === "create" ? "Add Employee Type" : "Edit Employee Type"}</h2>
              <button
                type="button"
                className="workspace-icon-btn"
                aria-label="Close"
                onClick={closeModal}
                disabled={saving}
              >
                <X size={16} />
              </button>
            </div>
            <fieldset className="grid-stack" disabled={saving}>
              <label>
                <FieldLabel required>Type name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Full-time or User"
                  required
                />
              </label>
              <label>
                <FieldLabel>Code</FieldLabel>
                <input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="e.g. FT or USER"
                />
              </label>
              <label>
                <FieldLabel>Description</FieldLabel>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Details regarding this employee category"
                  rows={3}
                />
              </label>
              <label className="checkbox-row mt-2">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                />
                <span>Set as default employee type when inviting users</span>
              </label>
            </fieldset>
            <div className="row-actions mt-4">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : modal === "create" ? "Create type" : "Save changes"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {removing && (
        <div
          className="guide-overlay"
          role="presentation"
          onClick={() => !removeBusy && setRemoving(null)}
        >
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2>Delete Employee Type</h2>
            </div>
            <p>Are you sure you want to delete employee type &ldquo;{removing.name}&rdquo;?</p>
            <div className="row-actions mt-4">
              <Button
                type="button"
                variant="ghost"
                disabled={removeBusy}
                onClick={() => setRemoving(null)}
              >
                Cancel
              </Button>
              <Button type="button" variant="primary" disabled={removeBusy} onClick={handleDelete}>
                {removeBusy ? "Deleting…" : "Delete employee type"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
