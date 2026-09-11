import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

export default function AuthenticationSettingsPage() {
  const { google, setGoogle, redirectUri, setNotice, setError, reloadGoogle } = usePlatform();
  const [guideOpen, setGuideOpen] = useState(false);

  const onSave = submitHandler(async () => {
    const body = await api<{ success: true; message: string }>("/api/platform/google", {
      method: "PUT",
      body: JSON.stringify({
        clientId: google.clientId,
        clientSecret: google.clientSecret || undefined,
      }),
    });
    setNotice(body.message);
    setGoogle((current) => ({ ...current, clientSecret: "", secretSet: true }));
    await reloadGoogle();
  }, setError);

  return (
    <>
      <AdminPageHeader
        // title="Google sign-in for organizations"
        title="Google sign-in for entities"
        // description="Configure one Google OAuth client for this instance. Each organization can then turn Google sign-in on or off without entering credentials again."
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
          {/* Instance superadmin always signs in with email and password. Organization admins and
          employees can use Google when their org enables it. */}
          Organization Superadmin always signs in with email and password. Entity admins and
          employees can use Google when their entity enables it.
        </p>

        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <h2>Google OAuth credentials</h2>
            <p className="admin-help">
              Redirect URI to add in Google Cloud: <code className="guide-copy">{redirectUri}</code>
            </p>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Client ID</span>
                <input
                  value={google.clientId}
                  onChange={(event) => setGoogle({ ...google, clientId: event.target.value })}
                  required
                  autoComplete="off"
                />
              </label>
              <label className="admin-field">
                <span>
                  Client Secret {google.secretSet ? <em>(leave blank to keep)</em> : null}
                </span>
                <input
                  type="password"
                  value={google.clientSecret}
                  onChange={(event) => setGoogle({ ...google, clientSecret: event.target.value })}
                  required={!google.secretSet}
                  autoComplete="new-password"
                />
              </label>
            </div>
          </div>

          <div className="admin-form-footer">
            <Button type="submit" className="admin-btn-primary">
              Save changes
            </Button>
          </div>
        </form>

        {!google.secretSet ? (
          <p className="admin-inline-note">
            After saving credentials, open{" "}
            <Link to="../organizations" className="admin-text-link">
              Entities
            </Link>{" "}
            and enable Google sign-in per tenant.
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
