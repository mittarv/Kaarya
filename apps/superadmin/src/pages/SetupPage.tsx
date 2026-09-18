import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { startInstanceGoogleLogin } from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { submitHandler } from "../lib/catalog";
import type { ColorScheme } from "../lib/colors";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import { GoogleButton } from "../ui/AuthMethodFields";
import Button from "../ui/Button";
import PasswordInput from "../ui/PasswordInput";
import Snackbar from "../ui/Snackbar";

type SetupStatus = {
  completed?: boolean;
  googleConfigured?: boolean;
  googleClientId?: string;
  googleEditable?: boolean;
  ownerEmail?: string;
  instanceRedirectUri?: string;
  organizationRedirectUri?: string;
  colorScheme?: ColorScheme | null;
};

export default function SetupPage() {
  const navigate = useNavigate();
  const { snackbar, showError, showSuccess } = useSnackbar();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const loadStatus = async () => {
    const body = await fetch("/api/setup/status").then((res) => res.json());
    const data = (body.data ?? {}) as SetupStatus;
    if (data.completed) {
      navigate("/login", { replace: true });
      return;
    }
    setStatus(data);
    setClientId(data.googleClientId ?? "");
    setOwnerEmail(data.ownerEmail ?? "");
    void applyPublicBranding(data.colorScheme ?? null);
  };

  useEffect(() => {
    void loadStatus().catch(() => {
      setStatus({ googleConfigured: false, googleEditable: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first load only
  }, []);

  const copyRedirect = async (uri: string | undefined, label: string) => {
    if (!uri) return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopied(label);
      showSuccess(`${label} copied.`);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      showError("Could not copy the redirect URI.");
    }
  };

  const onSaveGoogle = submitHandler(async (_event?: FormEvent) => {
    setBusy(true);
    try {
      await api("/api/setup/google", {
        method: "POST",
        body: JSON.stringify({ ownerEmail, clientId, clientSecret }),
      });
      setClientSecret("");
      await loadStatus();
      showSuccess("Google sign-in is ready.");
    } finally {
      setBusy(false);
    }
  }, showError);

  const onGoogle = async () => {
    setBusy(true);
    try {
      window.location.assign(await startInstanceGoogleLogin());
    } catch (error) {
      setBusy(false);
      showError(error instanceof Error ? error.message : "Could not start Google sign-in.");
    }
  };

  const setupLocked = Boolean(status?.ownerEmail && status?.googleConfigured);
  const ready = Boolean(status?.googleConfigured && (status.ownerEmail || ownerEmail));
  const needsCredentials =
    !setupLocked && status?.googleEditable !== false && !status?.googleConfigured;

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Create the Organization Superadmin"
        subtitle="Save Google OAuth, name the owner email, then continue with that Google account. No email and password."
        productLabel="Organization Admin"
      >
        <div className="auth-screen-fields">
          <label>
            Organization admin redirect URI
            <span className="auth-field-control">
              <input
                readOnly
                value={status?.instanceRedirectUri ?? ""}
                className="auth-field-mono"
                aria-label="Organization admin Google redirect URI"
              />
            </span>
            <small>
              /superadmin/login/google/callback{" "}
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  void copyRedirect(status?.instanceRedirectUri, "Organization admin redirect URI")
                }
              >
                {copied === "Organization admin redirect URI" ? "Copied" : "Copy"}
              </button>
            </small>
          </label>
          <label>
            Entity redirect URI
            <span className="auth-field-control">
              <input
                readOnly
                value={status?.organizationRedirectUri ?? ""}
                className="auth-field-mono"
                aria-label="Entity Google redirect URI"
              />
            </span>
            <small>
              /login/google/callback{" "}
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  void copyRedirect(status?.organizationRedirectUri, "Entity redirect URI")
                }
              >
                {copied === "Entity redirect URI" ? "Copied" : "Copy"}
              </button>
            </small>
          </label>

          {setupLocked ? (
            <label>
              Organization superadmin email
              <input
                type="email"
                value={status?.ownerEmail ?? ownerEmail}
                readOnly
                autoComplete="username"
              />
              <small>
                Google sign-in is saved. Continue with this Google account. Credentials cannot be
                changed until setup is complete.
              </small>
            </label>
          ) : (
            <form className="auth-screen-fields" onSubmit={onSaveGoogle}>
              <label>
                Organization superadmin email
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(event) => setOwnerEmail(event.target.value)}
                  required
                  autoComplete="username"
                  placeholder="owner@example.com"
                />
                <small>Only this Google account can claim the install.</small>
              </label>
              {needsCredentials ? (
                <>
                  <label>
                    Google Client ID
                    <input
                      value={clientId}
                      onChange={(event) => setClientId(event.target.value)}
                      required
                      autoComplete="off"
                      placeholder="xxxxx.apps.googleusercontent.com"
                    />
                  </label>
                  <label>
                    Google Client Secret
                    <PasswordInput
                      value={clientSecret}
                      onChange={(event) => setClientSecret(event.target.value)}
                      required
                      autoComplete="new-password"
                    />
                  </label>
                </>
              ) : null}
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save Google sign-in"}
              </Button>
            </form>
          )}

          {ready ? (
            <GoogleButton onClick={() => void onGoogle()} busy={busy} />
          ) : (
            <p className="hint">
              Save Google credentials and the owner email, then continue with that Google account.
            </p>
          )}
        </div>
      </AuthScreen>
    </>
  );
}
