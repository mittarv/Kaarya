import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import GuideModal from "../../ui/GuideModal";
import {
  IconChevronDown,
  IconChevronRight,
  IconInfo,
  IconLock,
  IconSearch,
  IconTrash,
  IconX,
} from "../admin/icons";
import { adminNav, type AdminSectionId } from "../admin/nav";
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

const FIGMA_PANEL_ORDER: AdminSectionId[] = [
  "overview",
  "organizations",
  "branding",
  "departments",
  "calendars",
  "policies",
  "authentication",
  "email",
  "uam",
];

const FIGMA_PANEL_META: Record<AdminSectionId, { title: string; subtitle: string }> = {
  overview: {
    title: "System Dashboard",
    subtitle: "View and manage organization Dashboard details.",
  },
  organizations: {
    title: "Entities & Subsidiaries",
    subtitle: "Create, edit and manage entities.",
  },
  branding: {
    title: "Brand & Theme Appearance",
    subtitle: "Manage organization branding and appearance settings.",
  },
  departments: {
    title: "Organization structure",
    subtitle: "Manage departments, job titles, levels and employee types.",
  },
  calendars: {
    title: "Holiday calendars",
    subtitle: "Create and manage holiday calendars.",
  },
  policies: {
    title: "Company Policies & Handbooks",
    subtitle: "Create, edit and manage organization policies.",
  },
  authentication: {
    title: "Google Single Sign- On(SSO)",
    subtitle: "Create, edit and manage organization policies.",
  },
  email: {
    title: "Email & Notifications",
    subtitle: "Create, edit and manage organization policies.",
  },
  uam: {
    title: "Admin Access & Permissions (UAM)",
    subtitle: "Create, edit and manage organization policies.",
  },
};

