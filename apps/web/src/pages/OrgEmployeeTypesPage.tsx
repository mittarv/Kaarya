import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  Search,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeType } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import Select from "../ui/Select";

type EmployeeTypeForm = {
  name: string;
  code: string;
  description: string;
  isDefault: boolean;
};

type KindFilter = "all" | "default" | "custom";

const PAGE_SIZE = 10;

const emptyForm: EmployeeTypeForm = {
  name: "",
  code: "",
  description: "",
  isDefault: false,
};

const relativeUpdated = (value?: number) => {
  if (!value) {
    return "just now";
  }
  const delta = Date.now() - value;
  if (delta < 60_000) {
    return "just now";
  }
  if (delta < 3_600_000) {
    const mins = Math.max(1, Math.round(delta / 60_000));
    return `${mins} min ago`;
  }
  if (delta < 86_400_000) {
    const hours = Math.max(1, Math.round(delta / 3_600_000));
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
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
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [page, setPage] = useState(1);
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

  useEffect(() => {
    setPage(1);
  }, [search, kindFilter]);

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
    return types.filter((item) => {
      if (kindFilter === "default" && !item.isDefault) return false;
      if (kindFilter === "custom" && item.isDefault) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        Boolean(item.code?.toLowerCase().includes(q)) ||
        Boolean(item.description?.toLowerCase().includes(q))
      );
    });
  }, [types, search, kindFilter]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const from = total === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(currentPage * PAGE_SIZE, total);
  const lastUpdated = (types ?? []).reduce((latest, row) => {
    const stamp = Date.parse(row.updatedAt || row.createdAt || "");
    return Number.isNaN(stamp) ? latest : Math.max(latest, stamp);
  }, 0);
  const emptyUnfiltered =
    Boolean(types) && types!.length === 0 && !search.trim() && kindFilter === "all";
  const emptyFiltered = Boolean(types) && total === 0 && !emptyUnfiltered;

  return (
    <div className="structure-pane-stack">
      <div className="structure-toolbar">
        <label className="structure-search">
          <Search size={16} strokeWidth={2} aria-hidden />
          <span className="sr-only">Search employee types</span>
          <input
            type="search"
            placeholder="Search employee types…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <Select
          className="structure-status-filter"
          value={kindFilter}
          onChange={(next) => setKindFilter((next as KindFilter) || "all")}
          options={[
            { value: "all", label: "All types" },
            { value: "default", label: "Default" },
            { value: "custom", label: "Custom" },
          ]}
        />
        {canManage ? (
          <Button type="button" onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add employee type
          </Button>
        ) : null}
      </div>

      {types ? (
        <p className="structure-meta">
          {total} employee type{total === 1 ? "" : "s"} · Last updated{" "}
          {relativeUpdated(lastUpdated)}
        </p>
      ) : null}

      {types === null ? (
        <div className="structure-skeleton" aria-hidden>
          <p className="structure-skeleton-caption">Loading state</p>
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="structure-skeleton-row">
              <span className="structure-skeleton-bar" style={{ width: "7rem" }} />
              <span className="structure-skeleton-bar" style={{ width: "3rem" }} />
              <span className="structure-skeleton-bar" style={{ width: "10rem" }} />
            </div>
          ))}
        </div>
      ) : null}

      {emptyUnfiltered ? (
        <div className="structure-empty">
          <UsersRound size={20} strokeWidth={1.6} aria-hidden />
          <div>
            <h3>No employee types yet</h3>
            <p>Create an employee type to standardize roles across your organization.</p>
          </div>
          {canManage ? (
            <Button type="button" onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add employee type
            </Button>
          ) : null}
        </div>
      ) : null}

      {emptyFiltered ? <p className="empty-state">No employee types found.</p> : null}

      {pageRows.length ? (
        <>
          <div className="structure-table-wrap">
            <table className="structure-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Code</th>
                  <th>Default</th>
                  <th>Description</th>
                  {canManage ? <th className="is-actions">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((item) => (
                  <tr key={item.id}>
                    <td className="is-strong">{item.name}</td>
                    <td className="is-muted-cell">{item.code || "—"}</td>
                    <td>
                      {item.isDefault ? (
                        <span className="structure-badge">Default</span>
                      ) : (
                        <span className="is-muted-cell">—</span>
                      )}
                    </td>
                    <td className="is-muted-cell">{item.description || "—"}</td>
                    {canManage ? (
                      <td className="is-actions">
                        <div className="structure-row-actions">
                          <button
                            type="button"
                            className="structure-icon-btn"
                            aria-label={`Edit ${item.name}`}
                            title={`Edit ${item.name}`}
                            onClick={() => openEdit(item)}
                          >
                            <Pencil size={16} strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            className="structure-icon-btn is-danger"
                            aria-label={`Delete ${item.name}`}
                            title={`Delete ${item.name}`}
                            onClick={() => setRemoving(item)}
                          >
                            <Trash2 size={16} strokeWidth={2} />
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="structure-pagination">
            <span>
              Showing {from}–{to} of {total} employee type{total === 1 ? "" : "s"}
            </span>
            <div className="structure-pagination-controls">
              <button
                type="button"
                className="structure-page-btn"
                aria-label="Previous page"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </button>
              <button
                type="button"
                className="structure-page-btn"
                aria-label="Next page"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                <ChevronRight size={16} strokeWidth={2} />
              </button>
            </div>
          </div>
        </>
      ) : null}

      {modal ? (
        <div className="guide-overlay" role="presentation">
          <form className="guide-modal" role="dialog" aria-modal="true" onSubmit={handleSave}>
            <div className="guide-modal-head">
              <h2>{modal === "create" ? "Add employee type" : "Edit employee type"}</h2>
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
                <FieldLabel required>Type name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="e.g. Full-time or User"
                  required
                />
              </label>
              <label>
                <FieldLabel>Code</FieldLabel>
                <input
                  value={form.code}
                  onChange={(event) => setForm({ ...form, code: event.target.value })}
                  placeholder="e.g. FT or USER"
                />
              </label>
              <label>
                <FieldLabel>Description</FieldLabel>
                <textarea
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder="Details regarding this employee category"
                  rows={3}
                />
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(event) => setForm({ ...form, isDefault: event.target.checked })}
                />
                <span>Set as default employee type when inviting users</span>
              </label>
            </fieldset>
            <div className="form-save-actions">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : modal === "create" ? "Create type" : "Save changes"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {removing ? (
        <div
          className="guide-overlay"
          role="presentation"
          onClick={() => {
            if (!removeBusy) {
              setRemoving(null);
            }
          }}
        >
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2>Delete employee type</h2>
            </div>
            <p>Are you sure you want to delete employee type &ldquo;{removing.name}&rdquo;?</p>
            <div className="form-save-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={removeBusy}
                onClick={() => setRemoving(null)}
              >
                Cancel
              </Button>
              <Button type="button" disabled={removeBusy} onClick={() => void handleDelete()}>
                {removeBusy ? "Deleting…" : "Delete employee type"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
