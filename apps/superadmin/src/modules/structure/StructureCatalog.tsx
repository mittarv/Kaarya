import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../../lib/api";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import ConfirmModal from "../../ui/ConfirmModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconDepartments, IconPencil, IconSearch, IconTrash } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";

type StatusFilter = "all" | "active" | "inactive";

export type StructureRow = {
  id: string;
  name: string;
  code?: string | null;
  status?: string | null;
  description?: string | null;
  sortOrder?: number | null;
  departmentName?: string | null;
  instanceDepartmentId?: string | null;
  entityCount?: number;
};

type Field = "code" | "status" | "sortOrder" | "description" | "department";

type Draft = {
  name: string;
  code: string;
  status: "active" | "inactive";
  sortOrder: string;
  description: string;
  instanceDepartmentId: string;
};

type DepartmentOption = { id: string; name: string };

type Props = {
  title: string;
  singular: string;
  description: string;
  path: string;
  searchPlaceholder: string;
  emptyHint: string;
  fields: Field[];
  codeRequired?: boolean;
  departments?: DepartmentOption[];
  embedded?: boolean;
  showEntityCount?: boolean;
};

const emptyDraft = (): Draft => ({
  name: "",
  code: "",
  status: "active",
  sortOrder: "0",
  description: "",
  instanceDepartmentId: "",
});

const draftFromRow = (row: StructureRow, departments: DepartmentOption[]): Draft => ({
  name: row.name,
  code: row.code ?? "",
  status: (row.status || "active").toLowerCase() === "inactive" ? "inactive" : "active",
  sortOrder: String(row.sortOrder ?? 0),
  description: row.description ?? "",
  instanceDepartmentId: row.instanceDepartmentId || departments[0]?.id || "",
});

const payloadFor = (draft: Draft, fields: Field[]) => {
  const body: Record<string, unknown> = { name: draft.name.trim() };
  if (fields.includes("code")) body.code = draft.code.trim();
  if (fields.includes("status")) body.status = draft.status;
  if (fields.includes("sortOrder")) body.sortOrder = Number(draft.sortOrder) || 0;
  if (fields.includes("description")) body.description = draft.description.trim();
  if (fields.includes("department")) body.instanceDepartmentId = draft.instanceDepartmentId;
  return body;
};

