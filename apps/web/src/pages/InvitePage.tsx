import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { acceptSession } from "../lib/auth";
import { applyPublicBranding } from "../lib/branding";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { Organization, User } from "../lib/types";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import TypingLoader from "../ui/TypingLoader";

type InvitePayload = {
  email: string;
  kind: "ORG_ADMIN" | "EMPLOYEE" | string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  employeeNumber?: string;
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
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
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
        void applyPublicBranding(body.data.organization.colorScheme);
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

  const namesReady = form.firstName.trim().length > 0 && form.lastName.trim().length > 0;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!invite || !token || busy) return;

    if (!form.firstName.trim() || !form.lastName.trim()) {
      showError("First and last name are required.");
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
          }),
        },
      );
      showSuccess("Welcome aboard.");
      navigate(
        acceptSession(body.data.token, body.data.user, {
          preferredOrganizationId: invite.organization.id,
        }),
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Something went wrong.");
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
            ? "Confirm your details to activate your account. Later sign-ins use a one-time code emailed to you."
            : "Confirm your details to finish setup. Later sign-ins use a one-time code emailed to you."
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
                <dt>Entity</dt>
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
                    autoFocus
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

          <Button type="submit" disabled={busy || !namesReady}>
            {busy ? "Joining…" : isEmployee ? "Join team" : "Create account"}
          </Button>
        </form>
      ) : null}
    </AuthScreen>
  );
}
