import { platformSettingsUrl } from "../lib/paths";
import { IconInfo } from "../modules/admin/icons";
import Button from "./Button";

export type AuthMethodValue = {
  googleLoginEnabled: boolean;
  googleClientId: string;
  googleClientSecret: string;
};

type Props = {
  value: AuthMethodValue;
  onChange: (next: AuthMethodValue) => void;
  googleConfigured?: boolean;
  instanceGoogleConfigured?: boolean;
  redirectUri: string;
  onOpenGoogleGuide: () => void;
  secretHint?: string;
  layout?: "default" | "stacked";
};

export default function AuthMethodFields({
  value,
  onChange,
  googleConfigured,
  instanceGoogleConfigured,
  redirectUri,
  onOpenGoogleGuide,
  secretHint = "Required if Google is on",
  layout = "default",
}: Props) {
  const set = (patch: Partial<AuthMethodValue>) => onChange({ ...value, ...patch });
  const useInstanceGoogle = Boolean(instanceGoogleConfigured);
  const googleDisabled = !useInstanceGoogle && !value.googleLoginEnabled && !googleConfigured;
  const authSettingsHref = platformSettingsUrl("authentication");

  return (
    <fieldset
      className={`mod-fieldset auth-method-fieldset${layout === "stacked" ? " is-stacked" : ""}`}
    >
      <legend>Authentication</legend>
      <p className="org-edit-section-hint">
        People sign in with a one-time code sent to their work email. Google is optional when it is
        configured for this organization.
      </p>
      <div className="auth-method-options">
        <label className="check is-locked">
          <input type="checkbox" checked disabled readOnly />
          <span>
            <strong>Email one-time code</strong>
            <small>Required. Delivered using organization SMTP.</small>
          </span>
        </label>
        <div className={`auth-google-option${googleDisabled ? " is-disabled" : ""}`}>
          <label className={`check${googleDisabled ? " is-disabled" : ""}`}>
            <input
              type="checkbox"
              checked={value.googleLoginEnabled}
              disabled={googleDisabled}
              onChange={(event) => set({ googleLoginEnabled: event.target.checked })}
            />
            <span>
              <strong>Google</strong>
              <small>
                {useInstanceGoogle
                  ? "Optional. On for everyone in this entity, through organization Google sign-in."
                  : googleDisabled
                    ? "Configure Google OAuth before enabling this for entities."
                    : "Optional for this entity."}
              </small>
            </span>
          </label>
          {googleDisabled ? (
            <span className="auth-info-tip">
              <button
                type="button"
                className="auth-info-btn"
                aria-label="Why is Google sign-in unavailable?"
              >
                <IconInfo width={16} height={16} />
              </button>
              <span className="auth-info-popover" role="tooltip">
                Set up Google OAuth in Authentication settings, then return here to enable Google
                for this entity.
              </span>
            </span>
          ) : null}
        </div>
      </div>
      {googleDisabled ? (
        <p className="auth-settings-link">
          <a className="admin-text-link" href={authSettingsHref} target="_blank" rel="noreferrer">
            Open Authentication settings
          </a>
        </p>
      ) : null}
      {value.googleLoginEnabled && !useInstanceGoogle ? (
        <div className="auth-google-fields">
          <p className="org-edit-section-hint">
            Add this redirect URI in Google Cloud: <code>{redirectUri}</code>
          </p>
          <button type="button" className="text-btn" onClick={onOpenGoogleGuide}>
            How to create Google credentials
          </button>
          <label>
            Google Client ID
            <input
              value={value.googleClientId}
              onChange={(e) => set({ googleClientId: e.target.value })}
              required
              autoComplete="off"
            />
          </label>
          <label>
            Google Client Secret <em>{googleConfigured ? "(leave blank to keep current)" : ""}</em>
            <input
              type="password"
              value={value.googleClientSecret}
              onChange={(e) => set({ googleClientSecret: e.target.value })}
              required={!googleConfigured}
              autoComplete="new-password"
              placeholder={googleConfigured ? "Unchanged" : secretHint}
            />
          </label>
        </div>
      ) : null}
      {value.googleLoginEnabled && useInstanceGoogle ? (
        <p className="org-edit-section-hint auth-instance-ready">
          Google is managed at the organization level. This entity only needs the toggle above.
        </p>
      ) : null}
    </fieldset>
  );
}

export function GoogleButton({
  onClick,
  busy,
  disabled,
  label = "Sign in with Google",
}: {
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Button
      type="button"
      className="btn-google"
      onClick={onClick}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
    >
      <span className="btn-google-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
      </span>
      <span className="btn-google-label">{busy ? "Opening Google…" : label}</span>
    </Button>
  );
}
