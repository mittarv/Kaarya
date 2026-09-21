import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { startInstanceGoogleLogin } from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { submitHandler } from "../lib/catalog";
import type { ColorScheme } from "../lib/colors";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import Snackbar from "../ui/Snackbar";

type SetupStatus = {
  completed?: boolean;
  googleConfigured?: boolean;
  colorScheme?: ColorScheme | null;
  organizationName?: string | null;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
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

  const onGoogle = submitHandler(async () => {
    setBusy(true);
    try {
      const url = await startInstanceGoogleLogin();
      window.location.assign(url);
    } finally {
      setBusy(false);
    }
  }, showError);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Manage your Karya platform"
        subtitle="Sign in with Google as an organization administrator."
        productLabel={organizationName}
      >
        <div className="auth-screen-fields">
          {!googleReady ? (
            <p className="auth-screen-hint">
              Google sign-in is not configured. Ask the platform operator to set the auth relay or
              own OAuth credentials.
            </p>
          ) : null}
          <Button type="button" disabled={busy || !googleReady} onClick={onGoogle}>
            {busy ? "Redirecting…" : "Sign in with Google"}
          </Button>
        </div>
      </AuthScreen>
    </>
  );
}
