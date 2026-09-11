import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { IconPencil } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";
import type { GoogleForm } from "../admin/utils";

const snapshot = (value: GoogleForm) =>
  JSON.stringify({
    clientId: value.clientId,
    clientSecret: value.clientSecret,
  });

export default function AuthenticationSettingsPage() {
  const { google, setGoogle, redirectUri, setNotice, setError, reloadGoogle } = usePlatform();
  const [guideOpen, setGuideOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(google);

  useEffect(() => {
    if (!editing) {
      setDraft(google);
    }
  }, [google, editing]);

  const dirty = useMemo(
    () => editing && snapshot(draft) !== snapshot(google),
    [draft, editing, google],
  );

  const onSave = submitHandler(async () => {
    if (!dirty) {
      return;
    }
    const body = await api<{ success: true; message: string }>("/api/platform/google", {
      method: "PUT",
      body: JSON.stringify({
        clientId: draft.clientId,
        clientSecret: draft.clientSecret || undefined,
      }),
    });
    setNotice(body.message);
    setGoogle({ ...draft, clientSecret: "", secretSet: true });
    setDraft((current) => ({ ...current, clientSecret: "", secretSet: true }));
    setEditing(false);
    await reloadGoogle();
  }, setError);

  const onCancel = () => {
    setDraft(google);
    setEditing(false);
  };

  const value = editing ? draft : google;
  const setField = (patch: Partial<GoogleForm>) =>
    setDraft((current) => ({ ...current, ...patch }));

  return (
    <>
      <AdminPageHeader
        title="Google sign-in for entities"
        description="Configure one Google OAuth client for this organization. Each entity can then turn Google sign-in on or off without entering credentials again."
        showStats
        actions={
          <button type="button" className="admin-link-btn" onClick={() => setGuideOpen(true)}>
            How to set up Google OAuth
          </button>
        }
      />

      <div className="admin-page-body">
        <p className="admin-inline-note">
          Organization superadmins always sign in with email and password. Entity administrators and
          employees can use Google when their entity enables it.
        </p>

        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <div className="admin-form-section-head">
              <h2>Google OAuth credentials</h2>
              {!editing ? (
                <button
                  type="button"
                  className="admin-icon-btn"
                  aria-label="Edit Google OAuth credentials"
                  onClick={() => setEditing(true)}
                >
                  <IconPencil width={15} height={15} />
                </button>
              ) : null}
            </div>
            <p className="admin-help">
              Redirect URI to add in Google Cloud: <code className="guide-copy">{redirectUri}</code>
            </p>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Client ID</span>
                <input
                  value={value.clientId}
                  onChange={(event) => setField({ clientId: event.target.value })}
                  required
                  autoComplete="off"
                  disabled={!editing}
                />
              </label>
              <label className="admin-field">
                <span>Client secret</span>
                <input
                  type="password"
                  value={value.clientSecret}
                  onChange={(event) => setField({ clientSecret: event.target.value })}
                  required={!google.secretSet && editing}
                  autoComplete="new-password"
                  disabled={!editing}
                  placeholder={google.secretSet ? "Unchanged" : undefined}
                />
              </label>
            </div>
          </div>

          {editing ? (
            <div className="admin-form-footer">
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              {dirty ? (
                <Button type="submit" className="admin-btn-primary">
                  Save changes
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>

        {!google.secretSet ? (
          <p className="admin-inline-note">
            After saving credentials, open{" "}
            <Link to="../organizations" className="admin-text-link">
              Entities
            </Link>{" "}
            to enable Google sign-in for each entity.
          </p>
        ) : null}
      </div>

      {guideOpen ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuideOpen(false)}>
          <GoogleGuide redirectUri={redirectUri} />
        </GuideModal>
      ) : null}
    </>
  );
}
