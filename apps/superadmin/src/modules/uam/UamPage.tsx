import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import GuideModal from "../../ui/GuideModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconLock, IconSearch, IconTrash, IconUserPlus } from "../admin/icons";
import { adminNav } from "../admin/nav";
import { usePlatform } from "../admin/PlatformContext";
import { initials } from "../admin/utils";

type StaffRow = {
  id: string;
  isOwner: boolean;
  createdAt: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    instancePanels: string[];
    isInstanceOwner: boolean;
  };
};

const PANEL_FRIENDLY_META: Record<string, { title: string; subtitle: string; category: string }> = {
  overview: {
    title: "System Dashboard",
    subtitle: "View organization-wide metrics, system status, and live platform activity.",
    category: "General & Overview",
  },
  organizations: {
    title: "Entities & Subsidiaries",
    subtitle: "Manage company entities, legal business units, and entity-specific configurations.",
    category: "Organization Setup",
  },
  departments: {
    title: "Entity Structure & Catalog",
    subtitle: "Manage departments, job titles, seniority levels, and employee types.",
    category: "Organization Setup",
  },
  policies: {
    title: "Company Policies & Handbooks",
    subtitle: "Upload and publish company-wide policies, handbooks, and compliance documents.",
    category: "Organization Setup",
  },
  calendars: {
    title: "Holiday Calendars",
    subtitle: "Set up company holiday schedules for different countries and operating years.",
    category: "Organization Setup",
  },
  email: {
    title: "Email & Notifications (SMTP)",
    subtitle: "Configure outgoing email server for invite links, alerts, and system notices.",
    category: "System Configuration & Security",
  },
  authentication: {
    title: "Google Single Sign-On (SSO)",
    subtitle: "Manage Google authentication for seamless, secure sign-in across all workspaces.",
    category: "System Configuration & Security",
  },
  branding: {
    title: "Brand & Theme Appearance",
    subtitle: "Customize platform brand colors, logos, and UI theme across all workspaces.",
    category: "System Configuration & Security",
  },
  uam: {
    title: "Admin Access & Permissions (UAM)",
    subtitle:
      "Invite platform administrators and control who has access to which superadmin panels.",
    category: "System Configuration & Security",
  },
};

const PANEL_CATEGORIES = [
  "General & Overview",
  "Organization Setup",
  "System Configuration & Security",
] as const;

const panelChoices = adminNav.map((item) => {
  const meta = PANEL_FRIENDLY_META[item.id];
  return {
    id: item.id,
    label: meta?.title || item.label,
    description: meta?.subtitle || item.description,
    category: meta?.category || "General & Overview",
    Icon: item.Icon,
  };
});

const displayName = (row: StaffRow) =>
  `${row.user.firstName} ${row.user.lastName}`.trim() || row.user.email;

const samePanels = (left: string[], right: string[]) =>
  [...left].toSorted().join("|") === [...right].toSorted().join("|");

const togglePanel = (currentPanels: string[], id: string) =>
  currentPanels.includes(id)
    ? currentPanels.filter((panel) => panel !== id)
    : [...currentPanels, id];

const panelCountLabel = (count: number, all = false) => {
  if (all) return `All ${panelChoices.length} panels granted`;
  return `${count} of ${panelChoices.length} panels granted`;
};

const firstMemberId = (list: StaffRow[]) => list[0]?.id ?? null;

