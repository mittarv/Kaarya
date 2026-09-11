import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { shortDisplayName } from "../lib/display-name";
import type { Department, DepartmentHead } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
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

  const dirty = snapshot(form) !== baseline;
  const rows = departments ?? [];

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
      <div className="struct-pane-intro">
        <p>
          <strong>Departments</strong> are organization-wide master data, independent of Company /
          Entity. They are required before anyone can be invited. Leave{" "}
          <strong>Department head</strong> empty until people exist — assign heads later.
        </p>
      </div>
      <div className="struct-toolbar">
        <label className="struct-search">
          <span className="sr-only">Search departments</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by department or head…"
          />
        </label>
        <Select
          className="people-filter-control"
          value={statusFilter}
          onChange={(next) => setStatusFilter((next as StatusFilter) || "all")}
          options={[
            { value: "all", label: "All statuses" },
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
        />
        {canManage ? <Button onClick={openCreate}>Create department</Button> : null}
      </div>
      {departments === null ? <LoadingMark label="Loading departments" /> : null}
      {departments && searching ? <p className="hint">Searching…</p> : null}
      {departments &&
      !searching &&
      departments.length === 0 &&
      !search.trim() &&
      statusFilter === "all" ? (
        <div className="struct-empty-panel">
          <h3>Create your first department</h3>
          <p>
            Invites cannot start without at least one department. Add HR or the first team you plan
            to hire into.
          </p>
          {canManage ? <Button onClick={openCreate}>Create department</Button> : null}
        </div>
      ) : null}
      {departments &&
      !searching &&
      departments.length === 0 &&
      (search.trim() || statusFilter !== "all") ? (
        <p className="empty-state">No departments found.</p>
      ) : null}
      {rows.length ? (
        <div className="struct-table-wrap">
          <table className="struct-table">
            <thead>
              <tr>
                <th>Department name</th>
                <th>Department Head</th>
                <th>Status</th>
                <th>Created</th>
                <th>Last updated</th>
                {canManage ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={row.status === "inactive" ? "is-muted-row" : undefined}>
                  <td>
                    <strong>{row.name}</strong>
                  </td>
                  <td>{row.head ? headLabel(row.head) : "Not assigned"}</td>
                  <td>
                    <span
                      className={`status-pill${row.status === "inactive" ? " is-attention" : ""}`}
                    >
                      {row.status === "inactive" ? "Inactive" : "Active"}
                    </span>
                  </td>
                  <td>{formatStamp(row.createdAt)}</td>
                  <td>{formatStamp(row.updatedAt)}</td>
                  {canManage ? (
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="text-btn is-edit"
                          onClick={() => void openEdit(row)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-btn"
                          disabled={statusBusy === row.id}
                          onClick={() => void toggleStatus(row)}
                        >
                          {row.status === "inactive" ? "Reactivate" : "Deactivate"}
                        </button>
                        <button
                          type="button"
                          className="text-btn is-danger"
                          onClick={() => openRemove(row)}
                        >
                          Remove
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
