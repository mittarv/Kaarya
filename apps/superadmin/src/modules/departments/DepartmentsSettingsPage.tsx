import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import type { Department } from "../../lib/types";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

export default function DepartmentsSettingsPage() {
  const { orgs, loading: orgsLoading, setNotice, setError } = usePlatform();
  const activeOrgs = useMemo(
    () =>
      orgs
        .filter((org) => org.status !== "SUSPENDED")
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    [orgs],
  );
  const [organizationId, setOrganizationId] = useState("");
  const [rows, setRows] = useState<Department[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<Department | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!organizationId && activeOrgs[0]) {
      setOrganizationId(activeOrgs[0].id);
    }
  }, [activeOrgs, organizationId]);

  useEffect(() => {
    if (!organizationId) {
      setRows([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const body = await api<{ success: true; data: Department[] }>(
          `/api/platform/organizations/${organizationId}/departments`,
        );
        if (!cancelled) {
          setRows(body.data);
        }
      } catch (err) {
        if (!cancelled) {
          setRows([]);
          setError(err instanceof Error ? err.message : "Could not load departments.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [organizationId, setError]);

  const selectedOrg = activeOrgs.find((org) => org.id === organizationId) ?? null;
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

  const openEdit = (row: Department) => {
    setEditing(row);
    setName(row.name);
    setModal("edit");
  };

  const save = async () => {
    if (!organizationId || !name.trim() || saving) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (modal === "edit" && editing) {
        const body = await api<{ success: true; message: string; data: Department }>(
          `/api/platform/organizations/${organizationId}/departments/${editing.id}`,
          { method: "PATCH", body: JSON.stringify({ name: name.trim() }) },
        );
        setRows((current) =>
          current
            .map((row) => (row.id === editing.id ? body.data : row))
            .toSorted((a, b) => a.name.localeCompare(b.name)),
        );
        setNotice(body.message);
      } else {
        const body = await api<{ success: true; message: string; data: Department }>(
          `/api/platform/organizations/${organizationId}/departments`,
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

  const remove = async (row: Department) => {
    if (!organizationId || !window.confirm(`Delete department “${row.name}”?`)) {
      return;
    }
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${organizationId}/departments/${row.id}`,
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
        description="Create departments for each entity. Entity admins use them when assigning people and job titles."
        actions={
          <Button
            type="button"
            className="admin-btn-primary"
            disabled={!organizationId}
            onClick={openCreate}
          >
            Add department
          </Button>
        }
      />

      <div className="admin-page-body">
        <div className="admin-section-intro">
          <h2>
            Departments
            {selectedOrg ? ` · ${selectedOrg.name}` : ""}
            {" · "}
            {loading || orgsLoading ? "…" : filtered.length}
          </h2>
          <p>
            Pick an entity, then add departments here — the same pattern as holiday calendars.
            Entity workspaces only read these; they cannot create departments themselves.
          </p>
        </div>

        <div className="calendar-toolbar">
          <select
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
            disabled={orgsLoading || activeOrgs.length === 0}
            aria-label="Entity"
          >
            {activeOrgs.length === 0 ? (
              <option value="">No entities yet</option>
            ) : (
              activeOrgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))
            )}
          </select>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search department name"
            aria-label="Search departments"
            disabled={!organizationId}
          />
        </div>

        {orgsLoading || loading ? <p className="admin-loading">Loading departments…</p> : null}

        {!orgsLoading && activeOrgs.length === 0 ? (
          <div className="admin-card admin-empty">
            <h3>No entities yet</h3>
            <p>Onboard an entity first, then create departments for it.</p>
          </div>
        ) : null}

        {!loading && organizationId && filtered.length === 0 ? (
          <div className="admin-card admin-empty">
            <h3>No departments yet</h3>
            <p>Add at least one department so entity admins can create job titles.</p>
            <Button type="button" className="admin-btn-primary" onClick={openCreate}>
              Add department
            </Button>
          </div>
        ) : null}

        {!loading && filtered.length > 0 ? (
          <div className="admin-card calendar-table-card">
            <table className="calendar-table">
              <thead>
                <tr>
                  <th>Department name</th>
                  <th>Entity</th>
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
                      <td>{selectedOrg?.name ?? "—"}</td>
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
          <div className="admin-field-grid">
            <label className="admin-field">
              <span>Department name</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Engineering"
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
            </label>
            {selectedOrg ? <p className="admin-inline-note">Entity: {selectedOrg.name}</p> : null}
          </div>
        </AdminModal>
      ) : null}
    </>
  );
}
