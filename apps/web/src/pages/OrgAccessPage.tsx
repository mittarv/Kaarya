import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AccessCatalog,
  AccessConfig,
  AccessGrant,
  AccessRole,
  AccessRoleConfig,
  AccessStructureContext,
} from "../lib/types";
import RoleTypesExplainer from "../ui/RoleTypesExplainer";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

type Draft = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: AccessGrant[];
};

const ACTION_LABELS: Record<string, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
  approve: "Approve",
  export: "Export",
};

const snapshot = (draft: Draft) =>
  JSON.stringify({
    modules: [...draft.modules].toSorted(),
    features: [...draft.features].toSorted(),
    grants: [...draft.grants]
      .map((row) => ({ permission: row.permission, scope: row.scope }))
      .toSorted((a, b) => a.permission.localeCompare(b.permission)),
  });

const fromConfig = (config: AccessConfig): Draft => ({
  modules: [...(config.modules || [])],
  features: [...(config.features || [])],
  permissions: [...(config.permissions || [])],
  grants: (config.grants || []).map((row) => ({
    permission: row.permission,
    scope: row.scope || "ORGANIZATION",
  })),
});

const grantFor = (
  permissionId: string,
  existing: AccessGrant[],
  catalog: AccessCatalog,
): AccessGrant => {
  const kept = existing.find((row) => row.permission === permissionId);
  if (kept) {
    return kept;
  }
  const permission = catalog.permissions.find((row) => row.id === permissionId);
  const feature = catalog.features.find((row) => row.id === permission?.featureId);
  return { permission: permissionId, scope: feature?.defaultScope || "ORGANIZATION" };
};

const structureHasItems = (context: AccessStructureContext | null) =>
  Boolean(
    context &&
    (context.totals.departments > 0 || context.totals.positions > 0 || context.totals.jobRoles > 0),
  );

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You don't have permission to modify access settings.";
    }
    if (err.status >= 500 || err.code === "network_error") {
      return "Unable to update access configuration. Please try again.";
    }
    return err.message || fallback;
  }
  return fallback;
};

const matches = (needle: string, ...values: Array<string | null | undefined>) => {
  if (!needle) {
    return true;
  }
  return values.some((value) => (value || "").toLowerCase().includes(needle));
};

