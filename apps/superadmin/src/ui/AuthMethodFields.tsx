import Button from "./Button";

export type AuthMethodValue = {
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
  googleClientId: string;
  googleClientSecret: string;
};

type Props = {
  value: AuthMethodValue;
  onChange: (next: AuthMethodValue) => void;
  googleConfigured?: boolean;
  redirectUri: string;
  onOpenGoogleGuide: () => void;
  secretHint?: string;
};

export default function AuthMethodFields({
  value,
  onChange,
  googleConfigured,
  redirectUri,
  onOpenGoogleGuide,
  secretHint = "Required if Google is on",
}: Props) {
  const set = (patch: Partial<AuthMethodValue>) => onChange({ ...value, ...patch });

  return (
    <fieldset className="mod-fieldset">
      <legend>How this org signs in</legend>
      <p className="hint">
        Instance admin always uses email and password. Org admins and employees follow this setting.
        You can change it later.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={value.passwordLoginEnabled}
          onChange={(event) => set({ passwordLoginEnabled: event.target.checked })}
        />
        <span>
          <strong>Email and password</strong>
          <small>People set a password from their invite.</small>
        </span>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={value.googleLoginEnabled}
          onChange={(event) => set({ googleLoginEnabled: event.target.checked })}
        />
        <span>
          <strong>Google sign-in</strong>
          <small>Requires a Google OAuth Client ID and Secret.</small>
        </span>
      </label>
      {value.googleLoginEnabled ? (
        <div className="auth-google-fields">
          <p className="hint">
            Redirect URI to add in Google Cloud: <code>{redirectUri}</code>
          </p>
          <button type="button" className="text-btn" onClick={onOpenGoogleGuide}>
            How to create Google OAuth credentials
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
    </fieldset>
  );
}

export function GoogleButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <Button type="button" className="btn-google" onClick={onClick} disabled={busy}>
      {busy ? "Opening Google…" : "Continue with Google"}
    </Button>
  );
}
