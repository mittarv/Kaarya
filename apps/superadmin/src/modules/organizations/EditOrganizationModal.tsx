import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import type { HrmsModule } from "../../lib/types";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import { IconPencil } from "../admin/icons";
import {
  adminDisplayName,
  adminLine,
  authLabelForOrg,
  initials,
  orgStatusLabel,
  schemeColor,
  uniqueEntityAdmins,
  type OrgRow,
} from "../admin/utils";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";

type AuthState = {
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
};

type Props = {
  org: OrgRow;
  orgs: OrgRow[];
  modules: HrmsModule[];
  instanceGoogleConfigured: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
};

const calendarIdsFromOrg = (org: OrgRow) => {
  const attached = org.holidayCalendars ?? [];
  const defaults = attached.filter((row) => row.isDefault).map((row) => row.id);
  const rest = attached.filter((row) => !row.isDefault).map((row) => row.id);
  return [...defaults, ...rest];
};

export default function EditOrganizationModal({
  org,
  orgs,
  modules,
  instanceGoogleConfigured,
  onClose,
  onSaved,
  onError,
}: Props) {
  const [auth, setAuth] = useState<AuthState>({
    passwordLoginEnabled: true,
    googleLoginEnabled: false,
  });
  const [name, setName] = useState(org.name);
  const [holidayCalendarIds, setHolidayCalendarIds] = useState(() => calendarIdsFromOrg(org));
  const [editingDetails, setEditingDetails] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const admin = org.memberships?.[0]?.user;
  const pendingInvite = org.invites?.[0]?.email;
  const existingAdmins = useMemo(
    () =>
      uniqueEntityAdmins(orgs).filter(
        (item) => item.id !== admin?.id && item.email !== admin?.email,
      ),
    [orgs, admin?.id, admin?.email],
  );
  const [adminMode, setAdminMode] = useState<"current" | "shared" | "dedicated">(
    admin ? "current" : pendingInvite ? "dedicated" : "dedicated",
  );
  const [sharedAdminUserId, setSharedAdminUserId] = useState("");
  const [adminForm, setAdminForm] = useState({
    firstName: admin?.firstName ?? "",
    lastName: admin?.lastName ?? "",
    email: admin?.email ?? "",
  });
  const [applyToAll, setApplyToAll] = useState(false);
  const [confirmReplaceAdmin, setConfirmReplaceAdmin] = useState(false);
  const [confirmEntityCount, setConfirmEntityCount] = useState("");

  useEffect(() => {
    setName(org.name);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setAuth({
      passwordLoginEnabled: org.passwordLoginEnabled ?? true,
      googleLoginEnabled: org.googleLoginEnabled ?? false,
    });
    setEditingDetails(false);
    setEditingAdmin(false);
    setApplyToAll(false);
    setConfirmReplaceAdmin(false);
    setConfirmEntityCount("");
    setAdminMode(org.memberships?.[0]?.user ? "current" : "dedicated");
    setSharedAdminUserId("");
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  }, [org]);

  const enabled = new Set(org.modules?.filter((item) => item.enabled).map((item) => item.moduleId));
  const enabledModules = modules.filter((module) => enabled.has(module.id));
  void enabledModules;
  const googleDisabled = true;
  const replacingAdmin =
    editingAdmin &&
    (adminMode === "shared" || (adminMode === "dedicated" && Boolean(admin)) || applyToAll);
  const applyAllConfirmed = !applyToAll || Number.parseInt(confirmEntityCount, 10) === orgs.length;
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

  const onSave = async () => {
    setSaving(true);
    onError("");
    try {
      const trimmedName = name.trim();
      if (trimmedName.length < 2) {
        onError("Entity name must be at least 2 characters.");
        return;
      }

      let notice = "";

      // Persist name / calendars even when an admin edit is also in progress.
      if (trimmedName !== org.name || calendarsChanged) {
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              name: trimmedName,
              holidayCalendarIds,
            }),
          },
        );
        notice = body.message;
      }

      if (editingAdmin) {
        const replacing =
          adminMode === "shared" || (adminMode === "dedicated" && Boolean(admin)) || applyToAll;
        if (replacing && !confirmReplaceAdmin) {
          onError("Confirm that you want to replace the current administrator.");
          return;
        }
        if (applyToAll) {
          const typedCount = Number.parseInt(confirmEntityCount, 10);
          if (typedCount !== orgs.length) {
            onError(`Type ${orgs.length} to confirm applying this change to all entities.`);
            return;
          }
        }
        const payload: Record<string, unknown> = {
          applyToAllEntities: applyToAll,
        };
        if (replacing) {
          payload.confirmReplaceAdmin = true;
        }
        if (applyToAll) {
          payload.confirmEntityCount = orgs.length;
        }
        if (adminMode === "shared") {
          if (!sharedAdminUserId) {
            onError("Select an existing administrator.");
            return;
          }
          payload.userId = sharedAdminUserId;
        } else if (adminMode === "current" && admin?.id) {
          payload.userId = admin.id;
          payload.email = adminForm.email.trim();
          payload.firstName = adminForm.firstName.trim();
          payload.lastName = adminForm.lastName.trim();
          if (!adminForm.email.trim()) {
            onError("Administrator email is required.");
            return;
          }
        } else {
          if (!adminForm.email.trim()) {
            onError("Administrator email is required.");
            return;
          }
          payload.email = adminForm.email.trim();
          if (adminForm.firstName.trim()) payload.firstName = adminForm.firstName.trim();
          if (adminForm.lastName.trim()) payload.lastName = adminForm.lastName.trim();
        }
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}/admin`,
          { method: "PATCH", body: JSON.stringify(payload) },
        );
        onSaved(notice ? `${notice} ${body.message}` : body.message);
        onClose();
        return;
      }

      if (notice) {
        onSaved(notice);
        onClose();
        return;
      }

      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save entity settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      onClose={onClose}
      title={org.name}
      size="lg"
      mark={
        <div
          className="org-detail-mark"
          style={{ background: schemeColor(org, "primary", "#033348") }}
        >
          {initials(org.name)}
        </div>
      }
      badge={
        <span className={`admin-badge${org.status !== "ACTIVE" ? " is-warning" : " is-success"}`}>
          {orgStatusLabel(org.status)}
        </span>
      }
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="admin-btn-primary"
            disabled={saving || (replacingAdmin && !confirmReplaceAdmin) || !applyAllConfirmed}
            onClick={() => void onSave()}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <div className="org-edit-layout">
        <section className="org-edit-section">
          <div className="org-edit-section-head">
            <h3 className="org-edit-section-title">Overview</h3>
            {!editingDetails ? (
              <button
                type="button"
                className="admin-icon-btn"
                aria-label="Edit entity details"
                onClick={() => setEditingDetails(true)}
              >
                <IconPencil width={15} height={15} />
              </button>
            ) : null}
          </div>
          {editingDetails ? (
            <label className="admin-field">
              <span>Entity name</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                minLength={2}
              />
            </label>
          ) : null}
          <dl className="org-edit-facts">
            <div>
              <dt>Sign-in today</dt>
              <dd>{authLabelForOrg({ ...org, ...auth })}</dd>
            </div>
            <div>
              <dt>Parent entity name</dt>
              <dd>{org.legalName || "Not set"}</dd>
            </div>
            {org.country ? (
              <div>
                <dt>Country</dt>
                <dd>{org.country}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="org-edit-section">
          <h3 className="org-edit-section-title">Holiday calendars</h3>
          <HolidayCalendarMultiSelect
            selectedIds={holidayCalendarIds}
            onChange={setHolidayCalendarIds}
            attachedOptions={attachedCalendarOptions}
          />
        </section>

        <section className="org-edit-section">
          <div className="org-edit-section-head">
            <h3 className="org-edit-section-title">Administrator</h3>
            {!editingAdmin ? (
              <button
                type="button"
                className="admin-icon-btn"
                aria-label="Edit administrator"
                onClick={() => setEditingAdmin(true)}
              >
                <IconPencil width={15} height={15} />
              </button>
            ) : null}
          </div>
          {!editingAdmin ? (
            <p className="org-edit-admin-summary">
              {admin ? (
                adminLine(admin)
              ) : pendingInvite ? (
                <>Admin invitation pending · {pendingInvite}</>
              ) : (
                "No administrator assigned"
              )}
            </p>
          ) : (
            <div className="org-edit-admin-form">
              <fieldset className="admin-choice-fieldset">
                <legend>Administrator access</legend>
                {admin ? (
                  <label className={`admin-choice${adminMode === "current" ? " is-on" : ""}`}>
                    <input
                      type="radio"
                      name="edit-admin-mode"
                      checked={adminMode === "current"}
                      onChange={() => {
                        setAdminMode("current");
                        setAdminForm({
                          firstName: admin?.firstName ?? "",
                          lastName: admin?.lastName ?? "",
                          email: admin?.email ?? "",
                        });
                      }}
                    />
                    <span>
                      <strong>Edit this administrator</strong>
                      <small>Update the name or email of the current administrator.</small>
                    </span>
                  </label>
                ) : null}
                <label className={`admin-choice${adminMode === "shared" ? " is-on" : ""}`}>
                  <input
                    type="radio"
                    name="edit-admin-mode"
                    checked={adminMode === "shared"}
                    disabled={existingAdmins.length === 0}
                    onChange={() => setAdminMode("shared")}
                  />
                  <span>
                    <strong>Use an existing administrator</strong>
                    <small>
                      {existingAdmins.length
                        ? "Override this entity so an administrator from another entity can manage it."
                        : "Available after another entity has an administrator."}
                    </small>
                  </span>
                </label>
                <label className={`admin-choice${adminMode === "dedicated" ? " is-on" : ""}`}>
                  <input
                    type="radio"
                    name="edit-admin-mode"
                    checked={adminMode === "dedicated"}
                    onChange={() => {
                      setAdminMode("dedicated");
                      setApplyToAll(false);
                      setConfirmReplaceAdmin(false);
                      setConfirmEntityCount("");
                      setAdminForm({ firstName: "", lastName: "", email: "" });
                    }}
                  />
                  <span>
                    <strong>Invite a dedicated administrator</strong>
                    <small>Replace the current administrator with a new invitation.</small>
                  </span>
                </label>
              </fieldset>

              {adminMode === "shared" ? (
                <label className="admin-field">
                  <span>Administrator</span>
                  <select
                    value={sharedAdminUserId}
                    onChange={(event) => setSharedAdminUserId(event.target.value)}
                    required
                  >
                    <option value="">Select administrator</option>
                    {existingAdmins.map((item) => (
                      <option key={item.id} value={item.id}>
                        {adminDisplayName(item)} · {item.email}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="admin-field-grid">
                  <label className="admin-field">
                    <span>First name</span>
                    <input
                      value={adminForm.firstName}
                      onChange={(event) =>
                        setAdminForm({ ...adminForm, firstName: event.target.value })
                      }
                    />
                  </label>
                  <label className="admin-field">
                    <span>Last name</span>
                    <input
                      value={adminForm.lastName}
                      onChange={(event) =>
                        setAdminForm({ ...adminForm, lastName: event.target.value })
                      }
                    />
                  </label>
                  <label className="admin-field">
                    <span>Email</span>
                    <input
                      type="email"
                      value={adminForm.email}
                      onChange={(event) =>
                        setAdminForm({ ...adminForm, email: event.target.value })
                      }
                      required
                    />
                  </label>
                </div>
              )}

              {adminMode === "current" ? (
                <p className="org-edit-note">
                  Name and email belong to this person&apos;s account. Changes apply everywhere they
                  sign in, including every entity they administer.
                </p>
              ) : null}

              <label className="admin-check">
                <input
                  type="checkbox"
                  checked={applyToAll}
                  disabled={adminMode === "dedicated"}
                  onChange={(event) => {
                    setApplyToAll(event.target.checked);
                    setConfirmReplaceAdmin(false);
                    setConfirmEntityCount("");
                  }}
                />
                <span>Apply this administrator to all entities</span>
              </label>
              {adminMode === "dedicated" ? (
                <p className="org-edit-note">
                  Invite one entity first. After they accept, you can apply them to other entities.
                </p>
              ) : null}

              {applyToAll ? (
                <div className="admin-danger">
                  <p>
                    This replaces the administrator on every entity ({orgs.length}). The new
                    administrator is added first; previous organization administrators keep their
                    employee records and lose organization-admin access only after that succeeds.
                    Type {orgs.length} to confirm.
                  </p>
                  <label className="admin-field">
                    <span>Entity count</span>
                    <input
                      inputMode="numeric"
                      value={confirmEntityCount}
                      onChange={(event) => setConfirmEntityCount(event.target.value)}
                      placeholder={String(orgs.length)}
                      autoComplete="off"
                    />
                  </label>
                </div>
              ) : null}

              {replacingAdmin ? (
                <div className="admin-danger">
                  <p>
                    {adminMode === "dedicated"
                      ? "The current administrator keeps access until the invitation is accepted. After they accept, other administrators for this entity keep their employee records and lose organization-admin access."
                      : "The new administrator is added first. Other organization administrators for the selected entities keep their employee records and lose organization-admin access."}
                  </p>
                  <label className="admin-check">
                    <input
                      type="checkbox"
                      checked={confirmReplaceAdmin}
                      onChange={(event) => setConfirmReplaceAdmin(event.target.checked)}
                    />
                    <span>
                      I understand the current administrator will lose organization-admin access
                      after this change.
                    </span>
                  </label>
                </div>
              ) : null}
            </div>
          )}
        </section>

        <section className="org-edit-section">
          <h3 className="org-edit-section-title">Sign-in methods</h3>
          <p className="org-edit-section-hint">
            Email and password sign-in is required. Organization superadmins always use email and
            password.
          </p>

          <div className="auth-toggle-cards">
            <label className="auth-toggle-card is-on is-locked">
              <input type="checkbox" checked disabled readOnly />
              <span className="auth-toggle-card-copy">
                <strong>Email and password</strong>
                <small>
                  People set a password from their invitation email. This method is required.
                </small>
              </span>
            </label>

            <label className={`auth-toggle-card is-disabled${googleDisabled ? "" : ""}`}>
              <input type="checkbox" checked={false} disabled />
              <span className="auth-toggle-card-copy">
                <strong>Google sign-in</strong>
                <small>
                  {instanceGoogleConfigured
                    ? "Uses the organization Google OAuth client."
                    : "Configure Google OAuth in Authentication first."}
                </small>
              </span>
            </label>
          </div>
        </section>
      </div>
    </AdminModal>
  );
}
