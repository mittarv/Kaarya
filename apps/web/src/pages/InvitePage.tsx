import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { startGoogleLogin, acceptSession } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import type { Organization, User } from "../lib/types";
import BrandMark from "../ui/BrandMark";
import Button from "../ui/Button";
import ColorPalette from "../ui/ColorPalette";
import { GoogleButton } from "../ui/AuthMethodFields";
import { submitHandler, useColorCatalog } from "../lib/catalog";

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
  const [invite, setInvite] = useState<InvitePayload | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
          setError(body.message);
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
      .catch(() => setError("Invite could not be loaded."));
  }, [token]);

  const onSubmit = submitHandler(async () => {
    const body = await api<{ success: true; data: { token: string; user: User } }>(
      `/api/invites/${token}/accept`,
      {
        method: "POST",
        body: JSON.stringify(form),
      },
    );
    navigate(acceptSession(body.data.token, body.data.user));
  }, setError);

  const onGoogle = async () => {
    if (!invite || !token) return;
    setBusy(true);
    setError("");
    try {
      const url = await startGoogleLogin(invite.organization.id, token);
      window.location.href = url;
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Google sign-in could not start.");
    }
  };

  if (!invite && !error) {
    return (
      <div className="boot-screen">
        <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" height="28" />
        <p>Loading invite…</p>
      </div>
    );
  }

  const passwordOn = invite?.passwordLoginEnabled !== false;
  const googleOn = Boolean(invite?.googleLoginEnabled);

  return (
    <div className="auth-shell">
      <form className="card wide" onSubmit={onSubmit}>
        <div className="brand-lockup">
          <BrandMark />
          <span className="brand-product">HRMS</span>
        </div>
        <p className="eyebrow">
          {invite?.kind === "ORG_ADMIN" ? "Admin invite" : "Employee invite"}
        </p>
        <h1>Join {invite?.organization.name}</h1>
        <p className="lede">
          Signed in as <strong>{invite?.email}</strong>.
          {googleOn && !passwordOn
            ? " This organization uses Google sign-in only. Use the same Google account as this email."
            : " Add your details and pick a color scheme."}
        </p>
        {passwordOn ? (
          <>
            <div className="grid-2">
              <label>
                First name
                <input
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  required
                  readOnly={Boolean(invite?.firstName)}
                />
              </label>
              <label>
                Last name
                <input
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  required
                  readOnly={Boolean(invite?.lastName)}
                />
              </label>
            </div>
            <p className="hint">
              After you join, you will complete address and other personal details before using
              HRMS.
            </p>
            <label>
              Password
              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                minLength={8}
                required
              />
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
          </>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        {passwordOn ? <Button type="submit">Create account</Button> : null}
        {googleOn ? (
          <>
            {passwordOn ? <p className="setup-alt">or</p> : null}
            <GoogleButton onClick={() => void onGoogle()} busy={busy} />
          </>
        ) : null}
      </form>
    </div>
  );
}
