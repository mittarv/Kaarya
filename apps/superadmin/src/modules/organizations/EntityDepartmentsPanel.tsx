import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { Department } from "../../lib/types";
import Button from "../../ui/Button";

type Props = {
  organizationId: string;
  onError: (message: string) => void;
  onSaved: (message: string) => void;
};

export default function EntityDepartmentsPanel({ organizationId, onError, onSaved }: Props) {
  const [rows, setRows] = useState<Department[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const load = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: Department[] }>(
        `/api/platform/organizations/${organizationId}/departments`,
      );
      setRows(body.data);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not load departments.");
      setRows([]);
    }
  }, [organizationId, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async () => {
    if (!name.trim() || busy) {
      return;
    }
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: Department }>(
        `/api/platform/organizations/${organizationId}/departments`,
        { method: "POST", body: JSON.stringify({ name: name.trim() }) },
      );
      setName("");
      setRows((current) =>
        [...(current || []), body.data].toSorted((a, b) => a.name.localeCompare(b.name)),
      );
      onSaved(body.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create department.");
    } finally {
      setBusy(false);
    }
  };

  const onSaveEdit = async (departmentId: string) => {
    if (!editName.trim() || busy) {
      return;
    }
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: Department }>(
        `/api/platform/organizations/${organizationId}/departments/${departmentId}`,
        { method: "PATCH", body: JSON.stringify({ name: editName.trim() }) },
      );
      setRows((current) =>
        (current || [])
          .map((row) => (row.id === departmentId ? body.data : row))
          .toSorted((a, b) => a.name.localeCompare(b.name)),
      );
      setEditingId(null);
      onSaved(body.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not update department.");
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (row: Department) => {
    if (!window.confirm(`Delete department “${row.name}”?`)) {
      return;
    }
    setBusy(true);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${organizationId}/departments/${row.id}`,
        { method: "DELETE" },
      );
      setRows((current) => (current || []).filter((item) => item.id !== row.id));
      onSaved(body.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not delete department.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="org-edit-section">
      <h3 className="org-edit-section-title">Departments</h3>
      <p className="hint" style={{ marginTop: 0 }}>
        Created here for this entity (same pattern as holiday calendars). Entity admins see them
        when assigning people and job titles — they cannot create departments themselves.
      </p>
      <div
        className="admin-inline-form"
        style={{ display: "flex", gap: "0.5rem", marginBottom: "0.75rem" }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Engineering"
          aria-label="New department name"
          disabled={busy}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void onCreate();
            }
          }}
        />
        <Button
          type="button"
          className="admin-btn-primary"
          disabled={busy || !name.trim()}
          onClick={() => void onCreate()}
        >
          {busy ? "Saving…" : "Add"}
        </Button>
      </div>
      {!rows ? (
        <p className="hint">Loading departments…</p>
      ) : rows.length === 0 ? (
        <p className="hint">
          No departments yet. Add at least one before entity admins create job titles.
        </p>
      ) : (
        <ul className="org-edit-dept-list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {rows.map((row) => (
            <li
              key={row.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.4rem 0",
                borderTop: "1px solid var(--border-color, #e5e7eb)",
              }}
            >
              {editingId === row.id ? (
                <>
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    disabled={busy}
                    style={{ flex: 1 }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    className="admin-btn-primary"
                    disabled={busy || !editName.trim()}
                    onClick={() => void onSaveEdit(row.id)}
                  >
                    Save
                  </Button>
                </>
              ) : (
                <>
                  <span style={{ flex: 1, fontWeight: 600 }}>{row.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setEditingId(row.id);
                      setEditName(row.name);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void onDelete(row)}
                  >
                    Delete
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
