import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Search,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { orgPath } from "../lib/paths";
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
  access_permissions: "Access & Permissions",
  admin_overview: "Dashboard",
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

const draftFromPermissionIds = (
  permissionIds: string[],
  catalog: AccessCatalog,
  existing: AccessGrant[],
): Draft => {
  const selected = [...new Set(permissionIds)];
  const features: string[] = [];
  const modules: string[] = [];
  for (const id of selected) {
    const permission = catalog.permissions.find((row) => row.id === id);
    if (!permission) {
      continue;
    }
    if (!features.includes(permission.featureId)) {
      features.push(permission.featureId);
    }
    const feature = catalog.features.find((row) => row.id === permission.featureId);
    if (feature && !modules.includes(feature.moduleId)) {
      modules.push(feature.moduleId);
    }
  }
  for (const feature of catalog.features) {
    if (feature.locked && !features.includes(feature.id)) {
      features.push(feature.id);
    }
  }
  for (const module of catalog.modules) {
    if (module.locked && !modules.includes(module.id)) {
      modules.push(module.id);
    }
  }
  return {
    modules,
    features,
    permissions: selected,
    grants: selected.map((id) => grantFor(id, existing, catalog)),
  };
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
  const orgSlug = orgSlugFromUser(readUser()) || "";
  const structurePath = orgSlug ? orgPath(orgSlug, "structure") : "/app/structure";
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
  const [openModules, setOpenModules] = useState<Set<string>>(new Set());
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyQuery, setCopyQuery] = useState("");
  const [listOverflow, setListOverflow] = useState(false);
  const copyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!copyOpen) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (copyRef.current && !copyRef.current.contains(event.target as Node)) {
        setCopyOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCopyOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [copyOpen]);

  const fetchConfig = async (key: string) => {
    const cached = configs[key];
    if (cached) {
      return cached;
    }
    const isJobRole = key.startsWith("jr:");
    const body = isJobRole
      ? await api<{
          success: true;
          data: AccessRoleConfig & { jobRole: { id: string; name: string } };
        }>(`/api/org/job-roles/${key.slice(3)}/access`)
      : await api<{ success: true; data: AccessRoleConfig }>(`/api/org/access-roles/${key}/access`);
    const config = body.data;
    setConfigs((current) => ({ ...current, [key]: config }));
    return config;
  };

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
    const config = await fetchConfig(key);
    const next = fromConfig(config);
    setDraft(next);
    setBaseline(snapshot(next));
    setExpandedId(key);
    setCopyOpen(false);
    setCopyQuery("");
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

  const discardChanges = () => {
    if (!expandedId || !configs[expandedId]) {
      return;
    }
    const next = fromConfig(configs[expandedId]);
    setDraft(next);
    setBaseline(snapshot(next));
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
      if (!turningOff && permissionId === "people.invite") {
        selected.add("people.read");
      }
      if (role.protected && permissionId === "roles.manage" && turningOff) {
        return current;
      }
      return draftFromPermissionIds([...selected], catalog, current.grants);
    });
  };

  const setModuleSelection = (moduleId: string, selected: boolean, role: AccessRole) => {
    if (!draft || !canManage || !catalog) {
      return;
    }
    const group = capabilityGroups.find((row) => row.module.id === moduleId);
    if (!group) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const next = new Set(current.permissions);
      for (const feature of group.features) {
        for (const permission of feature.permissions) {
          const locked = permission.locked || (role.protected && permission.id === "roles.manage");
          if (locked) {
            continue;
          }
          if (selected) {
            next.add(permission.id);
          } else {
            next.delete(permission.id);
          }
        }
      }
      return draftFromPermissionIds([...next], catalog, current.grants);
    });
  };

  const copyFromRole = async (key: string) => {
    if (!catalog || !draft || key === expandedId) {
      return;
    }
    try {
      const config = await fetchConfig(key);
      setDraft(fromConfig(config));
      setCopyOpen(false);
      setCopyQuery("");
    } catch (err) {
      showError(mapError(err, "Could not copy permissions."));
    }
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

  useEffect(() => {
    // Keep modules collapsed by default as in reference design
  }, [capabilityGroups]);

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
    if (!structureContext) {
      return;
    }
    const jobRoleId = searchParams.get("jobRole")?.trim();
    if (jobRoleId) {
      void expandRole(`jr:${jobRoleId}`).catch((err) =>
        showError(mapError(err, "Could not load job title access.")),
      );
      return;
    }
    const firstJobRole = flatJobRoles[0];
    if (!firstJobRole) {
      return;
    }
    void expandRole(`jr:${firstJobRole.id}`).catch((err) =>
      showError(mapError(err, "Could not load job title access.")),
    );
  }, [expandedId, flatJobRoles, searchParams, showError, structureContext]);

  const adminNames = useMemo(
    () => new Set(visibleRoles.map((role) => role.name.trim().toLowerCase())),
    [visibleRoles],
  );

  const jobTitleLabel = (role: { name: string; departmentName: string }) => {
    const clashes =
      adminNames.has(role.name.trim().toLowerCase()) ||
      flatJobRoles.filter((row) => row.name.trim().toLowerCase() === role.name.trim().toLowerCase())
        .length > 1;
    return clashes ? `${role.name} · ${role.departmentName}` : role.name;
  };

  const copyTargets = useMemo(() => {
    const q = copyQuery.trim().toLowerCase();
    const items = flatJobRoles
      .filter((role) => `jr:${role.id}` !== expandedId)
      .map((role) => {
        const clashes =
          flatJobRoles.filter(
            (row) => row.name.trim().toLowerCase() === role.name.trim().toLowerCase(),
          ).length > 1;
        return {
          key: `jr:${role.id}`,
          name: clashes ? `${role.name} · ${role.departmentName}` : role.name,
        };
      });
    if (!q) {
      return items;
    }
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [copyQuery, expandedId, flatJobRoles]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) {
      setListOverflow(false);
      return;
    }
    const update = () => setListOverflow(node.scrollHeight > node.clientHeight + 8);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [visibleJobRoles, search]);

  const roleCount = flatJobRoles.length;
  const moduleSelectedCount = (moduleId: string) => {
    const group = capabilityGroups.find((row) => row.module.id === moduleId);
    if (!group) {
      return { on: 0, total: 0 };
    }
    const ids = group.features.flatMap((row) => row.permissions.map((permission) => permission.id));
    return {
      on: ids.filter((id) => selectedPermissions.has(id)).length,
      total: ids.length,
    };
  };

  const openRole = (key: string, fallback: string) => {
    void selectKey(key).catch((err) => showError(mapError(err, fallback)));
  };

  const toggleModule = (moduleId: string) => {
    setOpenModules((current) => {
      const next = new Set(current);
      if (next.has(moduleId)) {
        next.delete(moduleId);
      } else {
        next.add(moduleId);
      }
      return next;
    });
  };

  const structureReady = Boolean(structureContext);
  const hasJobTitles = flatJobRoles.length > 0;
  const showJobTitleSetup = structureReady && !hasJobTitles;

  return (
    <div className="org-stack access-page">
      <header className="access-page-head">
        <div className="access-page-title-row">
          <div>
            <h1>Access & Permissions</h1>
            <p className="access-page-subtitle">
              Manage access to features and actions based on employee permissions.
            </p>
          </div>
        </div>
      </header>

      {!structureReady ? (
        <section className="card access-board access-board-loading">
          <LoadingMark label="Loading access" />
        </section>
      ) : showJobTitleSetup ? (
        <section className="card access-board access-board-empty" aria-label="Job titles required">
          <div className="struct-empty-panel is-access-empty">
            <BriefcaseBusiness size={28} strokeWidth={1.8} aria-hidden />
            <h3>Add a job title to continue</h3>
            <p>
              Permissions are assigned to job titles. Create at least one under Entity structure,
              then return here to set access for your team.
            </p>
            <Link to={structurePath}>
              <Button type="button">Go to Entity structure</Button>
            </Link>
          </div>
        </section>
      ) : (
        <section className="card access-board">
          <aside className="access-role-pane">
            <div className="access-role-pane-tools">
              <label className="access-search">
                <Search size={16} aria-hidden />
                <span className="sr-only">Search job titles</span>
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search job titles..."
                />
              </label>
            </div>

            <div className="access-role-list-wrap">
              <div
                className="access-role-list"
                ref={listRef}
                role="tablist"
                aria-label="Job titles"
              >
                {visibleJobRoles.length ? (
                  <p className="access-role-group-label">JOB TITLES</p>
                ) : null}
                {visibleJobRoles.map((role) => {
                  const key = `jr:${role.id}`;
                  return (
                    <button
                      key={role.id}
                      type="button"
                      role="tab"
                      aria-selected={expandedId === key}
                      className={`access-role-item${expandedId === key ? " is-active" : ""}`}
                      title={role.departmentName}
                      onClick={() => openRole(key, "Could not load job title access.")}
                    >
                      <span className="access-role-item-copy">
                        <span className="access-role-item-name">{role.name}</span>
                        <span className="access-role-item-meta">{role.departmentName}</span>
                      </span>
                    </button>
                  );
                })}

                {!visibleJobRoles.length ? (
                  <p className="hint access-role-empty">No job titles match your search.</p>
                ) : null}
              </div>
              {listOverflow ? (
                <div className="access-role-list-more" aria-hidden>
                  <ChevronDown size={16} />
                </div>
              ) : null}
            </div>
          </aside>

          <section className="access-detail">
            {draft && catalog && configRole ? (
              <>
                <div className="access-detail-head">
                  <div>
                    <div className="access-detail-title">
                      <h2>{configRole.name}</h2>
                    </div>
                    {configRole.description ? (
                      <p className="access-detail-lede">{configRole.description}</p>
                    ) : null}
                  </div>
                  {canManage && copyTargets.length ? (
                    <div className="access-copy" ref={copyRef}>
                      <button
                        type="button"
                        className="access-copy-trigger"
                        aria-expanded={copyOpen}
                        onClick={() => setCopyOpen((open) => !open)}
                      >
                        <Copy size={15} aria-hidden />
                        Copy permissions from…
                      </button>
                      {copyOpen ? (
                        <div className="access-copy-menu">
                          <p>Copy permissions from</p>
                          <label className="access-copy-search">
                            <Search size={14} aria-hidden />
                            <span className="sr-only">Search roles to copy</span>
                            <input
                              value={copyQuery}
                              onChange={(event) => setCopyQuery(event.target.value)}
                              placeholder="Search roles…"
                            />
                          </label>
                          <div className="access-copy-list">
                            {copyTargets.length ? (
                              copyTargets.map((item) => (
                                <button
                                  key={item.key}
                                  type="button"
                                  onClick={() => void copyFromRole(item.key)}
                                >
                                  {item.name}
                                </button>
                              ))
                            ) : (
                              <p className="hint">No matching roles.</p>
                            )}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="access-config">
                  {capabilityGroups.length ? (
                    <div className="access-capability-groups">
                      {capabilityGroups.map(({ module, features }) => {
                        const open = openModules.has(module.id);
                        const counts = moduleSelectedCount(module.id);
                        return (
                          <section
                            key={module.id}
                            className={`access-module-group${open ? " is-open" : ""}`}
                          >
                            <div className="access-module-head">
                              <button
                                type="button"
                                className="access-module-toggle"
                                aria-expanded={open}
                                onClick={() => toggleModule(module.id)}
                              >
                                {open ? (
                                  <ChevronDown size={15} aria-hidden />
                                ) : (
                                  <ChevronRight size={15} aria-hidden />
                                )}
                                <span className="access-module-heading">
                                  <strong className="access-module-name">{module.name}</strong>
                                  <span className="access-module-count">
                                    {counts.on}/{counts.total} selected
                                  </span>
                                </span>
                              </button>
                              {canManage ? (
                                <div className="access-module-actions">
                                  <button
                                    type="button"
                                    onClick={() => setModuleSelection(module.id, true, configRole)}
                                  >
                                    Select all
                                  </button>
                                  <span className="access-module-actions-sep">|</span>
                                  <button
                                    type="button"
                                    onClick={() => setModuleSelection(module.id, false, configRole)}
                                  >
                                    Clear all
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            {open ? (
                              <div className="access-module-body">
                                <div className="access-module-body-inner">
                                  <div className="access-feature-list">
                                    {features.map(
                                      ({ feature, permissions: featurePermissions }) => {
                                        const featureName =
                                          FEATURE_LABELS[feature.id] || feature.name;
                                        return (
                                          <div key={feature.id} className="access-feature-section">
                                            <h4 className="access-feature-title">{featureName}</h4>
                                            {featurePermissions.length ? (
                                              <div
                                                className="access-permission-grid"
                                                role="group"
                                                aria-label={`${featureName} permissions`}
                                              >
                                                {featurePermissions.map((permission) => {
                                                  const locked =
                                                    permission.locked ||
                                                    (configRole.protected &&
                                                      permission.id === "roles.manage");
                                                  const label = permissionChipLabel(
                                                    permission,
                                                    featurePermissions,
                                                  );
                                                  const isChecked = selectedPermissions.has(
                                                    permission.id,
                                                  );
                                                  return (
                                                    <label
                                                      key={permission.id}
                                                      className={`access-permission-chip${isChecked ? " is-checked" : ""}${locked ? " is-locked" : ""}`}
                                                      title={label}
                                                    >
                                                      <input
                                                        type="checkbox"
                                                        className="access-permission-input"
                                                        checked={isChecked}
                                                        disabled={locked || !canManage}
                                                        onChange={() =>
                                                          togglePermission(
                                                            permission.id,
                                                            locked,
                                                            configRole,
                                                          )
                                                        }
                                                      />
                                                      <span
                                                        className="access-permission-box"
                                                        aria-hidden
                                                      >
                                                        {isChecked ? (
                                                          <Check size={12} strokeWidth={3} />
                                                        ) : null}
                                                      </span>
                                                      <span className="access-permission-text">
                                                        {label}
                                                      </span>
                                                    </label>
                                                  );
                                                })}
                                              </div>
                                            ) : null}
                                          </div>
                                        );
                                      },
                                    )}
                                  </div>
                                </div>
                              </div>
                            ) : null}
                          </section>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="hint">No access items are enabled for this entity yet.</p>
                  )}

                  {!canManage ? (
                    <p className="hint">
                      You don&apos;t have permission to modify access settings.
                    </p>
                  ) : null}
                </div>

                {canManage ? (
                  <div className={`access-save-bar${dirty ? " is-dirty" : ""}`}>
                    <div className="access-save-status">
                      {dirty ? (
                        <>
                          <span className="access-save-dot" aria-hidden />
                          <span>Unsaved changes</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={16} className="access-saved-icon" aria-hidden />
                          <span>All changes saved</span>
                        </>
                      )}
                    </div>
                    <div className="access-save-actions">
                      <button
                        type="button"
                        className="access-btn-discard"
                        disabled={!dirty || saving}
                        onClick={discardChanges}
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        className="access-btn-save"
                        disabled={!dirty || saving}
                        onClick={() => void onSave()}
                      >
                        {saving ? "Saving…" : "Save Changes"}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : pendingRoleId ? (
              <div className="access-detail-empty">
                <LoadingMark label="Loading job title" />
              </div>
            ) : (
              <div className="access-detail-empty">
                <p>Select a job title to view and manage its permissions.</p>
              </div>
            )}
          </section>
        </section>
      )}

      {confirmLeave ? (
        <div className="access-modal-overlay" role="presentation">
          <div
            className="access-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="access-unsaved-title"
          >
            <div className="access-modal-head">
              <h2 id="access-unsaved-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved changes. Are you sure you want to leave?</p>
            <div className="access-modal-actions">
              <button
                type="button"
                className="access-btn-ghost"
                onClick={() => setConfirmLeave(false)}
              >
                Continue editing
              </button>
              <button
                type="button"
                className="access-btn-primary"
                onClick={() => void discardAndSwitch()}
              >
                Discard changes
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
