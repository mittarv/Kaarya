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
  schemeColor,
  uniqueEntityAdmins,
  type OrgRow,
} from "../admin/utils";
import EntityDepartmentsPanel from "./EntityDepartmentsPanel";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";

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
  const existingAdmins = useMemo(
    () => allAdmins.filter((item) => !currentAdminIds.has(item.id)),
    [allAdmins, currentAdminIds],
  );
  const [adminMode, setAdminMode] = useState<"current" | "shared" | "dedicated" | "add">(
    admin ? "current" : "dedicated",
  );
  const [addSource, setAddSource] = useState<"shared" | "dedicated">("shared");
  const [sharedAdminUserId, setSharedAdminUserId] = useState("");
  const [currentAdminId, setCurrentAdminId] = useState(admin?.id ?? "");
  const [adminForm, setAdminForm] = useState({
    firstName: admin?.firstName ?? "",
    lastName: admin?.lastName ?? "",
    email: admin?.email ?? "",
  });
  const [confirmReplaceAdmin, setConfirmReplaceAdmin] = useState(false);
  const [removingAdmin, setRemovingAdmin] = useState<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  } | null>(null);

  useEffect(() => {
    setName(org.name);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setGuide(null);
    setEditingDetails(false);
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminMode(org.memberships?.[0]?.user ? "current" : "dedicated");
    setAddSource("shared");
    setSharedAdminUserId("");
    setCurrentAdminId(org.memberships?.[0]?.user?.id ?? "");
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  }, [org]);

  const enabled = new Set(org.modules?.filter((item) => item.enabled).map((item) => item.moduleId));
  const enabledModules = modules.filter((module) => enabled.has(module.id));
  void enabledModules;
  const replacingAdmin =
    editingAdmin && (adminMode === "shared" || (adminMode === "dedicated" && Boolean(admin)));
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
  const isEditing = editingDetails || editingAdmin || calendarsChanged || authChanged;

  const resetAdminForm = () => {
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminMode(org.memberships?.[0]?.user ? "current" : "dedicated");
    setAddSource("shared");
    setSharedAdminUserId("");
    setCurrentAdminId(org.memberships?.[0]?.user?.id ?? "");
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  };

  const onCloseEdit = () => {
    setName(org.name);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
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
        const adding = adminMode === "add";
        const replacing =
          !adding && (adminMode === "shared" || (adminMode === "dedicated" && Boolean(admin)));
        if (replacing && !confirmReplaceAdmin) {
          onError("Confirm that you want to replace the current administrator.");
          return;
        }
        const payload: Record<string, unknown> = {};
        if (adding) {
          payload.addAdmin = true;
        }
        if (replacing) {
          payload.confirmReplaceAdmin = true;
        }
        if (adminMode === "shared" || (adding && addSource === "shared")) {
          if (!sharedAdminUserId) {
            onError("Select an existing administrator.");
            return;
          }
          payload.userId = sharedAdminUserId;
        } else if (adminMode === "current") {
          const selected = admins.find((item) => item.id === currentAdminId) ?? admin;
          if (!selected?.id) {
            onError("Select an administrator to update.");
            return;
          }
          payload.userId = selected.id;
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
            <dl className="org-edit-facts">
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
              hideLabel
              selectedIds={holidayCalendarIds}
              onChange={setHolidayCalendarIds}
              attachedOptions={attachedCalendarOptions}
            />
          </section>

          <EntityDepartmentsPanel organizationId={org.id} onError={onError} onSaved={onSaved} />

          <section className="org-edit-section">
            <h3 className="org-edit-section-title">Sign-in</h3>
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
            <div className="org-edit-section-head">
              <h3 className="org-edit-section-title">Administrator</h3>
              {!editingAdmin ? (
                <Button type="button" variant="ghost" onClick={() => setEditingAdmin(true)}>
                  Edit
                </Button>
              ) : null}
            </div>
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
                <fieldset className="admin-choice-fieldset">
                  <legend>Administrator access</legend>
                  {admin ? (
                    <label className={`admin-choice${adminMode === "current" ? " is-on" : ""}`}>
                      <input
                        type="radio"
                        name="edit-admin-mode"
                        checked={adminMode === "current"}
                        onChange={() => {
                          const selected =
                            admins.find((item) => item.id === currentAdminId) ?? admin;
                          setAdminMode("current");
                          setCurrentAdminId(selected?.id ?? "");
                          setAdminForm({
                            firstName: selected?.firstName ?? "",
                            lastName: selected?.lastName ?? "",
                            email: selected?.email ?? "",
                          });
                        }}
                      />
                      <span>
                        <strong>
                          {admins.length > 1 ? "Edit an administrator" : "Edit this administrator"}
                        </strong>
                        <small>Update the name or email of a current administrator.</small>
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
                      <strong>Replace with an existing administrator</strong>
                      <small>
                        {existingAdmins.length
                          ? "Override this entity so an administrator from another entity can manage it."
                          : "Available after another entity has an administrator."}
                      </small>
                    </span>
                  </label>
                  <label className={`admin-choice${adminMode === "add" ? " is-on" : ""}`}>
                    <input
                      type="radio"
                      name="edit-admin-mode"
                      checked={adminMode === "add"}
                      onChange={() => {
                        setAdminMode("add");
                        setAddSource(existingAdmins.length ? "shared" : "dedicated");
                        setConfirmReplaceAdmin(false);
                        setAdminForm({ firstName: "", lastName: "", email: "" });
                      }}
                    />
                    <span>
                      <strong>Add another administrator</strong>
                      <small>
                        Keep current administrators and grant access to one more person.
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
                        setConfirmReplaceAdmin(false);
                        setAdminForm({ firstName: "", lastName: "", email: "" });
                      }}
                    />
                    <span>
                      <strong>Invite a dedicated administrator</strong>
                      <small>Replace the current administrator with a new invitation.</small>
                    </span>
                  </label>
                </fieldset>

                {adminMode === "add" ? (
                  <fieldset className="admin-choice-fieldset">
                    <legend>How to add them</legend>
                    <label className={`admin-choice${addSource === "shared" ? " is-on" : ""}`}>
                      <input
                        type="radio"
                        name="add-admin-source"
                        checked={addSource === "shared"}
                        disabled={existingAdmins.length === 0}
                        onChange={() => setAddSource("shared")}
                      />
                      <span>
                        <strong>Existing administrator</strong>
                        <small>Grant someone who already administers another entity.</small>
                      </span>
                    </label>
                    <label className={`admin-choice${addSource === "dedicated" ? " is-on" : ""}`}>
                      <input
                        type="radio"
                        name="add-admin-source"
                        checked={addSource === "dedicated"}
                        onChange={() => {
                          setAddSource("dedicated");
                          setAdminForm({ firstName: "", lastName: "", email: "" });
                        }}
                      />
                      <span>
                        <strong>Invite someone new</strong>
                        <small>Send an invitation. Current administrators stay in place.</small>
                      </span>
                    </label>
                  </fieldset>
                ) : null}

                {adminMode === "current" && admins.length > 1 ? (
                  <label className="admin-field">
                    <span>Administrator to edit</span>
                    <select
                      value={currentAdminId}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        const selected = admins.find((item) => item.id === nextId);
                        setCurrentAdminId(nextId);
                        setAdminForm({
                          firstName: selected?.firstName ?? "",
                          lastName: selected?.lastName ?? "",
                          email: selected?.email ?? "",
                        });
                      }}
                      required
                    >
                      {admins.map((item) => (
                        <option key={item.id || item.email} value={item.id}>
                          {adminDisplayName(item)} · {item.email}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                {adminMode === "shared" || (adminMode === "add" && addSource === "shared") ? (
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
                ) : null}

                {adminMode === "current" ||
                adminMode === "dedicated" ||
                (adminMode === "add" && addSource === "dedicated") ? (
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
                ) : null}

                {adminMode === "current" ? (
                  <p className="org-edit-note">
                    Name and email belong to this person&apos;s account. Changes apply everywhere
                    they sign in, including every entity they administer.
                  </p>
                ) : null}

                {adminMode === "dedicated" ? (
                  <p className="org-edit-note">
                    Invite this administrator first. After they accept, you can assign them to other
                    entities.
                  </p>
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
            <div className="org-edit-section-head">
              <h3 className="org-edit-section-title">Access</h3>
            </div>
            <p className="org-edit-section-hint">
              {org.status === "ACTIVE"
                ? "Pause this entity to stop members from signing in. Their records stay in place, and you can restore access later."
                : "Access is paused. Restore it so members can sign in again."}
            </p>
            {org.status === "ACTIVE" ? (
              <Button
                type="button"
                className="admin-btn-danger"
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
