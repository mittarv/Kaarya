import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import type { HrmsModule } from "../../lib/types";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import {
  adminDisplayName,
  adminLine,
  initials,
  orgStatusLabel,
  uniqueEntityAdmins,
  type OrgRow,
} from "../admin/utils";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";
import HandbookPolicyMultiSelect from "./HandbookPolicyMultiSelect";
import EntityAdministratorPicker, { type AdminPickerValue } from "./EntityAdministratorPicker";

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
};

const calendarIdsFromOrg = (org: OrgRow) => {
  const attached = org.holidayCalendars ?? [];
  const defaults = attached.filter((row) => row.isDefault).map((row) => row.id);
  const rest = attached.filter((row) => !row.isDefault).map((row) => row.id);
  return [...defaults, ...rest];
};

const handbookIdsFromOrg = (org: OrgRow) => (org.handbookPolicies ?? []).map((row) => row.id);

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
}: Props) {
  const [name, setName] = useState(org.name);
  const [holidayCalendarIds, setHolidayCalendarIds] = useState(() => calendarIdsFromOrg(org));
  const [handbookPolicyIds, setHandbookPolicyIds] = useState(() => handbookIdsFromOrg(org));
  const [auth, setAuth] = useState(() => authFromOrg(org));
  const [savedAuth, setSavedAuth] = useState(() => authFromOrg(org));
  const [guide, setGuide] = useState<"google" | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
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
  const [confirmReplaceAdmin, setConfirmReplaceAdmin] = useState(false);
  const [adminAssignment, setAdminAssignment] = useState<"replace" | "add">("replace");
  const [removingAdmin, setRemovingAdmin] = useState<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  } | null>(null);

  useEffect(() => {
    setName(org.name);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setHandbookPolicyIds(handbookIdsFromOrg(org));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setGuide(null);
    setEditingDetails(false);
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminAssignment("replace");
    setAdminPick(adminPickFromOrg());
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  }, [org]);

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
    Boolean(admin) &&
    adminAssignment === "add" &&
    (adminPick.mode === "invite" ||
      (adminPick.mode === "existing" &&
        Boolean(adminPick.userId) &&
        !currentAdminIds.has(adminPick.userId)));
  const choosingOtherAdmin =
    editingAdmin &&
    Boolean(admin) &&
    (adminPick.mode === "invite" ||
      (adminPick.mode === "existing" &&
        Boolean(adminPick.userId) &&
        !currentAdminIds.has(adminPick.userId)));
  const originalCalendarIds = calendarIdsFromOrg(org);
  const calendarsChanged =
    holidayCalendarIds.length !== originalCalendarIds.length ||
    holidayCalendarIds.some((id, index) => id !== originalCalendarIds[index]);
  const originalHandbookIds = handbookIdsFromOrg(org);
  const handbookChanged =
    handbookPolicyIds.length !== originalHandbookIds.length ||
    handbookPolicyIds.some((id, index) => id !== originalHandbookIds[index]);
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
  const attachedHandbookOptions = useMemo(
    () =>
      (org.handbookPolicies ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        status: row.status,
      })),
    [org.handbookPolicies],
  );
  const authChanged =
    auth.googleLoginEnabled !== savedAuth.googleLoginEnabled ||
    auth.googleClientId !== savedAuth.googleClientId ||
    Boolean(auth.googleClientSecret.trim());
  const isEditing =
    editingDetails || editingAdmin || calendarsChanged || handbookChanged || authChanged;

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
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setHandbookPolicyIds(handbookIdsFromOrg(org));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setEditingDetails(false);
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
        onError("Entity name must be at least 2 characters.");
        return;
      }

      let notice = "";

      // Persist name / calendars / handbook even when an admin edit is also in progress.
      if (trimmedName !== org.name || calendarsChanged || handbookChanged) {
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              name: trimmedName,
              holidayCalendarIds,
              handbookPolicyIds,
            }),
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
        setEditingDetails(false);
        return;
      }

      setEditingDetails(false);
      if (notice) {
        onSaved(notice);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save entity settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <AdminModal
        onClose={onClose}
        title={org.name}
        size="lg"
        mark={
          <div className="org-detail-mark" style={{ background: "var(--primary)" }}>
            {initials(org.name)}
          </div>
        }
        badge={
          <span className={`admin-badge${org.status !== "ACTIVE" ? " is-warning" : " is-success"}`}>
            {orgStatusLabel(org.status)}
          </span>
        }
        footer={
          isEditing ? (
            <>
              <Button type="button" variant="ghost" onClick={onCloseEdit}>
                Close
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                disabled={saving || (replacingAdmin && !confirmReplaceAdmin)}
                onClick={() => void onSave()}
              >
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          ) : null
        }
      >
        <div className="org-edit-layout">
          <section className="org-edit-section">
            <div className="org-edit-section-head">
              <h3 className="org-edit-section-title">Overview</h3>
              {!editingDetails ? (
                <Button type="button" variant="ghost" onClick={() => setEditingDetails(true)}>
                  Edit
                </Button>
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
                    <dt>Country</dt>
                    <dd>{org.country.trim()}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </section>

          <section className="org-edit-section">
            <h3 className="org-edit-section-title">Holiday calendars</h3>
            <HolidayCalendarMultiSelect
              hideLabel
              selectedIds={holidayCalendarIds}
              onChange={setHolidayCalendarIds}
              attachedOptions={attachedCalendarOptions}
            />
          </section>

          <section className="org-edit-section">
            <h3 className="org-edit-section-title">Organization policies</h3>
            <HandbookPolicyMultiSelect
              hideLabel
              selectedIds={handbookPolicyIds}
              onChange={setHandbookPolicyIds}
              attachedOptions={attachedHandbookOptions}
            />
          </section>

          <section className="org-edit-section">
            <h3 className="org-edit-section-title">Authentication</h3>
            <AuthMethodFields
              value={auth}
              onChange={setAuth}
              instanceGoogleConfigured={instanceGoogleConfigured}
              googleConfigured={Boolean(org.googleConfigured)}
              redirectUri={redirectUri}
              onOpenGoogleGuide={() => setGuide("google")}
            />
          </section>

          <section className="org-edit-section">
            {!editingAdmin ? (
              <div className="org-edit-section-head">
                <h3 className="org-edit-section-title">Entity administrator</h3>
                <Button type="button" variant="ghost" onClick={() => setEditingAdmin(true)}>
                  Edit
                </Button>
              </div>
            ) : null}
            {!editingAdmin ? (
              <div className="org-edit-admin-list">
                {admins.length ? (
                  admins.map((item) => (
                    <div key={item.id || item.email} className="org-edit-admin-row">
                      <p className="org-edit-admin-summary">{adminLine(item)}</p>
                      {admins.length > 1 && item.id ? (
                        <Button
                          type="button"
                          variant="ghost"
                          className="admin-btn-danger"
                          disabled={saving}
                          onClick={() =>
                            setRemovingAdmin({
                              id: item.id!,
                              email: item.email,
                              firstName: item.firstName,
                              lastName: item.lastName,
                            })
                          }
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  ))
                ) : pendingInvites.length ? null : (
                  <p className="org-edit-admin-summary">No administrator assigned</p>
                )}
                {pendingInvites.map((invite) => (
                  <p key={invite.email} className="org-edit-note">
                    Invitation pending · {invite.email}
                  </p>
                ))}
              </div>
            ) : (
              <div className="org-edit-admin-form">
                <EntityAdministratorPicker
                  admins={allAdmins}
                  value={adminPick}
                  onChange={(next) => {
                    setAdminPick(next);
                    setConfirmReplaceAdmin(false);
                    setAdminAssignment("replace");
                    syncAdminFormFromPick(next);
                  }}
                  hint={
                    admin
                      ? "Search for someone who already manages another entity, or enter a work email to invite. You can replace the current administrator or add another one."
                      : null
                  }
                />

                {choosingOtherAdmin ? (
                  <fieldset className="admin-choice-group">
                    <legend className="sr-only">Administrator assignment</legend>
                    <label className="admin-check">
                      <input
                        type="radio"
                        name="admin-assignment"
                        checked={adminAssignment === "replace"}
                        onChange={() => {
                          setAdminAssignment("replace");
                          setConfirmReplaceAdmin(false);
                        }}
                      />
                      <span>Replace the current administrator</span>
                    </label>
                    <label className="admin-check">
                      <input
                        type="radio"
                        name="admin-assignment"
                        checked={adminAssignment === "add"}
                        onChange={() => {
                          setAdminAssignment("add");
                          setConfirmReplaceAdmin(false);
                        }}
                      />
                      <span>Add as another administrator (keep the current one)</span>
                    </label>
                  </fieldset>
                ) : null}

                {editingCurrentAdmin ? (
                  <>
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
                    <p className="org-edit-note">
                      Name and email belong to this person&apos;s account. Changes apply everywhere
                      they sign in, including every entity they administer.
                    </p>
                  </>
                ) : null}

                {replacingAdmin ? (
                  <div className="admin-danger">
                    <p>
                      {adminPick.mode === "invite"
                        ? "The current administrator keeps access until the invitation is accepted. After they accept, the previous administrator loses organization-admin access for this entity."
                        : "The selected administrator will replace the current one for this entity. The previous administrator keeps their employee record but loses organization-admin access here."}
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

                {addingAdmin ? (
                  <p className="org-edit-note">
                    The current administrator keeps organization-admin access. The selected person
                    is added as an additional administrator for this entity only.
                  </p>
                ) : null}
              </div>
            )}
          </section>

          <section className="org-edit-section org-access-section">
            <div className="org-access-section-copy">
              <h3 className="org-edit-section-title">Access</h3>
              <p className="org-edit-section-hint">
                {org.status === "ACTIVE"
                  ? "Pause this entity to stop members from signing in. Their records stay in place, and you can restore access later."
                  : "Access is paused. Restore it so members can sign in again."}
              </p>
            </div>
            <div className="org-access-actions">
              {org.status === "ACTIVE" ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="admin-btn-danger-outline"
                  disabled={actionBusy}
                  onClick={onPauseAccess}
                >
                  Pause access
                </Button>
              ) : (
                <Button
                  type="button"
                  className="admin-btn-primary"
                  disabled={actionBusy}
                  onClick={onRestoreAccess}
                >
                  Restore access
                </Button>
              )}
            </div>
          </section>
        </div>
      </AdminModal>
      {removingAdmin ? (
        <GuideModal
          title={`Remove ${adminDisplayName(removingAdmin)}?`}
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
              {saving ? "Removing…" : "Remove administrator"}
            </Button>
          </div>
        </GuideModal>
      ) : null}
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </>
  );
}
