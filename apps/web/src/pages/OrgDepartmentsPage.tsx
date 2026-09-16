import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Info,
  Network,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { shortDisplayName } from "../lib/display-name";
import type { Department, DepartmentHead } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import Select from "../ui/Select";

type DepartmentOptions = {
  heads: DepartmentHead[];
};

type DepartmentForm = {
  name: string;
  headEmployeeId: string;
  status: "active" | "inactive";
};

type StatusFilter = "all" | "active" | "inactive";

type DepartmentDependencies = {
  employees: number;
  jobRoles: number;
  total: number;
};

const emptyForm = (): DepartmentForm => ({
  name: "",
  headEmployeeId: "",
  status: "active",
});

const formFromDepartment = (department: Department): DepartmentForm => ({
  name: department.name,
  headEmployeeId: department.headEmployeeId || department.head?.id || "",
  status: department.status === "inactive" ? "inactive" : "active",
});

const snapshot = (form: DepartmentForm) =>
  JSON.stringify({
    name: form.name.trim(),
    headEmployeeId: form.headEmployeeId,
    status: form.status,
  });

const PAGE_SIZE = 10;

const formatStamp = (value?: string | null) => {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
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
  return formatStamp(new Date(value).toISOString());
};

const headLabel = (head: DepartmentHead) => {
  const name = shortDisplayName(
    head.name,
    readUser()?.memberships?.[0]?.organization.name,
    head.name,
  );
  return head.title ? `${name} — ${head.title}` : name;
};

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You do not have permission to manage departments.";
    }
    if (err.status >= 500 || err.code === "network_error") {
      return "Something went wrong. Please try again.";
    }
    return err.message || fallback;
  }
  return fallback;
};

const dependencySummary = (dependencies?: DepartmentDependencies | null) => {
  if (!dependencies || dependencies.total <= 0) {
    return null;
  }
  const parts: string[] = [];
  if (dependencies.employees > 0) {
    parts.push(`${dependencies.employees} employee${dependencies.employees === 1 ? "" : "s"}`);
  }
  if (dependencies.jobRoles > 0) {
    parts.push(`${dependencies.jobRoles} job title${dependencies.jobRoles === 1 ? "" : "s"}`);
  }
  return parts.length ? parts.join(", ") : null;
};

