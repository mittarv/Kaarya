import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import LearnMoreButton from "../../ui/LearnMoreButton";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";
import { IconCheck, IconCopy, IconInfo, IconLock } from "../admin/icons";
import type { GoogleForm } from "../admin/utils";

const snapshot = (value: GoogleForm) =>
  JSON.stringify({
    clientId: value.clientId,
    clientSecret: value.clientSecret,
  });

const MASKED_SECRET = "••••••••••••••••";

export default function AuthenticationSettingsPage() {
  const { google, setGoogle, redirectUri, instanceRedirectUri, setNotice, setError, reloadGoogle } =
    usePlatform();
  const [guideOpen, setGuideOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(google);
  const [copied, setCopied] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const canEdit = google.isEditable !== false;
  const usingOwn = google.googleOAuthMode === "own" && google.secretSet;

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
    if (!canEdit || !dirty) {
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
    setGoogle({
      ...draft,
      clientSecret: "",
      secretSet: true,
      googleOAuthMode: "own",
    });
    setDraft((current) => ({
      ...current,
      clientSecret: "",
      secretSet: true,
      googleOAuthMode: "own",
    }));
    setEditing(false);
    await reloadGoogle();
  }, setError);

  const onClearOwn = async () => {
    if (!canEdit || !usingOwn) {
      return;
    }
    setClearing(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/google", {
        method: "DELETE",
      });
      setNotice(body.message);
      setGoogle({
        clientId: "",
        clientSecret: "",
        secretSet: false,
        isEditable: true,
        googleOAuthMode: "relay",
        relayConfigured: google.relayConfigured,
      });
      setDraft({
        clientId: "",
        clientSecret: "",
        secretSet: false,
        isEditable: true,
        googleOAuthMode: "relay",
        relayConfigured: google.relayConfigured,
      });
      setEditing(false);
      await reloadGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setClearing(false);
    }
  };

  const onCancel = () => {
    setDraft(google);
    setEditing(false);
  };

  const copyRedirectUri = async (uri: string, label: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopied(label);
      setNotice(`${label} copied.`);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setError("Could not copy the redirect URI.");
    }
  };

  const value = editing ? draft : google;
  const setField = (patch: Partial<GoogleForm>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const secretValue = editing ? value.clientSecret : google.secretSet ? MASKED_SECRET : "";

  return (
    <div className="auth-settings">
      <AdminPageHeader
        title="Google OAuth"
        description="Organization admin sign-in uses the shared auth relay by default (no Google Console redirect on this install). Save your own Client ID/secret here to override; clear them to fall back to the relay. Entity employee Google stays separate."
        actions={
          <LearnMoreButton
            onClick={() => setGuideOpen(true)}
            aria-label="How to set up Google OAuth"
          >
            Learn more
          </LearnMoreButton>
        }
      />

      <div className="admin-page-body">
        <div className="admin-card admin-form-card" style={{ marginBottom: "1rem" }}>
          <p>
            Org Admin mode: <strong>{usingOwn ? "Own OAuth" : "Shared relay"}</strong>
            {!usingOwn && !google.relayConfigured
              ? " (relay URL not configured on this server — set GOOGLE_AUTH_RELAY_URL)"
              : null}
          </p>
          <p className="admin-inline-note">
            Shared relay: you do <strong>not</strong> add a redirect URI in Google Cloud for this
            install — MittArv’s relay already has the only registered callback. Own OAuth: add the
            organization-admin redirect URI below to <em>your</em> Google Cloud client once (not on
            every login).
          </p>
          <p className="admin-inline-note">
            Entity employee Google sign-in continues to use per-entity credentials (or these
            instance credentials as a fallback). It does not use the relay.
          </p>
        </div>

        <form className="admin-card admin-form-card auth-oauth-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <div className="admin-form-section-head">
              <h2>Own Google OAuth (optional override)</h2>
              {canEdit && !editing ? (
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  {usingOwn ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={clearing}
                      onClick={() => void onClearOwn()}
                    >
                      {clearing ? "Clearing…" : "Use shared relay"}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    className="admin-btn-primary"
                    onClick={() => setEditing(true)}
                  >
                    Edit
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="auth-oauth-fields">
              <label className="admin-field">
                <span>
                  Organization admin redirect URI
                  <span className="admin-info-tip">
                    <button
                      type="button"
                      className="admin-info-tip-btn"
                      aria-label="Organization admin redirect URI help"
                    >
                      <IconInfo width={14} height={14} />
                    </button>
                    <span className="admin-info-tip-bubble" role="tooltip">
                      Needed only when using own OAuth below. Add it once to your Google Cloud
                      client. Relay mode ignores this URI in Google Console.
                    </span>
                  </span>
                </span>
                <div className="auth-field-control">
                  <input
                    id="instance-redirect-uri"
                    readOnly
                    value={instanceRedirectUri}
                    className="auth-field-mono"
                    aria-label="Organization admin redirect URI"
                  />
                  <button
                    type="button"
                    className="auth-field-icon-btn"
                    aria-label={
                      copied === "Organization admin redirect URI"
                        ? "Redirect URI copied"
                        : "Copy organization admin redirect URI"
                    }
                    onClick={() =>
                      void copyRedirectUri(instanceRedirectUri, "Organization admin redirect URI")
                    }
                  >
                    <IconCopy width={16} height={16} />
                  </button>
                </div>
              </label>

              <label className="admin-field">
                <span>
                  Entity redirect URI
                  <span className="admin-info-tip">
                    <button
                      type="button"
                      className="admin-info-tip-btn"
                      aria-label="Entity redirect URI help"
                    >
                      <IconInfo width={14} height={14} />
                    </button>
                    <span className="admin-info-tip-bubble" role="tooltip">
                      Used by entity (employee) Google sign-in. Add it to the same Google Cloud
                      client as the organization-admin URI when you use own OAuth.
                    </span>
                  </span>
                </span>
                <div className="auth-field-control">
                  <input
                    id="redirect-uri"
                    readOnly
                    value={redirectUri}
                    className="auth-field-mono"
                    aria-label="Entity redirect URI"
                  />
                  <button
                    type="button"
                    className="auth-field-icon-btn"
                    aria-label={
                      copied === "Entity redirect URI"
                        ? "Redirect URI copied"
                        : "Copy entity redirect URI"
                    }
                    onClick={() => void copyRedirectUri(redirectUri, "Entity redirect URI")}
                  >
                    <IconCopy width={16} height={16} />
                  </button>
                </div>
              </label>

              <label className="admin-field">
                <span>Client ID</span>
                <input
                  id="client-id"
                  value={value.clientId}
                  onChange={(event) => setField({ clientId: event.target.value })}
                  required={editing}
                  autoComplete="off"
                  disabled={!editing || !canEdit}
                  placeholder={editing ? "xxxxx.apps.googleusercontent.com" : undefined}
                />
              </label>

              <label className="admin-field">
                <span>Client secret</span>
                <div className="auth-field-control">
                  <input
                    id="client-secret"
                    type="password"
                    value={secretValue}
                    onChange={(event) => setField({ clientSecret: event.target.value })}
                    required={!google.secretSet && editing}
                    autoComplete="new-password"
                    disabled={!editing || !canEdit}
                    placeholder={
                      editing
                        ? google.secretSet
                          ? "Leave blank to keep the existing secret"
                          : undefined
                        : undefined
                    }
                  />
                  {!editing ? (
                    <span className="auth-field-lock" aria-hidden>
                      <IconLock width={16} height={16} />
                    </span>
                  ) : null}
                </div>
                <small>Stored encrypted and only shown as a masked value.</small>
              </label>
            </div>
          </div>

          {canEdit && editing ? (
            <div className="admin-form-footer auth-oauth-footer">
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <Button type="submit" className="admin-btn-primary" disabled={!dirty}>
                <IconCheck width={16} height={16} />
                Save changes
              </Button>
            </div>
          ) : null}
        </form>

        {google.isEditable === false ? (
          <p className="admin-inline-note">
            Configured from environment variables. Those values take precedence and cannot be edited
            here. Remove GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from the API env to use the shared
            relay again.
          </p>
        ) : null}
      </div>

      {guideOpen ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuideOpen(false)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </div>
  );
}
