import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { track } from "../lib/analytics";
import { ApiError } from "../lib/api";
import { acceptSession, readUser, registerRequest } from "../lib/auth";
import { resetInstanceTheme } from "../lib/colors";
import { passwordMeetsAllRules } from "../lib/password-rules";
import { clearSignupDraft, readSignupDraft, writeSignupDraft } from "../lib/signup-draft";
import { SIGNUP_MESSAGES, validateSignup } from "../lib/signup-validation";
import { useAppSnackbar } from "../lib/app-snackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import PasswordInput from "../ui/PasswordInput";
import PasswordRules from "../ui/PasswordRules";

export default function SignupPage() {
  const navigate = useNavigate();
  const { showError } = useAppSnackbar();
  const sessionUser = readUser();
  const started = useRef(false);
  const draft = readSignupDraft();
  const [email, setEmail] = useState(draft?.email ?? "");
  const [password, setPassword] = useState("");
  const [organizationName, setOrganizationName] = useState(draft?.organizationName ?? "");
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const submitting = useRef(false);

  useEffect(() => {
    resetInstanceTheme();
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
      const first = result.errors[0]!;
      setFieldError(first.field === "password" ? first.message : "");
      showError(first.message);
      track("admin_signup_validation_error", { error_type: first.field });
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
        if (error.field === "password") {
          setFieldError(error.message);
        }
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
    <AuthScreen
      title="Create your workspace"
      subtitle="Set up the admin account for Mitt Arv HRMS."
      headerAction={{ hint: "Already have an account?", label: "Sign in", to: "/" }}
    >
      <form className="auth-screen-fields" onSubmit={(event) => void onSubmit(event)} noValidate>
        <label htmlFor="signup-email">
          <FieldLabel required>Email</FieldLabel>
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
          <FieldLabel required>Password</FieldLabel>
          <PasswordInput
            id="signup-password"
            autoComplete="new-password"
            placeholder="Create a strong password"
            value={password}
            onChange={(event) => {
              markStarted();
              setPassword(event.target.value);
              setFieldError("");
            }}
            aria-describedby="signup-password-rules"
            required
          />
          {fieldError ? (
            <span className="field-error" role="alert">
              {fieldError}
            </span>
          ) : null}
          <PasswordRules password={password} />
        </label>

        <label htmlFor="signup-org">
          <FieldLabel required>Organization name</FieldLabel>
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
  );
}