export default function StructureCatalog({
  title,
  singular,
  path,
  searchPlaceholder,
  emptyHint,
  fields,
  codeRequired = false,
  departments = [],
  embedded = false,
  showEntityCount = false,
}: Props) {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<StructureRow[]>([]);
  const [loading, setLoading] = useState(true);
  const loadedPath = useRef<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<StructureRow | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<StructureRow | null>(null);
  const [pendingStatus, setPendingStatus] = useState<{
    row: StructureRow;
    next: "active" | "inactive";
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [blockedDelete, setBlockedDelete] = useState<{ name: string; message: string } | null>(
    null,
  );
  const [attempted, setAttempted] = useState(false);

  const hasStatus = fields.includes("status");
  const noun = singular.toLowerCase();

  const reload = useCallback(async () => {
    if (loadedPath.current !== path) setLoading(true);
    setError("");
    try {
      const body = await api<{ success: true; data: StructureRow[] }>(path);
      setRows(body.data);
      loadedPath.current = path;
    } catch (err) {
      setRows([]);
      setError(err instanceof Error ? err.message : `Could not load ${title.toLowerCase()}.`);
    } finally {
      setLoading(false);
    }
  }, [path, setError, title]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const firstId = departments[0]?.id;
    if (!firstId) return;
    setDraft((current) =>
      current.instanceDepartmentId ? current : { ...current, instanceDepartmentId: firstId },
    );
  }, [departments]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      const statusValue = (row.status || "active").toLowerCase();
      if (hasStatus && statusFilter !== "all" && statusValue !== statusFilter) return false;
      if (!needle) return true;
      return [row.name, row.code, row.departmentName]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [hasStatus, rows, search, statusFilter]);

  const filtersActive = Boolean(search.trim() || (hasStatus && statusFilter !== "all"));

  const openCreate = () => {
    setEditing(null);
    setAttempted(false);
    setDraft({ ...emptyDraft(), instanceDepartmentId: departments[0]?.id || "" });
    setModal("create");
  };

  const openEdit = (row: StructureRow) => {
    setEditing(row);
    setAttempted(false);
    setDraft(draftFromRow(row, departments));
    setModal("edit");
  };

  const nameInvalid = draft.name.trim().length < 2;
  const codeInvalid = codeRequired && !draft.code.trim();
  const departmentInvalid = fields.includes("department") && !draft.instanceDepartmentId;
  const invalid = nameInvalid || codeInvalid || departmentInvalid;

  const save = async () => {
    setAttempted(true);
    if (invalid || saving) return;
    setSaving(true);
    setError("");
    try {
      const body = payloadFor(draft, fields);
      if (modal === "edit" && editing) {
        const result = await api<{ success: true; message?: string }>(`${path}/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        setNotice(result.message || `${singular} updated on every entity.`);
      } else {
        const result = await api<{ success: true; message?: string }>(path, {
          method: "POST",
          body: JSON.stringify(body),
        });
        setNotice(result.message || `${singular} added to every entity.`);
      }
      setModal(null);
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Could not save this ${noun}.`);
    } finally {
      setSaving(false);
    }
  };

  const confirmRemove = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setBusyId(pendingDelete.id);
    setError("");
    try {
      const result = await api<{ success: true; message?: string }>(`${path}/${pendingDelete.id}`, {
        method: "DELETE",
      });
      setNotice(result.message || `${singular} removed from every entity.`);
      setPendingDelete(null);
      await reload();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : `Could not delete this ${noun}.`;
      if (err instanceof ApiError && err.status === 409) {
        setBlockedDelete({ name: pendingDelete.name, message });
        setPendingDelete(null);
      } else {
        setError(message);
      }
    } finally {
      setDeleting(false);
      setBusyId(null);
    }
  };

  const setRowStatus = async () => {
    if (!pendingStatus || statusUpdating) return;
    setStatusUpdating(true);
    setBusyId(pendingStatus.row.id);
    setError("");
    try {
      const nextDraft = draftFromRow(pendingStatus.row, departments);
      nextDraft.status = pendingStatus.next;
      const result = await api<{ success: true; message?: string }>(
        `${path}/${pendingStatus.row.id}`,
        { method: "PATCH", body: JSON.stringify(payloadFor(nextDraft, fields)) },
      );
      setNotice(result.message || `${singular} updated on every entity.`);
      setPendingStatus(null);
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Could not update this ${noun}.`);
    } finally {
      setStatusUpdating(false);
      setBusyId(null);
    }
  };

  const columnCount =
    1 + fields.filter((field) => field !== "description" && field !== "sortOrder").length;

  const addAction =
    !loading && rows.length > 0 ? (
      <Button type="button" className="admin-btn-primary" onClick={openCreate}>
        Add {noun}
      </Button>
    ) : null;

  return (
    <>
      {embedded ? null : <AdminPageHeader title={title} actions={addAction ?? undefined} />}

      <div className="admin-page-body">
        <section className="admin-card departments-panel" aria-label={title}>
          {!loading && rows.length > 0 ? (
            <div className="departments-panel-head">
              <div className="departments-panel-title">
                <h2>
                  {filtered.length === 1 ? noun : title} - {filtered.length}
                  {filtersActive ? " match" : ""}
                </h2>
              </div>
              <div className="departments-toolbar">
                <div className="departments-search">
                  <IconSearch width={16} height={16} aria-hidden />
                  <input
                    type="text"
                    role="searchbox"
                    aria-label={`Search ${title.toLowerCase()}`}
                    value={search}
                    autoComplete="off"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={searchPlaceholder}
                  />
                </div>
                {hasStatus ? (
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
                ) : null}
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
                {addAction}
              </div>
            </div>
          ) : null}

          {loading ? (
            <div
              className="departments-skeleton"
              aria-busy="true"
              aria-label={`Loading ${title.toLowerCase()}`}
            >
              {Array.from({ length: 4 }, (_, index) => (
                <div
                  key={index}
                  className="departments-skeleton-row"
                  style={{
                    gridTemplateColumns: `minmax(0, 1fr) repeat(${Math.max(columnCount - 1, 1)}, 6rem)`,
                  }}
                >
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
              <h3>
                {rows.length === 0
                  ? `No ${title.toLowerCase()} yet`
                  : `No matching ${title.toLowerCase()}`}
              </h3>
              <p>
                {rows.length === 0
                  ? emptyHint
                  : "Try a different name or status, or clear the filters."}
              </p>
              {rows.length === 0 ? (
                <Button type="button" className="admin-btn-primary" onClick={openCreate}>
                  Add {noun}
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
                    <th>{singular}</th>
                    {fields.includes("code") ? <th>Code</th> : null}
                    {fields.includes("department") ? <th>Department</th> : null}
                    {showEntityCount ? <th>Entities</th> : null}
                    {hasStatus ? <th>Status</th> : null}
                    <th className="is-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const rowStatus = (row.status || "active").toLowerCase();
                    const isActive = rowStatus !== "inactive";
                    const busy = busyId === row.id;
                    return (
                      <tr
                        key={row.id}
                        className={hasStatus && !isActive ? "is-muted-row" : undefined}
                      >
                        <td>
                          <button
                            type="button"
                            className="departments-name-btn"
                            onClick={() => openEdit(row)}
                          >
                            {row.name}
                          </button>
                        </td>
                        {fields.includes("code") ? <td>{row.code || "—"}</td> : null}
                        {fields.includes("department") ? (
                          <td>{row.departmentName || "—"}</td>
                        ) : null}
                        {showEntityCount ? <td>{row.entityCount ?? 0}</td> : null}
                        {hasStatus ? (
                          <td>
                            <span className={`status-pill is-${isActive ? "active" : "inactive"}`}>
                              {isActive ? "Active" : "Inactive"}
                            </span>
                          </td>
                        ) : null}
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
                            {hasStatus ? (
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
                            ) : null}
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
          title={modal === "edit" ? `Edit ${noun}` : `Add ${noun}`}
          subtitle={
            modal === "create"
              ? `This ${noun} will be added to every entity.`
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
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : modal === "edit" ? "Save changes" : `Add ${noun}`}
              </Button>
            </>
          }
        >
          <div className="department-form">
            <label className={`admin-field${attempted && nameInvalid ? " is-invalid" : ""}`}>
              <span>Name</span>
              <input
                value={draft.name}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, name: event.target.value }))
                }
                placeholder={`e.g. ${singular}`}
                autoFocus
                required
                aria-invalid={attempted && nameInvalid}
              />
              {attempted && nameInvalid ? (
                <small className="field-error">Name is required.</small>
              ) : null}
            </label>
            {fields.includes("code") ? (
              <label className={`admin-field${attempted && codeInvalid ? " is-invalid" : ""}`}>
                <span>Code</span>
                <input
                  value={draft.code}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, code: event.target.value }))
                  }
                  placeholder="e.g. L1"
                  required={codeRequired}
                  aria-invalid={attempted && codeInvalid}
                />
                {attempted && codeInvalid ? (
                  <small className="field-error">Code is required.</small>
                ) : null}
              </label>
            ) : null}
            {fields.includes("department") ? (
              <label
                className={`admin-field${attempted && departmentInvalid ? " is-invalid" : ""}`}
              >
                <span>Department</span>
                <select
                  value={draft.instanceDepartmentId}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      instanceDepartmentId: event.target.value,
                    }))
                  }
                  aria-invalid={attempted && departmentInvalid}
                >
                  <option value="">Select a department</option>
                  {departments.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
                {attempted && departmentInvalid ? (
                  <small className="field-error">Department is required.</small>
                ) : null}
              </label>
            ) : null}
            {fields.includes("sortOrder") ? (
              <label className="admin-field">
                <span>Order</span>
                <input
                  inputMode="numeric"
                  value={draft.sortOrder}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, sortOrder: event.target.value }))
                  }
                  placeholder="1"
                />
              </label>
            ) : null}
            {fields.includes("description") ? (
              <label className="admin-field">
                <span>Description</span>
                <input
                  value={draft.description}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, description: event.target.value }))
                  }
                  placeholder="Optional notes"
                />
              </label>
            ) : null}
            {hasStatus ? (
              <label className="admin-field">
                <span>Status</span>
                <select
                  value={draft.status}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      status: event.target.value as "active" | "inactive",
                    }))
                  }
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            ) : null}
          </div>
        </AdminModal>
      ) : null}

      {pendingDelete ? (
        <ConfirmModal
          title={`Delete ${noun}?`}
          description={
            <>
              Delete <strong>{pendingDelete.name}</strong> from every entity? This cannot be undone.
            </>
          }
          confirmLabel={`Delete ${noun}`}
          danger
          busy={deleting}
          onClose={() => !deleting && setPendingDelete(null)}
          onConfirm={() => void confirmRemove()}
        />
      ) : null}

      {pendingStatus ? (
        <ConfirmModal
          title={pendingStatus.next === "inactive" ? `Deactivate ${noun}?` : `Activate ${noun}?`}
          description={
            pendingStatus.next === "inactive" ? (
              <>
                Deactivate <strong>{pendingStatus.row.name}</strong> on every entity?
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
          title={`Cannot delete ${noun}`}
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
