import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { readLogoFile } from "../../lib/org";
import type { HrmsModule } from "../../lib/types";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import {
  adminDisplayName,
  initials,
  orgStatusLabel,
  uniqueEntityAdmins,
  type OrgRow,
} from "../admin/utils";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";
import EntityAdministratorPicker, { type AdminPickerValue } from "./EntityAdministratorPicker";
import EntityModulesSelector from "./EntityModulesSelector";

type Props = {
  org: OrgRow;
  orgs: OrgRow[];
  modules: HrmsModule[];
  actionBusy?: boolean;
  instanceGoogleConfigured: boolean;
  redirectUri: string;
  instanceRedirectUri: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
  onPauseAccess: () => void;
  onRestoreAccess: () => void;
  onRequestDelete: () => void;
};

const moduleIdsFromOrg = (org: OrgRow, catalog: HrmsModule[]) => {
  if (org.modules && org.modules.length > 0) {
    const orgMap = new Map(org.modules.map((m) => [m.moduleId, m.enabled]));
    const legacyTimeLeave = Boolean(orgMap.get("attendance") || orgMap.get("leave"));
    return catalog
      .filter((m) => {
        if (m.core) return true;
        if (m.id === "time_leave") {
          return orgMap.has("time_leave")
            ? orgMap.get("time_leave")
            : orgMap.has("attendance") || orgMap.has("leave")
              ? legacyTimeLeave
              : m.defaultEnabled;
        }
        return orgMap.has(m.id) ? orgMap.get(m.id) : m.defaultEnabled;
      })
      .map((m) => m.id);
  }
  return catalog.filter((m) => m.core || m.defaultEnabled).map((m) => m.id);
};

const calendarIdsFromOrg = (org: OrgRow) => {
  const attached = org.holidayCalendars ?? [];
  const defaults = attached.filter((row) => row.isDefault).map((row) => row.id);
  const rest = attached.filter((row) => !row.isDefault).map((row) => row.id);
  return [...defaults, ...rest];
};

const authFromOrg = (org: OrgRow): AuthMethodValue => ({
  googleLoginEnabled: Boolean(org.googleLoginEnabled),
  googleClientId: org.googleClientId ?? "",
  googleClientSecret: "",
});