export default function OrgDepartmentsPage({
  permissions,
  onChanged,
}: {
  permissions: string[];
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [options, setOptions] = useState<DepartmentOptions | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searching, setSearching] = useState(false);
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<Department | null>(null);
  const [form, setForm] = useState<DepartmentForm>(emptyForm());
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<Department | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [removeDependencies, setRemoveDependencies] = useState<DepartmentDependencies | null>(null);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const searchRequestId = useRef(0);
  const searchBootstrapped = useRef(false);

  const loadOptions = async () => {
    const optionBody = await api<{ success: true; data: DepartmentOptions }>(
      "/api/org/departments/options",
    );
    setOptions(optionBody.data);
    return optionBody.data;
  };

  const fetchDepartments = async (query = search, status = statusFilter) => {
    const params = new URLSearchParams();
    const needle = query.trim();
    if (needle) {
      params.set("search", needle);
    }
    if (status !== "all") {
      params.set("status", status);
    }
    const qs = params.toString();
    const path = qs ? `/api/org/departments?${qs}` : "/api/org/departments";
    const deptBody = await api<{ success: true; data: Department[] }>(path);
    return deptBody.data;
  };

  const loadDepartments = async (query = search) => {
    const requestId = ++searchRequestId.current;
    const rows = await fetchDepartments(query);
    if (requestId !== searchRequestId.current) {
      return null;
    }
    setDepartments(rows);
    return rows;
  };

  const load = async (query = search) => {
    const [rows] = await Promise.all([loadDepartments(query), loadOptions()]);
    return rows;
  };

  useEffect(() => {
    void loadOptions().catch((err) => showError(mapError(err, "Could not load departments.")));
  }, [showError]);

  useEffect(() => {
    const requestId = ++searchRequestId.current;
    const delay = searchBootstrapped.current ? 250 : 0;
    searchBootstrapped.current = true;
    const handle = window.setTimeout(() => {
      setSearching(true);
      void fetchDepartments(search, statusFilter)
        .then((rows) => {
          if (requestId !== searchRequestId.current) {
            return;
          }
          setDepartments(rows);
        })
        .catch((err) => {
          if (requestId !== searchRequestId.current) {
            return;
          }
          showError(mapError(err, "Could not search departments."));
        })
        .finally(() => {
          if (requestId === searchRequestId.current) {
            setSearching(false);
          }
        });
    }, delay);
    return () => window.clearTimeout(handle);
  }, [search, statusFilter, showError]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const dirty = snapshot(form) !== baseline;
  const rows = departments ?? [];
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const from = total === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(currentPage * PAGE_SIZE, total);
  const lastUpdated = rows.reduce((latest, row) => {
    const stamp = Date.parse(row.updatedAt || row.createdAt || "");
    return Number.isNaN(stamp) ? latest : Math.max(latest, stamp);
  }, 0);
  const emptyUnfiltered =
    Boolean(departments) &&
    !searching &&
    departments!.length === 0 &&
    !search.trim() &&
    statusFilter === "all";
  const emptyFiltered =
    Boolean(departments) &&
    !searching &&
    departments!.length === 0 &&
    Boolean(search.trim() || statusFilter !== "all");

  const openCreate = () => {
    const next = emptyForm();
    setModal("create");
    setEditing(null);
    setForm(next);
    setBaseline(snapshot(next));
    setFields({});
    setConfirmClose(false);
  };

  const openEdit = async (department: Department) => {
    try {
      const body = await api<{ success: true; data: Department }>(
        `/api/org/departments/${department.id}`,
      );
      const next = formFromDepartment(body.data);
      setModal("edit");
      setEditing(body.data);
      setForm(next);
      setBaseline(snapshot(next));
      setFields({});
      setConfirmClose(false);
    } catch (err) {
      showError(mapError(err, "Department not found."));
    }
  };

  const closeModal = () => {
    if (saving) {
      return;
    }
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    setModal(null);
    setEditing(null);
  };

  const discard = () => {
    setConfirmClose(false);
    setModal(null);
    setEditing(null);
  };

  useEffect(() => {
    if (!modal) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (confirmClose) {
        setConfirmClose(false);
        return;
      }
      closeModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, confirmClose, dirty, saving]);

  const validateClient = (value: DepartmentForm) => {
    const next: Record<string, string> = {};
    if (!value.name.trim()) {
      next.name = "Department name is required.";
    }
    if (value.status !== "active" && value.status !== "inactive") {
      next.status = "Select Active or Inactive.";
    }
    return next;
  };

  const onSave = async () => {
    if (saving) {
      return;
    }
    const nextFields = validateClient(form);
    if (Object.keys(nextFields).length) {
      setFields(nextFields);
      showError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    try {
      const path =
        modal === "edit" && editing ? `/api/org/departments/${editing.id}` : "/api/org/departments";
      const body = await api<{ success: true; message: string }>(path, {
        method: modal === "edit" ? "PUT" : "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          headEmployeeId: form.headEmployeeId.trim() || null,
          status: form.status,
        }),
      });
      showSuccess(body.message);
      setModal(null);
      setEditing(null);
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFields(err.fields);
      }
      showError(mapError(err, "Please correct the highlighted fields."));
    } finally {
      setSaving(false);
    }
  };

  const openRemove = (department: Department) => {
    setRemoving(department);
    setRemoveError("");
    setRemoveDependencies(null);
  };

  const onRemove = async () => {
    if (!removing || removeBusy) {
      return;
    }
    setRemoveBusy(true);
    setRemoveError("");
    setRemoveDependencies(null);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/departments/${removing.id}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      const message = mapError(err, "Could not remove department.");
      setRemoveError(message);
      if (err instanceof ApiError && err.dependencies) {
        setRemoveDependencies({
          employees: Number(err.dependencies.employees ?? 0),
          jobRoles: Number(err.dependencies.jobRoles ?? 0),
          total: Number(err.dependencies.total ?? 0),
        });
      }
    } finally {
      setRemoveBusy(false);
    }
  };

  const toggleStatus = async (department: Department) => {
    if (statusBusy) {
      return;
    }
    const next = department.status === "inactive" ? "active" : "inactive";
    const label = next === "inactive" ? "deactivate" : "reactivate";
    if (
      next === "inactive" &&
      !window.confirm(`Deactivate ${department.name}? It will be hidden from invite pickers.`)
    ) {
      return;
    }
    setStatusBusy(department.id);
    try {
      const body = await api<{ success: true; message: string; data: Department }>(
        `/api/org/departments/${department.id}/status`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      setDepartments((current) =>
        current ? current.map((row) => (row.id === department.id ? body.data : row)) : current,
      );
      showSuccess(body.message);
      onChanged?.();
    } catch (err) {
      showError(mapError(err, `Could not ${label} department.`));
    } finally {
      setStatusBusy(null);
    }
  };

  return (
    <>
      <div className="structure-callout">
        <Info size={16} strokeWidth={2.2} aria-hidden />
        <p>
          <strong>Departments</strong> are organization-wide master data, independent of Company /
          Entity. They are required before anyone can be invited. Leave{" "}
          <strong>Department head</strong> empty until people exist — assign heads later.
        </p>
      </div>
      <div className="structure-toolbar">
        <label className="structure-search">
          <Search size={16} strokeWidth={2} aria-hidden />
          <span className="sr-only">Search departments</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by department or head…"
          />
        </label>
        <Select
          className="structure-status-filter"
          value={statusFilter}
          onChange={(next) => setStatusFilter((next as StatusFilter) || "all")}
          options={[
            { value: "all", label: "All statuses" },
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
        />
        {canManage ? (
          <Button onClick={openCreate}>
            <Plus size={16} strokeWidth={2.2} aria-hidden />
            Create department
          </Button>
        ) : null}
      </div>
      {departments ? (
        <p className="structure-meta">
          {total} department{total === 1 ? "" : "s"} · Last updated {relativeUpdated(lastUpdated)}
        </p>
      ) : null}
      {departments === null ? (
        <div className="structure-skeleton" aria-hidden>
          <p className="structure-skeleton-caption">Loading state</p>
          {[0, 1, 2].map((row) => (
            <div key={row} className="structure-skeleton-row">
              <span className="structure-skeleton-bar" style={{ width: "6rem" }} />
              <span className="structure-skeleton-bar" style={{ width: "8rem" }} />
              <span className="structure-skeleton-bar" style={{ width: "4rem" }} />
            </div>
          ))}
        </div>
      ) : null}
      {departments && searching ? <p className="hint">Searching…</p> : null}
      {emptyUnfiltered ? (
        <div className="structure-empty">
          <Network size={24} strokeWidth={1.6} aria-hidden />
          <div>
            <h3>No departments yet</h3>
            <p>Create your first department to organize people and permissions.</p>
          </div>
          {canManage ? (
            <Button onClick={openCreate}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Create department
            </Button>
          ) : null}
        </div>
      ) : null}
      {emptyFiltered ? <p className="empty-state">No departments found.</p> : null}
      {pageRows.length ? (
        <>
          <div className="structure-table-wrap">
            <table className="structure-table">
              <thead>
                <tr>
                  <th>Department name</th>
                  <th>Department head</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Last updated</th>
                  {canManage ? <th className="is-actions">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr
                    key={row.id}
                    className={row.status === "inactive" ? "is-muted-row" : undefined}
                  >
                    <td className="is-strong">{row.name}</td>
                    <td>{row.head ? headLabel(row.head) : "Not assigned"}</td>
                    <td>
                      <span
                        className={`structure-status${row.status === "inactive" ? " is-inactive" : ""}`}
                      >
                        {row.status === "inactive" ? "INACTIVE" : "ACTIVE"}
                      </span>
                    </td>
                    <td className="is-muted-cell">{formatStamp(row.createdAt)}</td>
                    <td className="is-muted-cell">{formatStamp(row.updatedAt)}</td>
                    {canManage ? (
                      <td className="is-actions">
                        <div className="structure-row-actions">
                          <button
                            type="button"
                            className="structure-icon-btn"
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                            onClick={() => void openEdit(row)}
                          >
                            <Pencil size={16} strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            className="structure-icon-btn"
                            aria-label={
                              row.status === "inactive"
                                ? `Reactivate ${row.name}`
                                : `Deactivate ${row.name}`
                            }
                            title={
                              row.status === "inactive"
                                ? `Reactivate ${row.name}`
                                : `Deactivate ${row.name}`
                            }
                            disabled={statusBusy === row.id}
                            onClick={() => void toggleStatus(row)}
                          >
                            {row.status === "inactive" ? (
                              <PlayCircle size={16} strokeWidth={2} />
                            ) : (
                              <PauseCircle size={16} strokeWidth={2} />
                            )}
                          </button>
                          <button
                            type="button"
                            className="structure-icon-btn is-danger"
                            aria-label={`Delete ${row.name}`}
                            title={`Delete ${row.name}`}
                            onClick={() => openRemove(row)}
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
              Showing {from}–{to} of {total} department{total === 1 ? "" : "s"}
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
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="department-modal-title"
          >
            <div className="guide-modal-head">
              <h2 id="department-modal-title">
                {modal === "edit" ? "Edit department" : "Create department"}
              </h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={closeModal}
              >
                <X size={16} />
              </button>
            </div>
            <form
              className="department-form"
              onSubmit={(event) => {
                event.preventDefault();
                void onSave();
              }}
            >
              <label>
                <FieldLabel required>Department name</FieldLabel>
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  required
                  aria-invalid={Boolean(fields.name)}
                />
                {fields.name ? <span className="field-error">{fields.name}</span> : null}
              </label>
              <HeadPicker
                heads={options?.heads || []}
                currentHead={editing?.head ?? null}
                value={form.headEmployeeId}
                error={fields.headEmployeeId}
                onChange={(headEmployeeId) => setForm({ ...form, headEmployeeId })}
              />
              <label>
                <FieldLabel required>Status</FieldLabel>
                <Select
                  value={form.status}
                  onChange={(next) =>
                    setForm({ ...form, status: next === "inactive" ? "inactive" : "active" })
                  }
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
                {fields.status ? <span className="field-error">{fields.status}</span> : null}
              </label>
              <div className="form-save-actions">
                <Button variant="ghost" type="button" onClick={closeModal} disabled={saving}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="discard-dept"
          >
            <h2 id="discard-dept">
              You have unsaved changes. Are you sure you want to discard them?
            </h2>
            <div className="form-save-actions">
              <Button variant="ghost" onClick={() => setConfirmClose(false)}>
                Continue editing
              </Button>
              <Button onClick={discard}>Discard changes</Button>
            </div>
          </div>
        </div>
      ) : null}

      {removing ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-dept"
          >
            <h2 id="remove-dept">Are you sure you want to remove this department?</h2>
            <p className="hint">
              {removing.name} will be removed if it has no employees or other records attached.
            </p>
            {removeError ? (
              <p className="error" role="alert">
                {removeError}
                {dependencySummary(removeDependencies)
                  ? ` Linked: ${dependencySummary(removeDependencies)}.`
                  : ""}
              </p>
            ) : null}
            <div className="form-save-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setRemoving(null);
                  setRemoveError("");
                  setRemoveDependencies(null);
                }}
                disabled={removeBusy}
              >
                Cancel
              </Button>
              <Button onClick={() => void onRemove()} disabled={removeBusy}>
                {removeBusy ? "Removing…" : "Remove"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function HeadPicker({
  heads,
  currentHead,
  value,
  error,
  onChange,
}: {
  heads: DepartmentHead[];
  currentHead: DepartmentHead | null;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const roster = useMemo(() => {
    if (!currentHead || heads.some((row) => row.id === currentHead.id)) {
      return heads;
    }
    return [currentHead, ...heads];
  }, [heads, currentHead]);
  const selected = roster.find((row) => row.id === value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!value) {
      setQuery("");
      return;
    }
    const current = roster.find((row) => row.id === value);
    setQuery(current ? headLabel(current) : "");
  }, [roster, value]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || (selected && query === headLabel(selected))) {
      return roster;
    }
    return roster.filter((row) => headLabel(row).toLowerCase().includes(needle));
  }, [roster, query, selected]);

  return (
    <label className="head-picker">
      Head / Manager
      <input
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          if (selected && event.target.value !== headLabel(selected)) {
            onChange("");
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 120);
        }}
        placeholder="Search employee…"
        aria-invalid={Boolean(error)}
        autoComplete="off"
      />
      {open ? (
        <ul className="head-picker-list" role="listbox">
          <li>
            <button
              type="button"
              className={!value ? "is-on" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange("");
                setQuery("");
                setOpen(false);
              }}
            >
              Not assigned
            </button>
          </li>
          {matches.length === 0 ? <li className="is-empty">No employees found.</li> : null}
          {matches.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={row.id === value ? "is-on" : ""}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(row.id);
                  setQuery(headLabel(row));
                  setOpen(false);
                }}
              >
                {headLabel(row)}
                {row.employmentStatus === "exited" ? " (exited)" : ""}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  );
}
