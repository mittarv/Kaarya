import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, startInstanceGoogleLogin } from "../lib/auth";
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
  colorScheme?: ColorScheme | null;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    void applyPublicBranding();
  }, []);

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: SetupStatus }) => {
        if (!body.data?.completed) {
          navigate("/", { replace: true });
          return;
        }
        setGoogleConfigured(Boolean(body.data.googleConfigured));
        void applyPublicBranding(body.data.colorScheme ?? null);
      })
      .catch(() => setGoogleConfigured(false));
  }, [navigate]);

  const onGoogle = async () => {
    setBusy(true);
    try {
      window.location.assign(await startInstanceGoogleLogin());
    } catch (error) {
      setBusy(false);
      showError(error instanceof Error ? error.message : "Could not start Google sign-in.");
    }
  };

  const onPassword = submitHandler(async () => {
    setBusy(true);
    try {
      const body = await loginRequest(email, password);
      navigate(acceptSession(body.data.token, body.data.user), { replace: true });
    } finally {
      setBusy(false);
    }
  }, showError);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Manage your Karya platform"
        subtitle={
          googleConfigured
            ? "Sign in with Google, or use email and password for accounts created in UAM."
            : "Google sign-in is not set yet. Use the organization superadmin email and password."
        }
        productLabel="Organization Admin"
      >
        {googleConfigured ? (
          <div className="auth-screen-fields">
            <GoogleButton onClick={() => void onGoogle()} busy={busy} />
            <p className="auth-divider" role="presentation">
              or
            </p>
          </div>
        ) : null}
        <form className="auth-screen-fields" onSubmit={onPassword}>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <PasswordInput
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              autoComplete="current-password"
            />
          </label>
          <Button type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </AuthScreen>
    </>
  );
}
