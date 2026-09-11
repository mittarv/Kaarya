import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { acceptSession, loginRequest, orgSlugFromUser } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import { orgPath } from "../lib/paths";
import { submitHandler } from "../lib/catalog";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import PasswordInput from "../ui/PasswordInput";
import Snackbar from "../ui/Snackbar";

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { snackbar, showError } = useSnackbar();
  const [email, setEmail] = useState(() => searchParams.get("email")?.trim() ?? "");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    resetInstanceTheme();
  }, []);

  useEffect(() => {
    const fromQuery = searchParams.get("email")?.trim();
    if (fromQuery) setEmail(fromQuery);
  }, [searchParams]);

  const reportError = (message: string) => {
    setAuthError(message);
    showError(message);
  };

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (!result.data.user.isPlatformSuperadmin) {
      const slug = orgSlugFromUser(result.data.user);
      window.location.href = slug ? orgPath(slug) : "/";
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, reportError);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Manage your HRMS platform"
        subtitle="Sign in with your organization administrator account."
        productLabel="Organization Admin"
      >
        <form className="auth-screen-fields" onSubmit={onPassword}>
          <label>
            Email
            <input
              id="instance-login-email"
              name="instance-login-email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setAuthError("");
              }}
              required
              autoComplete="section-instance username"
            />
          </label>
          <label>
            Password
            <PasswordInput
              id="instance-login-password"
              name="instance-login-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setAuthError("");
              }}
              required
              autoComplete="section-instance current-password"
            />
            {authError ? (
              <span className="field-error" role="alert">
                {authError}
              </span>
            ) : null}
          </label>
          <Button type="submit">Continue</Button>
        </form>
      </AuthScreen>
    </>
  );
}
