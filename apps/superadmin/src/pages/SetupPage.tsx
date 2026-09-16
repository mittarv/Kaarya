import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { startInstanceGoogleLogin } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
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
  instanceRedirectUri?: string;
};

export default function SetupPage() {
  const navigate = useNavigate();
  const { snackbar, showError, showSuccess } = useSnackbar();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadStatus = async () => {
    const body = await fetch("/api/setup/status").then((res) => res.json());
    const data = (body.data ?? {}) as SetupStatus;
    if (data.completed) {
      navigate("/login", { replace: true });
      return;
    }
    setStatus(data);
    setClientId(data.googleClientId ?? "");
  };

  useEffect(() => {
    resetInstanceTheme();
    void loadStatus().catch(() => {
      setStatus({ googleConfigured: false, googleEditable: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first load only
  }, []);

  const copyRedirect = async () => {
    const uri = status?.instanceRedirectUri;
    if (!uri) return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopied(true);
      showSuccess("Redirect URI copied.");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      showError("Could not copy the redirect URI.");
    }
  };

  const onSaveGoogle = submitHandler(async (_event?: FormEvent) => {
    setBusy(true);
    try {
      await api("/api/setup/google", {
        method: "POST",
        body: JSON.stringify({ clientId, clientSecret }),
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

  const ready = Boolean(status?.googleConfigured);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Create the Organization Superadmin"
        subtitle="The first Google account that signs in owns this install. No email and password."
        productLabel="Organization Admin"
        headerHint="Want the product overview?"
        headerHref="/landingpage"
        headerLabel="Open landing page"
      >
        <div className="auth-screen-fields">
          <label>
            Redirect URI
            <span className="auth-field-control">
              <input
                readOnly
                value={status?.instanceRedirectUri ?? ""}
                className="auth-field-mono"
                aria-label="Google sign-in redirect URI"
              />
            </span>
            <small>
              Add this exact URI to your Google Cloud OAuth client.{" "}
              <button type="button" className="text-btn" onClick={() => void copyRedirect()}>
                {copied ? "Copied" : "Copy"}
              </button>
            </small>
          </label>

          {status?.googleEditable !== false && !ready ? (
            <form className="auth-screen-fields" onSubmit={onSaveGoogle}>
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
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save Google sign-in"}
              </Button>
            </form>
          ) : null}

          {ready ? (
            <GoogleButton onClick={() => void onGoogle()} busy={busy} />
          ) : (
            <p className="hint">
              Save Google credentials, then continue with Google. That Gmail becomes the
              organization superadmin.
            </p>
          )}
        </div>
      </AuthScreen>
    </>
  );
}
