import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import ConfirmModal from "../../ui/ConfirmModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconDepartments, IconPencil, IconSearch, IconTrash } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

type InstanceDepartment = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

type StatusFilter = "all" | "active" | "inactive";

type PendingStatus = {
  row: InstanceDepartment;
  next: "active" | "inactive";
};

export default function DepartmentsSettingsPage({ embedded = false }: { embedded?: boolean }) {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<InstanceDepartment[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<InstanceDepartment | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<InstanceDepartment | null>(null);
  const [pendingStatus, setPendingStatus] = useState<PendingStatus | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );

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
    return rows.filter((row) => {
      const statusValue = (row.status || "active").toLowerCase();
      if (statusFilter !== "all" && statusValue !== statusFilter) {
        return false;
      }
      if (!needle) {
        return true;
      }
      return row.name.toLowerCase().includes(needle);
    });
  }, [rows, search, statusFilter]);

  const filtersActive = Boolean(search.trim() || statusFilter !== "all");

  const openCreate = () => {
    setEditing(null);
    setName("");
    setStatus("active");
    setModal("create");
  };

  const openEdit = (row: InstanceDepartment) => {
    setEditing(row);
    setName(row.name);
    setStatus((row.status || "active").toLowerCase() === "inactive" ? "inactive" : "active");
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
          { method: "PATCH", body: JSON.stringify({ name: name.trim(), status }) },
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
          { method: "POST", body: JSON.stringify({ name: name.trim(), status }) },
        );
        setRows((current) =>
          [...current, body.data].toSorted((a, b) => a.name.localeCompare(b.name)),
        );
        setNotice(body.message);
      }
      setModal(null);
      setEditing(null);
      setName("");
      setStatus("active");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save department.");
    } finally {
      setSaving(false);
    }
  };

  const setRowStatus = async () => {
    if (!pendingStatus || statusUpdating || busyId) {
      return;
    }
    const { row, next } = pendingStatus;
    setStatusUpdating(true);
    setBusyId(row.id);
    setError("");
    try {
      const body = await api<{ success: true; message: string; data: InstanceDepartment }>(
        `/api/platform/departments/${row.id}`,
        { method: "PATCH", body: JSON.stringify({ name: row.name, status: next }) },
      );
      setRows((current) => current.map((item) => (item.id === row.id ? body.data : item)));
      setNotice(body.message);
      setPendingStatus(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update department status.");
    } finally {
      setStatusUpdating(false);
      setBusyId(null);
    }
  };

  const confirmRemove = async () => {
    if (!pendingDelete || deleting) {
      return;
    }
    const row = pendingDelete;
    setDeleting(true);
    setBusyId(row.id);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/departments/${row.id}`,
        { method: "DELETE" },
      );
      setRows((current) => current.filter((item) => item.id !== row.id));
      setNotice(body.message);
      setPendingDelete(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not delete department.";
      if (err instanceof ApiError && err.code === "department_in_use") {
        setBlockedDelete({ name: row.name, message });
        setPendingDelete(null);
      } else {
        setError(message);
      }
    } finally {
      setDeleting(false);
      setBusyId(null);
    }
  };

  return (
    <>
      {embedded ? null : (
        <AdminPageHeader
          title="Departments"
          actions={
            !loading && rows.length > 0 ? (
              <Button type="button" className="admin-btn-primary" onClick={openCreate}>
                Add department
              </Button>
            ) : undefined
          }
        />
      )}

      <div className="admin-page-body">
        <section className="admin-card departments-panel" aria-label="Department catalog">
          {!loading && rows.length > 0 ? (
            <div className="departments-panel-head">
              <div className="departments-panel-title">
                <h2>
                  {filtered.length === 1 ? "Department" : "Departments"} - {filtered.length}
                  {filtersActive ? " match" : ""}
                </h2>
              </div>
              <div className="departments-toolbar">
                <div className="departments-search">
                  <IconSearch width={16} height={16} aria-hidden />
                  <input
                    type="text"
                    role="searchbox"
                    aria-label="Search departments"
                    value={search}
                    autoComplete="off"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search by name"
                  />
                </div>
                <label className="departments-filter">
                  <span className="sr-only">Filter by status</span>
                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                  >
                    <option value="all">All statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </label>
                {filtersActive ? (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => {
                      setSearch("");
                      setStatusFilter("all");
                    }}
                  >
                    Clear
                  </button>
                ) : null}
                <Button type="button" className="admin-btn-primary" onClick={openCreate}>
                  Add department
                </Button>
              </div>
            </div>
          ) : null}

          {loading ? (
            <div className="departments-skeleton" aria-busy="true" aria-label="Loading departments">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="departments-skeleton-row">
                  <span className="departments-skeleton-bar" style={{ width: "38%" }} />
                  <span className="departments-skeleton-bar" style={{ width: "5.5rem" }} />
                  <span className="departments-skeleton-bar" style={{ width: "8rem" }} />
                </div>
              ))}
            </div>
          ) : null}

          {!loading && filtered.length === 0 ? (
            <div className="departments-empty">
              <IconDepartments width={28} height={28} aria-hidden />
              <h3>{rows.length === 0 ? "No departments yet" : "No matching departments"}</h3>
              <p>
                {rows.length === 0
                  ? "Add a department once. It is created on every entity, including entities you onboard later."
                  : "Try a different name or status, or clear the filters."}
              </p>
              {rows.length === 0 ? (
                <Button type="button" className="admin-btn-primary" onClick={openCreate}>
                  Add department
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          ) : null}

          {!loading && filtered.length > 0 ? (
            <div className="departments-table-wrap">
              <table className="calendar-table departments-table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>Status</th>
                    <th className="is-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const rowStatus = (row.status || "active").toLowerCase();
                    const isActive = rowStatus === "active";
                    const busy = busyId === row.id;
                    return (
                      <tr key={row.id} className={isActive ? undefined : "is-muted-row"}>
                        <td>
                          <button
                            type="button"
                            className="departments-name-btn"
                            onClick={() => openEdit(row)}
                          >
                            {row.name}
                          </button>
                        </td>
                        <td>
                          <span className={`status-pill is-${rowStatus}`}>
                            {isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="is-actions">
                          <div
                            className="org-action-group"
                            role="group"
                            aria-label={`${row.name} actions`}
                          >
                            <button type="button" disabled={busy} onClick={() => openEdit(row)}>
                              <IconPencil width={15} height={15} />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setPendingStatus({
                                  row,
                                  next: isActive ? "inactive" : "active",
                                })
                              }
                            >
                              {isActive ? "Deactivate" : "Activate"}
                            </button>
                            <button
                              type="button"
                              className="is-danger"
                              disabled={busy}
                              onClick={() => setPendingDelete(row)}
                            >
                              <IconTrash width={15} height={15} />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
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
                {saving ? "Saving…" : modal === "edit" ? "Save changes" : "Add department"}
              </Button>
            </>
          }
        >
          <div className="department-form">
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
            <label className="admin-field">
              <span>Status</span>
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as "active" | "inactive")}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
          </div>
        </AdminModal>
      ) : null}

      {pendingDelete ? (
        <ConfirmModal
          title="Delete department?"
          description={
            <>
              Delete <strong>{pendingDelete.name}</strong> from every entity? This cannot be undone.
              If employees or job titles still use it, deletion will be blocked.
            </>
          }
          confirmLabel="Delete department"
          danger
          busy={deleting}
          onClose={() => !deleting && setPendingDelete(null)}
          onConfirm={() => void confirmRemove()}
        />
      ) : null}

      {pendingStatus ? (
        <ConfirmModal
          title={
            pendingStatus.next === "inactive" ? "Deactivate department?" : "Activate department?"
          }
          description={
            pendingStatus.next === "inactive" ? (
              <>
                Deactivate <strong>{pendingStatus.row.name}</strong> on every entity? It will be
                hidden from invite pickers until reactivated.
              </>
            ) : (
              <>
                Activate <strong>{pendingStatus.row.name}</strong> on every entity?
              </>
            )
          }
          confirmLabel={pendingStatus.next === "inactive" ? "Deactivate" : "Activate"}
          busy={statusUpdating}
          onClose={() => !statusUpdating && setPendingStatus(null)}
          onConfirm={() => void setRowStatus()}
        />
      ) : null}

      {blockedDelete ? (
        <AdminModal
          title="Cannot delete department"
          onClose={() => setBlockedDelete(null)}
          footer={
            <Button
              type="button"
              className="admin-btn-primary"
              onClick={() => setBlockedDelete(null)}
            >
              Got it
            </Button>
          }
        >
          <p className="admin-confirm-copy">{blockedDelete.message}</p>
        </AdminModal>
      ) : null}
    </>
  );
}
