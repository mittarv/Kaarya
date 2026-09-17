import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronDown, Info, Pencil, Plus, Search, Shield, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import type { Designation } from "../lib/types";
import RoleTypesExplainer from "../ui/RoleTypesExplainer";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type RoleOptions = {
  departments: Array<{ id: string; name: string }>;
};

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You do not have permission to manage job titles.";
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
  onChanged,
}: {
  permissions: string[];
  onConfigureDepartments?: () => void;
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("structure.manage");
  const { orgSlug = "" } = useParams<{ orgSlug: string }>();
  const [options, setOptions] = useState<RoleOptions | null>(null);
  const [roles, setRoles] = useState<Designation[] | null>(null);
  const [search, setSearch] = useState("");
  const [expandedDepartments, setExpandedDepartments] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<{ mode: "create" | "edit"; departmentId: string } | null>(
    null,
  );
  const [editing, setEditing] = useState<Designation | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [removing, setRemoving] = useState<Designation | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [introOpen, setIntroOpen] = useState(true);

  const load = async () => {
    const [optionBody, roleBody] = await Promise.all([
      api<{ success: true; data: RoleOptions }>("/api/org/job-roles/options"),
      api<{ success: true; data: Designation[] }>("/api/org/job-roles"),
    ]);
    setOptions(optionBody.data);
    setRoles(roleBody.data);
    setExpandedDepartments((current) => {
      const next = { ...current };
      for (const department of optionBody.data.departments) {
        if (next[department.id] === undefined) {
          next[department.id] = false;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load job titles.")));
  }, [showError]);

  const needle = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    const list = roles || [];
    if (!needle) return list;
    return list.filter((row) => row.name.toLowerCase().includes(needle));
  }, [roles, needle]);

  const dirty = name.trim() !== baseline;
  const searching = Boolean(needle);
  const totalRoles = roles?.length ?? 0;
  const showGlobalEmpty = Boolean(
    options && options.departments.length > 0 && totalRoles === 0 && !searching,
  );

  const openCreate = (departmentId: string) => {
    setModal({ mode: "create", departmentId });
    setEditing(null);
    setName("");
    setBaseline("");
    setFields({});
    setConfirmClose(false);
  };

  const openCreateFirst = () => {
    if (!options?.departments.length) return;
    openCreate(options.departments[0]?.id ?? "");
  };

  const openEdit = async (role: Designation) => {
    try {
      const body = await api<{ success: true; data: Designation }>(`/api/org/job-roles/${role.id}`);
      setModal({ mode: "edit", departmentId: role.departmentId || "" });
      setEditing(body.data);
      setName(body.data.name);
      setBaseline(body.data.name.trim());
      setFields({});
      setConfirmClose(false);
    } catch (err) {
      showError(mapError(err, "Job title not found."));
    }
  };

  const closeModal = () => {
    if (saving) return;
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    setModal(null);
    setEditing(null);
  };

  useEffect(() => {
    if (!modal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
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
    if (saving || !modal || !options) return;
    if (!name.trim()) {
      setFields({ name: "Job title name is required." });
      showError("Please enter a valid job title name.");
      return;
    }
    if (modal.mode === "create" && !modal.departmentId) {
      setFields({ departmentId: "Pick a department for this job title." });
      showError("Please pick a department.");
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
          departmentId: modal.departmentId,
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
      showError(mapError(err, "Could not save job title."));
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/job-roles/${removing.id}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
      setRemoving(null);
      await load();
      onChanged?.();
    } catch (err) {
      showError(mapError(err, "Could not remove job title."));
    } finally {
      setRemoveBusy(false);
    }
  };

  const roleRow = (role: Designation) => {
    const initials = role.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("");

    return (
      <li key={role.id} className="job-title-row">
        <div className="job-title-main">
          <span className="job-title-avatar" aria-hidden>
            {initials || "JT"}
          </span>
          <span>{role.name}</span>
        </div>
        <div className="structure-row-actions">
          <Link
            to={orgPath(orgSlug, `access?jobRole=${role.id}`)}
            className="btn btn-ghost btn-sm"
            title="Configure access permissions for this title"
          >
            <Shield size={14} aria-hidden />
            Access
          </Link>
          {canManage && (
            <>
              <button
                type="button"
                className="structure-icon-btn"
                onClick={() => openEdit(role)}
                aria-label={`Edit ${role.name}`}
                title={`Edit ${role.name}`}
              >
                <Pencil size={16} strokeWidth={2} />
              </button>
              <button
                type="button"
                className="structure-icon-btn is-danger"
                onClick={() => setRemoving(role)}
                aria-label={`Delete ${role.name}`}
                title={`Delete ${role.name}`}
              >
                <Trash2 size={16} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="structure-pane-stack">
      {introOpen ? (
        <div className="structure-callout">
          <Info size={16} strokeWidth={2.2} aria-hidden />
          <p>
            Job Titles define an employee&apos;s role within a department and help manage their
            access across the HRMS.
          </p>
          <button
            type="button"
            className="structure-icon-btn"
            aria-label="Dismiss"
            onClick={() => setIntroOpen(false)}
          >
            <X size={14} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      ) : null}

      {!showGlobalEmpty && (
        <div className="structure-toolbar">
          <label className="structure-search">
            <Search size={16} strokeWidth={2} aria-hidden />
            <span className="sr-only">Search job titles</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search job titles…"
            />
          </label>
          <div className="structure-toolbar-actions">
            <RoleTypesExplainer />
            {canManage && options && options.departments.length > 0 && (
              <Button onClick={openCreateFirst}>
                <Plus size={16} strokeWidth={2.2} aria-hidden />
                Add job title
              </Button>
            )}
          </div>
        </div>
      )}

      {showGlobalEmpty ? (
        <div className="access-help-row">
          <RoleTypesExplainer />
        </div>
      ) : null}

      {!options || !roles ? <LoadingMark label="Loading job titles" /> : null}

      {options && options.departments.length === 0 && (
        <div className="structure-empty">
          <h3>No departments yet</h3>
          <p>
            Job titles belong to a department. Your platform administrator has not added departments
            yet — ask them to create departments in platform settings, then return here to add
            titles.
          </p>
          {onConfigureDepartments ? (
            <Button onClick={onConfigureDepartments}>View departments</Button>
          ) : null}
        </div>
      )}

      {showGlobalEmpty && (
        <div className="structure-empty">
          <h3>No job titles yet</h3>
          <p>
            You have {options!.departments.length} department
            {options!.departments.length === 1 ? "" : "s"}, but no job titles yet. Add job titles
            under your departments, then configure their access before inviting team members.
          </p>
          {canManage && (
            <Button onClick={openCreateFirst}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              Add first job title
            </Button>
          )}
        </div>
      )}

      {options && options.departments.length > 0 && searching && filtered.length === 0 && (
        <p className="empty-state">No job titles match your search.</p>
      )}

      {options &&
        options.departments.length > 0 &&
        totalRoles > 0 &&
        (!searching || filtered.length > 0) && (
          <>
            <div className="structure-groups">
              {options.departments
                .filter((department) => {
                  if (!searching) return true;
                  return filtered.some((role) => role.departmentId === department.id);
                })
                .map((department) => {
                  const departmentRoles = filtered.filter(
                    (role) => role.departmentId === department.id,
                  );
                  const departmentOpen = searching || expandedDepartments[department.id];

                  return (
                    <section key={department.id} className="structure-accordion">
                      <button
                        type="button"
                        className="structure-accordion-head"
                        onClick={() =>
                          setExpandedDepartments((current) => ({
                            ...current,
                            [department.id]: !departmentOpen,
                          }))
                        }
                        aria-expanded={departmentOpen}
                        aria-label={`${departmentOpen ? "Collapse" : "Expand"} ${department.name}`}
                      >
                        <strong>
                          {department.name}
                          <span className="job-role-dept-count">
                            {departmentRoles.length === 0
                              ? "No titles"
                              : `${departmentRoles.length} job title${departmentRoles.length === 1 ? "" : "s"}`}
                          </span>
                        </strong>
                        <ChevronDown
                          size={16}
                          aria-hidden
                          style={{
                            transform: departmentOpen ? "rotate(180deg)" : undefined,
                            transition: "transform 0.15s ease",
                          }}
                        />
                      </button>
                      {departmentOpen && (
                        <div className="structure-accordion-body">
                          {departmentRoles.length === 0 ? (
                            <div className="empty-state">
                              <p>No job titles in this department.</p>
                              {canManage && (
                                <Button variant="ghost" onClick={() => openCreate(department.id)}>
                                  Add title to {department.name}
                                </Button>
                              )}
                            </div>
                          ) : (
                            <ul className="structure-child-list">{departmentRoles.map(roleRow)}</ul>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
            </div>
            <p className="structure-meta">
              Total: {filtered.length} job title{filtered.length === 1 ? "" : "s"}
              {searching ? " matching search" : ""}
            </p>
          </>
        )}

      {modal && (
        <div className="guide-overlay" role="presentation">
          <form
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            onSubmit={(e) => {
              e.preventDefault();
              void onSave();
            }}
          >
            <div className="guide-modal-head">
              <h2>{modal.mode === "create" ? "Add Job Title" : "Edit Job Title"}</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={closeModal}
                disabled={saving}
              >
                <X size={16} />
              </button>
            </div>
            <fieldset className="grid-stack is-borderless" disabled={saving}>
              {modal.mode === "create" && (
                <label>
                  <FieldLabel required>Department</FieldLabel>
                  <Select
                    value={modal.departmentId}
                    onChange={(next) => setModal({ ...modal, departmentId: next })}
                    options={[
                      { value: "", label: "Select department" },
                      ...(options?.departments || []).map((d) => ({
                        value: d.id,
                        label: d.name,
                      })),
                    ]}
                    required
                  />
                  {fields.departmentId && (
                    <span className="field-error">{fields.departmentId}</span>
                  )}
                </label>
              )}
              <label>
                <FieldLabel required>Job title name</FieldLabel>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Software Engineer or Marketing Lead"
                  required
                />
                {fields.name && <span className="field-error">{fields.name}</span>}
              </label>
            </fieldset>
            <div className="form-save-actions">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : modal.mode === "create" ? "Create job title" : "Save changes"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {removing && (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Delete Job Title</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={() => !removeBusy && setRemoving(null)}
                disabled={removeBusy}
              >
                <X size={16} />
              </button>
            </div>
            <p>Are you sure you want to delete job title &ldquo;{removing.name}&rdquo;?</p>
            <div className="form-save-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={removeBusy}
                onClick={() => setRemoving(null)}
              >
                Cancel
              </Button>
              <Button type="button" variant="primary" disabled={removeBusy} onClick={onRemove}>
                {removeBusy ? "Deleting…" : "Delete job title"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmClose && (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Discard unsaved changes?</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                onClick={() => setConfirmClose(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p>You have unsaved edits. Are you sure you want to discard them?</p>
            <div className="form-save-actions">
              <Button type="button" onClick={() => setConfirmClose(false)}>
                Continue editing
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmClose(false);
                  setModal(null);
                  setEditing(null);
                }}
              >
                Discard
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
