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
  adminExists?: boolean;
  googleConfigured?: boolean;
  colorScheme?: ColorScheme | null;
  organizationName?: string | null;
};

export default function SetupPage() {
  const navigate = useNavigate();
  const { snackbar, showError, clear } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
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
        const existing = body.data?.organizationName?.trim();
        if (existing && existing.toLowerCase() !== "organization admin") {
          setOrganizationName(existing);
        }
        setGoogleReady(body.data?.googleConfigured !== false);
      })
      .catch(() => {
        void applyPublicBranding();
      });
  }, [navigate]);

  const onGoogle = async () => {
    setBusy(true);
    clear();
    try {
      const url = await startInstanceGoogleLogin({
        organizationName: organizationName.trim(),
      });
      window.location.assign(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  const nameReady = organizationName.trim().length >= 2;

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Create the Organization Superadmin"
        subtitle="Name this organization, then sign in with Google. The first Google account becomes the owner — there is no password path."
        productLabel={organizationName.trim() || "Organization Admin"}
      >
        <div className="auth-screen-fields">
          <label className="auth-field">
            <span>Organization name</span>
            <input
              type="text"
              value={organizationName}
              onChange={(event) => setOrganizationName(event.target.value)}
              placeholder="Acme Corp"
              autoComplete="organization"
              required
              minLength={2}
              maxLength={100}
              disabled={busy}
            />
          </label>
          {!googleReady ? (
            <p className="auth-screen-hint">
              Google auth relay is not configured on this install. For production, set
              GOOGLE_AUTH_RELAY_URL / GOOGLE_AUTH_RELAY_ISSUER_URL to
              https://hrms-google-auth.mitarv.com. For local http://localhost, clone
              mittarv/hrms-google-auth-relay, run it on port 4300, point those env vars there, then
              reload.
            </p>
          ) : null}
          <GoogleButton
            onClick={() => void onGoogle()}
            busy={busy}
            disabled={!googleReady || !nameReady}
          />
        </div>
      </AuthScreen>
    </>
  );
}
