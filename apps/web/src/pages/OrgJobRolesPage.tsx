import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Designation } from "../lib/types";
import RoleTypesExplainer from "../ui/RoleTypesExplainer";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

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

export default function OrgJobRolesPage({
  permissions,
  onConfigureDepartments,
  onConfigurePositions,
  onChanged,
}: {
  permissions: string[];
  onConfigureDepartments: () => void;
  onConfigurePositions: () => void;
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const [options, setOptions] = useState<RoleOptions | null>(null);
  const [roles, setRoles] = useState<Designation[] | null>(null);
  const [search, setSearch] = useState("");
  const [expandedDepartments, setExpandedDepartments] = useState<Record<string, boolean>>({});
  const [expandedPositions, setExpandedPositions] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<{ mode: "create" | "edit"; parent: Parent | null } | null>(
    null,
  );
  const [createDepartmentId, setCreateDepartmentId] = useState("");
  const [createPositionId, setCreatePositionId] = useState("");
  const [editing, setEditing] = useState<Designation | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<Designation | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = async () => {
    const [optionBody, roleBody] = await Promise.all([
      api<{ success: true; data: RoleOptions }>("/api/org/job-roles/options"),
      api<{ success: true; data: Designation[] }>("/api/org/job-roles"),
    ]);
    setOptions(optionBody.data);
    setRoles(roleBody.data);
    setExpandedDepartments((current) => {
      const many = optionBody.data.departments.length > 5;
      const hasRoles = roleBody.data.length > 0;
      const next = { ...current };
      for (const department of optionBody.data.departments) {
        if (next[department.id] !== undefined) {
          continue;
        }
        const deptRoleCount = roleBody.data.filter(
          (role) => role.departmentId === department.id,
        ).length;
        if (!hasRoles) {
          next[department.id] = false;
        } else if (many) {
          next[department.id] = deptRoleCount > 0;
        } else {
          next[department.id] = true;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load job roles.")));
  }, [showError]);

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

  const totalRoles = roles?.length ?? 0;
  const showGlobalEmpty = Boolean(
    options && options.departments.length > 0 && totalRoles === 0 && !searching,
  );

  const openCreate = (parent: Parent) => {
    setModal({ mode: "create", parent });
    setCreateDepartmentId(parent.department.id);
    setCreatePositionId(parent.position?.id || "");
    setEditing(null);
    setName("");
    setBaseline("");
    setFields({});
    setConfirmClose(false);
  };

  const openCreateFirst = () => {
    if (!options?.departments.length) {
      return;
    }
    setModal({ mode: "create", parent: null });
    setCreateDepartmentId(options.departments[0]?.id ?? "");
    setCreatePositionId("");
    setEditing(null);
    setName("");
    setBaseline("");
    setFields({});
    setConfirmClose(false);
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
    } catch (err) {
      showError(mapError(err, "Job role not found."));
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
    if (saving || !modal || !options) {
      return;
    }
    if (!name.trim()) {
      setFields({ name: "Job role name is required." });
      showError("Please correct the highlighted fields.");
      return;
    }
    const departmentId =
      modal.mode === "create" ? modal.parent?.department.id || createDepartmentId : null;
    const jobPositionId =
      modal.mode === "create"
        ? modal.parent?.position?.id || (usesPositions ? createPositionId : null)
        : null;
    if (modal.mode === "create" && !departmentId) {
      setFields({ departmentId: "Pick a department for this job role." });
      showError("Please correct the highlighted fields.");
      return;
    }
    if (modal.mode === "create" && usesPositions && !jobPositionId) {
      setFields({ jobPositionId: "Pick a job position for this role." });
      showError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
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
                departmentId,
                jobPositionId,
              }
            : {}),
        }),
      });
      showSuccess(body.message);
      if (departmentId) {
        setExpandedDepartments((current) => ({ ...current, [departmentId]: true }));
      }
      if (modal.parent?.position) {
        setExpandedPositions((current) => ({ ...current, [modal.parent!.position!.id]: true }));
      }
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

  const onRemove = async () => {
    if (!removing || removeBusy) {
      return;
    }
    setRemoveBusy(true);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/job-roles/${removing.id}`,
        {
          method: "DELETE",
        },
      );
      showSuccess(body.message);
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(mapError(err, "Could not remove job role."));
      setRemoving(null);
    } finally {
      setRemoveBusy(false);
    }
  };

  const roleRow = (role: Designation, parent: Parent) => (
    <li key={role.id}>
      <strong>{role.name}</strong>
      {canManage ? (
        <div className="row-actions">
          <button
            type="button"
            className="text-btn is-edit"
            onClick={() => void openEdit(role, parent)}
          >
            Edit
          </button>
          <button type="button" className="text-btn is-danger" onClick={() => setRemoving(role)}>
            Remove
          </button>
        </div>
      ) : null}
    </li>
  );

  return (
    <>
      <RoleTypesExplainer variant="job-roles" />

      {!showGlobalEmpty ? (
        <div className="struct-toolbar">
          <label className="struct-search">
            <span className="sr-only">Search job roles</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search job roles…"
            />
          </label>
          {canManage && options && options.departments.length > 0 ? (
            <Button onClick={openCreateFirst}>Add job role</Button>
          ) : null}
        </div>
      ) : null}

      {!options || !roles ? <LoadingMark label="Loading job roles" /> : null}
      {options && options.departments.length === 0 ? (
        <div className="struct-empty-panel">
          <h3>Add departments first</h3>
          <p className="hint">
            Job roles belong to a department. Create at least one department, then come back here to
            add titles like Engineer or Analyst.
          </p>
          <Button onClick={onConfigureDepartments}>Go to departments</Button>
        </div>
      ) : null}

      {showGlobalEmpty ? (
        <div className="struct-empty-panel">
          <h3>No job roles yet</h3>
          <p>
            You have {options!.departments.length} department
            {options!.departments.length === 1 ? "" : "s"} (
            {options!.departments.map((d) => d.name).join(", ")}) but no job roles yet. Create a
            role under a job position, then configure its access under Administration → Access
            before inviting people.
          </p>
          <p className="hint">
            Job positions are structural slots; job roles under them control what people can open in
            HRMS.
          </p>
          {canManage ? <Button onClick={openCreateFirst}>Add first job role</Button> : null}
        </div>
      ) : null}

      {options && options.departments.length > 0 && searching && filtered.length === 0 ? (
        <p className="empty-state">No job roles match your search.</p>
      ) : null}
      {options &&
      options.departments.length > 0 &&
      totalRoles > 0 &&
      (!searching || filtered.length > 0) ? (
        <div className="struct-card-grid">
          {options.departments
            .filter((department) => {
              if (!searching) {
                return true;
              }
              return filtered.some((role) => role.departmentId === department.id);
            })
            .map((department) => {
              const departmentRoleCount = filtered.filter(
                (role) => role.departmentId === department.id,
              ).length;
              const departmentOpen = searching || expandedDepartments[department.id];
              const departmentRoles = filtered.filter(
                (role) => role.departmentId === department.id && !role.jobPositionId,
              );
              const departmentPositions = options.positions.filter(
                (position) => position.departmentId === department.id,
              );
              const parentForDepartment: Parent = { department };
              return (
                <section key={department.id} className="struct-accordion">
                  <button
                    type="button"
                    className="struct-accordion-head"
                    onClick={() =>
                      setExpandedDepartments((current) => ({
                        ...current,
                        [department.id]: !departmentOpen,
                      }))
                    }
                    aria-expanded={departmentOpen}
                  >
                    <strong>{department.name}</strong>
                    <span>
                      {departmentOpen ? "Hide" : "Show"} ·{" "}
                      {departmentRoleCount === 0
                        ? "No roles"
                        : `${departmentRoleCount} job role${departmentRoleCount === 1 ? "" : "s"}`}
                    </span>
                  </button>
                  {departmentOpen ? (
                    <div className="struct-accordion-body">
                      {usesPositions ? (
                        <>
                          {departmentRoles.length ? (
                            <>
                              <p className="hint">Department-level roles</p>
                              <ul className="struct-child-list">
                                {departmentRoles.map((role) => roleRow(role, parentForDepartment))}
                              </ul>
                            </>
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
                            departmentPositions
                              .filter((position) => {
                                if (!searching) {
                                  return true;
                                }
                                return filtered.some((role) => role.jobPositionId === position.id);
                              })
                              .map((position) => {
                                const positionOpen = searching || expandedPositions[position.id];
                                const positionRoles = filtered.filter(
                                  (role) => role.jobPositionId === position.id,
                                );
                                const parent: Parent = { department, position };
                                return (
                                  <section key={position.id} className="struct-accordion">
                                    <button
                                      type="button"
                                      className="struct-accordion-head"
                                      onClick={() =>
                                        setExpandedPositions((current) => ({
                                          ...current,
                                          [position.id]: !positionOpen,
                                        }))
                                      }
                                      aria-expanded={positionOpen}
                                    >
                                      <strong>
                                        {position.name} ({positionRoles.length})
                                      </strong>
                                      <span>{positionOpen ? "Hide" : "Show"}</span>
                                    </button>
                                    {positionOpen ? (
                                      <div className="struct-accordion-body">
                                        {positionRoles.length === 0 ? (
                                          <p className="hint">
                                            No job roles for this position yet.
                                          </p>
                                        ) : (
                                          <ul className="struct-child-list">
                                            {positionRoles.map((role) => roleRow(role, parent))}
                                          </ul>
                                        )}
                                        {canManage ? (
                                          <Button
                                            variant="ghost"
                                            onClick={() => openCreate(parent)}
                                          >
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
                            <p className="hint">No job roles in this department yet.</p>
                          ) : (
                            <ul className="struct-child-list">
                              {departmentRoles.map((role) => roleRow(role, parentForDepartment))}
                            </ul>
                          )}
                          {canManage ? (
                            <Button variant="ghost" onClick={() => openCreate(parentForDepartment)}>
                              Add job role to {department.name}
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })}
        </div>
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
              {modal.mode === "create" && !modal.parent ? (
                <>
                  <label>
                    <FieldLabel required>Department</FieldLabel>
                    <Select
                      value={createDepartmentId}
                      onChange={(next) => {
                        setCreateDepartmentId(next);
                        setCreatePositionId("");
                      }}
                      required
                      placeholder="Select department"
                      options={[
                        { value: "", label: "Select department" },
                        ...(options?.departments || []).map((department) => ({
                          value: department.id,
                          label: department.name,
                        })),
                      ]}
                    />
                    {fields.departmentId ? (
                      <span className="field-error">{fields.departmentId}</span>
                    ) : null}
                  </label>
                  {usesPositions ? (
                    <label>
                      <FieldLabel required>Job position</FieldLabel>
                      <Select
                        value={createPositionId}
                        onChange={setCreatePositionId}
                        required
                        placeholder="Select job position"
                        options={[
                          { value: "", label: "Select job position" },
                          ...(options?.positions || [])
                            .filter((row) => row.departmentId === createDepartmentId)
                            .map((position) => ({
                              value: position.id,
                              label: position.name,
                            })),
                        ]}
                      />
                      {fields.jobPositionId ? (
                        <span className="field-error">{fields.jobPositionId}</span>
                      ) : null}
                    </label>
                  ) : null}
                </>
              ) : (
                <p className="hint">
                  Department · {modal.parent?.department.name}
                  {modal.parent?.position ? ` · ${modal.parent.position.name}` : ""}
                </p>
              )}
              <label>
                Job title
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Software Engineer"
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