export default function EditOrganizationModal({
  org,
  orgs,
  modules,
  actionBusy = false,
  instanceGoogleConfigured,
  redirectUri,
  instanceRedirectUri,
  onClose,
  onSaved,
  onError,
  onPauseAccess,
  onRestoreAccess,
  onRequestDelete,
}: Props) {
  const [name, setName] = useState(org.name);
  const [logoPreview, setLogoPreview] = useState<string | null>(org.logoUrl ?? null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [nameInvalid, setNameInvalid] = useState(false);
  const [holidayCalendarIds, setHolidayCalendarIds] = useState(() => calendarIdsFromOrg(org));
  const [selectedModuleIds, setSelectedModuleIds] = useState(() => moduleIdsFromOrg(org, modules));

  useEffect(() => {
    if (modules.length > 0) {
      setSelectedModuleIds((prev) => (prev.length === 0 ? moduleIdsFromOrg(org, modules) : prev));
    }
  }, [modules, org]);
  const [auth, setAuth] = useState(() => authFromOrg(org));
  const [savedAuth, setSavedAuth] = useState(() => authFromOrg(org));
  const [guide, setGuide] = useState<"google" | null>(null);
  const [editingAdmin, setEditingAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const admins = (org.memberships ?? []).map((row) => row.user).filter(Boolean);
  const pendingInvites = org.invites ?? [];
  const admin = admins[0];
  const allAdmins = useMemo(() => uniqueEntityAdmins(orgs), [orgs]);
  const currentAdminIds = useMemo(
    () => new Set(admins.map((item) => item.id).filter(Boolean)),
    [admins],
  );
  const adminPickFromOrg = (): AdminPickerValue =>
    admin?.id ? { mode: "existing", userId: admin.id } : { mode: "invite", email: "" };

  const [adminPick, setAdminPick] = useState<AdminPickerValue>(() => adminPickFromOrg());
  const [adminForm, setAdminForm] = useState({
    firstName: admin?.firstName ?? "",
    lastName: admin?.lastName ?? "",
    email: admin?.email ?? "",
  });
  const [section, setSection] = useState<
    "details" | "features" | "cal" | "sign" | "adm" | "danger"
  >("details");
  const [confirmReplaceAdmin, setConfirmReplaceAdmin] = useState(false);
  const [adminAssignment, setAdminAssignment] = useState<"replace" | "add">("replace");
  const [removingAdmin, setRemovingAdmin] = useState<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  } | null>(null);

  const initialModuleIds = useMemo(() => new Set(moduleIdsFromOrg(org, modules)), [org, modules]);
  const modulesChanged = useMemo(() => {
    if (selectedModuleIds.length !== initialModuleIds.size) return true;
    return selectedModuleIds.some((id) => !initialModuleIds.has(id));
  }, [selectedModuleIds, initialModuleIds]);

  useEffect(() => {
    setName(org.name);
    setLogoPreview(org.logoUrl ?? null);
    setLogoFile(null);
    setLogoRemoved(false);
    setNameInvalid(false);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setSelectedModuleIds(moduleIdsFromOrg(org, modules));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setGuide(null);
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminAssignment("replace");
    setAdminPick(adminPickFromOrg());
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  }, [org, modules]);

  const handlePickLogo = async (file: File) => {
    try {
      const dataUrl = await readLogoFile(file);
      setLogoFile(file);
      setLogoRemoved(false);
      setLogoPreview(dataUrl);
      onError("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not read that image.");
    }
  };

  const handleRemoveLogo = () => {
    setLogoFile(null);
    setLogoRemoved(Boolean(org.logoUrl) || Boolean(logoPreview));
    setLogoPreview(null);
  };

  const logoDirty = Boolean(logoFile) || (logoRemoved && Boolean(org.logoUrl));

  const enabled = new Set(org.modules?.filter((item) => item.enabled).map((item) => item.moduleId));
  const enabledModules = modules.filter((module) => enabled.has(module.id));
  void enabledModules;
  const editingCurrentAdmin =
    adminPick.mode === "existing" &&
    Boolean(adminPick.userId) &&
    currentAdminIds.has(adminPick.userId);
  const replacingAdmin =
    editingAdmin &&
    Boolean(admin) &&
    adminAssignment === "replace" &&
    (adminPick.mode === "invite" ||
      (adminPick.mode === "existing" &&
        Boolean(adminPick.userId) &&
        !currentAdminIds.has(adminPick.userId)));
  const addingAdmin =
    editingAdmin &&
    adminAssignment === "add" &&
    (adminPick.mode === "invite"
      ? Boolean(adminPick.email.trim())
      : Boolean(adminPick.userId) && !currentAdminIds.has(adminPick.userId));
  const originalCalendarIds = calendarIdsFromOrg(org);
  const calendarsChanged =
    holidayCalendarIds.length !== originalCalendarIds.length ||
    holidayCalendarIds.some((id, index) => id !== originalCalendarIds[index]);
  const attachedCalendarOptions = useMemo(
    () =>
      (org.holidayCalendars ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        year: row.year,
        country: row.country,
        status: row.status,
      })),
    [org.holidayCalendars],
  );
  const authChanged =
    auth.googleLoginEnabled !== savedAuth.googleLoginEnabled ||
    auth.googleClientId !== savedAuth.googleClientId ||
    Boolean(auth.googleClientSecret.trim());

  const resetAdminForm = () => {
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminAssignment("replace");
    setAdminPick(adminPickFromOrg());
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  };

  const syncAdminFormFromPick = (pick: AdminPickerValue) => {
    if (pick.mode === "existing" && pick.userId) {
      const selected =
        admins.find((item) => item.id === pick.userId) ??
        allAdmins.find((item) => item.id === pick.userId);
      if (selected) {
        setAdminForm({
          firstName: selected.firstName ?? "",
          lastName: selected.lastName ?? "",
          email: selected.email ?? "",
        });
      }
      return;
    }
    if (pick.mode === "invite") {
      setAdminForm({
        firstName: "",
        lastName: "",
        email: pick.email,
      });
    }
  };

  const onCloseEdit = () => {
    setName(org.name);
    setLogoPreview(org.logoUrl ?? null);
    setLogoFile(null);
    setLogoRemoved(false);
    setNameInvalid(false);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setSelectedModuleIds(moduleIdsFromOrg(org, modules));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    resetAdminForm();
  };

  const onRemoveAdmin = async () => {
    if (!removingAdmin?.id) return;
    setSaving(true);
    onError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${org.id}/admin`,
        {
          method: "PATCH",
          body: JSON.stringify({ removeAdminUserId: removingAdmin.id }),
        },
      );
      setRemovingAdmin(null);
      onSaved(body.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove that administrator.");
    } finally {
      setSaving(false);
    }
  };

  const onSave = async () => {
    setSaving(true);
    onError("");
    try {
      const trimmedName = name.trim();
      if (trimmedName.length < 2) {
        setNameInvalid(true);
        onError("Entity name must be at least 2 characters.");
        return;
      }
      setNameInvalid(false);

      let notice = "";

      if (logoFile) {
        const formData = new FormData();
        formData.append("logo", logoFile);
        const res = await api<{ success: true; message: string; data: { logoUrl: string } }>(
          `/api/platform/organizations/${org.id}/logo`,
          { method: "POST", body: formData },
        );
        setLogoPreview(res.data.logoUrl);
        setLogoFile(null);
        setLogoRemoved(false);
        notice = res.message || "Entity logo updated.";
      } else if (logoRemoved && org.logoUrl) {
        await api(`/api/platform/organizations/${org.id}/logo`, { method: "DELETE" });
        setLogoPreview(null);
        setLogoRemoved(false);
        notice = notice ? `${notice} Entity logo removed.` : "Entity logo removed.";
      }

      // Persist name, calendars, and enabled features even when an admin edit is also in progress.
      if (trimmedName !== org.name || calendarsChanged || modulesChanged) {
        const payload: Record<string, unknown> = {};
        if (trimmedName !== org.name) payload.name = trimmedName;
        if (calendarsChanged) payload.holidayCalendarIds = holidayCalendarIds;
        if (modulesChanged) payload.moduleIds = selectedModuleIds;

        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          },
        );
        notice = body.message;
      }

      if (authChanged) {
        const payload: Record<string, unknown> = {
          googleLoginEnabled: auth.googleLoginEnabled,
        };
        if (!instanceGoogleConfigured) {
          if (auth.googleClientId.trim()) {
            payload.googleClientId = auth.googleClientId.trim();
          }
          if (auth.googleClientSecret.trim()) {
            payload.googleClientSecret = auth.googleClientSecret.trim();
          }
        }
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}/auth`,
          { method: "PATCH", body: JSON.stringify(payload) },
        );
        notice = notice ? `${notice} ${body.message}` : body.message;
        setAuth({ ...auth, googleClientSecret: "" });
        setSavedAuth({ ...auth, googleClientSecret: "" });
      }

      if (editingAdmin) {
        if (replacingAdmin && !confirmReplaceAdmin) {
          onError("Confirm that you want to replace the current administrator.");
          return;
        }
        const payload: Record<string, unknown> = {};
        if (replacingAdmin) {
          payload.confirmReplaceAdmin = true;
        }
        if (addingAdmin) {
          payload.addAdmin = true;
        }
        if (adminPick.mode === "existing") {
          if (!adminPick.userId) {
            onError("Choose an administrator from the list, or enter a work email to invite.");
            return;
          }
          payload.userId = adminPick.userId;
          if (editingCurrentAdmin) {
            if (!adminForm.email.trim()) {
              onError("Administrator email is required.");
              return;
            }
            payload.email = adminForm.email.trim();
            payload.firstName = adminForm.firstName.trim();
            payload.lastName = adminForm.lastName.trim();
          }
        } else {
          const inviteEmail = adminPick.email.trim();
          if (!inviteEmail) {
            onError("Enter an email address for the administrator invitation.");
            return;
          }
          payload.email = inviteEmail;
          if (adminForm.firstName.trim()) payload.firstName = adminForm.firstName.trim();
          if (adminForm.lastName.trim()) payload.lastName = adminForm.lastName.trim();
        }
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}/admin`,
          { method: "PATCH", body: JSON.stringify(payload) },
        );
        onSaved(notice ? `${notice} ${body.message}` : body.message);
        resetAdminForm();
        return;
      }

      if (notice) {
        onSaved(notice);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save entity settings.");
    } finally {
      setSaving(false);
    }
  };

  const detailsDirty = name.trim() !== org.name || logoDirty;
  const sectionDirty =
    section === "details"
      ? detailsDirty
      : section === "features"
        ? modulesChanged
        : section === "cal"
          ? calendarsChanged
          : section === "sign"
            ? authChanged
            : section === "adm"
              ? editingAdmin
              : false;

  const sections = [
    ["details", "Details", detailsDirty],
    ["features", "Features", modulesChanged],
    ["cal", "Holiday calendars", calendarsChanged],
    ["sign", "Sign-in methods", authChanged],
    ["adm", "Administrators", editingAdmin],
    ["danger", "Danger zone", false],
  ] as const;

  return (
    <div className="sa-page">
      <button type="button" className="sa-back" onClick={onClose}>
        ← Entities
      </button>
      <div
        className="top"
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
          marginBottom: 16,
        }}
      >
        {logoPreview ? (
          <img
            src={logoPreview}
            alt={name || org.name}
            style={{
              width: 44,
              height: 44,
              borderRadius: 8,
              objectFit: "contain",
              background: "var(--surface, #fff)",
              border: "1px solid var(--line, #cbd5e1)",
            }}
          />
        ) : (
          <span className="sa-avatar" style={{ width: 44, height: 44, fontSize: 14 }}>
            {initials(name || org.name)}
          </span>
        )}
        <h1 style={{ margin: 0, fontSize: 22 }}>{name || org.name}</h1>
        <span className={`sa-pill${org.status === "ACTIVE" ? "" : " is-danger"}`}>
          {orgStatusLabel(org.status)}
        </span>
      </div>
      <div className="sa-lay">
        <nav className="sa-sn" role="tablist" aria-label="Entity settings">
          {sections.map(([id, label, dirty]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              className={id === "danger" ? "is-danger" : undefined}
              onClick={() => setSection(id)}
            >
              {label}
              {dirty ? <span className="sa-dot" title="Unsaved changes" /> : null}
            </button>
          ))}
        </nav>
        <div className="admin-card" data-section={section}>
          <div className="org-edit-layout">
            <section className="org-edit-section is-details">
              <div className="sa-card-head">
                <h2>Details</h2>
                <p>Basic details for this legal entity.</p>
              </div>
              <div className="sa-card-body">
                <label className={`admin-field${nameInvalid ? " is-invalid" : ""}`}>
                  <span>Entity name</span>
                  <input
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (nameInvalid) setNameInvalid(false);
                    }}
                    required
                    minLength={2}
                    aria-invalid={nameInvalid}
                  />
                  {nameInvalid ? (
                    <small className="field-error">Entity name is required.</small>
                  ) : null}
                </label>
                <div className="admin-field">
                  <span>Entity logo</span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "1rem",
                      marginTop: "0.35rem",
                    }}
                  >
                    {logoPreview ? (
                      <div
                        style={{
                          width: 52,
                          height: 52,
                          borderRadius: 8,
                          border: "1px solid var(--line, #cbd5e1)",
                          overflow: "hidden",
                          background: "var(--surface, #fff)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <img
                          src={logoPreview}
                          alt="Entity logo"
                          style={{ width: "100%", height: "100%", objectFit: "contain" }}
                        />
                      </div>
                    ) : null}
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                      <label
                        className="button button--secondary"
                        style={{
                          cursor: "pointer",
                          fontSize: "0.85rem",
                          padding: "0.4rem 0.8rem",
                          margin: 0,
                        }}
                      >
                        {logoPreview ? "Change logo" : "Upload logo"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          style={{ display: "none" }}
                          disabled={saving}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void handlePickLogo(file);
                          }}
                        />
                      </label>
                      {logoPreview ? (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={saving}
                          onClick={() => void handleRemoveLogo()}
                          style={{ fontSize: "0.85rem" }}
                        >
                          Remove logo
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <span
                    className="hint"
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--muted, #64748b)",
                      marginTop: "0.25rem",
                      display: "block",
                    }}
                  >
                    PNG, JPEG, WebP, or SVG (under 1.5 MB)
                  </span>
                </div>
                {org.parentCompanyName?.trim() || org.country?.trim() ? (
                  <dl className="org-edit-facts">
                    {org.parentCompanyName?.trim() ? (
                      <div>
                        <dt>Parent company</dt>
                        <dd>{org.parentCompanyName.trim()}</dd>
                      </div>
                    ) : null}
                    {org.country?.trim() ? (
                      <div>
                        <dt>Country of Incorporation</dt>
                        <dd>{org.country.trim()}</dd>
                      </div>
                    ) : null}
                  </dl>
                ) : null}
              </div>
            </section>

            <section className="org-edit-section is-features">
              <div className="sa-card-head">
                <h2>Features & Capabilities</h2>
                <p>
                  Choose which features are available for employees and managers in this entity.
                  Core features cannot be disabled.
                </p>
              </div>
              <div className="sa-card-body">
                <EntityModulesSelector
                  modules={modules}
                  selectedIds={selectedModuleIds}
                  onChange={setSelectedModuleIds}
                  disabled={saving}
                />
              </div>
            </section>

            <section className="org-edit-section is-cal">
              <div className="sa-card-head">
                <h2>Holiday calendars</h2>
                <p>
                  Choose the calendars employees in this entity can use, then pick one as the
                  default for new employees.
                </p>
              </div>
              <div className="sa-card-body">
                <HolidayCalendarMultiSelect
                  hideLabel
                  selectedIds={holidayCalendarIds}
                  onChange={setHolidayCalendarIds}
                  attachedOptions={attachedCalendarOptions}
                />
              </div>
            </section>

            <section className="org-edit-section is-sign">
              <div className="sa-card-head">
                <h2>Sign-in methods</h2>
                <p>
                  Employees sign in with a one-time code sent to their work email. You can also
                  allow Google sign-in.
                </p>
              </div>
              <div className="sa-card-body">
                <AuthMethodFields
                  value={auth}
                  onChange={setAuth}
                  instanceGoogleConfigured={instanceGoogleConfigured}
                  googleConfigured={Boolean(org.googleConfigured)}
                  redirectUri={redirectUri}
                  onOpenGoogleGuide={() => setGuide("google")}
                />
              </div>
            </section>

            <section className="org-edit-section is-adm">
              <div className="sa-card-head">
                <div className="sa-card-head-row">
                  <h2>Administrators</h2>
                  {!editingAdmin ? (
                    <Button
                      type="button"
                      className="admin-btn-primary"
                      disabled={saving}
                      onClick={() => {
                        setEditingAdmin(true);
                        setAdminAssignment("add");
                        setConfirmReplaceAdmin(false);
                        setAdminPick({ mode: "invite", email: "" });
                        setAdminForm({ firstName: "", lastName: "", email: "" });
                      }}
                    >
                      {admins.length ? "Add another admin" : "Add administrator"}
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="sa-card-body org-edit-admin-list">
                {admins.length ? (
                  admins.map((item) => (
                    <div key={item.id || item.email} className="org-edit-admin-row">
                      <div className="org-edit-admin-identity">
                        <strong>{adminDisplayName(item)}</strong>
                        <span>{item.email}</span>
                      </div>
                      <div className="org-edit-admin-actions">
                        {item.id ? (
                          <Button
                            type="button"
                            variant="ghost"
                            className="admin-btn-danger"
                            disabled={saving || admins.length < 2}
                            title={
                              admins.length < 2
                                ? "Add another administrator before revoking the last one."
                                : undefined
                            }
                            onClick={() =>
                              setRemovingAdmin({
                                id: item.id!,
                                email: item.email,
                                firstName: item.firstName,
                                lastName: item.lastName,
                              })
                            }
                          >
                            Revoke access
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : pendingInvites.length ? null : (
                  <div className="org-edit-admin-row">
                    <p className="org-edit-admin-summary">No administrator assigned</p>
                  </div>
                )}
                {pendingInvites.map((invite) => (
                  <p key={invite.email} className="org-edit-note">
                    Invitation pending · {invite.email}
                  </p>
                ))}
              </div>
              {editingAdmin ? (
                <div className="org-edit-admin-form">
                  <EntityAdministratorPicker
                    admins={allAdmins.filter((item) => !currentAdminIds.has(item.id))}
                    value={adminPick}
                    onChange={(next) => {
                      setAdminPick(next);
                      setConfirmReplaceAdmin(false);
                      if (admins.length > 0) setAdminAssignment("add");
                      syncAdminFormFromPick(next);
                    }}
                    label="Add administrator"
                    hint={
                      admin
                        ? "Search for someone who already manages another entity, or enter a work email to invite."
                        : null
                    }
                  />

                  {addingAdmin ? (
                    <p className="org-edit-note">
                      Current administrators stay in place. This person is added for this entity
                      only.
                    </p>
                  ) : null}
                  <div className="org-edit-admin-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={saving}
                      onClick={resetAdminForm}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      className="admin-btn-primary"
                      disabled={saving || (!addingAdmin && !replacingAdmin)}
                      onClick={() => void onSave()}
                    >
                      {saving ? "Adding…" : "Add administrator"}
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="org-edit-section is-danger">
              <div className="sa-card-head">
                <h2 style={{ color: "var(--sa-dg)" }}>Danger zone</h2>
              </div>
              <div className="sa-card-body danger-actions">
                <div className="danger-action">
                  <div className="sa-item-copy">
                    <strong>
                      {org.status === "ACTIVE" ? "Suspend entity" : "Reactivate entity"}
                    </strong>
                    <small>
                      {org.status === "ACTIVE"
                        ? "Blocks all members from signing in. Data is kept, and you can reactivate at any time."
                        : "Members will be able to sign in again."}
                    </small>
                  </div>
                  {org.status === "ACTIVE" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={actionBusy}
                      onClick={onPauseAccess}
                    >
                      Suspend
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      className="admin-btn-primary"
                      disabled={actionBusy}
                      onClick={onRestoreAccess}
                    >
                      Reactivate
                    </Button>
                  )}
                </div>
                <div className="danger-action">
                  <div className="sa-item-copy">
                    <strong>Delete entity</strong>
                    <small>
                      Permanently removes this entity and its data. This can't be undone.
                    </small>
                  </div>
                  <Button
                    type="button"
                    className="admin-btn-danger"
                    disabled={actionBusy}
                    onClick={onRequestDelete}
                  >
                    Delete entity
                  </Button>
                </div>
              </div>
            </section>
          </div>
          {section !== "danger" && section !== "adm" ? (
            <div className="sa-foot">
              <span className="sa-mute">{sectionDirty ? "You have unsaved changes." : ""}</span>
              <Button
                type="button"
                variant="ghost"
                disabled={!sectionDirty || saving}
                onClick={onCloseEdit}
              >
                Discard
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                disabled={!sectionDirty || saving || (replacingAdmin && !confirmReplaceAdmin)}
                onClick={() => void onSave()}
              >
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
      {removingAdmin ? (
        <GuideModal
          title={`Revoke access for ${adminDisplayName(removingAdmin)}?`}
          onClose={() => setRemovingAdmin(null)}
          confirmLabel={null}
        >
          <p>
            They keep their employee record and lose organization-admin access for {org.name}. At
            least one administrator remains.
          </p>
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={() => setRemovingAdmin(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="admin-btn-danger"
              disabled={saving}
              onClick={() => void onRemoveAdmin()}
            >
              {saving ? "Revoking…" : "Revoke access"}
            </Button>
          </div>
        </GuideModal>
      ) : null}
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </div>
  );
}
