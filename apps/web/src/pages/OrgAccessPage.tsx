import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../lib/api";
import type {
  AccessCatalog,
  AccessConfig,
  AccessGrant,
  AccessRole,
  AccessRoleConfig,
} from "../lib/types";
import Button from "../ui/Button";

type Draft = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: AccessGrant[];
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
  modules: config.modules,
  features: config.features,
  permissions: config.permissions,
  grants: config.grants,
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
      const on = selected.has(id);
      if (on) {
        selected.delete(id);
      } else {
        selected.add(id);
      }
      let modules = key === "modules" ? [...selected] : current.modules;
      let features = key === "features" ? [...selected] : current.features;
      let permissionIds = key === "permissions" ? [...selected] : current.permissions;

      if (key === "modules" && on) {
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

      if (key === "features" && on) {
        permissionIds = permissionIds.filter((permissionId) => {
          const permission = catalog.permissions.find((row) => row.id === permissionId);
          return permission?.featureId !== id || Boolean(permission.locked);
        });
      }

      if (key === "features" && !on) {
        const view = catalog.permissions.find(
          (permission) => permission.featureId === id && permission.action === "view",
        );
        if (view && !permissionIds.includes(view.id)) {
          permissionIds = [...permissionIds, view.id];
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
    if (!expandedId || !draft || saving) {
      return;
    }
    setSaving(true);
    setFields({});
    try {
      const body = await api<{ success: true; message: string; data: AccessRoleConfig }>(
        `/api/org/access-roles/${expandedId}/access`,
        {
          method: "PUT",
          body: JSON.stringify({
            modules: draft.modules,
            features: draft.features,
            permissions: draft.grants.map((row) => ({
              id: row.permission,
              scope: row.scope,
            })),
          }),
        },
      );
      const next = fromConfig(body.data);
      setConfigs((current) => ({ ...current, [expandedId]: body.data }));
      setDraft(next);
      setBaseline(snapshot(next));
      setNotice(body.message || "Access configuration updated successfully.");
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        setFields(err.fields);
      }
      onError(mapError(err, "Unable to update access configuration. Please try again."));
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
      <header className="app-hero">
        <p className="eyebrow">User & Access Management</p>
        <h1>Feature Access & Permissions</h1>
        <p className="lede">
          System access roles control what someone can open in HRMS. Job roles stay on the person
          record and describe what they do at work.
        </p>
      </header>

      <section className="card">
        <div className="god-section-head">
          <h2>Access roles</h2>
          <p className="hint">Expand a role, choose modules and features, then save.</p>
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
        {!roles ? <p className="hint">Loading access roles…</p> : null}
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
                  <span>
                    {role.protected ? "Protected · " : ""}
                    {open ? "Hide" : "Configure"}
                  </span>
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
