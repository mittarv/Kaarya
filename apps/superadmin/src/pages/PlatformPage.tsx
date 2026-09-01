import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { readUser } from "../lib/auth";
import type { HrmsModule, Organization } from "../lib/types";
import { submitHandler, useColorCatalog } from "../lib/catalog";
import AppShell from "../ui/AppShell";
import AuthMethodFields, { type AuthMethodValue } from "../ui/AuthMethodFields";
import Button from "../ui/Button";
import ColorPalette from "../ui/ColorPalette";
import GuideModal, { GoogleGuide, SmtpGuide } from "../ui/GuideModal";

type OrgRow = Organization & {
  modules: Array<{ moduleId: string; enabled: boolean }>;
  memberships: Array<{ user: { email: string; firstName: string; lastName: string } }>;
  invites: Array<{ email: string }>;
};

type SmtpForm = {
  host: string;
  port: string;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  passwordSet: boolean;
  isEditable: boolean;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const schemeColor = (org: OrgRow, key: string, fallback: string) => {
  const tokens = org.colorScheme?.tokens;
  return tokens?.find((token) => token.key === key)?.value || fallback;
};

const emptyAuth = (): AuthMethodValue => ({
  passwordLoginEnabled: true,
  googleLoginEnabled: false,
  googleClientId: "",
  googleClientSecret: "",
});

export default function PlatformPage() {
  const user = readUser();
  const { catalog, presets } = useColorCatalog();
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [modules, setModules] = useState<HrmsModule[]>([]);
  const [redirectUri, setRedirectUri] = useState("http://localhost:3000/login/google/callback");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [guide, setGuide] = useState<"smtp" | "google" | null>(null);
  const [editing, setEditing] = useState<OrgRow | null>(null);
  const [editAuth, setEditAuth] = useState<AuthMethodValue>(emptyAuth());
  const [confirmStop, setConfirmStop] = useState<OrgRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OrgRow | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [smtp, setSmtp] = useState<SmtpForm>({
    host: "smtp.gmail.com",
    port: "587",
    username: "",
    password: "",
    fromEmail: "",
    fromName: "MittArv HRMS",
    passwordSet: false,
    isEditable: true,
  });
  const [form, setForm] = useState({
    name: "",
    adminEmail: "",
    moduleIds: [] as string[],
    colors: { primary: "#033348", secondary: "#0c8b94", accent: "#12b9b4" } as Record<
      string,
      string
    >,
    auth: emptyAuth(),
  });

  const loadOrgs = async () => {
    const body = await api<{
      success: true;
      data: { googleRedirectUri: string; organizations: OrgRow[] };
    }>("/api/platform/organizations");
    setRedirectUri(body.data.googleRedirectUri);
    setOrgs(body.data.organizations);
  };

  useEffect(() => {
    void loadOrgs().catch(() => setError("Could not load organizations."));
    void api<{ success: true; data: HrmsModule[] }>("/api/catalog/modules").then((body) => {
      setModules(body.data);
      setForm((current) => ({
        ...current,
        moduleIds: body.data.filter((module) => module.defaultEnabled).map((module) => module.id),
      }));
    });
    void api<{
      success: true;
      data: Omit<SmtpForm, "password"> & { port: number; isEditable?: boolean };
    }>("/api/platform/smtp").then((body) => {
      setSmtp({
        host: body.data.host,
        port: String(body.data.port),
        username: body.data.username,
        password: "",
        fromEmail: body.data.fromEmail,
        fromName: body.data.fromName,
        passwordSet: body.data.passwordSet,
        isEditable: body.data.isEditable !== false,
      });
    });
  }, []);

  const pendingInvites = useMemo(
    () => orgs.reduce((count, org) => count + (org.invites?.length ?? 0), 0),
    [orgs],
  );

  const onSubmit = submitHandler(async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/organizations", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          adminEmail: form.adminEmail,
          moduleIds: form.moduleIds,
          colors: form.colors,
          ...form.auth,
        }),
      });
      setNotice(body.message);
      await loadOrgs();
      setForm((current) => ({ ...current, name: "", adminEmail: "", auth: emptyAuth() }));
    } finally {
      setSaving(false);
    }
  }, setError);

  const onSaveSmtp = submitHandler(async () => {
    if (!smtp.isEditable) {
      return;
    }
    const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
      method: "PUT",
      body: JSON.stringify({
        host: smtp.host,
        port: Number(smtp.port),
        username: smtp.username,
        password: smtp.password || undefined,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName,
      }),
    });
    setNotice(body.message);
    setSmtp((current) => ({ ...current, password: "", passwordSet: true }));
  }, setError);

  const onSaveAuth = submitHandler(async () => {
    if (!editing) return;
    const body = await api<{ success: true; message: string }>(
      `/api/platform/organizations/${editing.id}/auth`,
      {
        method: "PATCH",
        body: JSON.stringify(editAuth),
      },
    );
    setNotice(body.message);
    setEditing(null);
    await loadOrgs();
  }, setError);

  const onStopOrg = async () => {
    if (!confirmStop) return;
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${confirmStop.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: "SUSPENDED" }),
        },
      );
      setNotice(body.message);
      setConfirmStop(null);
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop organization.");
    } finally {
      setActionBusy(false);
    }
  };

  const onEnableOrg = async (org: OrgRow) => {
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${org.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: "ACTIVE" }),
        },
      );
      setNotice(body.message);
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not re-enable organization.");
    } finally {
      setActionBusy(false);
    }
  };

  const onDeleteOrg = async () => {
    if (!confirmDelete) return;
    setActionBusy(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${confirmDelete.id}`,
        { method: "DELETE" },
      );
      setNotice(body.message);
      setConfirmDelete(null);
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete organization.");
    } finally {
      setActionBusy(false);
    }
  };

  const toggleModule = (module: HrmsModule, enabled: boolean) => {
    if (module.core) return;
    setForm((current) => ({
      ...current,
      moduleIds: enabled
        ? [...current.moduleIds, module.id]
        : current.moduleIds.filter((id) => id !== module.id),
    }));
  };

  const orgStatusLabel = (status: string) => {
    if (status === "SUSPENDED") return "Stopped";
    if (status === "INACTIVE") return "Inactive";
    return "Active";
  };

  const authLabelForOrg = (org: OrgRow) => {
    if (org.googleLoginEnabled && org.passwordLoginEnabled) return "Google + password";
    if (org.googleLoginEnabled) return "Google only";
    return "Email & password";
  };

  return (
    <AppShell
      badge="Instance"
      userName={user ? `${user.firstName} ${user.lastName}` : undefined}
      kicker="Instance admin"
      title="Organizations on this instance."
      lede="You always sign in with email and password. Each organization chooses password, Google, or both — and you can change that later."
      stats={
        <dl className="god-stats">
          <div>
            <dt>Organizations</dt>
            <dd>{orgs.length}</dd>
          </div>
          <div>
            <dt>Pending invites</dt>
            <dd>{pendingInvites}</dd>
          </div>
          <div>
            <dt>Modules in catalog</dt>
            <dd>{modules.length}</dd>
          </div>
        </dl>
      }
    >
      <form className="card god-smtp" onSubmit={onSaveSmtp}>
        <div className="god-section-head">
          <h2>Instance mail (SMTP)</h2>
          <p className="hint">
            {smtp.isEditable
              ? "Required for invites. Stored in the database. Edit anytime."
              : "Configured from environment variables. Those values win over the database and cannot be edited here."}
          </p>
        </div>
        <button type="button" className="text-btn" onClick={() => setGuide("smtp")}>
          How to set up SMTP
        </button>
        <div className="grid-2">
          <label>
            Host
            <input
              value={smtp.host}
              onChange={(e) => setSmtp({ ...smtp, host: e.target.value })}
              required
              disabled={!smtp.isEditable}
            />
          </label>
          <label>
            Port
            <input
              value={smtp.port}
              onChange={(e) => setSmtp({ ...smtp, port: e.target.value })}
              required
              disabled={!smtp.isEditable}
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Username
            <input
              value={smtp.username}
              onChange={(e) => setSmtp({ ...smtp, username: e.target.value })}
              required
              disabled={!smtp.isEditable}
            />
          </label>
          <label>
            Password {smtp.passwordSet ? <em>(leave blank to keep)</em> : null}
            <input
              type="password"
              value={smtp.password}
              onChange={(e) => setSmtp({ ...smtp, password: e.target.value })}
              required={!smtp.passwordSet && smtp.isEditable}
              autoComplete="new-password"
              disabled={!smtp.isEditable}
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            From email
            <input
              type="email"
              value={smtp.fromEmail}
              onChange={(e) => setSmtp({ ...smtp, fromEmail: e.target.value })}
              required
              disabled={!smtp.isEditable}
            />
          </label>
          <label>
            From name
            <input
              value={smtp.fromName}
              onChange={(e) => setSmtp({ ...smtp, fromName: e.target.value })}
              required
              disabled={!smtp.isEditable}
            />
          </label>
        </div>
        {smtp.isEditable ? <Button type="submit">Save mail settings</Button> : null}
      </form>

      <div className={`god-grid ${orgs.length ? "has-tenants" : "is-empty"}`}>
        <section className="god-tenants" aria-labelledby="tenant-heading">
          <div className="god-section-head">
            <h2 id="tenant-heading">All organizations</h2>
            <p className="hint">
              Each org is a tenant. Sign-in methods are per organization and editable.
            </p>
          </div>
          {orgs.length === 0 ? (
            <div className="god-empty">
              <img src="/brand/hero-illustration.svg" alt="" />
              <h3>No organizations yet</h3>
              <p>
                Onboard the first company. Choose password, Google, or both before you send the
                invite.
              </p>
            </div>
          ) : (
            <ul className="tenant-list">
              {orgs.map((org) => {
                const admin = org.memberships?.[0]?.user;
                const pending = org.invites?.[0]?.email;
                const enabled = new Set(
                  org.modules?.filter((item) => item.enabled).map((item) => item.moduleId),
                );
                return (
                  <li key={org.id} className="tenant-card">
                    <div
                      className="tenant-mark"
                      style={{ background: schemeColor(org, "primary", "#033348") }}
                    >
                      {initials(org.name)}
                    </div>
                    <div className="tenant-copy">
                      <div className="tenant-title">
                        <h3>{org.name}</h3>
                        <span
                          className={`status-pill${org.status !== "ACTIVE" ? " is-suspended" : ""}`}
                        >
                          {orgStatusLabel(org.status)}
                        </span>
                        <span className="status-pill">{authLabelForOrg(org)}</span>
                      </div>
                      <p className="tenant-meta">
                        <span>{org.subdomain}</span>
                        <span>
                          {admin
                            ? `${admin.firstName} ${admin.lastName} · ${admin.email}`
                            : pending
                              ? `Invite sent to ${pending}`
                              : "No admin yet"}
                        </span>
                      </p>
                      <div className="tenant-mods">
                        {modules
                          .filter((module) => enabled.has(module.id))
                          .map((module) => (
                            <span key={module.id}>{module.name}</span>
                          ))}
                      </div>
                      <div className="tenant-actions">
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => {
                            setEditing(org);
                            setEditAuth({
                              passwordLoginEnabled: org.passwordLoginEnabled !== false,
                              googleLoginEnabled: Boolean(org.googleLoginEnabled),
                              googleClientId: org.googleClientId || "",
                              googleClientSecret: "",
                            });
                          }}
                        >
                          Edit sign-in
                        </button>
                        {org.status === "ACTIVE" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={actionBusy}
                            onClick={() => setConfirmStop(org)}
                          >
                            Stop
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={actionBusy}
                            onClick={() => void onEnableOrg(org)}
                          >
                            Re-enable
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          className="tenant-action-danger"
                          disabled={actionBusy}
                          onClick={() => setConfirmDelete(org)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <form className="card god-create" onSubmit={onSubmit}>
          <div className="god-section-head">
            <h2>Onboard an organization</h2>
            <p className="hint">Name, admin email, sign-in methods, modules, then brand.</p>
          </div>
          <label>
            Organization name
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Mitt Arv"
              required
            />
          </label>
          <label>
            Admin email
            <input
              type="email"
              value={form.adminEmail}
              onChange={(e) => setForm({ ...form, adminEmail: e.target.value })}
              placeholder="admin@company.com"
              required
            />
          </label>
          <AuthMethodFields
            value={form.auth}
            onChange={(auth) => setForm({ ...form, auth })}
            redirectUri={redirectUri}
            onOpenGoogleGuide={() => setGuide("google")}
          />
          <fieldset className="mod-fieldset">
            <legend>Modules</legend>
            <div className="mod-chips">
              {modules.map((module) => {
                const on = module.core || form.moduleIds.includes(module.id);
                return (
                  <button
                    key={module.id}
                    type="button"
                    className={`mod-chip ${on ? "is-on" : ""} ${module.core ? "is-core" : ""}`}
                    disabled={module.core}
                    title={module.description}
                    onClick={() => toggleModule(module, !on)}
                  >
                    <strong>{module.name}</strong>
                    <small>{module.core ? "Always on" : on ? "On" : "Off"}</small>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <details className="god-details">
            <summary>Brand colors</summary>
            <p className="hint">Pick three. Surface updates automatically.</p>
            {catalog.length ? (
              <ColorPalette
                catalog={catalog}
                presets={presets}
                value={form.colors}
                onChange={(colors) => setForm({ ...form, colors })}
              />
            ) : null}
          </details>
          {error ? <p className="error">{error}</p> : null}
          {notice ? <p className="notice">{notice}</p> : null}
          <Button type="submit" disabled={saving}>
            {saving ? "Creating organization…" : "Create organization and email admin"}
          </Button>
        </form>
      </div>

      {editing ? (
        <GuideModal
          title={`Sign-in for ${editing.name}`}
          onClose={() => setEditing(null)}
          confirmLabel={null}
        >
          <form onSubmit={onSaveAuth}>
            <AuthMethodFields
              value={editAuth}
              onChange={setEditAuth}
              googleConfigured={editing.googleConfigured}
              redirectUri={redirectUri}
              onOpenGoogleGuide={() => setGuide("google")}
            />
            {error ? <p className="error">{error}</p> : null}
            <div className="hero-actions">
              <Button type="submit">Save sign-in methods</Button>
            </div>
          </form>
        </GuideModal>
      ) : null}

      {guide === "smtp" ? (
        <GuideModal title="How to set up SMTP" onClose={() => setGuide(null)}>
          <SmtpGuide />
        </GuideModal>
      ) : null}
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUri={redirectUri} />
        </GuideModal>
      ) : null}

      {confirmStop ? (
        <GuideModal
          title={`Stop ${confirmStop.name}?`}
          onClose={() => setConfirmStop(null)}
          confirmLabel={null}
        >
          <p>
            Members will not be able to sign in or use this organization until you re-enable it.
            Data is kept on the instance.
          </p>
          {error ? <p className="error">{error}</p> : null}
          <div className="hero-actions">
            <Button type="button" variant="ghost" onClick={() => setConfirmStop(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={actionBusy} onClick={() => void onStopOrg()}>
              {actionBusy ? "Stopping…" : "Stop organization"}
            </Button>
          </div>
        </GuideModal>
      ) : null}

      {confirmDelete ? (
        <GuideModal
          title={`Delete ${confirmDelete.name}?`}
          onClose={() => setConfirmDelete(null)}
          confirmLabel={null}
        >
          <p>
            This permanently removes the organization, all members, departments, and records. This
            cannot be undone.
          </p>
          {error ? <p className="error">{error}</p> : null}
          <div className="hero-actions">
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="tenant-action-danger"
              disabled={actionBusy}
              onClick={() => void onDeleteOrg()}
            >
              {actionBusy ? "Deleting…" : "Delete permanently"}
            </Button>
          </div>
        </GuideModal>
      ) : null}
    </AppShell>
  );
}
