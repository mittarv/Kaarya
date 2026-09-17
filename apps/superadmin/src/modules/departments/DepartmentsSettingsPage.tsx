import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

type InstanceDepartment = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export default function DepartmentsSettingsPage() {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<InstanceDepartment[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<InstanceDepartment | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const body = await api<{ success: true; data: InstanceDepartment[] }>(
        "/api/platform/departments",
      );
      setRows(body.data);
    } catch (err) {
      setRows([]);
      setError(err instanceof Error ? err.message : "Could not load departments.");
    } finally {
      setLoading(false);
    }
  }, [setError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) {
      return rows;
    }
    return rows.filter((row) => row.name.toLowerCase().includes(needle));
  }, [rows, search]);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setModal("create");
  };

  const openEdit = (row: InstanceDepartment) => {
    setEditing(row);
    setName(row.name);
    setModal("edit");
  };

  const save = async () => {
    if (!name.trim() || saving) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (modal === "edit" && editing) {
        const body = await api<{ success: true; message: string; data: InstanceDepartment }>(
          `/api/platform/departments/${editing.id}`,
          { method: "PATCH", body: JSON.stringify({ name: name.trim() }) },
        );
        setRows((current) =>
          current
            .map((row) => (row.id === editing.id ? body.data : row))
            .toSorted((a, b) => a.name.localeCompare(b.name)),
        );
        setNotice(body.message);
      } else {
        const body = await api<{ success: true; message: string; data: InstanceDepartment }>(
          "/api/platform/departments",
          { method: "POST", body: JSON.stringify({ name: name.trim() }) },
        );
        setRows((current) =>
          [...current, body.data].toSorted((a, b) => a.name.localeCompare(b.name)),
        );
        setNotice(body.message);
      }
      setModal(null);
      setEditing(null);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save department.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: InstanceDepartment) => {
    if (!window.confirm(`Delete department “${row.name}” from all entities?`)) {
      return;
    }
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/departments/${row.id}`,
        { method: "DELETE" },
      );
      setRows((current) => current.filter((item) => item.id !== row.id));
      setNotice(body.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete department.");
    }
  };

  return (
    <>
      <AdminPageHeader
        title="Departments"
        description="Define departments once. They are provisioned on every entity automatically, including new ones you onboard."
        actions={
          <Button type="button" className="admin-btn-primary" onClick={openCreate}>
            Add department
          </Button>
        }
      />

      <div className="admin-page-body">
        <div className="admin-section-intro">
          <h2>Departments · {loading ? "…" : filtered.length}</h2>
          <p>
            Entity administrators assign people and job titles to these departments. They cannot
            create or remove department names — only update heads and active status per entity.
          </p>
        </div>

        <div className="departments-toolbar departments-toolbar-single">
          <label className="departments-toolbar-field departments-toolbar-search">
            <span className="departments-toolbar-label">Search</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Department name"
              aria-label="Search departments"
            />
          </label>
        </div>

        {loading ? <p className="admin-loading">Loading departments…</p> : null}

        {!loading && filtered.length === 0 ? (
          <div className="admin-card admin-empty">
            <h3>{rows.length === 0 ? "No departments yet" : "No matching departments"}</h3>
            <p>
              {rows.length === 0
                ? "Add departments here. Each one appears on every entity immediately."
                : "Try a different search term."}
            </p>
            {rows.length === 0 ? (
              <Button type="button" className="admin-btn-primary" onClick={openCreate}>
                Add department
              </Button>
            ) : (
              <Button type="button" variant="ghost" onClick={() => setSearch("")}>
                Clear search
              </Button>
            )}
          </div>
        ) : null}

        {!loading && filtered.length > 0 ? (
          <div className="admin-card calendar-table-card">
            <table className="calendar-table">
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const status = (row.status || "active").toLowerCase();
                  return (
                    <tr key={row.id}>
                      <td>{row.name}</td>
                      <td>
                        <span className={`status-pill is-${status}`}>{status}</span>
                      </td>
                      <td className="calendar-table-actions">
                        <button type="button" className="text-btn" onClick={() => openEdit(row)}>
                          Edit
                        </button>
                        <button type="button" className="text-btn" onClick={() => void remove(row)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {modal ? (
        <AdminModal
          title={modal === "edit" ? "Edit department" : "Add department"}
          subtitle={
            modal === "create"
              ? "This department will be added to every entity."
              : "Changes apply to every entity."
          }
          onClose={() => !saving && setModal(null)}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setModal(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                disabled={saving || !name.trim()}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          }
        >
          <label className="admin-field">
            <span>Department name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Engineering"
              autoFocus
              required
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
              }}
            />
          </label>
        </AdminModal>
      ) : null}
    </>
  );
}