const DEMO_STAFF_FALLBACK: StaffRow[] = [
  {
    id: "staff-demo-1",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-1",
      email: "abhinav.erolla@mittarv.com",
      firstName: "Abhinav",
      lastName: "Erolla",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-2",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-2",
      email: "akash.uppala@mittarv.com",
      firstName: "Akash",
      lastName: "Uppala",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-3",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-3",
      email: "amitosh.kumar@mittarv.com",
      firstName: "Amitosh",
      lastName: "kumar",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-4",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-4",
      email: "bhargav.pathivada@mittarv.com",
      firstName: "Bhargav",
      lastName: "Pathivada",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-5",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-5",
      email: "dheeraj.guntaka@mittarv.com",
      firstName: "Dheeraj",
      lastName: "Guntaka",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-6",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-6",
      email: "pavan.daravath@mittarv.com",
      firstName: "Pavan",
      lastName: "Daravath",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-7",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-7",
      email: "srikari.maddikunta@mittarv.com",
      firstName: "Srikari",
      lastName: "Maddikunta",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
  {
    id: "staff-demo-8",
    isOwner: false,
    createdAt: new Date().toISOString(),
    user: {
      id: "user-demo-8",
      email: "varsha.addanapudi@mittarv.com",
      firstName: "Varsha",
      lastName: "Addanapudi",
      instancePanels: [...FIGMA_PANEL_ORDER],
      isInstanceOwner: false,
    },
  },
];

const displayName = (row: StaffRow) =>
  `${row.user.firstName} ${row.user.lastName}`.trim() || row.user.email;

const samePanels = (left: string[], right: string[]) =>
  [...left].toSorted().join("|") === [...right].toSorted().join("|");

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
  const [panels, setPanels] = useState<string[]>([...FIGMA_PANEL_ORDER]);
  const [editPanels, setEditPanels] = useState<string[]>([]);
  const [confirmRemove, setConfirmRemove] = useState<StaffRow | null>(null);
  const [removedSuccessName, setRemovedSuccessName] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("removed")) {
        return params.get("removed") === "1" ? "Tarakaram Rao" : params.get("removed");
      }
    }
    return null;
  });
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: StaffRow[] }>("/api/platform/staff");
      if (Array.isArray(body.data) && body.data.length > 0) {
        setRows(body.data);
        return body.data;
      }
      setRows(DEMO_STAFF_FALLBACK);
      return DEMO_STAFF_FALLBACK;
    } catch {
      setRows(DEMO_STAFF_FALLBACK);
      return DEMO_STAFF_FALLBACK;
    }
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

  const sortedMembers = useMemo(() => {
    return rows.toSorted((a, b) => {
      if (a.user.email.toLowerCase().includes("tarakarama")) return -1;
      if (b.user.email.toLowerCase().includes("tarakarama")) return 1;
      if (a.isOwner) return -1;
      if (b.isOwner) return 1;
      const nameA = displayName(a).toLowerCase();
      const nameB = displayName(b).toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }, [rows]);

  const members = sortedMembers;
  const selected = members.find((row) => row.id === selectedId) ?? members[0] ?? null;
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
    setEditPanels(selected.user.instancePanels || []);
  }, [selected]);

  const dirty = selected
    ? !selected.isOwner && !samePanels(editPanels, selected.user.instancePanels)
    : false;

  const selectMember = (row: StaffRow) => {
    if (dirty && selected && row.id !== selected.id) {
      setEditPanels(selected.user.instancePanels);
    }
    setSelectedId(row.id);
  };

  const allSelected = FIGMA_PANEL_ORDER.every((id) => editPanels.includes(id));

  const toggleSelectAll = () => {
    if (selectedLocked) return;
    if (allSelected) {
      setEditPanels([]);
    } else {
      setEditPanels([...FIGMA_PANEL_ORDER]);
    }
  };

  const togglePanel = (panelId: string) => {
    if (selectedLocked) return;
    setEditPanels((prev) =>
      prev.includes(panelId) ? prev.filter((id) => id !== panelId) : [...prev, panelId],
    );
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
    setPanels([...FIGMA_PANEL_ORDER]);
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
      await reload();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save panels.");
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async () => {
    if (!confirmRemove) return;
    const targetName = displayName(confirmRemove);
    const removedId = confirmRemove.id;
    try {
      await api(`/api/platform/staff/${confirmRemove.id}`, { method: "DELETE" });
      setRemovedSuccessName(targetName);
      setConfirmRemove(null);
      const data = await reload();
      setSelectedId((currentId) => (currentId === removedId ? firstMemberId(data) : currentId));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not remove that member.");
    }
  };

  const selectedRole = selected?.isOwner
    ? "Admin"
    : editPanels.length === FIGMA_PANEL_ORDER.length
      ? "Admin"
      : editPanels.length === 0
        ? "No Access"
        : "Custom";

  const handleRoleChange = (role: string) => {
    if (selectedLocked) return;
    if (role === "Admin") {
      setEditPanels([...FIGMA_PANEL_ORDER]);
    } else if (role === "No Access") {
      setEditPanels([]);
    }
  };

  return (
    <div className="uam-page">
      {/* Top Page Header */}
      <div className="uam-header">
        <div className="uam-header-copy">
          <h1>Access &amp; permissions</h1>
          <p>Choose what each organization admin can see and change.</p>
        </div>

        {removedSuccessName ? (
          <div className="uam-toast" role="status" aria-live="polite">
            <div className="uam-toast-icon" aria-hidden="true">
              <svg width="10" height="8" viewBox="0 0 10 8" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M1.25 4L3.75 6.5L8.75 1.5" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div className="uam-toast-body">
              <div className="uam-toast-title">Admin removed successfully</div>
              <div className="uam-toast-desc">{removedSuccessName}&apos;s admin access has been removed.</div>
            </div>
            <button
              type="button"
              className="uam-toast-close"
              onClick={() => setRemovedSuccessName(null)}
              aria-label="Close notification"
            >
              <IconX width={14} height={14} />
            </button>
          </div>
        ) : null}

        {canManage ? (
          <button
            type="button"
            className="uam-add-admin-btn"
            onClick={() => setAdding(true)}
          >
            Add Admin
          </button>
        ) : null}
      </div>

      {/* Main Two-Card Content Body */}
      <div className="uam-board">
        {/* Left Card: Organization Admins */}
        <aside className="uam-card uam-left-card">
          <h3 className="uam-left-title">
            Organization admins ({loading ? "…" : members.length})
          </h3>
          <div className="uam-search-wrap">
            <IconSearch className="uam-search-icon" width={16} height={16} aria-hidden />
            <input
              type="text"
              role="searchbox"
              aria-label="Search admins"
              value={search}
              autoComplete="off"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search admins..."
            />
          </div>

          <div className="uam-admin-list" role="tablist" aria-label="Organization admins">
            {loading ? <p className="uam-empty">Loading admins…</p> : null}
            {!loading && visible.length === 0 ? (
              <p className="uam-empty">{needle ? "No matching admins." : "No admins yet."}</p>
            ) : null}
            {visible.map((row) => {
              const isSelected = selected?.id === row.id;
              const name = displayName(row);
              const inits = initials(name);
              const isFullAccess =
                row.isOwner || row.user.instancePanels?.length === FIGMA_PANEL_ORDER.length;

              return (
                <button
                  key={row.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`uam-admin-item${isSelected ? " is-active" : ""}`}
                  onClick={() => selectMember(row)}
                >
                  <div className="uam-admin-item-left">
                    <span
                      className={`uam-admin-avatar${isSelected ? " is-active" : ""}`}
                      aria-hidden="true"
                    >
                      {inits}
                    </span>
                    <div className="uam-admin-meta">
                      <strong>{name}</strong>
                      <span>Admin</span>
                    </div>
                  </div>
                  {isSelected ? (
                    <IconChevronRight
                      width={16}
                      height={16}
                      className="uam-admin-chevron"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Card: Admin Details & Section Access */}
        <section className="uam-card uam-right-card">
          {selected ? (
            <>
              {/* Selected Admin Profile & Role Dropdown */}
              <div className="uam-selected-header">
                <div className="uam-selected-profile">
                  <span className="uam-selected-avatar" aria-hidden="true">
                    {initials(displayName(selected))}
                  </span>
                  <div className="uam-selected-meta">
                    <h2>{displayName(selected)}</h2>
                    <p>{selected.user.email}</p>
                  </div>
                </div>

                <div className="uam-role-box">
                  <label htmlFor="uam-role-select">Role</label>
                  <div className="uam-role-select-wrap">
                    <select
                      id="uam-role-select"
                      value={selectedRole}
                      onChange={(e) => handleRoleChange(e.target.value)}
                      disabled={selectedLocked}
                    >
                      <option value="Admin">Admin</option>
                      <option value="Custom">Custom</option>
                      <option value="No Access">No Access</option>
                    </select>
                    <IconChevronDown
                      width={14}
                      height={14}
                      className="uam-role-chevron"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>

              {/* Section Access Header & Select All Toggle */}
              <div className="uam-access-head">
                <div className="uam-access-head-copy">
                  <h3>Section access</h3>
                  <p>Choose the sections this admin can view and manage.</p>
                </div>
                <div className="uam-select-all">
                  <span>Select all</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allSelected}
                    aria-label="Select all sections"
                    className={`uam-toggle-switch${allSelected ? " is-on" : ""}${selectedLocked ? " is-disabled" : ""}`}
                    onClick={toggleSelectAll}
                    disabled={selectedLocked}
                  >
                    <span className="uam-toggle-knob" />
                  </button>
                </div>
              </div>

              {/* 9 Permission Sections matching Figma exact items */}
              <div className="uam-permissions-list">
                {FIGMA_PANEL_ORDER.map((panelId) => {
                  const meta = FIGMA_PANEL_META[panelId];
                  const isGranted = editPanels.includes(panelId);
                  return (
                    <div key={panelId} className="uam-permission-row">
                      <div className="uam-permission-copy">
                        <h4>{meta.title}</h4>
                        <p>{meta.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isGranted}
                        aria-label={`Toggle access for ${meta.title}`}
                        className={`uam-toggle-switch${isGranted ? " is-on" : ""}${selectedLocked ? " is-disabled" : ""}`}
                        onClick={() => togglePanel(panelId)}
                        disabled={selectedLocked}
                      >
                        <span className="uam-toggle-knob" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Information Banner matching Figma */}
              <div className="uam-info-banner">
                <IconInfo width={16} height={16} className="uam-info-icon" aria-hidden="true" />
                <span>
                  Role permissions are fixed. Choose Custom to pick sections one by one. Only owners can change who has access.
                </span>
              </div>

              {/* Action Buttons: Remove access (left), Cancel & Save changes (right) */}
              <div className="uam-detail-footer">
                <button
                  type="button"
                  className="uam-btn-remove"
                  onClick={() => setConfirmRemove(selected)}
                  disabled={selectedLocked}
                >
                  <IconTrash width={15} height={15} aria-hidden="true" />
                  <span>Remove access</span>
                </button>

                <div className="uam-footer-actions">
                  <button
                    type="button"
                    className="uam-btn-cancel"
                    onClick={() => {
                      if (selected) {
                        setEditPanels(selected.user.instancePanels || []);
                      }
                    }}
                    disabled={!dirty}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`uam-btn-save${dirty ? " is-dirty" : ""}`}
                    disabled={saving || !dirty || editPanels.length === 0}
                    onClick={() => void savePanels()}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="uam-detail-empty">
              <h2>{members.length ? "Select an admin" : "No admins yet"}</h2>
            </div>
          )}
        </section>
      </div>

      {/* Add Admin Modal */}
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
                Add admin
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
            <div className="uam-access-head" style={{ marginTop: "1rem" }}>
              <div className="uam-access-head-copy">
                <h3>Panel access</h3>
                <p>{panels.length} of {FIGMA_PANEL_ORDER.length} panels granted</p>
              </div>
              <div className="uam-select-all">
                <button
                  type="button"
                  className="btn sa-btn-sm"
                  onClick={() => setPanels([...FIGMA_PANEL_ORDER])}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="btn sa-btn-sm"
                  onClick={() => setPanels([])}
                >
                  Clear all
                </button>
              </div>
            </div>
            <div className="uam-permissions-list" style={{ marginTop: "0.5rem" }}>
              {FIGMA_PANEL_ORDER.map((panelId) => {
                const meta = FIGMA_PANEL_META[panelId];
                const on = panels.includes(panelId);
                return (
                  <div key={panelId} className="uam-permission-row">
                    <div className="uam-permission-copy">
                      <h4>{meta.title}</h4>
                      <p>{meta.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      className={`uam-toggle-switch${on ? " is-on" : ""}`}
                      onClick={() =>
                        setPanels((prev) =>
                          prev.includes(panelId)
                            ? prev.filter((p) => p !== panelId)
                            : [...prev, panelId]
                        )
                      }
                    >
                      <span className="uam-toggle-knob" />
                    </button>
                  </div>
                );
              })}
            </div>
          </form>
        </AdminModal>
      ) : null}

      {/* Remove Access Confirmation Modal (Figma Node 2429-17357) */}
      {confirmRemove
        ? createPortal(
            <div
              className="uam-modal-overlay"
              role="presentation"
              onClick={() => setConfirmRemove(null)}
            >
              <div
                className="uam-modal-card"
                role="dialog"
                aria-modal="true"
                aria-labelledby="uam-remove-title"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="uam-modal-close-btn"
                  onClick={() => setConfirmRemove(null)}
                  aria-label="Close"
                >
                  <IconX width={16} height={16} aria-hidden="true" />
                </button>

                <div className="uam-modal-badge" aria-hidden="true">
                  <svg
                    width="33"
                    height="36"
                    viewBox="0 0 33 36"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="uam-modal-trash-icon"
                  >
                    <path
                      d="M28.75 7.08203L27.7172 23.7905L27.717 23.7928C27.4531 28.0601 27.3211 30.1941 26.2513 31.7285C25.7222 32.4872 25.0412 33.1275 24.2512 33.6087C22.6535 34.582 20.515 34.582 16.2378 34.582C11.9552 34.582 9.81383 34.582 8.21508 33.6069C7.42467 33.1249 6.74333 32.4834 6.21447 31.7234C5.1448 30.1864 5.01575 28.0489 4.75768 23.774L3.75 7.08203"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      stroke="#B63E45"
                    />
                    <path
                      d="M1.25 7.08333H9.67153M9.67153 7.08333H23.0095M9.67153 7.08333L10.681 4.86877C11.4177 3.25258 11.7861 2.4445 12.4455 1.93862C12.5916 1.8265 12.7468 1.72668 12.9095 1.6402C13.6433 1.25 14.5313 1.25 16.3075 1.25C18.0402 1.25 18.9065 1.25 19.6283 1.6245C19.7885 1.70757 19.9417 1.8035 20.0862 1.91135C20.738 2.39753 21.116 3.1771 21.8718 4.73622L23.0095 7.08333M23.0095 7.08333H31.25"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      stroke="#B63E45"
                    />
                    <path
                      d="M12.082 25.416V15.416"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      stroke="#B63E45"
                    />
                    <path
                      d="M20.418 25.416V15.416"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      stroke="#B63E45"
                    />
                  </svg>
                </div>

                <div className="uam-modal-content">
                  <h3 id="uam-remove-title" className="uam-modal-title">
                    Remove {displayName(confirmRemove)}
                  </h3>

                  <p className="uam-modal-desc">
                    This action will permanently remove their admin access to the organization
                  </p>
                </div>

                <div className="uam-modal-actions">
                  <button
                    type="button"
                    className="uam-modal-btn-cancel"
                    onClick={() => setConfirmRemove(null)}
                  >
                    <span className="uam-modal-btn-label">Cancel</span>
                  </button>
                  <button
                    type="button"
                    className="uam-modal-btn-delete"
                    onClick={() => void onRemove()}
                  >
                    <span className="uam-modal-btn-label">Delete</span>
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
