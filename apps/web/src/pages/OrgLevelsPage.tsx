import { useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Level } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";

type LevelForm = {
  name: string;
  code: string;
  description: string;
  minAmount: string;
  maxAmount: string;
};

const emptyForm: LevelForm = {
  name: "",
  code: "",
  description: "",
  minAmount: "",
  maxAmount: "",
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
  const [modal, setModal] = useState<"create" | Level | null>(null);
  const [form, setForm] = useState<LevelForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Level | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api<{ success: true; data: Level[] }>("/api/org/salary-grades");
      setLevels(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load levels.");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openCreate = () => {
    setForm(emptyForm);
    setModal("create");
  };

  const openEdit = (level: Level) => {
    setForm({
      name: level.name,
      code: level.code || "",
      description: level.description || "",
      minAmount:
        level.minAmount !== null && level.minAmount !== undefined ? String(level.minAmount) : "",
      maxAmount:
        level.maxAmount !== null && level.maxAmount !== undefined ? String(level.maxAmount) : "",
    });
    setModal(level);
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
        minAmount: form.minAmount ? Number(form.minAmount) : null,
        maxAmount: form.maxAmount ? Number(form.maxAmount) : null,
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
      showSuccess("Level removed.");
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Failed to remove level.");
    } finally {
      setRemoveBusy(false);
    }
  };

  const filtered = useMemo(() => {
    if (!levels) return [];
    const q = search.trim().toLowerCase();
    if (!q) return levels;
    return levels.filter(
      (lvl) =>
        lvl.name.toLowerCase().includes(q) ||
        (lvl.code && lvl.code.toLowerCase().includes(q)) ||
        (lvl.description && lvl.description.toLowerCase().includes(q)),
    );
  }, [levels, search]);

  if (levels === null) {
    return <LoadingMark label="Loading levels…" />;
  }

  return (
    <div className="org-stack">
      <div className="struct-pane-head">
        <div>
          <p className="hint">
            Define organizational seniority levels or salary grades (e.g. L1, Junior, Senior, Lead).
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Add level
          </Button>
        )}
      </div>

      <div className="people-directory-toolbar">
        <input
          type="search"
          placeholder="Search levels…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="struct-empty-panel">
          <h3>No levels found</h3>
          <p>Create your first level to assign seniority or grades to employees.</p>
          {canManage && (
            <Button type="button" onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add level
            </Button>
          )}
        </div>
      ) : (
        <div className="struct-grid">
          {filtered.map((level) => (
            <div key={level.id} className="card struct-card">
              <div className="struct-card-head">
                <div>
                  <h3 className="struct-card-title">{level.name}</h3>
                  {level.code && <span className="badge">{level.code}</span>}
                </div>
                {canManage && (
                  <div className="row-actions">
                    <button
                      type="button"
                      className="workspace-icon-btn"
                      title="Edit level"
                      onClick={() => openEdit(level)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="workspace-icon-btn"
                      title="Delete level"
                      onClick={() => setRemoving(level)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>
              {level.description && <p className="hint mt-2">{level.description}</p>}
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
              <h2>{modal === "create" ? "Add Level" : "Edit Level"}</h2>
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
                <FieldLabel required>Level name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Senior / L3"
                  required
                />
              </label>
              <label>
                <FieldLabel>Code / Grade</FieldLabel>
                <input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="e.g. L3"
                />
              </label>
              <label>
                <FieldLabel>Description</FieldLabel>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Responsibilities or requirements for this level"
                  rows={3}
                />
              </label>
            </fieldset>
            <div className="row-actions mt-4">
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
              <h2>Delete Level</h2>
            </div>
            <p>Are you sure you want to delete level &ldquo;{removing.name}&rdquo;?</p>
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
                {removeBusy ? "Deleting…" : "Delete level"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