export default function OrgAccessPage({
  permissions,
  onDirtyChange,
}: {
  permissions: string[];
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = permissions.includes("roles.manage");
  const [roles, setRoles] = useState<AccessRole[] | null>(null);
  const [catalog, setCatalog] = useState<AccessCatalog | null>(null);
  const [structureContext, setStructureContext] = useState<AccessStructureContext | null>(null);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [openDeptIds, setOpenDeptIds] = useState<string[]>([]);
  const [configs, setConfigs] = useState<Record<string, AccessRoleConfig>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [configSearch, setConfigSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [pendingRoleId, setPendingRoleId] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const load = async () => {
    const [rolesBody, catalogBody, structureBody] = await Promise.all([
      api<{ success: true; data: AccessRole[] }>("/api/org/access-roles"),
      api<{ success: true; data: AccessCatalog }>("/api/org/access-roles/catalog"),
      api<{ success: true; data: AccessStructureContext }>(
        "/api/org/access-roles/structure-context",
      ).catch(() => null),
    ]);
    setRoles(rolesBody.data);
    setCatalog(catalogBody.data);
    setStructureContext(structureBody?.data ?? null);
    setOpenDeptIds(structureBody?.data?.departments.map((department) => department.id) ?? []);
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load access roles.")));
  }, [showError]);

  const dirty = Boolean(draft) && snapshot(draft!) !== baseline;

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const openRole = async (role: AccessRole) => {
    if (expandedId === role.id) {
      if (dirty) {
        setPendingRoleId(null);
        setConfirmLeave(true);
        return;
      }
      setExpandedId(null);
      setDraft(null);
      return;
    }
    if (dirty) {
      setPendingRoleId(role.id);
      setConfirmLeave(true);
      return;
    }
    await expandRole(role.id);
  };

  const expandRole = async (key: string) => {
    let config = configs[key];
    if (!config) {
      const isJobRole = key.startsWith("jr:");
      const body = isJobRole
        ? await api<{
            success: true;
            data: AccessRoleConfig & { jobRole: { id: string; name: string } };
          }>(`/api/org/job-roles/${key.slice(3)}/access`)
        : await api<{ success: true; data: AccessRoleConfig }>(
            `/api/org/access-roles/${key}/access`,
          );
      config = body.data;
      setConfigs((current) => ({ ...current, [key]: config }));
    }
    const next = fromConfig(config);
    setDraft(next);
    setBaseline(snapshot(next));
    setExpandedId(key);
    setConfigSearch("");
  };

  const discardAndSwitch = async () => {
    const nextId = pendingRoleId;
    setConfirmLeave(false);
    setPendingRoleId(null);
    if (!nextId) {
      setExpandedId(null);
      setDraft(null);
      setBaseline("");
      return;
    }
    await expandRole(nextId);
  };

  const togglePermission = (permissionId: string, locked: boolean, role: AccessRole) => {
    if (!draft || locked || !canManage || !catalog) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const selected = new Set(current.permissions);
      const turningOff = selected.has(permissionId);
      if (turningOff) {
        selected.delete(permissionId);
      } else {
        selected.add(permissionId);
      }
      let permissionIds = [...selected];
      let features = [...current.features];
      let modules = [...current.modules];

      const permission = catalog.permissions.find((row) => row.id === permissionId);
      if (!permission) {
        return current;
      }

      if (!turningOff) {
        if (!features.includes(permission.featureId)) {
          features = [...features, permission.featureId];
        }
        const feature = catalog.features.find((row) => row.id === permission.featureId);
        if (feature && !modules.includes(feature.moduleId)) {
          modules = [...modules, feature.moduleId];
        }
      } else {
        const stillHas = permissionIds.some((id) => {
          const row = catalog.permissions.find((item) => item.id === id);
          return row?.featureId === permission.featureId;
        });
        if (!stillHas) {
          features = features.filter((id) => id !== permission.featureId);
          const feature = catalog.features.find((row) => row.id === permission.featureId);
          if (feature) {
            const moduleStillUsed = features.some(
              (featureId) =>
                catalog.features.find((row) => row.id === featureId)?.moduleId === feature.moduleId,
            );
            if (!moduleStillUsed) {
              modules = modules.filter((id) => id !== feature.moduleId);
            }
          }
        }
      }

      if (role.protected && permissionId === "roles.manage" && turningOff) {
        return current;
      }

      return {
        modules,
        features,
        permissions: permissionIds,
        grants: permissionIds.map((id) => grantFor(id, current.grants, catalog)),
      };
    });
  };

  const onSave = async () => {
    if (!expandedId || !draft || saving || !catalog) {
      return;
    }
    setSaving(true);
    try {
      const featureModuleIds = new Set(
        draft.features
          .map((featureId) => catalog.features.find((row) => row.id === featureId)?.moduleId)
          .filter((moduleId): moduleId is string => Boolean(moduleId)),
      );
      const modules = draft.modules.filter(
        (moduleId) =>
          catalog.modules.find((row) => row.id === moduleId)?.locked ||
          featureModuleIds.has(moduleId),
      );

      const features = draft.features.filter((featureId) => {
        const feature = catalog.features.find((row) => row.id === featureId);
        return feature && (feature.locked || modules.includes(feature.moduleId));
      });

      let grants = draft.grants.filter((row) => {
        const permission = catalog.permissions.find((item) => item.id === row.permission);
        return permission && (permission.locked || features.includes(permission.featureId));
      });

      for (const featureId of features) {
        const feature = catalog.features.find((row) => row.id === featureId);
        if (!feature || feature.locked) {
          continue;
        }
        const hasPermission = grants.some((row) => {
          const permission = catalog.permissions.find((item) => item.id === row.permission);
          return permission?.featureId === featureId;
        });
        if (!hasPermission) {
          const view =
            catalog.permissions.find(
              (permission) => permission.featureId === featureId && permission.action === "view",
            ) || catalog.permissions.find((permission) => permission.featureId === featureId);
          if (view) {
            grants = [...grants, grantFor(view.id, draft.grants, catalog)];
          }
        }
      }

      const isJobRole = expandedId.startsWith("jr:");
      const body = isJobRole
        ? await api<{ success: true; message: string; data: AccessRoleConfig }>(
            `/api/org/job-roles/${expandedId.slice(3)}/access`,
            {
              method: "PUT",
              body: JSON.stringify({
                modules,
                features,
                permissions: grants.map((row) => ({
                  id: row.permission,
                  scope: row.scope,
                })),
              }),
            },
          )
        : await api<{ success: true; message: string; data: AccessRoleConfig }>(
            `/api/org/access-roles/${expandedId}/access`,
            {
              method: "PUT",
              body: JSON.stringify({
                modules,
                features,
                permissions: grants.map((row) => ({
                  id: row.permission,
                  scope: row.scope,
                })),
              }),
            },
          );

      const message = body.message || "Access saved.";
      const next = fromConfig(body.data);
      setConfigs((current) => ({ ...current, [expandedId]: body.data }));
      setDraft(next);
      setBaseline(snapshot(next));
      showSuccess(message);
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        const first = Object.values(err.fields)[0];
        if (first) {
          showError(first);
        }
      } else {
        showError(mapError(err, "Unable to update access configuration. Please try again."));
      }
    } finally {
      setSaving(false);
    }
  };

  const needle = search.trim().toLowerCase();
  const visibleRoles = useMemo(() => {
    const list = roles || [];
    if (!needle) {
      return list;
    }
    return list.filter((role) => matches(needle, role.name, role.description, role.slug));
  }, [roles, needle]);

  const configNeedle = configSearch.trim().toLowerCase();
  const capabilityGroups = useMemo(() => {
    if (!catalog) {
      return [];
    }
    const moduleById = new Map(catalog.modules.map((row) => [row.id, row]));
    const configurableFeatures = catalog.features.filter((feature) => !feature.locked);
    const filtered = configurableFeatures.filter((feature) => {
      const module = moduleById.get(feature.moduleId);
      return matches(configNeedle, feature.name, feature.description, module?.name);
    });
    const byModule = new Map<string, typeof filtered>();
    for (const feature of filtered) {
      const rows = byModule.get(feature.moduleId) ?? [];
      rows.push(feature);
      byModule.set(feature.moduleId, rows);
    }
    return catalog.modules
      .filter((module) => !module.locked && byModule.has(module.id))
      .map((module) => ({
        module,
        features: (byModule.get(module.id) ?? []).map((feature) => ({
          feature,
          permissions: catalog.permissions.filter(
            (permission) => !permission.locked && permission.featureId === feature.id,
          ),
        })),
      }));
  }, [catalog, configNeedle]);

  const flatJobRoles = useMemo(
    () =>
      structureContext?.departments.flatMap((department) => [
        ...department.jobRoles.map((role) => ({
          ...role,
          departmentName: department.name,
          positionName: null as string | null,
        })),
        ...department.positions.flatMap((position) =>
          position.jobRoles.map((role) => ({
            ...role,
            departmentName: department.name,
            positionName: position.name,
          })),
        ),
      ]) ?? [],
    [structureContext],
  );

  const visibleJobRoles = useMemo(() => {
    if (!needle) {
      return flatJobRoles;
    }
    return flatJobRoles.filter((role) =>
      matches(needle, role.name, role.departmentName, role.positionName),
    );
  }, [flatJobRoles, needle]);

  const selectedPermissions = new Set(draft?.permissions || []);
  const expandedAdminRole = roles?.find((role) => role.id === expandedId) ?? null;
  const expandedJobRole =
    expandedId?.startsWith("jr:") && structureContext
      ? (flatJobRoles.find((row) => row.id === expandedId.slice(3)) ?? null)
      : null;
  const configRole: AccessRole | null = expandedAdminRole
    ? expandedAdminRole
    : expandedJobRole
      ? {
          id: expandedId!,
          slug: "job_role",
          name: expandedJobRole.name,
          description: expandedJobRole.positionName
            ? `${expandedJobRole.positionName} · ${expandedJobRole.departmentName}`
            : expandedJobRole.departmentName,
          isSystem: false,
          protected: false,
          updatedAt: "",
        }
      : null;

  const openJobRole = async (roleId: string) => {
    const key = `jr:${roleId}`;
    if (expandedId === key) {
      if (dirty) {
        setPendingRoleId(null);
        setConfirmLeave(true);
        return;
      }
      setExpandedId(null);
      setDraft(null);
      return;
    }
    if (dirty) {
      setPendingRoleId(key);
      setConfirmLeave(true);
      return;
    }
    await expandRole(key);
  };

  const renderConfigPanel = (role: AccessRole) => (
    <div className="struct-accordion-body access-config">
      <label>
        Search capabilities
        <input
          value={configSearch}
          onChange={(e) => setConfigSearch(e.target.value)}
          placeholder="People, company, audit…"
        />
      </label>

      {capabilityGroups.length ? (
        <div className="access-capability-groups">
          {capabilityGroups.map(({ module, features }) => (
            <section key={module.id} className="access-module-group">
              <h3>{module.name}</h3>
              <ul className="access-feature-list">
                {features.map(({ feature, permissions: featurePermissions }) => (
                  <li key={feature.id} className="access-feature-card">
                    <div className="access-feature-copy">
                      <strong>{feature.name}</strong>
                      <p>{feature.description}</p>
                    </div>
                    {featurePermissions.length ? (
                      <div
                        className="access-permission-row"
                        role="group"
                        aria-label={`${feature.name} permissions`}
                      >
                        {featurePermissions.map((permission) => {
                          const locked =
                            permission.locked ||
                            (role.protected && permission.id === "roles.manage");
                          const label = ACTION_LABELS[permission.action] || permission.action;
                          return (
                            <label
                              key={permission.id}
                              className={`access-permission-chip${locked ? " is-locked" : ""}`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedPermissions.has(permission.id)}
                                disabled={locked || !canManage}
                                onChange={() => togglePermission(permission.id, locked, role)}
                              />
                              <span>{label}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="hint">
          {configNeedle
            ? "No matching capabilities."
            : "No configurable capabilities are enabled for this organization yet."}
        </p>
      )}

      {canManage ? (
        <div className="row-actions">
          <Button
            type="button"
            className={saving ? "is-busy" : ""}
            disabled={saving || !dirty}
            onClick={() => void onSave()}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      ) : (
        <p className="hint">You don&apos;t have permission to modify access settings.</p>
      )}
    </div>
  );

  const structureTree = structureHasItems(structureContext) ? (
    <ul className="access-structure-tree">
      {structureContext!.departments.map((department) => {
        const open = openDeptIds.includes(department.id);
        return (
          <li key={department.id} className={`access-structure-dept${open ? " is-open" : ""}`}>
            <button
              type="button"
              className="access-structure-dept-head"
              aria-expanded={open}
              onClick={() =>
                setOpenDeptIds((current) =>
                  current.includes(department.id)
                    ? current.filter((id) => id !== department.id)
                    : [...current, department.id],
                )
              }
            >
              <span>
                <strong>{department.name}</strong>
                <em>
                  {department.positions.length} position
                  {department.positions.length === 1 ? "" : "s"}
                  {department.jobRoles.length
                    ? ` · ${department.jobRoles.length} role${department.jobRoles.length === 1 ? "" : "s"}`
                    : ""}
                </em>
              </span>
              {open ? (
                <ChevronUp size={18} strokeWidth={2.2} aria-hidden />
              ) : (
                <ChevronDown size={18} strokeWidth={2.2} aria-hidden />
              )}
            </button>
            {open ? (
              <div className="access-structure-dept-body">
                {department.positions.length ? (
                  <ul className="access-structure-positions">
                    {department.positions.map((position) => (
                      <li key={position.id}>
                        <strong>{position.name}</strong>
                        {position.jobRoles.length
                          ? ` · ${position.jobRoles.map((role) => role.name).join(", ")}`
                          : " · no job roles yet"}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {department.jobRoles.length ? (
                  <ul className="access-structure-roles">
                    {department.jobRoles.map((role) => (
                      <li key={role.id}>
                        Job role: <strong>{role.name}</strong>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!department.positions.length && !department.jobRoles.length ? (
                  <p className="hint">No job positions or roles in this department yet.</p>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  ) : null;

  return (
    <div className="org-stack access-page">
      <header className="app-hero">
        <h1>Access</h1>
        <p className="lede is-single-line">
          Configure what <strong>Admin</strong> can open, and set access for each{" "}
          <strong>job role</strong> under Structure. Invited people get permissions from their role
          — not a separate Employee role.
        </p>
      </header>

      <RoleTypesExplainer variant="access" />

      {canManage ? (
        <div className="struct-pane-intro">
          <p>
            Add job positions and roles under <strong>Structure</strong>, then configure access for
            each job role here. When you invite someone, pick their job role — that decides what
            they can open.
          </p>
        </div>
      ) : null}

      {structureHasItems(structureContext) ? (
        <section className="card access-structure-sync">
          <div className="god-section-head">
            <h2>Your org structure</h2>
            <p className="hint">
              {structureContext!.totals.departments} department
              {structureContext!.totals.departments === 1 ? "" : "s"},{" "}
              {structureContext!.totals.positions} job position
              {structureContext!.totals.positions === 1 ? "" : "s"},{" "}
              {structureContext!.totals.jobRoles} job role
              {structureContext!.totals.jobRoles === 1 ? "" : "s"}. Expand each role below to set
              View / Edit permissions.
            </p>
          </div>
          {structureTree}
        </section>
      ) : null}

      <div className="access-role-sections">
        <section className="card">
          <div className="god-section-head">
            <h2>Admin</h2>
            <p className="hint">Organization owner. Full access including Access management.</p>
          </div>
          {!roles ? <LoadingMark label="Loading access roles" /> : null}
          {roles && !visibleRoles.length ? (
            <p className="hint">{needle ? "No matching roles." : "No access roles found."}</p>
          ) : null}
          <div className="access-role-list">
            {visibleRoles.map((role) => {
              const open = expandedId === role.id;
              return (
                <section key={role.id} className="struct-accordion">
                  <button
                    type="button"
                    className="struct-accordion-head"
                    aria-expanded={open}
                    onClick={() =>
                      void openRole(role).catch((err) =>
                        showError(mapError(err, "Could not load role.")),
                      )
                    }
                  >
                    <div className="access-role-title">
                      <strong>{role.name}</strong>
                      {role.description ? <em>{role.description}</em> : null}
                    </div>
                    {open ? (
                      <ChevronUp size={18} strokeWidth={2.2} aria-hidden />
                    ) : (
                      <ChevronDown size={18} strokeWidth={2.2} aria-hidden />
                    )}
                  </button>
                  {open && draft && catalog && configRole && expandedId === role.id
                    ? renderConfigPanel(configRole)
                    : null}
                </section>
              );
            })}
          </div>
        </section>

        <section className="card">
          <div className="god-section-head">
            <h2>Job roles</h2>
            <p className="hint">
              Each job role controls what people in that role can open. Assign the role when you
              invite someone.
            </p>
          </div>
          <label>
            Search job roles
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Engineer, Analyst, department…"
            />
          </label>
          {!structureContext ? <LoadingMark label="Loading job roles" /> : null}
          {structureContext && !visibleJobRoles.length ? (
            <p className="hint">
              {needle
                ? "No matching job roles."
                : "No job roles yet. Add positions under Structure, then create roles under each position."}
            </p>
          ) : null}
          <div className="access-role-list">
            {visibleJobRoles.map((role) => {
              const key = `jr:${role.id}`;
              const open = expandedId === key;
              return (
                <section key={role.id} className="struct-accordion">
                  <button
                    type="button"
                    className="struct-accordion-head"
                    aria-expanded={open}
                    onClick={() =>
                      void openJobRole(role.id).catch((err) =>
                        showError(mapError(err, "Could not load job role access.")),
                      )
                    }
                  >
                    <div className="access-role-title">
                      <strong>{role.name}</strong>
                      <em>
                        {role.positionName
                          ? `${role.positionName} · ${role.departmentName}`
                          : role.departmentName}
                      </em>
                    </div>
                    <span className="access-role-action">{open ? "Close" : "Configure"}</span>
                  </button>
                  {open && draft && catalog && configRole && expandedId === key
                    ? renderConfigPanel(configRole)
                    : null}
                </section>
              );
            })}
          </div>
        </section>
      </div>

      {confirmLeave ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="access-unsaved-title"
          >
            <div className="guide-modal-head">
              <h2 id="access-unsaved-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved changes. Are you sure you want to leave?</p>
            <div className="row-actions">
              <Button type="button" onClick={() => setConfirmLeave(false)}>
                Continue editing
              </Button>
              <Button variant="ghost" type="button" onClick={() => void discardAndSwitch()}>
                Discard changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
