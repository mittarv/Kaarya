import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { acceptSession, createSetupOwner } from "../lib/auth";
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
};

/*
 * Legacy Google OAuth first-run UI (redirect URIs, client ID/secret, Google continue)
 * is intentionally removed. Configure entity Google sign-in later under
 * Platform → Authentication. First install uses email and password only.
 */

export default function SetupPage() {
  const navigate = useNavigate();
  const { snackbar, showError, showSuccess } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
  });

  useEffect(() => {
    void fetch("/api/setup/status")
      .then((res) => res.json())
      .then((body: { data?: SetupStatus }) => {
        if (body.data?.completed) {
          navigate("/login", { replace: true });
          return;
        }
        void applyPublicBranding(body.data?.colorScheme ?? null);
      })
      .catch(() => {
        void applyPublicBranding();
      });
  }, [navigate]);

  const onSubmit = submitHandler(async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    try {
      const body = await createSetupOwner({
        email: form.email.trim(),
        password: form.password,
        firstName: form.firstName.trim() || undefined,
        lastName: form.lastName.trim() || undefined,
      });
      showSuccess("Organization admin created.");
      navigate(acceptSession(body.data.token, body.data.user), { replace: true });
    } finally {
      setBusy(false);
    }
  }, showError);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title="Create the Organization Superadmin"
        subtitle="Set up the first organization administrator with email and password. You can configure SMTP and entity sign-in options after signing in."
        productLabel="Organization Admin"
      >
        <form className="auth-screen-fields" onSubmit={onSubmit} noValidate>
          <label>
            Email
            <input
              type="email"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
              required
              autoComplete="username"
              placeholder="owner@example.com"
            />
          </label>
          <label>
            Password
            <PasswordInput
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              required
              autoComplete="new-password"
              minLength={8}
            />
            <small>Use at least 8 characters.</small>
          </label>
          <label>
            First name
            <input
              value={form.firstName}
              onChange={(event) => setForm({ ...form, firstName: event.target.value })}
              autoComplete="given-name"
              placeholder="Organization"
            />
          </label>
          <label>
            Last name
            <input
              value={form.lastName}
              onChange={(event) => setForm({ ...form, lastName: event.target.value })}
              autoComplete="family-name"
              placeholder="Admin"
            />
          </label>
          <Button type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create organization admin"}
          </Button>
        </form>
      </AuthScreen>
    </>
  );
}
