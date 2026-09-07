import { useState } from "react";
import { Link } from "react-router-dom";
import { requestPasswordReset } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";

export default function ForgotPasswordPage() {
  const { showError, showSuccess } = useAppSnackbar();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const onSubmit = submitHandler(async () => {
    setBusy(true);
    try {
      const body = await requestPasswordReset(email);
      setSentTo(email.trim());
      showSuccess(body.message);
    } finally {
      setBusy(false);
    }
  }, showError);

  return (
    <AuthScreen title="Forgot password?" subtitle="Enter your work email to receive a reset link.">
      <form className="auth-screen-fields" onSubmit={onSubmit}>
        <label>
          <FieldLabel required>Work email</FieldLabel>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@company.com"
            autoComplete="email"
            required
            disabled={busy}
          />
        </label>

        {sentTo ? (
          <p className="hint">
            If an account exists for <strong>{sentTo}</strong>, we&apos;ve sent a reset link.
          </p>
        ) : null}

        <Button type="submit" disabled={busy || !email.trim()}>
          {busy ? "Sending…" : "Send reset link"}
        </Button>

        <p className="hint auth-inline-help">
          Remembered it?{" "}
          <Link className="auth-screen-link" to="/">
            Back to sign in
          </Link>
        </p>
      </form>
    </AuthScreen>
  );
}
