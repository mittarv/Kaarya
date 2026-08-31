import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { track } from "../lib/analytics";
import { ApiError } from "../lib/api";
import { acceptSession, readUser, registerRequest } from "../lib/auth";
import { passwordMeetsAllRules } from "../lib/password-rules";
import { clearSignupDraft, readSignupDraft, writeSignupDraft } from "../lib/signup-draft";
import { SIGNUP_MESSAGES, validateSignup } from "../lib/signup-validation";
import { useSnackbar } from "../lib/useSnackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import PasswordRules from "../ui/PasswordRules";
import Snackbar from "../ui/Snackbar";

export default function SignupPage() {
  const navigate = useNavigate();
  const { snackbar, showError } = useSnackbar();
  const sessionUser = readUser();
  const started = useRef(false);
  const draft = readSignupDraft();
  const [email, setEmail] = useState(draft?.email ?? "");
  const [password, setPassword] = useState("");
  const [organizationName, setOrganizationName] = useState(draft?.organizationName ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    track("admin_signup_page_viewed");
  }, []);

  if (sessionUser) {
    return <Navigate to="/" replace />;
  }

  const markStarted = () => {
    if (started.current) return;
    started.current = true;
    track("admin_signup_started");
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || busy) return;

    const result = validateSignup({ email, password, organizationName });
    if (result.errors.length) {
      showError(result.errors[0]!.message);
      track("admin_signup_validation_error", { error_type: result.errors[0]?.field });
      return;
    }

    submitting.current = true;
    setBusy(true);
    track("admin_signup_submitted");
    try {
      const body = await registerRequest(
        result.values.email,
        result.values.password,
        result.values.organizationName,
      );
      clearSignupDraft();
      track("admin_signup_success");
      navigate(acceptSession(body.data.token, body.data.user), { replace: true });
    } catch (err) {
      const error =
        err instanceof ApiError ? err : new ApiError(SIGNUP_MESSAGES.generic, 0, "unknown");
      if (error.code === "duplicate_email") {
        showError(SIGNUP_MESSAGES.emailExists);
        track("admin_signup_duplicate_email", { error_type: "duplicate_email" });
      } else if (error.code === "duplicate_organization") {
        showError(SIGNUP_MESSAGES.orgExists);
        track("admin_signup_duplicate_organization", { error_type: "duplicate_organization" });
      } else if (error.code === "validation_error" && error.message) {
        showError(error.message);
        track("admin_signup_validation_error", { error_type: error.field || "validation" });
      } else if (error.code === "rate_limited" || error.status === 429) {
        showError(SIGNUP_MESSAGES.rateLimited);
        track("admin_signup_failed", { error_type: "rate_limited" });
      } else {
        showError(error.message || SIGNUP_MESSAGES.generic);
        track("admin_signup_failed", { error_type: error.code || "server" });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Start your organization."
        subtitle="Create the admin account for your Mitt Arv workspace."
      >
        <form className="auth-screen-fields" onSubmit={(event) => void onSubmit(event)} noValidate>
          <label htmlFor="signup-email">
            Email
            <input
              id="signup-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="name@company.com"
              maxLength={254}
              value={email}
              onChange={(event) => {
                markStarted();
                setEmail(event.target.value);
                writeSignupDraft({ email: event.target.value, organizationName });
              }}
              required
            />
          </label>

          <label htmlFor="signup-password">
            Password
            <div className="password-field">
              <input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Create a strong password"
                value={password}
                onChange={(event) => {
                  markStarted();
                  setPassword(event.target.value);
                }}
                aria-describedby="signup-password-rules"
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((value) => !value)}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            <PasswordRules password={password} />
          </label>

          <label htmlFor="signup-org">
            Organization name
            <input
              id="signup-org"
              type="text"
              autoComplete="organization"
              placeholder="Acme Industries"
              maxLength={100}
              value={organizationName}
              onChange={(event) => {
                markStarted();
                setOrganizationName(event.target.value);
                writeSignupDraft({ email, organizationName: event.target.value });
              }}
              required
              minLength={2}
            />
          </label>

          <Button
            type="submit"
            disabled={busy || (password.length > 0 && !passwordMeetsAllRules(password))}
          >
            {busy ? "Creating account…" : "Create account"}
          </Button>
        </form>
      </AuthScreen>
    </>
  );
}
