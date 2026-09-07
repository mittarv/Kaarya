import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Department, JobPosition } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You do not have permission to manage job positions.";
    }
    if (err.status >= 500 || err.code === "network_error") {
      return "Something went wrong. Please try again.";
    }
    return err.message || fallback;
  }
  return fallback;
};

const mapRemoveError = (err: unknown) => {
  if (err instanceof ApiError) {
    const deps = err.dependencies;
    if (err.code === "job_position_in_use" && deps) {
      const parts: string[] = [];
      if (deps.jobRoles) {
        parts.push(`${deps.jobRoles} job title${deps.jobRoles === 1 ? "" : "s"}`);
      }
      if (deps.employees) {
        parts.push(`${deps.employees} employee${deps.employees === 1 ? "" : "s"}`);
      }
      if (parts.length) {
        return `${err.message} (${parts.join(", ")}).`;
      }
    }
    return mapError(err, "Could not remove job position.");
  }
  return "Could not remove job position.";
};

export default function OrgJobPositionsPage({
  permissions,
  onConfigureDepartments,
  onChanged,
}: {
  permissions: string[];
  onConfigureDepartments: () => void;
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [positions, setPositions] = useState<JobPosition[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<{ mode: "create" | "edit"; department: Department } | null>(
    null,
  );
  const [editing, setEditing] = useState<JobPosition | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<JobPosition | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");

  const load = async () => {
    const [deptBody, positionBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: JobPosition[] }>("/api/org/job-positions"),
    ]);
    setLoadFailed(false);
    setDepartments(deptBody.data);
    setPositions(positionBody.data);
    setExpanded((current) => {
      const many = deptBody.data.length > 5;
      const next = { ...current };
      for (const department of deptBody.data) {
        if (next[department.id] === undefined) {
          // Expand by default only when the list is short; avoid opening every empty
          // department when there are many.
          next[department.id] = !many;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    void load().catch((err) => {
      setLoadFailed(true);
      showError(mapError(err, "Could not load job positions."));
    });
  }, [showError]);

  const needle = search.trim().toLowerCase();
  const grouped = useMemo(() => {
    const list = positions || [];
    const matched = needle ? list.filter((row) => row.name.toLowerCase().includes(needle)) : list;
    return matched;
  }, [positions, needle]);

  const dirty = name.trim() !== baseline;

  const openCreate = (department: Department) => {
    setModal({ mode: "create", department });
    setEditing(null);
    setName("");
    setBaseline("");
    setFields({});
    setConfirmClose(false);
  };

  const openEdit = async (position: JobPosition, department: Department) => {
    try {
      const body = await api<{ success: true; data: JobPosition }>(
        `/api/org/job-positions/${position.id}`,
      );
      setModal({ mode: "edit", department });
      setEditing(body.data);
      setName(body.data.name);
      setBaseline(body.data.name.trim());
      setFields({});
      setConfirmClose(false);
    } catch (err) {
      showError(mapError(err, "Job position not found."));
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

  const onSave = async () => {
    if (saving || !modal) {
      return;
    }
    if (!name.trim()) {
      setFields({ name: "Job position name is required." });
      showError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    try {
      const path =
        modal.mode === "edit" && editing
          ? `/api/org/job-positions/${editing.id}`
          : "/api/org/job-positions";
      const body = await api<{ success: true; message: string }>(path, {
        method: modal.mode === "edit" ? "PUT" : "POST",
        body: JSON.stringify({
          name: name.trim(),
          ...(modal.mode === "create" ? { departmentId: modal.department.id } : {}),
        }),
      });
      showSuccess(body.message);
      setModal(null);
      setEditing(null);
      setExpanded((current) => ({ ...current, [modal.department.id]: true }));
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

  const openRemove = (position: JobPosition) => {
    setRemoving(position);
    setRemoveError("");
  };

  const onRemove = async () => {
    if (!removing || removeBusy) {
      return;
    }
    setRemoveBusy(true);
    setRemoveError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/job-positions/${removing.id}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      setRemoveError(mapRemoveError(err));
    } finally {
      setRemoveBusy(false);
    }
  };

  const searching = Boolean(needle);

  return (
    <>
      <div className="struct-pane-intro">
        <p>
          <strong>Job positions</strong> are optional job families inside a department (for example
          &ldquo;Software Engineer&rdquo; as a level). Skip this tab if job roles attach directly to
          departments — common for small teams.
        </p>
      </div>

      <div className="struct-toolbar">
        <label className="struct-search">
          <span className="sr-only">Search job positions</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search job positions…"
          />
        </label>
      </div>
      {!loadFailed && (departments === null || positions === null) ? (
        <LoadingMark label="Loading job positions" />
      ) : null}
      {loadFailed ? (
        <div className="empty-state">
          <p>Could not load job positions.</p>
          <Button
            variant="ghost"
            onClick={() => {
              setLoadFailed(false);
              void load().catch((err) => {
                setLoadFailed(true);
                showError(mapError(err, "Could not load job positions."));
              });
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {departments && departments.length === 0 ? (
        <div className="struct-empty-panel">
          <h3>Add departments first</h3>
          <p className="hint">
            Job positions belong to a department. Create departments before adding positions, or
            skip straight to Job roles if you do not need this layer.
          </p>
          <Button onClick={onConfigureDepartments}>Go to departments</Button>
        </div>
      ) : null}
      {departments && departments.length > 0 && searching && grouped.length === 0 ? (
        <p className="empty-state">No job positions found.</p>
      ) : null}
      {departments && departments.length > 0 && (!searching || grouped.length > 0)
        ? (searching
            ? departments.filter((department) =>
                grouped.some((row) => row.departmentId === department.id),
              )
            : departments
          ).map((department) => {
            const rows = grouped.filter((row) => row.departmentId === department.id);
            const open = searching || Boolean(expanded[department.id]);
            return (
              <section key={department.id} className="struct-accordion">
                <button
                  type="button"
                  className="struct-accordion-head"
                  disabled={searching}
                  onClick={() => {
                    setExpanded((current) => ({
                      ...current,
                      [department.id]: !current[department.id],
                    }));
                  }}
                  aria-expanded={open}
                >
                  <strong>
                    {department.name} ({rows.length})
                  </strong>
                  <span>{searching ? "Match" : open ? "Hide" : "Show"}</span>
                </button>
                {open ? (
                  <div className="struct-accordion-body">
                    {rows.length === 0 ? (
                      <p className="empty-state">No job positions configured.</p>
                    ) : (
                      <ul className="struct-child-list">
                        {rows.map((row) => (
                          <li key={row.id}>
                            <strong>{row.name}</strong>
                            {canManage ? (
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="text-btn is-edit"
                                  onClick={() => void openEdit(row, department)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="text-btn is-danger"
                                  onClick={() => openRemove(row)}
                                >
                                  Remove
                                </button>
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canManage ? (
                      <Button variant="ghost" onClick={() => openCreate(department)}>
                        Create job position
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })
        : null}

      {modal ? (
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="position-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="position-modal-title">
                {modal.mode === "edit" ? "Edit job position" : "Create job position"}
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
              <p className="hint">Department · {modal.department.name}</p>
              <label>
                Job position name
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  aria-invalid={Boolean(fields.name)}
                />
                {fields.name ? <span className="field-error">{fields.name}</span> : null}
              </label>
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
            aria-labelledby="discard-pos"
          >
            <h2 id="discard-pos">
              You have unsaved changes. Are you sure you want to discard them?
            </h2>
            <div className="hero-actions">
              <Button variant="ghost" onClick={() => setConfirmClose(false)}>
                Continue editing
              </Button>
              <Button
                onClick={() => {
                  setConfirmClose(false);
                  setModal(null);
                  setEditing(null);
                }}
              >
                Discard changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {removing ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal" role="dialog" aria-modal="true" aria-labelledby="remove-pos">
            <h2 id="remove-pos">Are you sure you want to remove this job position?</h2>
            <p className="hint">{removing.name}</p>
            {removeError ? (
              <p className="error" role="alert">
                {removeError}
              </p>
            ) : null}
            <div className="hero-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setRemoving(null);
                  setRemoveError("");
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
