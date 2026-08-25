import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { track } from "../lib/analytics";
import { ApiError } from "../lib/api";
import { acceptSession, readUser, registerRequest } from "../lib/auth";
import { clearSignupDraft, readSignupDraft, writeSignupDraft } from "../lib/signup-draft";
import {
  SIGNUP_MESSAGES,
  fieldErrors,
  validateSignup,
  type SignupField,
} from "../lib/signup-validation";
import BrandMark from "../ui/BrandMark";
import Button from "../ui/Button";
import HeroArt from "../ui/HeroArt";

const EMPTY_ERRORS: Partial<Record<SignupField, string>> = {};

export default function SignupPage() {
  const navigate = useNavigate();
  const sessionUser = readUser();
  const started = useRef(false);
  const draft = readSignupDraft();
  const [email, setEmail] = useState(draft?.email ?? "");
  const [password, setPassword] = useState("");
  const [organizationName, setOrganizationName] = useState(draft?.organizationName ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState(EMPTY_ERRORS);
  const [banner, setBanner] = useState("");
  const [duplicateEmail, setDuplicateEmail] = useState(false);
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
    setBanner("");
    setDuplicateEmail(false);

    const result = validateSignup({ email, password, organizationName });
    const nextErrors = fieldErrors(result.errors);
    setErrors(nextErrors);
    if (result.errors.length) {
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
        setDuplicateEmail(true);
        setErrors({ email: SIGNUP_MESSAGES.emailExists });
        track("admin_signup_duplicate_email", { error_type: "duplicate_email" });
      } else if (error.code === "duplicate_organization") {
        setErrors({ organizationName: SIGNUP_MESSAGES.orgExists });
        track("admin_signup_duplicate_organization", { error_type: "duplicate_organization" });
      } else if (error.code === "validation_error" && error.field) {
        setErrors({ [error.field]: error.message });
        track("admin_signup_validation_error", { error_type: error.field });
      } else if (error.code === "rate_limited" || error.status === 429) {
        setBanner(SIGNUP_MESSAGES.rateLimited);
        track("admin_signup_failed", { error_type: "rate_limited" });
      } else {
        setBanner(SIGNUP_MESSAGES.generic);
        track("admin_signup_failed", { error_type: error.code || "server" });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="product-frame product-frame-split">
      <section className="auth-brand">
        <div className="brand-lockup">
          <BrandMark size="lg" />
          <span className="brand-product">HRMS</span>
        </div>
        <h1>
          Create your
          <span> organization admin account.</span>
        </h1>
        <p className="lede">
          Register with your work email, a password, and your organization name. Company details
          come next.
        </p>
        <HeroArt />
      </section>
      <section className="auth-panel">
        <form className="card" onSubmit={(event) => void onSubmit(event)} noValidate>
          <p className="eyebrow">Admin sign-up</p>
          <h2>Create an account</h2>

          <div className="field">
            <label htmlFor="signup-email">Email</label>
            <input
              id="signup-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@company.com"
              maxLength={254}
              value={email}
              onChange={(event) => {
                markStarted();
                setEmail(event.target.value);
                writeSignupDraft({ email: event.target.value, organizationName });
                if (errors.email) setErrors((current) => ({ ...current, email: undefined }));
                setDuplicateEmail(false);
              }}
              onBlur={() => {
                const result = validateSignup({
                  email,
                  password: password || "xxxxxxxx",
                  organizationName: organizationName || "AB",
                });
                setErrors((current) => ({ ...current, email: fieldErrors(result.errors).email }));
              }}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "signup-email-error" : undefined}
              required
            />
            {errors.email ? (
              <p id="signup-email-error" className="field-error" role="alert" aria-live="polite">
                {errors.email}
                {duplicateEmail ? (
                  <>
                    {" "}
                    <Link className="text-btn" to="/login">
                      Log in instead
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="signup-password">Password</label>
            <div className="password-field">
              <input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(event) => {
                  markStarted();
                  setPassword(event.target.value);
                  if (errors.password)
                    setErrors((current) => ({ ...current, password: undefined }));
                }}
                onBlur={() => {
                  const result = validateSignup({
                    email: email || "a@b.co",
                    password,
                    organizationName: organizationName || "AB",
                  });
                  setErrors((current) => ({
                    ...current,
                    password: fieldErrors(result.errors).password,
                  }));
                }}
                aria-invalid={Boolean(errors.password)}
                aria-describedby={
                  errors.password ? "signup-password-error" : "signup-password-hint"
                }
                required
                minLength={8}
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
            <p id="signup-password-hint" className="hint">
              Minimum 8 characters. Never stored in plaintext.
            </p>
            {errors.password ? (
              <p id="signup-password-error" className="field-error" role="alert" aria-live="polite">
                {errors.password}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="signup-org">Organization name</label>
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
                if (errors.organizationName)
                  setErrors((current) => ({ ...current, organizationName: undefined }));
              }}
              onBlur={() => {
                const result = validateSignup({
                  email: email || "a@b.co",
                  password: password || "xxxxxxxx",
                  organizationName,
                });
                setErrors((current) => ({
                  ...current,
                  organizationName: fieldErrors(result.errors).organizationName,
                }));
              }}
              aria-invalid={Boolean(errors.organizationName)}
              aria-describedby={errors.organizationName ? "signup-org-error" : undefined}
              required
              minLength={2}
            />
            {errors.organizationName ? (
              <p id="signup-org-error" className="field-error" role="alert" aria-live="polite">
                {errors.organizationName}
              </p>
            ) : null}
          </div>

          {banner ? (
            <p className="error" role="alert" aria-live="assertive">
              {banner}
            </p>
          ) : null}

          <Button type="submit" disabled={busy}>
            {busy ? "Creating account…" : "Sign up"}
          </Button>
        </form>
        <p className="setup-alt">
          Already have an account?{" "}
          <Link className="text-btn" to="/login">
            Log in
          </Link>
        </p>
        <p className="brand-foot-inline">A Mitt Arv product · AGPL-3.0-or-later</p>
      </section>
    </div>
  );
}
