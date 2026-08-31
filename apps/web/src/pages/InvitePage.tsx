import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { startGoogleLogin, acceptSession } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { passwordMeetsAllRules } from "../lib/password-rules";
import { useSnackbar } from "../lib/useSnackbar";
import type { Organization, User } from "../lib/types";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import ColorPalette from "../ui/ColorPalette";
import { GoogleButton } from "../ui/AuthMethodFields";
import PasswordRules from "../ui/PasswordRules";
import Snackbar from "../ui/Snackbar";
import { useColorCatalog } from "../lib/catalog";

type InvitePayload = {
  email: string;
  kind: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
  organization: Organization;
};

export default function InvitePage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { catalog, presets } = useColorCatalog();
  const { snackbar, showError, showSuccess } = useSnackbar();
  const [invite, setInvite] = useState<InvitePayload | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    password: "",
    colors: { primary: "#0f766e", secondary: "#0284c7", accent: "#36d399" } as Record<
      string,
      string
    >,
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
        const orgColors = Object.fromEntries(
          (body.data.organization.colorScheme?.tokens || [])
            .filter((item: { source: string }) => item.source === "picked")
            .map((item: { key: string; value: string }) => [item.key, item.value]),
        );
        setForm((current) => ({
          ...current,
          firstName: body.data.firstName || current.firstName,
          lastName: body.data.lastName || current.lastName,
          phone: body.data.phone || current.phone,
          colors: Object.keys(orgColors).length ? orgColors : current.colors,
        }));
      })
      .catch(() => {
        setLoadFailed(true);
        showError("Invite could not be loaded.");
      });
  }, [token, showError]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!invite || !token || busy) return;

    if (!form.firstName.trim() || !form.lastName.trim()) {
      showError("First and last name are required.");
      return;
    }
    if (!passwordMeetsAllRules(form.password)) {
      showError("Password must meet all requirements below.");
      return;
    }

    setBusy(true);
    try {
      const body = await api<{ success: true; data: { token: string; user: User } }>(
        `/api/invites/${token}/accept`,
        {
          method: "POST",
          body: JSON.stringify(form),
        },
      );
      showSuccess("Account created.");
      navigate(acceptSession(body.data.token, body.data.user));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const onGoogle = async () => {
    if (!invite || !token) return;
    setBusy(true);
    try {
      const url = await startGoogleLogin(invite.organization.id, token);
      window.location.href = url;
    } catch (err) {
      setBusy(false);
      showError(err instanceof Error ? err.message : "Google sign-in could not start.");
    }
  };

  if (!invite && !loadFailed) {
    return (
      <div className="boot-screen is-loading">
        <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
        <p>Loading invite</p>
      </div>
    );
  }

  const passwordOn = invite?.passwordLoginEnabled !== false;
  const googleOn = Boolean(invite?.googleLoginEnabled);

  return (
    <>
      <Snackbar message={snackbar} />
      <AuthScreen
        title={`Join ${invite?.organization.name ?? "your team"}.`}
        subtitle={
          invite
            ? googleOn && !passwordOn
              ? `Use Google with ${invite.email}.`
              : `Signed in as ${invite.email}. Set a new password and finish your profile.`
            : "This invite could not be loaded."
        }
      >
        {invite ? (
          <form
            className="auth-screen-fields"
            onSubmit={(event) => void onSubmit(event)}
            noValidate
          >
            {passwordOn ? (
              <>
                <div className="grid-2">
                  <label>
                    First name
                    <input
                      value={form.firstName}
                      onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                      required
                      readOnly={Boolean(invite.firstName)}
                    />
                  </label>
                  <label>
                    Last name
                    <input
                      value={form.lastName}
                      onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                      required
                      readOnly={Boolean(invite.lastName)}
                    />
                  </label>
                </div>
                <label htmlFor="invite-password">
                  New password
                  <div className="password-field">
                    <input
                      id="invite-password"
                      type={showPassword ? "text" : "password"}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      autoComplete="new-password"
                      placeholder="Create a strong password"
                      aria-describedby="invite-password-rules"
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
                  <PasswordRules password={form.password} id="invite-password-rules" />
                </label>
                <label>
                  Phone
                  <input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </label>
                {catalog.length ? (
                  <ColorPalette
                    catalog={catalog}
                    presets={presets}
                    value={form.colors}
                    onChange={(colors) => setForm({ ...form, colors })}
                  />
                ) : null}
                <Button
                  type="submit"
                  disabled={
                    busy || (form.password.length > 0 && !passwordMeetsAllRules(form.password))
                  }
                >
                  {busy ? "Creating account…" : "Create account"}
                </Button>
              </>
            ) : null}

            {googleOn ? (
              <div className={passwordOn ? "auth-alt-methods" : undefined}>
                {passwordOn ? (
                  <p className="auth-alt-methods-label">
                    <span>Other sign-in methods</span>
                  </p>
                ) : null}
                <GoogleButton onClick={() => void onGoogle()} busy={busy} />
              </div>
            ) : null}
          </form>
        ) : null}
      </AuthScreen>
    </>
  );
}
