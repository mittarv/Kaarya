import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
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

const FEATURE_LABELS: Record<string, string> = {
  access_permissions: "UAM",
  admin_overview: "Overview",
};

const uniqueById = <T extends { id: string }>(rows: T[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) {
      return false;
    }
    seen.add(row.id);
    return true;
  });
};

const permissionChipLabel = (
  permission: { name: string; action: string },
  siblings: Array<{ action: string }>,
) => {
  const actionLabel = ACTION_LABELS[permission.action] || permission.action;
  const sameActionCount = siblings.filter((row) => row.action === permission.action).length;
  if (sameActionCount <= 1) {
    return actionLabel;
  }
  return permission.name || actionLabel;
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
  const [searchParams] = useSearchParams();
  const canManage = permissions.includes("roles.manage");
  const [roles, setRoles] = useState<AccessRole[] | null>(null);
  const [catalog, setCatalog] = useState<AccessCatalog | null>(null);
  const [structureContext, setStructureContext] = useState<AccessStructureContext | null>(null);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<Record<string, AccessRoleConfig>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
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

  const selectKey = async (key: string) => {
    if (expandedId === key) {
      return;
    }
    if (dirty) {
      setPendingRoleId(key);
      setConfirmLeave(true);
      return;
    }
    await expandRole(key);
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
    const list = uniqueById(roles || []);
    if (!needle) {
      return list;
    }
    return list.filter((role) => matches(needle, role.name, role.description, role.slug));
  }, [roles, needle]);

  const capabilityGroups = useMemo(() => {
    if (!catalog) {
      return [];
    }
    const configurableFeatures = uniqueById(catalog.features.filter((feature) => !feature.locked));
    const byModule = new Map<string, typeof configurableFeatures>();
    for (const feature of configurableFeatures) {
      const rows = byModule.get(feature.moduleId) ?? [];
      rows.push(feature);
      byModule.set(feature.moduleId, rows);
    }
    return uniqueById(catalog.modules)
      .filter((module) => !module.locked && byModule.has(module.id))
      .map((module) => ({
        module,
        features: uniqueById(byModule.get(module.id) ?? []).map((feature) => ({
          feature,
          permissions: uniqueById(
            catalog.permissions.filter(
              (permission) => !permission.locked && permission.featureId === feature.id,
            ),
          ),
        })),
      }));
  }, [catalog]);

  const flatJobRoles = useMemo(() => {
    const rows: Array<{ id: string; name: string; departmentName: string }> = [];
    const seen = new Set<string>();
    for (const department of structureContext?.departments ?? []) {
      for (const role of uniqueById(department.jobRoles)) {
        if (seen.has(role.id)) {
          continue;
        }
        seen.add(role.id);
        rows.push({ ...role, departmentName: department.name });
      }
    }
    return rows;
  }, [structureContext]);

  const visibleJobRoles = useMemo(() => {
    if (!needle) {
      return flatJobRoles;
    }
    return flatJobRoles.filter((role) => matches(needle, role.name, role.departmentName));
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
          description: expandedJobRole.departmentName,
          isSystem: false,
          protected: false,
          updatedAt: "",
        }
      : null;

  useEffect(() => {
    if (expandedId) {
      return;
    }
    const jobRoleId = searchParams.get("jobRole")?.trim();
    if (jobRoleId) {
      if (!structureContext) {
        return;
      }
      void expandRole(`jr:${jobRoleId}`).catch((err) =>
        showError(mapError(err, "Could not load job title access.")),
      );
      return;
    }
    if (!roles?.length) {
      return;
    }
    void expandRole(roles[0].id).catch((err) => showError(mapError(err, "Could not load role.")));
  }, [expandedId, roles, searchParams, showError, structureContext]);

  const adminNames = useMemo(
    () => new Set(visibleRoles.map((role) => role.name.trim().toLowerCase())),
    [visibleRoles],
  );

  const jobTitleTabLabel = (role: { name: string; departmentName: string }) => {
    const clashes =
      adminNames.has(role.name.trim().toLowerCase()) ||
      flatJobRoles.filter((row) => row.name.trim().toLowerCase() === role.name.trim().toLowerCase())
        .length > 1;
    return clashes ? `${role.name} · ${role.departmentName}` : role.name;
  };

  const renderConfigPanel = (role: AccessRole) => (
    <div className="access-config">
      {capabilityGroups.length ? (
        <div className="access-capability-groups">
          {capabilityGroups.map(({ module, features }) => (
            <section key={module.id} className="access-module-group">
              <h3>{module.name}</h3>
              <ul className="access-feature-list">
                {features.map(({ feature, permissions: featurePermissions }) => {
                  const featureName = FEATURE_LABELS[feature.id] || feature.name;
                  return (
                    <li key={feature.id} className="access-feature-card">
                      <strong>{featureName}</strong>
                      {featurePermissions.length ? (
                        <div
                          className="access-permission-row"
                          role="group"
                          aria-label={`${featureName} permissions`}
                        >
                          {featurePermissions.map((permission) => {
                            const locked =
                              permission.locked ||
                              (role.protected && permission.id === "roles.manage");
                            const label = permissionChipLabel(permission, featurePermissions);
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
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="hint">No access items are enabled for this organization yet.</p>
      )}

      {!canManage ? (
        <p className="hint">You don&apos;t have permission to modify access settings.</p>
      ) : null}
    </div>
  );

  return (
    <div className="org-stack access-page">
      <header className="app-hero access-page-head">
        <h1>User Access Management</h1>
        <div className="access-page-actions">
          <label className="access-search">
            <span className="sr-only">Search roles</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Admin, job title, department…"
            />
          </label>
          {canManage ? (
            <Button
              type="button"
              className={saving ? "is-busy" : ""}
              disabled={saving || !dirty}
              onClick={() => void onSave()}
            >
              {saving ? "Saving…" : "Save changes"}
            </Button>
          ) : null}
        </div>
      </header>

      <section className="card access-board">
        <div className="access-role-tabs" role="tablist" aria-label="Access roles">
          {visibleRoles.map((role) => (
            <button
              key={role.id}
              type="button"
              role="tab"
              aria-selected={expandedId === role.id}
              className={`access-role-tab${expandedId === role.id ? " is-active" : ""}`}
              onClick={() =>
                void selectKey(role.id).catch((err) =>
                  showError(mapError(err, "Could not load role.")),
                )
              }
            >
              {role.name}
            </button>
          ))}
          {visibleJobRoles.map((role) => {
            const key = `jr:${role.id}`;
            return (
              <button
                key={role.id}
                type="button"
                role="tab"
                aria-selected={expandedId === key}
                className={`access-role-tab${expandedId === key ? " is-active" : ""}`}
                title={role.departmentName}
                onClick={() =>
                  void selectKey(key).catch((err) =>
                    showError(mapError(err, "Could not load job title access.")),
                  )
                }
              >
                {jobTitleTabLabel(role)}
              </button>
            );
          })}
        </div>

        {!roles || !structureContext ? <LoadingMark label="Loading access" /> : null}
        {roles && structureContext && !visibleRoles.length && !visibleJobRoles.length ? (
          <p className="hint">{needle ? "No matching access." : "No access roles found."}</p>
        ) : null}

        {draft && catalog && configRole ? renderConfigPanel(configRole) : null}
      </section>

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
