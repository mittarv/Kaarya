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
  adminExists?: boolean;
  googleConfigured?: boolean;
  colorScheme?: ColorScheme | null;
  organizationName?: string | null;
};

export default function SetupPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [organizationName, setOrganizationName] = useState("Organization Admin");
  const [googleReady, setGoogleReady] = useState(true);

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: SetupStatus }) => {
        if (body.data?.completed || body.data?.adminExists) {
          navigate("/login", { replace: true });
          return;
        }
        void applyPublicBranding(body.data?.colorScheme ?? null);
        if (body.data?.organizationName?.trim()) {
          setOrganizationName(body.data.organizationName.trim());
        }
        setGoogleReady(body.data?.googleConfigured !== false);
      })
      .catch(() => {
        void applyPublicBranding();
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
        title="Create the Organization Superadmin"
        subtitle="Sign in with Google to create the first organization administrator. There is no password path — the first Google account wins, then this page locks."
        productLabel={organizationName}
      >
        <div className="auth-screen-fields">
          {!googleReady ? (
            <p className="auth-screen-hint">
              Google auth relay is not configured on this install. Set GOOGLE_AUTH_RELAY_URL and
              GOOGLE_AUTH_RELAY_ISSUER_URL, then reload.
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
