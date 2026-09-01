import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { HrmsModule } from "../../lib/types";
import Button from "../../ui/Button";
import AdminModal from "../../ui/AdminModal";
import {
  authLabelForOrg,
  initials,
  orgStatusLabel,
  schemeColor,
  type OrgRow,
} from "../admin/utils";

type AuthState = {
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
};

type Props = {
  org: OrgRow;
  modules: HrmsModule[];
  instanceGoogleConfigured: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
};

export default function EditOrganizationModal({
  org,
  modules,
  instanceGoogleConfigured,
  onClose,
  onSaved,
  onError,
}: Props) {
  const [auth, setAuth] = useState<AuthState>({
    passwordLoginEnabled: org.passwordLoginEnabled !== false,
    googleLoginEnabled: Boolean(org.googleLoginEnabled),
  });
  const [saving, setSaving] = useState(false);

  const admin = org.memberships?.[0]?.user;
  const pendingInvite = org.invites?.[0]?.email;
  const enabled = new Set(org.modules?.filter((item) => item.enabled).map((item) => item.moduleId));
  const enabledModules = modules.filter((module) => enabled.has(module.id));

  const onSave = async () => {
    setSaving(true);
    onError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${org.id}/auth`,
        { method: "PATCH", body: JSON.stringify(auth) },
      );
      onSaved(body.message);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save sign-in settings.");
    } finally {
      setSaving(false);
    }
  };

  const googleDisabled = !instanceGoogleConfigured && !org.googleConfigured;

  return (
    <AdminModal
      onClose={onClose}
      title={org.name}
      subtitle={org.subdomain}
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
            disabled={saving}
            onClick={() => void onSave()}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <div className="org-edit-layout">
        <section className="org-edit-section">
          <h3 className="org-edit-section-title">Overview</h3>
          <dl className="org-edit-facts">
            <div>
              <dt>Sign-in today</dt>
              <dd>{authLabelForOrg(org)}</dd>
            </div>
            <div>
              <dt>Organization admin</dt>
              <dd>
                {admin ? (
                  <>
                    <span className="org-edit-admin-name">
                      {admin.firstName} {admin.lastName}
                    </span>
                    <span className="org-edit-admin-email">{admin.email}</span>
                  </>
                ) : pendingInvite ? (
                  <>
                    <span className="org-edit-admin-name">Invite pending</span>
                    <span className="org-edit-admin-email">{pendingInvite}</span>
                  </>
                ) : (
                  "No admin yet"
                )}
              </dd>
            </div>
            {org.legalName ? (
              <div>
                <dt>Legal name</dt>
                <dd>{org.legalName}</dd>
              </div>
            ) : null}
            {org.country ? (
              <div>
                <dt>Country</dt>
                <dd>{org.country}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="org-edit-section">
          <h3 className="org-edit-section-title">Modules</h3>
          {enabledModules.length ? (
            <ul className="org-edit-module-list">
              {enabledModules.map((module) => (
                <li key={module.id} className="org-edit-module-chip">
                  {module.name}
                </li>
              ))}
            </ul>
          ) : (
            <p className="org-edit-empty">No modules enabled for this organization.</p>
          )}
        </section>

        <section className="org-edit-section">
          <h3 className="org-edit-section-title">Sign-in methods</h3>
          <p className="org-edit-section-hint">
            Choose how admins and employees sign in. Instance superadmin always uses email and
            password.
          </p>

          <div className="auth-toggle-cards">
            <label className={`auth-toggle-card${auth.passwordLoginEnabled ? " is-on" : ""}`}>
              <input
                type="checkbox"
                checked={auth.passwordLoginEnabled}
                onChange={(event) =>
                  setAuth((current) => ({ ...current, passwordLoginEnabled: event.target.checked }))
                }
              />
              <span className="auth-toggle-card-copy">
                <strong>Email and password</strong>
                <small>People set a password from their invite email.</small>
              </span>
            </label>

            <label
              className={`auth-toggle-card${auth.googleLoginEnabled ? " is-on" : ""}${googleDisabled ? " is-disabled" : ""}`}
            >
              <input
                type="checkbox"
                checked={auth.googleLoginEnabled}
                disabled={googleDisabled}
                onChange={(event) =>
                  setAuth((current) => ({ ...current, googleLoginEnabled: event.target.checked }))
                }
              />
              <span className="auth-toggle-card-copy">
                <strong>Google sign-in</strong>
                <small>
                  {instanceGoogleConfigured
                    ? "Uses the instance Google OAuth client."
                    : "Configure Google OAuth in Authentication first."}
                </small>
              </span>
            </label>
          </div>

          {googleDisabled ? (
            <p className="org-edit-note">
              <Link to="../authentication" className="admin-text-link">
                Set up Google OAuth
              </Link>{" "}
              on this instance before enabling Google for organizations.
            </p>
          ) : null}
        </section>
      </div>
    </AdminModal>
  );
}
