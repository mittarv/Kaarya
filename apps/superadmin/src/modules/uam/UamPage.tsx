import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import PasswordInput from "../../ui/PasswordInput";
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

const panelChoices = adminNav.map((item) => ({
  id: item.id,
  label: item.label,
  description: item.description,
  Icon: item.Icon,
}));

const displayName = (row: StaffRow) =>
  `${row.user.firstName} ${row.user.lastName}`.trim() || row.user.email;

const samePanels = (left: string[], right: string[]) =>
  [...left].toSorted().join("|") === [...right].toSorted().join("|");

const togglePanel = (currentPanels: string[], id: string) =>
  currentPanels.includes(id)
    ? currentPanels.filter((panel) => panel !== id)
    : [...currentPanels, id];

const panelCountLabel = (count: number, all = false) => {
  if (all) return `All ${panelChoices.length} panels`;
  return `${count} of ${panelChoices.length} panels`;
};

const firstMemberId = (list: StaffRow[]) => list.find((row) => !row.isOwner)?.id ?? null;

export default function UamPage() {
  const { setNotice, setError } = usePlatform();
  const current = readUser();
  const canManage = Boolean(current?.isInstanceOwner);
  const [rows, setRows] = useState<StaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [panels, setPanels] = useState<string[]>(["overview"]);
  const [editPanels, setEditPanels] = useState<string[]>([]);
  const [confirmRemove, setConfirmRemove] = useState<StaffRow | null>(null);
  const [saving, setSaving] = useState(false);

  const members = useMemo(() => rows.filter((row) => !row.isOwner), [rows]);

  const reload = useCallback(async () => {
    const body = await api<{ success: true; data: StaffRow[] }>("/api/platform/staff");
    setRows(body.data);
    return body.data;
  }, []);

  useEffect(() => {
    void reload()
      .then((data) => {
        setSelectedId((currentId) => {
          if (currentId && data.some((row) => row.id === currentId && !row.isOwner)) {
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

  const onAdd = submitHandler(async () => {
    const addedEmail = email.toLowerCase().trim();
    const body = await api<{ success: true; message?: string; data: StaffRow }>(
      "/api/platform/staff",
      {
        method: "POST",
        body: JSON.stringify({
          email: addedEmail,
          password,
          firstName: firstName.trim() || undefined,
          lastName: lastName.trim() || undefined,
          panels,
        }),
      },
    );
    setAdding(false);
    setEmail("");
    setPassword("");
    setFirstName("");
    setLastName("");
    setPanels(["overview"]);
    setNotice(
      body.message || "Member added. They can sign in at /superadmin with email and password.",
    );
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
        title="UAM"
        description="Add organization admins and choose which panels they can see."
        actions={
          canManage ? (
            <Button type="button" className="admin-btn-primary" onClick={() => setAdding(true)}>
              <IconUserPlus width={15} height={15} />
              Add member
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
              <label className="uam-search">
                <IconSearch width={16} height={16} />
                <span className="sr-only">Search members</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search members…"
                />
              </label>
            </div>
            <div className="uam-member-list" role="tablist" aria-label="Organization admins">
              {loading ? <p className="admin-loading">Loading members…</p> : null}
              {!loading && visible.length === 0 ? (
                <p className="uam-empty">{needle ? "No matching members." : "No members yet."}</p>
              ) : null}
              {visible.map((row) => (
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
                      <span>{displayName(row)}</span>
                    </strong>
                    <small>{row.user.email}</small>
                  </span>
                  <span className="uam-member-meta">
                    <span className="uam-member-panels">
                      {row.user.instancePanels.length === 1
                        ? "1 panel"
                        : `${row.user.instancePanels.length} panels`}
                    </span>
                  </span>
                </button>
              ))}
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
                        <span className="admin-badge is-success">Superadmin</span>
                      ) : (
                        <span className="admin-badge is-neutral">Member</span>
                      )}
                    </div>
                    <p className="uam-detail-email">{selected.user.email}</p>
                    <p className="uam-detail-lede">
                      {selected.isOwner
                        ? "This account can open every panel in organization admin."
                        : "Choose which panels this account can open."}
                    </p>
                  </div>
                </div>

                <div className="uam-section">
                  <div className="uam-section-head">
                    <h3>Panel access</h3>
                    <p>
                      {selected.isOwner
                        ? panelCountLabel(panelChoices.length, true)
                        : panelCountLabel(editPanels.length)}
                    </p>
                  </div>
                  <PanelPicker
                    value={selected.isOwner ? panelChoices.map((item) => item.id) : editPanels}
                    onChange={setEditPanels}
                    disabled={selected.isOwner || !canManage}
                  />
                </div>

                {selected.isOwner || !canManage ? null : (
                  <div className="uam-detail-foot">
                    {selected.user.id === current?.id ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        className="uam-remove-btn"
                        onClick={() => setConfirmRemove(selected)}
                      >
                        <IconTrash width={15} height={15} />
                        Remove access
                      </Button>
                    )}
                    <span className="uam-detail-spacer" />
                    {dirty ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setEditPanels(selected.user.instancePanels)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          className="admin-btn-primary"
                          disabled={saving || editPanels.length === 0}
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
                <p>
                  {members.length
                    ? "Pick someone on the left to review or change the panels they can open."
                    : "The Superadmin already has every panel, so that account is not listed. Add a member to grant limited access."}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      {adding ? (
        <AdminModal
          title="Add organization admin"
          subtitle="They sign in at /superadmin with this email and password."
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
            <label className="admin-field">
              <span>Password</span>
              <PasswordInput
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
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
                <h3>Panel access</h3>
                <p>{panelCountLabel(panels.length)}</p>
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
    <div className="uam-panel-list">
      {panelChoices.map((item) => {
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
            <span className="uam-panel-icon">
              <item.Icon width={16} height={16} />
            </span>
            <span className="uam-panel-copy">
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </span>
            <span className="uam-panel-controls">
              {disabled ? <IconLock width={14} height={14} className="uam-panel-lock" /> : null}
              <span className="uam-switch" aria-hidden="true" />
            </span>
          </label>
        );
      })}
    </div>
  );
}
