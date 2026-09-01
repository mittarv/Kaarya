import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, loginRequest, orgSlugFromUser } from "../lib/auth";
import { orgPath } from "../lib/paths";
import { submitHandler } from "../lib/catalog";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import PasswordInput from "../ui/PasswordInput";
import Snackbar from "../ui/Snackbar";

export default function LoginPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const onPassword = submitHandler(async () => {
    const result = await loginRequest(email, password);
    if (!result.data.user.isPlatformSuperadmin) {
      const slug = orgSlugFromUser(result.data.user);
      window.location.href = slug ? orgPath(slug) : "/";
      return;
    }
    navigate(acceptSession(result.data.token, result.data.user));
  }, showError);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Manage your HRMS platform"
        subtitle="Sign in with your instance administrator account."
        productLabel="Instance console"
      >
        <form className="auth-screen-fields" onSubmit={onPassword}>
          <label>
            Email
            <input
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </label>
          <Button type="submit">Continue</Button>
        </form>
      </AuthScreen>
    </>
  );
}
