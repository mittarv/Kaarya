import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import type { Designation } from "../lib/types";
import Button from "../ui/Button";

type RoleOptions = {
  usesJobPositions: boolean;
  departments: Array<{ id: string; name: string }>;
  positions: Array<{ id: string; name: string; departmentId: string }>;
};

type Parent = {
  department: { id: string; name: string };
  position?: { id: string; name: string } | null;
};

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You do not have permission to manage job roles.";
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
    const employees = err.dependencies?.employees;
    if (err.code === "job_role_in_use" && typeof employees === "number" && employees > 0) {
      return `${err.message} (${employees} employee${employees === 1 ? "" : "s"}).`;
    }
    return mapError(err, "Could not remove job role.");
  }
  return "Could not remove job role.";
};

export default function OrgJobRolesPage({
  permissions,
  onError,
  onConfigureDepartments,
  onConfigurePositions,
}: {
  permissions: string[];
  onError: (value: string) => void;
  onConfigureDepartments: () => void;
  onConfigurePositions: () => void;
}) {
  const canManage = permissions.includes("structure.manage");
  const [options, setOptions] = useState<RoleOptions | null>(null);
  const [roles, setRoles] = useState<Designation[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [expandedDepartments, setExpandedDepartments] = useState<Record<string, boolean>>({});
  const [expandedPositions, setExpandedPositions] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<{ mode: "create" | "edit"; parent: Parent } | null>(null);
  const [editing, setEditing] = useState<Designation | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<Designation | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");

  const load = async () => {
    const [optionBody, roleBody] = await Promise.all([
      api<{ success: true; data: RoleOptions }>("/api/org/job-roles/options"),
      api<{ success: true; data: Designation[] }>("/api/org/job-roles"),
    ]);
    setLoadFailed(false);
    setOptions(optionBody.data);
    setRoles(roleBody.data);

    const roleCountsByDept = new Map<string, number>();
    const roleCountsByPos = new Map<string, number>();
    for (const role of roleBody.data) {
      if (role.departmentId) {
        roleCountsByDept.set(role.departmentId, (roleCountsByDept.get(role.departmentId) || 0) + 1);
      }
      if (role.jobPositionId) {
        roleCountsByPos.set(role.jobPositionId, (roleCountsByPos.get(role.jobPositionId) || 0) + 1);
      }
    }

    setExpandedDepartments((current) => {
      const many = optionBody.data.departments.length > 5;
      const next = { ...current };
      for (const department of optionBody.data.departments) {
        if (next[department.id] === undefined) {
          const empty = (roleCountsByDept.get(department.id) || 0) === 0;
          const noPositions =
            optionBody.data.usesJobPositions &&
            !optionBody.data.positions.some((row) => row.departmentId === department.id);
          next[department.id] = empty || noPositions || !many;
        }
      }
      return next;
    });

    setExpandedPositions((current) => {
      const next = { ...current };
      for (const position of optionBody.data.positions) {
        if (next[position.id] === undefined) {
          next[position.id] = (roleCountsByPos.get(position.id) || 0) === 0;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    void load().catch((err) => {
      setLoadFailed(true);
      onError(mapError(err, "Could not load job roles."));
    });
  }, [onError]);

  const needle = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    const list = roles || [];
    if (!needle) {
      return list;
    }
    return list.filter((row) => row.name.toLowerCase().includes(needle));
  }, [roles, needle]);

  const dirty = name.trim() !== baseline;
  const searching = Boolean(needle);
  const usesPositions = Boolean(options?.usesJobPositions);
  const orphanRoles = filtered.filter((role) => !role.departmentId);
  const misplacedRoles = usesPositions
    ? filtered.filter((role) => role.departmentId && !role.jobPositionId)
    : [];

  const openCreate = (parent: Parent) => {
    setModal({ mode: "create", parent });
    setEditing(null);
    setName("");
    setBaseline("");
    setFields({});
    setConfirmClose(false);
    onError("");
  };

  const openEdit = async (role: Designation, parent: Parent) => {
    try {
      const body = await api<{ success: true; data: Designation }>(`/api/org/job-roles/${role.id}`);
      setModal({ mode: "edit", parent });
      setEditing(body.data);
      setName(body.data.name);
      setBaseline(body.data.name.trim());
      setFields({});
      setConfirmClose(false);
      onError("");
    } catch (err) {
      onError(mapError(err, "Job role not found."));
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
      setFields({ name: "Job role name is required." });
      onError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    onError("");
    try {
      const path =
        modal.mode === "edit" && editing
          ? `/api/org/job-roles/${editing.id}`
          : "/api/org/job-roles";
      const body = await api<{ success: true; message: string }>(path, {
        method: modal.mode === "edit" ? "PUT" : "POST",
        body: JSON.stringify({
          name: name.trim(),
          ...(modal.mode === "create"
            ? {
                departmentId: modal.parent.department.id,
                jobPositionId: modal.parent.position?.id || null,
              }
            : {}),
        }),
      });
      setNotice(body.message);
      setExpandedDepartments((current) => ({ ...current, [modal.parent.department.id]: true }));
      if (modal.parent.position) {
        setExpandedPositions((current) => ({ ...current, [modal.parent.position!.id]: true }));
      }
      setModal(null);
      setEditing(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFields(err.fields);
      }
      onError(mapError(err, "Please correct the highlighted fields."));
    } finally {
      setSaving(false);
    }
  };

  const openRemove = (role: Designation) => {
    setRemoving(role);
    setRemoveError("");
  };

  const onRemove = async () => {
    if (!removing || removeBusy) {
      return;
    }
    setRemoveBusy(true);
    setRemoveError("");
    onError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/job-roles/${removing.id}`,
        { method: "DELETE" },
      );
      setNotice(body.message);
      setRemoving(null);
      await load();
    } catch (err) {
      setRemoveError(mapRemoveError(err));
    } finally {
      setRemoveBusy(false);
    }
  };

  const roleRow = (role: Designation, parent: Parent, showDepartment = false) => (
    <li key={role.id}>
      <div>
        <strong>{role.name}</strong>
        {showDepartment && parent.department.name ? (
          <span className="hint"> · {parent.department.name}</span>
        ) : null}
      </div>
      {canManage ? (
        <div className="row-actions">
          <button type="button" className="text-btn" onClick={() => void openEdit(role, parent)}>
            Edit
          </button>
          <button type="button" className="text-btn" onClick={() => openRemove(role)}>
            Remove
          </button>
        </div>
      ) : null}
    </li>
  );

  return (
    <>
      <div className="struct-toolbar">
        <label className="struct-search">
          <span className="sr-only">Search job roles</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search job roles…"
          />
        </label>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      {!loadFailed && (!options || !roles) ? <p className="hint">Loading job roles…</p> : null}
      {loadFailed ? (
        <div className="empty-state">
          <p>Could not load job roles.</p>
          <Button
            variant="ghost"
            onClick={() => {
              setLoadFailed(false);
              onError("");
              void load().catch((err) => {
                setLoadFailed(true);
                onError(mapError(err, "Could not load job roles."));
              });
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {options && options.departments.length === 0 ? (
        <div className="empty-state">
          <p>Please configure departments before creating job roles.</p>
          <Button onClick={onConfigureDepartments}>Configure departments</Button>
        </div>
      ) : null}
      {options && options.departments.length > 0 && searching && filtered.length === 0 ? (
        <p className="empty-state">No job roles found.</p>
      ) : null}
      {options && options.departments.length > 0 && (!searching || filtered.length > 0)
        ? options.departments
            .filter((department) => {
              if (!searching) {
                return true;
              }
              return filtered.some((role) => role.departmentId === department.id);
            })
            .map((department) => {
              const departmentOpen = searching || Boolean(expandedDepartments[department.id]);
              const departmentRoles = filtered.filter(
                (role) => role.departmentId === department.id && !role.jobPositionId,
              );
              const departmentMisplaced = usesPositions
                ? filtered.filter(
                    (role) => role.departmentId === department.id && !role.jobPositionId,
                  )
                : [];
              const departmentPositions = options.positions.filter(
                (position) => position.departmentId === department.id,
              );
              const visiblePositions = searching
                ? departmentPositions.filter((position) =>
                    filtered.some((role) => role.jobPositionId === position.id),
                  )
                : departmentPositions;
              const departmentRoleCount = usesPositions
                ? filtered.filter(
                    (role) => role.departmentId === department.id && role.jobPositionId,
                  ).length
                : filtered.filter((role) => role.departmentId === department.id).length;
              const parentForDepartment: Parent = { department };
              return (
                <section key={department.id} className="struct-accordion">
                  <button
                    type="button"
                    className="struct-accordion-head"
                    disabled={searching}
                    onClick={() => {
                      setExpandedDepartments((current) => ({
                        ...current,
                        [department.id]: !current[department.id],
                      }));
                    }}
                    aria-expanded={departmentOpen}
                  >
                    <strong>
                      {department.name} ({departmentRoleCount})
                    </strong>
                    <span>{searching ? "Match" : departmentOpen ? "Hide" : "Show"}</span>
                  </button>
                  {departmentOpen ? (
                    <div className="struct-accordion-body">
                      {usesPositions ? (
                        <>
                          {searching && departmentMisplaced.length > 0 ? (
                            <p className="hint">
                              {departmentMisplaced.length} matching role
                              {departmentMisplaced.length === 1 ? "" : "s"} without a job position
                              {visiblePositions.length === 0
                                ? " — see the list below."
                                : " are listed below."}
                            </p>
                          ) : null}
                          {departmentPositions.length === 0 ? (
                            <div className="empty-state">
                              <p>No job positions configured for this department.</p>
                              {canManage ? (
                                <Button variant="ghost" onClick={onConfigurePositions}>
                                  Configure job positions
                                </Button>
                              ) : null}
                            </div>
                          ) : (
                            visiblePositions.map((position) => {
                              const positionOpen =
                                searching || Boolean(expandedPositions[position.id]);
                              const positionRoles = filtered.filter(
                                (role) => role.jobPositionId === position.id,
                              );
                              const parent: Parent = { department, position };
                              return (
                                <section key={position.id} className="struct-accordion">
                                  <button
                                    type="button"
                                    className="struct-accordion-head"
                                    disabled={searching}
                                    onClick={() => {
                                      setExpandedPositions((current) => ({
                                        ...current,
                                        [position.id]: !current[position.id],
                                      }));
                                    }}
                                    aria-expanded={positionOpen}
                                  >
                                    <strong>
                                      {position.name} ({positionRoles.length})
                                    </strong>
                                    <span>
                                      {searching ? "Match" : positionOpen ? "Hide" : "Show"}
                                    </span>
                                  </button>
                                  {positionOpen ? (
                                    <div className="struct-accordion-body">
                                      {positionRoles.length === 0 ? (
                                        <p className="empty-state">No job roles configured.</p>
                                      ) : (
                                        <ul className="struct-child-list">
                                          {positionRoles.map((role) => roleRow(role, parent))}
                                        </ul>
                                      )}
                                      {canManage ? (
                                        <Button variant="ghost" onClick={() => openCreate(parent)}>
                                          Create job role
                                        </Button>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </section>
                              );
                            })
                          )}
                        </>
                      ) : (
                        <>
                          {departmentRoles.length === 0 ? (
                            <p className="empty-state">No job roles configured.</p>
                          ) : (
                            <ul className="struct-child-list">
                              {departmentRoles.map((role) => roleRow(role, parentForDepartment))}
                            </ul>
                          )}
                          {canManage ? (
                            <Button variant="ghost" onClick={() => openCreate(parentForDepartment)}>
                              Create job role
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })
        : null}

      {misplacedRoles.length ? (
        <section className="struct-accordion">
          <div className="struct-accordion-head">
            <strong>Roles without a job position</strong>
          </div>
          <div className="struct-accordion-body">
            <p className="hint">
              This organization uses job positions. Re-create these roles under a position, then
              remove the old entries.
            </p>
            <ul className="struct-child-list">
              {misplacedRoles.map((role) =>
                roleRow(
                  role,
                  {
                    department: role.department || {
                      id: role.departmentId || "",
                      name: "Department",
                    },
                  },
                  true,
                ),
              )}
            </ul>
          </div>
        </section>
      ) : null}

      {orphanRoles.length ? (
        <section className="struct-accordion">
          <div className="struct-accordion-head">
            <strong>Unassigned job roles</strong>
          </div>
          <div className="struct-accordion-body">
            <ul className="struct-child-list">
              {orphanRoles.map((role) =>
                roleRow(role, { department: { id: "", name: "Unassigned" } }),
              )}
            </ul>
          </div>
        </section>
      ) : null}

      {modal ? (
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="role-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="role-modal-title">
                {modal.mode === "edit" ? "Edit job role" : "Create job role"}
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
              <p className="hint">Department · {modal.parent.department.name}</p>
              {modal.parent.position ? (
                <p className="hint">Job position · {modal.parent.position.name}</p>
              ) : null}
              <label>
                Job role name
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
            aria-labelledby="discard-role"
          >
            <h2 id="discard-role">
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
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-role"
          >
            <h2 id="remove-role">Are you sure you want to remove this job role?</h2>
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
