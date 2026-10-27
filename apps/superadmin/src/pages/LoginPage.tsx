import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { startInstanceGoogleLogin } from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import type { ColorScheme } from "../lib/colors";
import { useSnackbar } from "../lib/useSnackbar";
import { GoogleButton } from "../ui/AuthMethodFields";
import AuthScreen from "../ui/AuthScreen";
import Snackbar from "../ui/Snackbar";

type SetupStatus = {
  completed?: boolean;
  googleConfigured?: boolean;
  colorScheme?: ColorScheme | null;
  organizationName?: string | null;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError, clear } = useSnackbar();
  const [organizationName, setOrganizationName] = useState("Organization Admin");
  const [busy, setBusy] = useState(false);
  const [googleReady, setGoogleReady] = useState(true);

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
        void applyPublicBranding(body.data.colorScheme ?? null);
        if (body.data.organizationName?.trim()) {
          setOrganizationName(body.data.organizationName.trim());
        }
        setGoogleReady(body.data.googleConfigured !== false);
      })
      .catch(() => {
        /* keep default branding */
      });
  }, [navigate]);

  const onGoogle = async (fallbackRelay = false) => {
    setBusy(true);
    clear();
    try {
      const url = await startInstanceGoogleLogin({ fallbackRelay });
      window.location.assign(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Manage your Kaarya platform"
        subtitle="Sign in with Google as an organization administrator."
        productLabel={organizationName}
      >
        <div className="auth-screen-fields">
          {!googleReady ? (
            <p className="auth-screen-hint">
              Google sign-in is not configured. Set the shared auth relay ( GOOGLE_AUTH_RELAY_URL)
              or save own OAuth credentials under Authentication.
            </p>
          ) : null}
          <GoogleButton onClick={() => void onGoogle(false)} busy={busy} disabled={!googleReady} />
          <button
            type="button"
            className="auth-link-btn"
            style={{
              marginTop: "12px",
              background: "none",
              border: "none",
              color: "var(--muted, #64748b)",
              fontSize: "13px",
              cursor: "pointer",
              textDecoration: "underline",
            }}
            onClick={() => void onGoogle(true)}
            disabled={busy}
          >
            Trouble signing in? Use shared Google relay
          </button>
        </div>
      </AuthScreen>
    </>
  );
}
