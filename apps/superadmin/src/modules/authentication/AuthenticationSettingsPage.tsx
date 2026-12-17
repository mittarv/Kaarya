import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import ConfirmModal from "../../ui/ConfirmModal";
import GuideModal from "../../ui/GuideModal";
import { IconCheck, IconCopy, IconEye, IconEyeOff, IconInfo } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";
import type { GoogleForm } from "../admin/utils";

function GoogleLogo({ width = 24, height = 24 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 24 24" fill="none">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
        fill="#EA4335"
      />
    </svg>
  );
}

export default function AuthenticationSettingsPage() {
  const { google, setGoogle, redirectUri, instanceRedirectUri, setNotice, setError, reloadGoogle } =
    usePlatform();

  const [draft, setDraft] = useState<GoogleForm>(google);
  const [showSecret, setShowSecret] = useState(false);
  const [isEditingSecret, setIsEditingSecret] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [dismissedFallback, setDismissedFallback] = useState<string | null>(null);

  useEffect(() => {
    setDraft(google);
    setIsEditingSecret(false);
  }, [google]);

  const canEdit = google.isEditable !== false;
  const fieldsLocked = !canEdit;
  const usingOwn = google.googleOAuthMode === "own" && google.secretSet;

  const dirty = useMemo(() => {
    if (!canEdit) return false;
    return draft.clientId.trim() !== google.clientId.trim() || Boolean(draft.clientSecret.trim());
  }, [canEdit, draft.clientId, draft.clientSecret, google.clientId]);

  const setField = (patch: Partial<GoogleForm>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const onClearOwn = async () => {
    if (!canEdit || !usingOwn) return;
    setClearing(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/google", {
        method: "DELETE",
      });
      setNotice(body.message || "Own Google OAuth cleared. Reverted to shared relay.");
      setGoogle({
        clientId: "",
        clientSecret: "",
        secretSet: false,
        isEditable: true,
        googleOAuthMode: "relay",
        relayConfigured: google.relayConfigured,
        fallbackActive: false,
        fallbackReason: null,
      });
      setDraft({
        clientId: "",
        clientSecret: "",
        secretSet: false,
        isEditable: true,
        googleOAuthMode: "relay",
        relayConfigured: google.relayConfigured,
        fallbackActive: false,
        fallbackReason: null,
      });
      setIsEditingSecret(false);
      setShowSecret(false);
      setShowConfirm(false);
      await reloadGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove Google credentials.");
    } finally {
      setClearing(false);
    }
  };

  const onSave = submitHandler(async () => {
    if (!canEdit || !dirty) return;
    if (draft.clientId.trim() && !draft.clientSecret.trim() && !google.secretSet) {
      setError("Client secret is required when setting up custom Google OAuth.");
      return;
    }

    setSaving(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/google", {
        method: "PUT",
        body: JSON.stringify({
          clientId: draft.clientId.trim(),
          clientSecret: draft.clientSecret?.trim() || undefined,
        }),
      });
      setNotice(body.message || "Google sign-in settings saved successfully.");
      setGoogle({
        ...draft,
        clientSecret: "",
        secretSet: true,
        googleOAuthMode: "own",
        fallbackActive: false,
        fallbackReason: null,
      });
      setDraft((current) => ({
        ...current,
        clientSecret: "",
        secretSet: true,
        googleOAuthMode: "own",
        fallbackActive: false,
        fallbackReason: null,
      }));
      setShowSecret(false);
      setIsEditingSecret(false);
      await reloadGoogle();
    } finally {
      setSaving(false);
    }
  }, setError);

  const onDiscard = () => {
    setDraft(google);
    setIsEditingSecret(false);
    setShowSecret(false);
  };

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setNotice(`${label} copied to clipboard.`);
      setTimeout(() => setCopiedField(null), 1600);
    } catch {
      setError("Could not copy to clipboard.");
    }
  };

  // If secret is set in DB and not currently being edited, show placeholder dots
  const secretDisplayValue = isEditingSecret
    ? draft.clientSecret
    : google.secretSet
      ? "•••••••••••••••••••••"
      : draft.clientSecret;

  const requiresSecret = Boolean(draft.clientId.trim()) && !google.secretSet;

  const showFallback =
    Boolean(google.fallbackReason) && dismissedFallback !== google.fallbackReason;

  return (
    <div className="google-auth-page-container">
      {showFallback ? (
        <GuideModal
          title={
            google.fallbackActive
              ? "Google sign-in fell back to the shared relay"
              : "Saved Google sign-in could not be used"
          }
          onClose={() => setDismissedFallback(google.fallbackReason)}
        >
          <p>{google.fallbackReason}</p>
          {google.fallbackActive ? (
            <p>
              People can still sign in with Google. Save the client secret again to use your own
              Google client.
            </p>
          ) : null}
        </GuideModal>
      ) : null}
      {/* Header */}
      <div className="google-auth-header">
        <div>
          <h1 className="google-auth-title">Google sign-in</h1>
          <p className="google-auth-subtitle">
            Control how people sign in to Organization admin and every entity workspace.
          </p>
        </div>
      </div>

      {/* Main Card */}
      <form className="google-auth-card" onSubmit={onSave}>
        {/* Card Header with Google Logo */}
        <div className="google-auth-card-head">
          <div className="google-auth-logo-box">
            <GoogleLogo width={26} height={26} />
          </div>
          <div className="google-auth-head-copy">
            <h2 className="google-auth-card-title">Google sign-in</h2>
            <p className="google-auth-card-desc">
              Let people sign in with their Google Workspace account. Entity admins choose whether
              to turn it on for their entity.
            </p>
            <div className="google-auth-mode-line">
              Org Admin mode: <strong>{usingOwn ? "Own OAuth" : "Shared relay"}</strong>
              {!usingOwn && !google.relayConfigured ? (
                <span className="google-auth-mode-warn">
                  {" "}
                  (relay URL not configured on this server — set GOOGLE_AUTH_RELAY_URL)
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Environment-configured note */}
        {!canEdit ? (
          <div
            style={{
              margin: "0 0 1.25rem",
              padding: "0.75rem 1rem",
              background: "rgba(59, 130, 246, 0.08)",
              border: "1px solid rgba(59, 130, 246, 0.2)",
              borderRadius: "8px",
              display: "flex",
              gap: "0.5rem",
              alignItems: "center",
              fontSize: "0.85rem",
              color: "#1e40af",
            }}
          >
            <IconInfo width={16} height={16} style={{ flexShrink: 0 }} />
            <span>
              Configured from environment variables. Those values take precedence and cannot be
              edited here. Remove GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from the API env to use
              the shared relay again.
            </span>
          </div>
        ) : null}

        {/* Form Fields Stack */}
        <div className="google-auth-form-stack">
          {/* Client ID */}
          <div className="google-auth-field-col">
            <label className="google-auth-label">
              Client ID{" "}
              {draft.clientSecret.trim() ? <span className="google-auth-star">*</span> : null}
            </label>
            <input
              type="text"
              className="google-auth-input"
              value={draft.clientId}
              onChange={(e) => setField({ clientId: e.target.value })}
              readOnly={fieldsLocked}
              disabled={fieldsLocked}
              placeholder="xxxxx.apps.googleusercontent.com"
            />
          </div>

          {/* Client Secret */}
          <div className="google-auth-field-col">
            <label className="google-auth-label">
              Client secret {requiresSecret ? <span className="google-auth-star">*</span> : null}
            </label>
            <div className="google-auth-secret-wrap">
              <input
                type={showSecret ? "text" : "password"}
                className="google-auth-input google-auth-secret-input"
                value={secretDisplayValue}
                onFocus={() => {
                  if (!canEdit) return;
                  if (google.secretSet && !isEditingSecret) {
                    setIsEditingSecret(true);
                    setField({ clientSecret: "" });
                  }
                }}
                onBlur={() => {
                  if (google.secretSet && !draft.clientSecret.trim()) {
                    setIsEditingSecret(false);
                  }
                }}
                onChange={(e) => {
                  if (!canEdit) return;
                  if (!isEditingSecret) {
                    setIsEditingSecret(true);
                  }
                  setField({ clientSecret: e.target.value });
                }}
                autoComplete="new-password"
                placeholder={google.secretSet ? "" : "Enter Google client secret"}
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
                required={canEdit && requiresSecret}
              />
              <button
                type="button"
                className="google-auth-eye-btn"
                onClick={() => setShowSecret(!showSecret)}
                aria-label={showSecret ? "Hide secret" : "Show secret"}
              >
                {showSecret ? (
                  <IconEye width={17} height={17} />
                ) : (
                  <IconEyeOff width={17} height={17} />
                )}
              </button>
            </div>
            <p className="google-auth-hint">
              Stored encrypted. It can&apos;t be viewed again after saving.
            </p>
          </div>

          {/* Organization Admin Redirect URI */}
          <div className="google-auth-field-col">
            <label className="google-auth-label">
              Organization admin redirect URI <span className="google-auth-star">*</span>
            </label>
            <div className="google-auth-redirect-row">
              <input
                type="text"
                className="google-auth-input google-auth-readonly-input"
                value={instanceRedirectUri}
                readOnly
              />
              <button
                type="button"
                className="google-auth-copy-btn"
                onClick={() =>
                  copyToClipboard(instanceRedirectUri, "Organization admin redirect URI")
                }
              >
                {copiedField === "Organization admin redirect URI" ? (
                  <>
                    <IconCheck width={15} height={15} style={{ color: "#16a34a" }} />
                    <span style={{ color: "#16a34a" }}>Copied</span>
                  </>
                ) : (
                  <>
                    <IconCopy width={15} height={15} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <p className="google-auth-hint">
              The redirect URI for organization admin sign-in in Google Cloud Console.
            </p>
          </div>

          {/* Entity Redirect URI */}
          <div className="google-auth-field-col">
            <label className="google-auth-label">Entity redirect URI</label>
            <div className="google-auth-redirect-row">
              <input
                type="text"
                className="google-auth-input google-auth-readonly-input"
                value={redirectUri}
                readOnly
              />
              <button
                type="button"
                className="google-auth-copy-btn"
                onClick={() => copyToClipboard(redirectUri, "Entity redirect URI")}
              >
                {copiedField === "Entity redirect URI" ? (
                  <>
                    <IconCheck width={15} height={15} style={{ color: "#16a34a" }} />
                    <span style={{ color: "#16a34a" }}>Copied</span>
                  </>
                ) : (
                  <>
                    <IconCopy width={15} height={15} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <p className="google-auth-hint">
              The redirect URI for entity workspace sign-in in Google Cloud Console.
            </p>
          </div>
        </div>

        {/* Card Footer Bar */}
        {canEdit ? (
          <div className="google-auth-card-footer">
            <div className="google-auth-footer-spacer">
              {usingOwn ? (
                <button
                  type="button"
                  className="google-auth-relay-btn"
                  onClick={() => setShowConfirm(true)}
                  disabled={clearing || saving}
                >
                  {clearing ? "Clearing…" : "Use shared relay"}
                </button>
              ) : null}
            </div>
            <div className="google-auth-footer-actions">
              <button
                type="button"
                className="google-auth-discard-btn"
                onClick={onDiscard}
                disabled={saving || clearing}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={`google-auth-save-btn ${dirty ? "is-active" : ""}`}
                disabled={!dirty || saving || clearing}
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        ) : null}
      </form>

      {showConfirm ? (
        <ConfirmModal
          title="Switch to shared relay?"
          description="This will delete your custom Google Client ID and secret from the database. Organization admin sign-in will revert to the shared authentication relay."
          confirmLabel="Use shared relay"
          cancelLabel="Cancel"
          danger={false}
          busy={clearing}
          onConfirm={onClearOwn}
          onClose={() => setShowConfirm(false)}
        />
      ) : null}
    </div>
  );
}
