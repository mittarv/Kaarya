import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { completePasswordReset, loadPasswordReset } from "../lib/auth";
import { passwordMeetsAllRules } from "../lib/password-rules";
import { useAppSnackbar } from "../lib/app-snackbar";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import PasswordInput from "../ui/PasswordInput";
import PasswordRules from "../ui/PasswordRules";
import TypingLoader from "../ui/TypingLoader";

type ResetState = {
  email: string;
  expiresAt: string;
};

export default function ResetPasswordPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const [state, setState] = useState<ResetState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [form, setForm] = useState({
    password: "",
    confirmPassword: "",
  });

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadPasswordReset(token)
      .then((body) => setState(body.data))
      .catch((err) => showError(err instanceof Error ? err.message : "Reset link is invalid."))
      .finally(() => setLoading(false));
  }, [showError, token]);

  const passwordsMatch =
    form.password.length > 0 &&
    form.confirmPassword.length > 0 &&
    form.password === form.confirmPassword;
  const confirmMismatch =
    confirmTouched && form.confirmPassword.length > 0 && form.password !== form.confirmPassword;
  const passwordReady = passwordMeetsAllRules(form.password) && passwordsMatch;
  const expiryText = useMemo(() => {
    if (!state?.expiresAt) return null;
    const date = new Date(state.expiresAt);
    return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
  }, [state?.expiresAt]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || busy) return;

    if (!passwordMeetsAllRules(form.password)) {
      const message = "Password must meet all requirements below.";
      setPasswordError(message);
      showError(message);
      return;
    }
    if (!passwordsMatch) {
      const message = "Passwords do not match.";
      setPasswordError(message);
      showError(message);
      return;
    }

    setBusy(true);
    try {
      const body = await completePasswordReset(token, form.password);
      showSuccess(body.message);
      navigate("/", { replace: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not reset password.";
      setPasswordError(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading reset link</p>
      </div>
    );
  }

  return (
    <AuthScreen
      title="Create a new password"
      subtitle={
        state
          ? `Choose a new password for ${state.email}.`
          : "This reset link is invalid or has expired."
      }
    >
      {state ? (
        <form className="auth-screen-fields" onSubmit={(event) => void onSubmit(event)} noValidate>
          <label htmlFor="reset-password">
            <FieldLabel required>New password</FieldLabel>
            <PasswordInput
              id="reset-password"
              revealed={showPassword}
              onRevealedChange={setShowPassword}
              value={form.password}
              onChange={(event) => {
                setForm((current) => ({ ...current, password: event.target.value }));
                setPasswordError("");
              }}
              autoComplete="new-password"
              placeholder="Create a strong password"
              aria-describedby="reset-password-rules"
              required
              autoFocus
            />
            {passwordError ? (
              <span className="field-error" role="alert">
                {passwordError}
              </span>
            ) : null}
          </label>

          <label htmlFor="reset-confirm-password">
            <FieldLabel required>Confirm new password</FieldLabel>
            <PasswordInput
              id="reset-confirm-password"
              revealed={showConfirmPassword}
              onRevealedChange={setShowConfirmPassword}
              value={form.confirmPassword}
              onChange={(event) =>
                setForm((current) => ({ ...current, confirmPassword: event.target.value }))
              }
              onBlur={() => setConfirmTouched(true)}
              autoComplete="new-password"
              placeholder="Re-enter your password"
              aria-invalid={confirmMismatch}
              aria-describedby={confirmMismatch ? "reset-confirm-error" : "reset-password-rules"}
              required
            />
            {confirmMismatch ? (
              <span id="reset-confirm-error" className="field-error" role="alert">
                Passwords do not match.
              </span>
            ) : passwordsMatch ? (
              <span className="field-ok">Passwords match.</span>
            ) : null}
          </label>

          <PasswordRules password={form.password} id="reset-password-rules" />
          {expiryText ? <p className="hint">This link expires at {expiryText}.</p> : null}

          <Button type="submit" disabled={busy || !passwordReady}>
            {busy ? "Resetting…" : "Reset password"}
          </Button>

          <p className="hint auth-inline-help">
            <Link className="auth-screen-link" to="/">
              Back to sign in
            </Link>
          </p>
        </form>
      ) : (
        <div className="auth-screen-fields">
          <p className="hint">
            Request a fresh password reset email and use the newest link you receive.
          </p>
          <Link className="btn" to="/forgot-password">
            Request new link
          </Link>
        </div>
      )}
    </AuthScreen>
  );
}