export default function UamPage() {
  const { setNotice, setError } = usePlatform();
  const current = readUser();
  const canManage = Boolean(current?.isInstanceOwner || current?.instancePanels?.includes("uam"));
  const [rows, setRows] = useState<StaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [panels, setPanels] = useState<string[]>(["overview"]);
  const [editPanels, setEditPanels] = useState<string[]>([]);
  const [editingAccess, setEditingAccess] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<StaffRow | null>(null);
  const [saving, setSaving] = useState(false);

  const sortedMembers = useMemo(() => {
    return rows.toSorted((a, b) => {
      if (a.isOwner) return -1;
      if (b.isOwner) return 1;
      const nameA = displayName(a).toLowerCase();
      const nameB = displayName(b).toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }, [rows]);

  const members = sortedMembers;

  const reload = useCallback(async () => {
    const body = await api<{ success: true; data: StaffRow[] }>("/api/platform/staff");
    setRows(body.data);
    return body.data;
  }, []);

  useEffect(() => {
    void reload()
      .then((data) => {
        setSelectedId((currentId) => {
          if (currentId && data.some((row) => row.id === currentId)) {
            return currentId;
          }
          return firstMemberId(data);
        });
      })
      .catch((error: unknown) => {
        setError(error instanceof Error ? error.message : "Could not load UAM.");
      })
      .finally(() => setLoading(false));
  }, [reload, setError]);

  const selected = members.find((row) => row.id === selectedId) ?? null;
  const selectedIsSelf = Boolean(selected && selected.user.id === current?.id);
  const selectedLocked = !selected || selected.isOwner || selectedIsSelf || !canManage;
  const needle = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      members.filter((row) => {
        if (!needle) return true;
        return [displayName(row), row.user.email].some((value) =>
          value.toLowerCase().includes(needle),
        );
      }),
    [needle, members],
  );

  useEffect(() => {
    if (!selected) return;
    setEditPanels(selected.user.instancePanels);
    setEditingAccess(false);
  }, [selected]);

  const dirty = selected
    ? !selected.isOwner && !samePanels(editPanels, selected.user.instancePanels)
    : false;

  const selectMember = (row: StaffRow) => {
    if (dirty && selected && row.id !== selected.id) {
      setEditPanels(selected.user.instancePanels);
    }
    setEditingAccess(false);
    setSelectedId(row.id);
  };

  const onAdd = submitHandler(async () => {
    const addedEmail = email.toLowerCase().trim();
    const body = await api<{ success: true; message?: string; data: StaffRow }>(
      "/api/platform/staff",
      {
        method: "POST",
        body: JSON.stringify({
          email: addedEmail,
          firstName: firstName.trim() || undefined,
          lastName: lastName.trim() || undefined,
          panels,
        }),
      },
    );
    setAdding(false);
    setEmail("");
    setFirstName("");
    setLastName("");
    setPanels(["overview"]);
    setNotice(body.message || "Member added. They can sign in at /superadmin with Google.");
    const data = await reload();
    const created = data.find((row) => row.user.email === addedEmail && !row.isOwner);
    if (created) setSelectedId(created.id);
  }, setError);

  const savePanels = async () => {
    if (!selected || selected.isOwner) return;
    setError("");
    setSaving(true);
    try {
      await api(`/api/platform/staff/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ panels: editPanels }),
      });
      setNotice("Panel access updated.");
      setEditingAccess(false);
      await reload();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save panels.");
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async () => {
    if (!confirmRemove) return;
    try {
      await api(`/api/platform/staff/${confirmRemove.id}`, { method: "DELETE" });
      setNotice("Member access removed.");
      const removedId = confirmRemove.id;
      setConfirmRemove(null);
      const data = await reload();
      setSelectedId((currentId) => (currentId === removedId ? firstMemberId(data) : currentId));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not remove that member.");
    }
  };

  return (
    <div className="uam-page">
      <AdminPageHeader
        title="Access & permissions"
        actions={
          canManage ? (
            <Button type="button" className="admin-btn-primary" onClick={() => setAdding(true)}>
              <IconUserPlus width={15} height={15} />
              Add admin
            </Button>
          ) : null
        }
      />

      <div className="admin-page-body">
        <div className="admin-card uam-board">
          <aside className="uam-pane">
            <div className="uam-pane-tools">
              <p className="uam-pane-count">
                {loading
                  ? "Members"
                  : `${members.length} ${members.length === 1 ? "member" : "members"}`}
              </p>
              <div className="uam-search">
                <IconSearch width={16} height={16} aria-hidden />
                <input
                  type="text"
                  role="searchbox"
                  aria-label="Search members"
                  value={search}
                  autoComplete="off"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search members…"
                />
              </div>
            </div>
            <div className="uam-member-list" role="tablist" aria-label="Organization admins">
              {loading ? <p className="admin-loading">Loading members…</p> : null}
              {!loading && visible.length === 0 ? (
                <p className="uam-empty">{needle ? "No matching members." : "No members yet."}</p>
              ) : null}
              {visible.map((row) => {
                const hasName = Boolean(row.user.firstName?.trim() || row.user.lastName?.trim());
                const name = hasName
                  ? `${row.user.firstName} ${row.user.lastName}`.trim()
                  : row.user.email;
                const panelCount = row.isOwner
                  ? panelChoices.length
                  : row.user.instancePanels.length;

                return (
                  <button
                    key={row.id}
                    type="button"
                    role="tab"
                    aria-selected={selected?.id === row.id}
                    className={`uam-member${selected?.id === row.id ? " is-active" : ""}`}
                    onClick={() => selectMember(row)}
                  >
                    <span className="uam-avatar" aria-hidden="true">
                      {initials(displayName(row))}
                    </span>
                    <span className="uam-member-copy">
                      <strong>
                        <span>{name}</span>
                        {row.isOwner ? <em>Owner</em> : null}
                      </strong>
                      <small>
                        {hasName
                          ? row.user.email
                          : row.isOwner
                            ? "Primary Superadmin"
                            : "Administrator"}
                      </small>
                    </span>
                    <span className="uam-member-meta">
                      {row.isOwner ? (
                        <span className="admin-badge is-success">Full Access</span>
                      ) : (
                        <span className="uam-member-panels">
                          {panelCount === panelChoices.length
                            ? "Full Access"
                            : `${panelCount} panels`}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="uam-detail">
            {selected ? (
              <>
                <div className="uam-detail-head">
                  <span className="uam-avatar is-lg" aria-hidden="true">
                    {initials(displayName(selected))}
                  </span>
                  <div className="uam-detail-copy">
                    <div className="uam-detail-title">
                      <h2>{displayName(selected)}</h2>
                      {selected.isOwner ? (
                        <span className="admin-badge is-success">Superadmin Owner</span>
                      ) : selected.user.isInstanceOwner ? (
                        <span className="admin-badge is-success">Superadmin</span>
                      ) : (
                        <span className="admin-badge is-neutral">Administrator</span>
                      )}
                    </div>
                    <p className="uam-detail-email">{selected.user.email}</p>
                    <p className="uam-detail-lede">
                      {selected.isOwner
                        ? "The primary superadmin owner has permanent access across all platform and organization panels."
                        : selectedIsSelf
                          ? "Another admin with Access & Permissions can modify your panel access."
                          : "Choose which platform panels this administrator is authorized to access."}
                    </p>
                  </div>
                </div>

                <div className="uam-section">
                  <div className="uam-section-head">
                    <div className="uam-section-head-copy">
                      <h3>Panel access</h3>
                      <p>
                        {selected.isOwner
                          ? panelCountLabel(panelChoices.length, true)
                          : panelCountLabel(editPanels.length)}
                      </p>
                    </div>
                    {editingAccess ? (
                      <div className="uam-bulk-actions">
                        <button
                          type="button"
                          className="btn sa-btn-sm"
                          onClick={() => setEditPanels(panelChoices.map((item) => item.id))}
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          className="btn sa-btn-sm"
                          onClick={() => setEditPanels([])}
                        >
                          Clear all
                        </button>
                      </div>
                    ) : !selectedLocked ? (
                      <div className="uam-bulk-actions">
                        <Button
                          type="button"
                          className="admin-btn-primary"
                          onClick={() => setEditingAccess(true)}
                        >
                          Edit
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  {editingAccess ? (
                    <PanelPicker value={editPanels} onChange={setEditPanels} />
                  ) : (
                    <AccessSummary
                      panels={selected.isOwner ? panelChoices.map((item) => item.id) : editPanels}
                    />
                  )}
                </div>

                {selectedLocked ? null : (
                  <div className="uam-detail-foot">
                    <Button
                      type="button"
                      variant="ghost"
                      className="uam-remove-btn"
                      onClick={() => setConfirmRemove(selected)}
                    >
                      <IconTrash width={15} height={15} />
                      Remove access
                    </Button>
                    <span className="uam-detail-spacer" />
                    {editingAccess ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setEditPanels(selected.user.instancePanels);
                            setEditingAccess(false);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          className="admin-btn-primary"
                          disabled={saving || !dirty || editPanels.length === 0}
                          onClick={() => void savePanels()}
                        >
                          {saving ? "Saving…" : "Save panels"}
                        </Button>
                      </>
                    ) : null}
                  </div>
                )}
              </>
            ) : (
              <div className="uam-detail-empty">
                <h2>{members.length ? "Select a member" : "No members yet"}</h2>
              </div>
            )}
          </section>
        </div>
      </div>

      {adding ? (
        <AdminModal
          title="Add Organization admin"
          subtitle="They sign in at /superadmin with Google using this email."
          size="lg"
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="uam-add-form"
                className="admin-btn-primary"
                disabled={panels.length === 0}
              >
                Add member
              </Button>
            </>
          }
        >
          <form id="uam-add-form" className="uam-add-form" onSubmit={onAdd}>
            <label className="admin-field">
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="off"
              />
            </label>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>First name</span>
                <input value={firstName} onChange={(event) => setFirstName(event.target.value)} />
              </label>
              <label className="admin-field">
                <span>Last name</span>
                <input value={lastName} onChange={(event) => setLastName(event.target.value)} />
              </label>
            </div>
            <div className="uam-section">
              <div className="uam-section-head">
                <div className="uam-section-head-copy">
                  <h3>Panel access</h3>
                  <p>{panelCountLabel(panels.length)}</p>
                </div>
                <div className="uam-bulk-actions">
                  <button
                    type="button"
                    className="btn sa-btn-sm"
                    onClick={() => setPanels(panelChoices.map((item) => item.id))}
                  >
                    Select all
                  </button>
                  <button type="button" className="btn sa-btn-sm" onClick={() => setPanels([])}>
                    Clear all
                  </button>
                </div>
              </div>
              <PanelPicker value={panels} onChange={setPanels} />
            </div>
          </form>
        </AdminModal>
      ) : null}

      {confirmRemove ? (
        <GuideModal
          title={`Remove ${displayName(confirmRemove)}?`}
          onClose={() => setConfirmRemove(null)}
          confirmLabel={null}
        >
          <p>They will no longer be able to sign in at /superadmin.</p>
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={() => setConfirmRemove(null)}>
              Cancel
            </Button>
            <Button type="button" className="admin-btn-danger" onClick={() => void onRemove()}>
              Remove access
            </Button>
          </div>
        </GuideModal>
      ) : null}
    </div>
  );
}

function AccessSummary({ panels }: { panels: string[] }) {
  const granted = panelChoices.filter((item) => panels.includes(item.id));
  if (!granted.length) {
    return <p className="uam-access-empty">No panels granted.</p>;
  }
  return (
    <ul className="uam-access-list">
      {granted.map((item) => (
        <li key={item.id}>
          <item.Icon width={16} height={16} aria-hidden />
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

function PanelPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="uam-panel-picker">
      {PANEL_CATEGORIES.map((category) => {
        const items = panelChoices.filter((c) => c.category === category);
        if (!items.length) return null;
        return (
          <div key={category} className="uam-panel-group">
            <h4 className="uam-panel-group-title">{category}</h4>
            <div className="uam-panel-list">
              {items.map((item) => {
                const on = value.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className={`uam-panel-row${on ? " is-on" : ""}${disabled ? " is-locked" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={disabled}
                      onChange={() => onChange(togglePanel(value, item.id))}
                    />
                    <span className="uam-panel-checkbox-custom" aria-hidden="true">
                      {on ? (
                        <svg
                          viewBox="0 0 16 16"
                          width="12"
                          height="12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="3 8.5 6.5 12 13 4" />
                        </svg>
                      ) : null}
                    </span>
                    <span className="uam-panel-icon">
                      <item.Icon width={16} height={16} />
                    </span>
                    <span className="uam-panel-copy">
                      <strong>{item.label}</strong>
                      <small>{item.description}</small>
                    </span>
                    <span className="uam-panel-controls">
                      {disabled ? (
                        <IconLock width={13} height={13} className="uam-panel-lock" />
                      ) : null}
                      <span className={`admin-badge ${on ? "is-success" : "is-neutral"}`}>
                        {on ? "Access Granted" : "No Access"}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
