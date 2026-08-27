import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import type { Department, DepartmentHead } from "../lib/types";
import Button from "../ui/Button";

type DepartmentOptions = {
  companies: Array<{ id: string; name: string }>;
  heads: DepartmentHead[];
  tools?: Array<{ id: string; name: string; description: string }>;
};

type DepartmentForm = {
  name: string;
  companyId: string;
  headEmployeeId: string;
  tools: string[];
};

const emptyForm = (companyId = ""): DepartmentForm => ({
  name: "",
  companyId,
  headEmployeeId: "",
  tools: [],
});

const formFromDepartment = (department: Department): DepartmentForm => ({
  name: department.name,
  companyId: department.companyId || department.company?.id || "",
  headEmployeeId: department.headEmployeeId || department.head?.id || "",
  tools: department.tools || [],
});

const snapshot = (form: DepartmentForm) =>
  JSON.stringify({
    name: form.name.trim(),
    companyId: form.companyId,
    headEmployeeId: form.headEmployeeId,
    tools: [...form.tools].sort(),
  });

const headLabel = (head: DepartmentHead) =>
  head.title ? `${head.name} — ${head.title}` : head.name;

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

export default function OrgDepartmentsPage({
  permissions,
  onError,
  onChanged,
}: {
  permissions: string[];
  onError: (value: string) => void;
  onChanged?: () => void;
}) {
  const canManage = permissions.includes("structure.manage");
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [options, setOptions] = useState<DepartmentOptions | null>(null);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<Department | null>(null);
  const [form, setForm] = useState<DepartmentForm>(emptyForm());
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<Department | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = async () => {
    const [deptBody, optionBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: DepartmentOptions }>("/api/org/departments/options"),
    ]);
    setDepartments(deptBody.data);
    setOptions(optionBody.data);
    return deptBody.data;
  };

  useEffect(() => {
    void load().catch((err) => onError(mapError(err, "Could not load departments.")));
  }, [onError]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!departments) {
      return [];
    }
    if (!needle) {
      return departments;
    }
    return departments.filter((row) => row.name.toLowerCase().includes(needle));
  }, [departments, search]);

  const defaultCompanyId = options?.companies[0]?.id || "";
  const showCompany = (options?.companies.length || 0) > 1;
  const dirty = snapshot(form) !== baseline;

  const openCreate = () => {
    const next = emptyForm(defaultCompanyId);
    setModal("create");
    setEditing(null);
    setForm(next);
    setBaseline(snapshot(next));
    setFields({});
    setConfirmClose(false);
    onError("");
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
      onError("");
    } catch (err) {
      onError(mapError(err, "Department not found."));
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
    if (showCompany && !value.companyId) {
      next.companyId = "Company/entity was not found in this organization.";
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
      onError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    onError("");
    try {
      const path =
        modal === "edit" && editing ? `/api/org/departments/${editing.id}` : "/api/org/departments";
      const body = await api<{ success: true; message: string }>(path, {
        method: modal === "edit" ? "PUT" : "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          companyId: form.companyId || defaultCompanyId || null,
          headEmployeeId: form.headEmployeeId || null,
          tools: form.tools,
        }),
      });
      setNotice(body.message);
      setModal(null);
      setEditing(null);
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFields(err.fields);
      }
      onError(mapError(err, "Please correct the highlighted fields."));
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async () => {
    if (!removing || removeBusy) {
      return;
    }
    setRemoveBusy(true);
    onError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/departments/${removing.id}`,
        { method: "DELETE" },
      );
      setNotice(body.message);
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      onError(mapError(err, "Could not remove department."));
      setRemoving(null);
    } finally {
      setRemoveBusy(false);
    }
  };

  return (
    <>
      <div className="struct-toolbar">
        <label className="struct-search">
          <span className="sr-only">Search departments</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search departments…"
          />
        </label>
        {canManage ? <Button onClick={openCreate}>Create department</Button> : null}
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      {departments === null ? <p className="hint">Loading departments…</p> : null}
      {departments && departments.length === 0 ? (
        <p className="empty-state">No departments have been configured yet.</p>
      ) : null}
      {departments && departments.length > 0 && filtered.length === 0 ? (
        <p className="empty-state">No departments found.</p>
      ) : null}
      {filtered.length ? (
        <div className="struct-table-wrap">
          <table className="struct-table">
            <thead>
              <tr>
                <th>Department name</th>
                <th>Head / Manager</th>
                {showCompany ? <th>Company / entity</th> : null}
                {canManage ? <th>Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.name}</strong>
                  </td>
                  <td>{row.head ? headLabel(row.head) : "Not assigned"}</td>
                  {showCompany ? <td>{row.company?.name || "—"}</td> : null}
                  {canManage ? (
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void openEdit(row)}
                        >
                          Edit
                        </button>
                        <button type="button" className="text-btn" onClick={() => setRemoving(row)}>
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
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="department-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="department-modal-title">
                {modal === "edit" ? "Edit department" : "Create department"}
              </h2>
              <button type="button" className="text-btn" onClick={closeModal}>
                Close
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
                Department name
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  required
                  aria-invalid={Boolean(fields.name)}
                />
                {fields.name ? <span className="field-error">{fields.name}</span> : null}
              </label>
              {showCompany ? (
                <label>
                  Company / entity
                  <select
                    value={form.companyId}
                    onChange={(event) => setForm({ ...form, companyId: event.target.value })}
                    aria-invalid={Boolean(fields.companyId)}
                  >
                    <option value="">Select company</option>
                    {(options?.companies || []).map((company) => (
                      <option key={company.id} value={company.id}>
                        {company.name}
                      </option>
                    ))}
                  </select>
                  {fields.companyId ? (
                    <span className="field-error">{fields.companyId}</span>
                  ) : null}
                </label>
              ) : null}
              <HeadPicker
                heads={options?.heads || []}
                currentHead={editing?.head ?? null}
                value={form.headEmployeeId}
                error={fields.headEmployeeId}
                onChange={(headEmployeeId) => setForm({ ...form, headEmployeeId })}
              />
              <fieldset className="tool-list">
                <legend>Department tools</legend>
                <p className="hint">
                  People in this department automatically get these tools. System access roles are
                  still managed under Access.
                </p>
                {(options?.tools || []).map((tool) => {
                  const checked = form.tools.includes(tool.id);
                  return (
                    <label key={tool.id} className="tool-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...form.tools, tool.id]
                            : form.tools.filter((id) => id !== tool.id);
                          setForm({ ...form, tools: next });
                        }}
                      />
                      <span>
                        <strong>{tool.name}</strong>
                        <span className="hint">{tool.description}</span>
                      </span>
                    </label>
                  );
                })}
                {!options?.tools?.length ? (
                  <p className="hint">Enable employee tools under Tools first.</p>
                ) : null}
              </fieldset>
              <div className="hero-actions">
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
            <div className="hero-actions">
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
            <div className="hero-actions">
              <Button variant="ghost" onClick={() => setRemoving(null)} disabled={removeBusy}>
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
        placeholder="Not assigned"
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
