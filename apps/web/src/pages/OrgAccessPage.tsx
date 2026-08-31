import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { api, ApiError } from "../lib/api";
import type {
  AccessCatalog,
  AccessConfig,
  AccessGrant,
  AccessRole,
  AccessRoleConfig,
} from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

type Draft = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: AccessGrant[];
};

type Toast = { kind: "success" | "error"; message: string };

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
  onError,
  onDirtyChange,
}: {
  permissions: string[];
  onError: (value: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const canManage = permissions.includes("roles.manage");
  const [roles, setRoles] = useState<AccessRole[] | null>(null);
  const [catalog, setCatalog] = useState<AccessCatalog | null>(null);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<Record<string, AccessRoleConfig>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [moduleSearch, setModuleSearch] = useState("");
  const [featureSearch, setFeatureSearch] = useState("");
  const [permissionSearch, setPermissionSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [pendingRoleId, setPendingRoleId] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const load = async () => {
    const [rolesBody, catalogBody] = await Promise.all([
      api<{ success: true; data: AccessRole[] }>("/api/org/access-roles"),
      api<{ success: true; data: AccessCatalog }>("/api/org/access-roles/catalog"),
    ]);
    setRoles(rolesBody.data);
    setCatalog(catalogBody.data);
  };

  useEffect(() => {
    void load().catch((err) => onError(mapError(err, "Could not load access roles.")));
  }, [onError]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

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

  const expandRole = async (roleId: string) => {
    let config = configs[roleId];
    if (!config) {
      const body = await api<{ success: true; data: AccessRoleConfig }>(
        `/api/org/access-roles/${roleId}/access`,
      );
      config = body.data;
      setConfigs((current) => ({ ...current, [roleId]: config }));
    }
    const next = fromConfig(config);
    setDraft(next);
    setBaseline(snapshot(next));
    setExpandedId(roleId);
    setFields({});
    setModuleSearch("");
    setFeatureSearch("");
    setPermissionSearch("");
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

  const toggle = (key: "modules" | "features" | "permissions", id: string, locked: boolean) => {
    if (!draft || locked || !canManage) {
      return;
    }
    setNotice("");
    setDraft((current) => {
      if (!current || !catalog) {
        return current;
      }
      const selected = new Set(current[key]);
      const turningOff = selected.has(id);
      if (turningOff) {
        selected.delete(id);
      } else {
        selected.add(id);
      }
      let modules = key === "modules" ? [...selected] : current.modules;
      let features = key === "features" ? [...selected] : current.features;
      let permissionIds = key === "permissions" ? [...selected] : current.permissions;

      // Turning a module off clears its features and permissions.
      if (key === "modules" && turningOff) {
        const removedFeatures = catalog.features.filter(
          (feature) => feature.moduleId === id && !feature.locked,
        );
        const removedFeatureIds = new Set(removedFeatures.map((row) => row.id));
        features = features.filter((featureId) => !removedFeatureIds.has(featureId));
        permissionIds = permissionIds.filter((permissionId) => {
          const permission = catalog.permissions.find((row) => row.id === permissionId);
          return permission ? !removedFeatureIds.has(permission.featureId) : true;
        });
      }

      // Turning a module on selects all of its features (user can uncheck to keep one or more)
      // and grants each feature's view permission by default.
      if (key === "modules" && !turningOff) {
        const moduleFeatures = catalog.features.filter(
          (feature) => feature.moduleId === id && !feature.locked,
        );
        const featureIds = new Set(features);
        for (const feature of moduleFeatures) {
          featureIds.add(feature.id);
        }
        features = [...featureIds];
        const nextPermissions = new Set(permissionIds);
        for (const feature of moduleFeatures) {
          const view = catalog.permissions.find(
            (permission) => permission.featureId === feature.id && permission.action === "view",
          );
          if (view) {
            nextPermissions.add(view.id);
          } else {
            const first = catalog.permissions.find(
              (permission) => permission.featureId === feature.id,
            );
            if (first) {
              nextPermissions.add(first.id);
            }
          }
        }
        permissionIds = [...nextPermissions];
      }

      if (key === "features" && turningOff) {
        permissionIds = permissionIds.filter((permissionId) => {
          const permission = catalog.permissions.find((row) => row.id === permissionId);
          return permission?.featureId !== id || Boolean(permission.locked);
        });
      }

      if (key === "features" && !turningOff) {
        const view = catalog.permissions.find(
          (permission) => permission.featureId === id && permission.action === "view",
        );
        if (view && !permissionIds.includes(view.id)) {
          permissionIds = [...permissionIds, view.id];
        } else if (!view) {
          const first = catalog.permissions.find((permission) => permission.featureId === id);
          if (first && !permissionIds.includes(first.id)) {
            permissionIds = [...permissionIds, first.id];
          }
        }
        const feature = catalog.features.find((row) => row.id === id);
        if (feature && !modules.includes(feature.moduleId)) {
          modules = [...modules, feature.moduleId];
        }
      }

      return {
        modules,
        features,
        permissions: permissionIds,
        grants: permissionIds.map((permissionId) =>
          grantFor(permissionId, current.grants, catalog),
        ),
      };
    });
  };

  const onSave = async () => {
    if (!expandedId || !draft || saving || !catalog) {
      return;
    }
    setSaving(true);
    setFields({});
    setNotice("");
    setToast(null);
    try {
      // Keep modules only when they still have at least one feature selected.
      // Features may be one or more — empty modules are dropped so save is not blocked.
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

      const body = await api<{ success: true; message: string; data: AccessRoleConfig }>(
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

      const message = body.message || "Access configuration updated successfully.";
      setSaving(false);
      const next = fromConfig(body.data);
      const nextSnapshot = snapshot(next);
      setConfigs((current) => ({ ...current, [expandedId]: body.data }));
      setDraft(next);
      setBaseline(nextSnapshot);
      setNotice(message);
      setToast({ kind: "success", message });
    } catch (err) {
      setSaving(false);
      if (err instanceof ApiError && err.fields) {
        setFields(err.fields);
      }
      const message = mapError(err, "Unable to update access configuration. Please try again.");
      onError(message);
      setToast({ kind: "error", message });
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

  const selectedModules = new Set(draft?.modules || []);
  const selectedFeatures = new Set(draft?.features || []);
  const selectedPermissions = new Set(draft?.permissions || []);
  const moduleNeedle = moduleSearch.trim().toLowerCase();
  const featureNeedle = featureSearch.trim().toLowerCase();
  const permissionNeedle = permissionSearch.trim().toLowerCase();
  const moduleItems =
    catalog?.modules.filter((row) => matches(moduleNeedle, row.name, row.description)) || [];
  const featureItems =
    catalog?.features.filter(
      (row) =>
        selectedModules.has(row.moduleId) && matches(featureNeedle, row.name, row.description),
    ) || [];
  const permissionItems =
    catalog?.permissions.filter(
      (row) =>
        selectedFeatures.has(row.featureId) &&
        matches(permissionNeedle, row.name, row.action, row.id),
    ) || [];

  return (
    <div className="org-stack">
      {toast ? (
        <div className={`app-snackbar is-${toast.kind}`} role="status" aria-live="polite">
          <p>{toast.message}</p>
          <button type="button" className="text-btn" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      <header className="app-hero">
        <p className="eyebrow">User & Access Management</p>
        <h1>Access</h1>
        <p className="lede">
          Allocate modules and permissions on each system access role. People only see and open what
          their role is granted here — job roles on the person record stay separate.
        </p>
      </header>

      <section className="card">
        <div className="god-section-head">
          <h2>Access roles</h2>
          <p className="hint">
            Expand a role, choose modules (features start selected — keep one or more), then save.
          </p>
        </div>
        <label>
          Search roles
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search roles..."
          />
        </label>
        {notice ? <p className="notice">{notice}</p> : null}
        {!roles ? <LoadingMark label="Loading access roles" /> : null}
        {roles && !visibleRoles.length ? (
          <p className="hint">{needle ? "No matching results found." : "No access roles found."}</p>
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
                      onError(mapError(err, "Could not load role.")),
                    )
                  }
                >
                  {role.name}
                  {open ? (
                    <ChevronUp size={18} strokeWidth={2.2} aria-hidden />
                  ) : (
                    <ChevronDown size={18} strokeWidth={2.2} aria-hidden />
                  )}
                </button>
                {open && draft && catalog ? (
                  <div className="struct-accordion-body access-config">
                    <p className="hint">{role.description}</p>
                    <fieldset>
                      <legend>Module Access</legend>
                      <input
                        value={moduleSearch}
                        onChange={(e) => setModuleSearch(e.target.value)}
                        placeholder="Search modules..."
                      />
                      {fields.modules ? <p className="error">{fields.modules}</p> : null}
                      {moduleItems.length ? (
                        <ul className="access-check-list">
                          {moduleItems.map((module) => (
                            <li key={module.id}>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={selectedModules.has(module.id)}
                                  disabled={module.locked || !canManage}
                                  onChange={() => toggle("modules", module.id, module.locked)}
                                />
                                <span>
                                  <strong>{module.name}</strong>
                                  <em>{module.description}</em>
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="hint">
                          {moduleNeedle
                            ? "No matching results found."
                            : "No modules are available for configuration."}
                        </p>
                      )}
                    </fieldset>
                    <fieldset>
                      <legend>Feature Access</legend>
                      <input
                        value={featureSearch}
                        onChange={(e) => setFeatureSearch(e.target.value)}
                        placeholder="Search features..."
                      />
                      {fields.features ? <p className="error">{fields.features}</p> : null}
                      {featureItems.length ? (
                        <ul className="access-check-list">
                          {featureItems.map((feature) => (
                            <li key={feature.id}>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={selectedFeatures.has(feature.id)}
                                  disabled={feature.locked || !canManage}
                                  onChange={() => toggle("features", feature.id, feature.locked)}
                                />
                                <span>
                                  <strong>{feature.name}</strong>
                                  <em>
                                    {
                                      catalog.modules.find((row) => row.id === feature.moduleId)
                                        ?.name
                                    }{" "}
                                    · {feature.description}
                                  </em>
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="hint">
                          {featureNeedle
                            ? "No matching results found."
                            : "No features are available for this module."}
                        </p>
                      )}
                    </fieldset>
                    <fieldset>
                      <legend>Access Permissions</legend>
                      <input
                        value={permissionSearch}
                        onChange={(e) => setPermissionSearch(e.target.value)}
                        placeholder="Search permissions..."
                      />
                      {fields.permissions ? <p className="error">{fields.permissions}</p> : null}
                      {permissionItems.length ? (
                        <ul className="access-check-list">
                          {permissionItems.map((permission) => {
                            const locked =
                              permission.locked ||
                              (role.protected && permission.id === "roles.manage");
                            return (
                              <li key={permission.id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={selectedPermissions.has(permission.id)}
                                    disabled={locked || !canManage}
                                    onChange={() => toggle("permissions", permission.id, locked)}
                                  />
                                  <span>
                                    <strong>
                                      {permission.name} · {permission.action}
                                    </strong>
                                    <em>
                                      {
                                        catalog.features.find(
                                          (row) => row.id === permission.featureId,
                                        )?.name
                                      }
                                    </em>
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="hint">
                          {permissionNeedle
                            ? "No matching results found."
                            : "No permissions are available for this feature."}
                        </p>
                      )}
                    </fieldset>
                    {canManage ? (
                      <div className="row-actions">
                        <Button
                          type="button"
                          className={saving ? "is-busy" : ""}
                          disabled={saving || !dirty}
                          onClick={() => void onSave()}
                        >
                          {saving ? "Saving…" : "Save"}
                        </Button>
                      </div>
                    ) : (
                      <p className="hint">You don't have permission to modify access settings.</p>
                    )}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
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
                Continue Editing
              </Button>
              <Button variant="ghost" type="button" onClick={() => void discardAndSwitch()}>
                Discard Changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
