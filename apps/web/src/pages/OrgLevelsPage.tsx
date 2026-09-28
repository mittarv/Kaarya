import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Level } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type LevelForm = {
  name: string;
  code: string;
  rank: string;
  description: string;
};

const emptyForm: LevelForm = {
  name: "",
  code: "",
  rank: "",
  description: "",
};

export default function OrgLevelsPage({
  permissions,
  onChanged,
}: {
  permissions: string[];
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const [levels, setLevels] = useState<Level[] | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [modal, setModal] = useState<"create" | Level | null>(null);
  const [form, setForm] = useState<LevelForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Level | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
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
      const res = await api<{ success: true; data: Level[] }>(
        `/api/org/salary-grades${query ? `?${query}` : ""}`,
      );
      if (requestId !== loadRequestId.current) {
        return;
      }
      setLevels(res.data);
    } catch (err) {
      if (requestId !== loadRequestId.current) {
        return;
      }
      showError(err instanceof Error ? err.message : "Could not load levels.");
    }
  };

  useEffect(() => {
    void load(debouncedSearch, statusFilter);
  }, [debouncedSearch, statusFilter]);

  const openCreate = () => {
    setForm(emptyForm);
    setModal("create");
  };

  const openEdit = (level: Level) => {
    setForm({
      name: level.name,
      code: level.code,
      rank: String(level.rank),
      description: level.description || "",
    });
    setModal(level);
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim() || !form.rank.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim(),
        rank: Number(form.rank),
        description: form.description.trim() || null,
      };

      if (modal === "create") {
        await api<{ success: true; message: string }>("/api/org/salary-grades", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } else {
        await api<{ success: true; message: string }>(
          `/api/org/salary-grades/${(modal as Level).id}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          },
        );
      }

      showSuccess(modal !== "create" && modal ? "Level updated." : "Level added.");
      setModal(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save level.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api<{ success: true; message: string }>(`/api/org/salary-grades/${removing.id}`, {
        method: "DELETE",
      });
      showSuccess("Level deactivated.");
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Failed to deactivate level.");
    } finally {
      setRemoveBusy(false);
    }
  };

  const filtered = levels ?? [];

  if (levels === null) {
    return <LoadingMark label="Loading levels…" />;
  }

  return (
    <div className="structure-pane-stack">
      <div className="structure-toolbar">
        <label className="structure-search">
          <Search size={16} strokeWidth={2} aria-hidden />
          <span className="sr-only">Search levels</span>
          <input
            type="search"
            placeholder="Search levels…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Select
          className="structure-status-filter"
          value={statusFilter}
          onChange={(next) => setStatusFilter((next as typeof statusFilter) || "all")}
          options={[
            { value: "active", label: "Active levels" },
            { value: "inactive", label: "Inactive levels" },
            { value: "all", label: "All levels" },
          ]}
        />
        {canManage ? (
          <Button type="button" onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add level
          </Button>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="structure-empty">
          <div>
            <h3>No levels found</h3>
            <p>
              Create levels with a name, unique code (e.g. JNR, MID, SNR), and rank to define
              hierarchy order.
            </p>
          </div>
          {canManage ? (
            <Button type="button" onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add level
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="structure-table-wrap">
          <table className="structure-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Level</th>
                <th>Code</th>
                <th>Status</th>
                {canManage ? <th className="is-actions">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {filtered.map((level) => (
                <tr key={level.id}>
                  <td className="is-muted-cell">{level.rank}</td>
                  <td>
                    <span className="is-strong">{level.name}</span>
                    {level.description ? <div className="hint">{level.description}</div> : null}
                  </td>
                  <td className="is-muted-cell">{level.code}</td>
                  <td>
                    <span
                      className={`structure-status${level.status === "inactive" ? " is-inactive" : ""}`}
                    >
                      {level.status === "inactive" ? "INACTIVE" : "ACTIVE"}
                    </span>
                  </td>
                  {canManage ? (
                    <td className="is-actions">
                      <div className="structure-row-actions">
                        <button
                          type="button"
                          className="structure-icon-btn"
                          aria-label={`Edit ${level.name}`}
                          title={`Edit ${level.name}`}
                          onClick={() => openEdit(level)}
                        >
                          <Pencil size={16} strokeWidth={2} />
                        </button>
                        {level.status === "active" ? (
                          <button
                            type="button"
                            className="structure-icon-btn is-danger"
                            aria-label={`Deactivate ${level.name}`}
                            title={`Deactivate ${level.name}`}
                            onClick={() => setRemoving(level)}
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

      {modal && (
        <div className="guide-overlay is-drawer" role="presentation">
          <form
            className="guide-modal is-drawer"
            role="dialog"
            aria-modal="true"
            onSubmit={handleSave}
          >
            <div className="guide-modal-head">
              <h2>{modal === "create" ? "Add Level" : "Edit Level"}</h2>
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
                <FieldLabel required>Level name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Name of the employee level"
                  required
                />
                {/* <span className="hint">Display name for this level in the entity.</span> */}
              </label>
              <label>
                <FieldLabel required>Code</FieldLabel>
                <input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="Code or grade assigned to this level"
                  required
                />
                {/* <span className="hint">
                  Unique within this entity. Use any code you prefer (L1, JNR, MID, SNR, LEAD, …).
                </span> */}
              </label>
              <label>
                <FieldLabel required>Rank</FieldLabel>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={form.rank}
                  onChange={(e) => setForm({ ...form, rank: e.target.value })}
                  placeholder="Position of this level in the hierarchy"
                  required
                />
                {/* <span className="hint">
                  Controls order in the hierarchy (lower numbers appear first). Must be unique among
                  active levels.
                </span> */}
              </label>
              <label>
                <FieldLabel>Description</FieldLabel>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="What this level represents, e.g. early-career individual contributors"
                  rows={3}
                />
                {/* <span className="hint">
                  Optional explanation of the level’s scope or expectations.
                </span> */}
              </label>
            </fieldset>
            <div className="form-save-actions">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : modal === "create" ? "Create level" : "Save changes"}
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
              <h2>Deactivate Level</h2>
            </div>
            <p>Are you sure you want to deactivate level &ldquo;{removing.name}&rdquo;?</p>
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
                {removeBusy ? "Deactivating…" : "Deactivate level"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
