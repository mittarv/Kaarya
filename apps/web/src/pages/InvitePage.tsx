import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { acceptSession } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { passwordMeetsAllRules } from "../lib/password-rules";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Organization, User } from "../lib/types";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import PasswordInput from "../ui/PasswordInput";
import PasswordRules from "../ui/PasswordRules";
import TypingLoader from "../ui/TypingLoader";

type InvitePayload = {
  email: string;
  kind: "ORG_ADMIN" | "EMPLOYEE" | string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  employeeNumber?: string;
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
  organization: Organization;
};

export default function InvitePage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const [invite, setInvite] = useState<InvitePayload | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    password: "",
    confirmPassword: "",
  });

  useEffect(() => {
    if (!token) return;
    fetch(`/api/invites/${token}`)
      .then((res) => res.json())
      .then((body) => {
        if (!body.success) {
          setLoadFailed(true);
          showError(body.message);
          return;
        }
        setInvite(body.data);
        applyColorScheme(body.data.organization.colorScheme);
        setForm((current) => ({
          ...current,
          firstName: body.data.firstName || current.firstName,
          lastName: body.data.lastName || current.lastName,
        }));
      })
      .catch(() => {
        setLoadFailed(true);
        showError("Invite could not be loaded.");
      });
  }, [token, showError]);

  const passwordsMatch =
    form.password.length > 0 &&
    form.confirmPassword.length > 0 &&
    form.password === form.confirmPassword;
  const passwordReady = passwordMeetsAllRules(form.password) && passwordsMatch;
  const confirmMismatch =
    confirmTouched && form.confirmPassword.length > 0 && form.password !== form.confirmPassword;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!invite || !token || busy) return;

    if (!form.firstName.trim() || !form.lastName.trim()) {
      showError("First and last name are required.");
      return;
    }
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
      const body = await api<{ success: true; data: { token: string; user: User } }>(
        `/api/invites/${token}/accept`,
        {
          method: "POST",
          body: JSON.stringify({
            firstName: form.firstName.trim(),
            lastName: form.lastName.trim(),
            password: form.password,
          }),
        },
      );
      showSuccess("Welcome aboard.");
      navigate(acceptSession(body.data.token, body.data.user));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      setPasswordError(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  if (!invite && !loadFailed) {
    return (
      <div className="boot-screen is-loading" role="status" aria-live="polite" aria-busy="true">
        <TypingLoader decorative />
        <p>Loading invite</p>
      </div>
    );
  }

  const isEmployee = invite?.kind === "EMPLOYEE";
  const nameLocked = Boolean(invite?.firstName && invite?.lastName);
  const displayName =
    invite?.firstName && invite?.lastName ? `${invite.firstName} ${invite.lastName}` : null;

  return (
    <AuthScreen
      titleWrap
      title={
        isEmployee
          ? `Welcome to ${invite?.organization.name ?? "the team"}.`
          : `Join ${invite?.organization.name ?? "your team"}.`
      }
      subtitle={
        invite
          ? isEmployee
            ? "Create a password to activate your account."
            : "Create your admin password to finish setup."
          : "This invite could not be loaded."
      }
    >
      {invite ? (
        <form
          className="auth-screen-fields invite-accept-form"
          onSubmit={(event) => void onSubmit(event)}
          noValidate
        >
          <section className="invite-panel" aria-label="Invite details">
            <dl className="invite-details">
              {displayName ? (
                <div>
                  <dt>Name</dt>
                  <dd>{displayName}</dd>
                </div>
              ) : null}
              <div>
                <dt>Work email</dt>
                <dd>{invite.email}</dd>
              </div>
              {invite.employeeNumber ? (
                <div>
                  <dt>Employee ID</dt>
                  <dd>{invite.employeeNumber}</dd>
                </div>
              ) : null}
              <div>
                <dt>Organization</dt>
                <dd>{invite.organization.name}</dd>
              </div>
            </dl>
          </section>

          {!nameLocked ? (
            <section className="invite-panel">
              <h2 className="invite-panel-title">Your name</h2>
              <div className="invite-name-grid">
                <label>
                  <FieldLabel required>First name</FieldLabel>
                  <input
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    required
                    autoComplete="given-name"
                  />
                </label>
                <label>
                  <FieldLabel required>Last name</FieldLabel>
                  <input
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    required
                    autoComplete="family-name"
                  />
                </label>
              </div>
            </section>
          ) : null}

          <section className="invite-panel">
            <h2 className="invite-panel-title">Set your password</h2>
            <div className="invite-password-fields">
              <label htmlFor="invite-password">
                <FieldLabel required>Password</FieldLabel>
                <PasswordInput
                  id="invite-password"
                  revealed={showPassword}
                  onRevealedChange={setShowPassword}
                  value={form.password}
                  onChange={(e) => {
                    setForm({ ...form, password: e.target.value });
                    setPasswordError("");
                  }}
                  autoComplete="new-password"
                  placeholder="Create a strong password"
                  aria-describedby="invite-password-rules"
                  required
                  autoFocus={nameLocked}
                />
                {passwordError ? (
                  <span className="field-error" role="alert">
                    {passwordError}
                  </span>
                ) : null}
              </label>

              <label htmlFor="invite-confirm-password">
                <FieldLabel required>Confirm password</FieldLabel>
                <PasswordInput
                  id="invite-confirm-password"
                  revealed={showConfirmPassword}
                  onRevealedChange={setShowConfirmPassword}
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                  onBlur={() => setConfirmTouched(true)}
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  aria-invalid={confirmMismatch}
                  aria-describedby={
                    confirmMismatch ? "invite-confirm-error" : "invite-password-rules"
                  }
                  required
                />
                {confirmMismatch ? (
                  <span id="invite-confirm-error" className="field-error" role="alert">
                    Passwords do not match.
                  </span>
                ) : passwordsMatch ? (
                  <span className="field-ok">Passwords match.</span>
                ) : null}
              </label>
            </div>

            <PasswordRules password={form.password} id="invite-password-rules" />
          </section>

          <Button type="submit" disabled={busy || !passwordReady}>
            {busy ? "Joining…" : isEmployee ? "Join team" : "Create account"}
          </Button>
        </form>
      ) : null}
    </AuthScreen>
  );
}
