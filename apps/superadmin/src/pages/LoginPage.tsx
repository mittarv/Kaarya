import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
// Google login UI kept for later; password is the active path for now.
// import { acceptSession, loginRequest, startInstanceGoogleLogin } from "../lib/auth";
import { acceptSession, loginRequest } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
// import { GoogleButton } from "../ui/AuthMethodFields";
import Button from "../ui/Button";
import PasswordInput from "../ui/PasswordInput";
import Snackbar from "../ui/Snackbar";

type SetupStatus = {
  completed?: boolean;
  googleConfigured?: boolean;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const [busy, setBusy] = useState(false);
  // const [googleConfigured, setGoogleConfigured] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    resetInstanceTheme();
  }, []);

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: SetupStatus }) => {
        if (!body.data?.completed) {
          navigate("/", { replace: true });
          return;
        }
        // setGoogleConfigured(Boolean(body.data.googleConfigured));
      })
      .catch(() => {
        // setGoogleConfigured(false);
      });
  }, [navigate]);

  // const onGoogle = async () => {
  //   setBusy(true);
  //   try {
  //     window.location.assign(await startInstanceGoogleLogin());
  //   } catch (error) {
  //     setBusy(false);
  //     showError(error instanceof Error ? error.message : "Could not start Google sign-in.");
  //   }
  // };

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
        title="Manage your HRMS platform"
        subtitle="Sign in with your organization administrator account."
        // subtitle={
        //   googleConfigured
        //     ? "Sign in with the Google account that has organization admin access."
        //     : "Google sign-in is not set yet. Use the existing organization superadmin password."
        // }
        productLabel="Organization Admin"
      >
        {/* {googleConfigured ? (
          <GoogleButton onClick={() => void onGoogle()} busy={busy} />
        ) : ( */}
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
        {/* )} */}
      </AuthScreen>
    </>
  );
}
