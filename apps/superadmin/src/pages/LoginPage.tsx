import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest } from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { submitHandler } from "../lib/catalog";
import type { ColorScheme } from "../lib/colors";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import PasswordInput from "../ui/PasswordInput";
import Snackbar from "../ui/Snackbar";

type SetupStatus = {
  completed?: boolean;
  colorScheme?: ColorScheme | null;
  organizationName?: string | null;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const [organizationName, setOrganizationName] = useState("Organization Admin");
  const [busy, setBusy] = useState(false);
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
        void applyPublicBranding(body.data.colorScheme ?? null);
        if (body.data.organizationName?.trim()) {
          setOrganizationName(body.data.organizationName.trim());
        }
      })
      .catch(() => {
        /* keep default branding */
      });
  }, [navigate]);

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
        subtitle="Sign in with your organization administrator email and password."
        productLabel={organizationName}
      >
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
