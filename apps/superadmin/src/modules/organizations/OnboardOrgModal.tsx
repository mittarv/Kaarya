import { useState } from "react";
import { api } from "../../lib/api";
import { submitHandler, useColorCatalog } from "../../lib/catalog";
import type { HrmsModule } from "../../lib/types";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import Button from "../../ui/Button";
import ColorPalette from "../../ui/ColorPalette";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";

const emptyAuth = (): AuthMethodValue => ({
  passwordLoginEnabled: true,
  googleLoginEnabled: false,
  googleClientId: "",
  googleClientSecret: "",
});

type Props = {
  modules: HrmsModule[];
  redirectUri: string;
  instanceGoogleConfigured: boolean;
  onClose: () => void;
  onCreated: (message: string) => void;
  onError: (message: string) => void;
};

export default function OnboardOrgModal({
  modules,
  redirectUri,
  instanceGoogleConfigured,
  onClose,
  onCreated,
  onError,
}: Props) {
  const { catalog, presets } = useColorCatalog();
  const [saving, setSaving] = useState(false);
  const [guide, setGuide] = useState<"google" | null>(null);
  const [form, setForm] = useState({
    name: "",
    adminEmail: "",
    moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
    colors: { primary: "#033348", secondary: "#0c8b94", accent: "#12b9b4" } as Record<
      string,
      string
    >,
    auth: emptyAuth(),
  });

  const toggleModule = (module: HrmsModule, enabled: boolean) => {
    if (module.core) return;
    setForm((current) => ({
      ...current,
      moduleIds: enabled
        ? [...current.moduleIds, module.id]
        : current.moduleIds.filter((id) => id !== module.id),
    }));
  };
  void toggleModule;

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
          passwordLoginEnabled: true,
          googleLoginEnabled: false,
          // ...form.auth,
        }),
      });
      onCreated(body.message);
      onClose();
    } finally {
      setSaving(false);
    }
  }, onError);

  return (
    <>
      {/* <GuideModal title="Onboard an organization" onClose={onClose} confirmLabel={null}> */}
      <GuideModal title="Onboard an entity" onClose={onClose} confirmLabel={null} size="xl">
        <form className="admin-modal-form" onSubmit={onSubmit}>
          <p className="admin-help">
            {/* Create a tenant, choose how its people sign in, pick modules, then send the admin
            invite. */}
            Create a tenant, choose how its people sign in, pick brand colors, then send the admin
            invite.
          </p>
          <label className="admin-field">
            {/* <span>Organization name</span> */}
            <span>Entity name</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Mitt Arv"
              required
            />
          </label>
          <label className="admin-field">
            <span>Admin email</span>
            <input
              type="email"
              value={form.adminEmail}
              onChange={(event) => setForm({ ...form, adminEmail: event.target.value })}
              placeholder="admin@company.com"
              required
            />
          </label>
          <AuthMethodFields
            value={form.auth}
            onChange={(auth) => setForm({ ...form, auth })}
            instanceGoogleConfigured={instanceGoogleConfigured}
            redirectUri={redirectUri}
            onOpenGoogleGuide={() => setGuide("google")}
          />
          {/* Modules in catalog — commented, do not delete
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
          */}
          <div className="god-details is-open">
            <p className="god-details-title">Brand colors</p>
            <p className="hint">Pick a palette. The live preview updates as you choose.</p>
            {catalog.length ? (
              <ColorPalette
                catalog={catalog}
                presets={presets}
                value={form.colors}
                onChange={(colors) => setForm({ ...form, colors })}
              />
            ) : null}
          </div>
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="admin-btn-primary" disabled={saving}>
              {/* {saving ? "Creating organization…" : "Create organization and email admin"} */}
              {saving ? "Creating entity…" : "Create entity and email admin"}
            </Button>
          </div>
        </form>
      </GuideModal>
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUri={redirectUri} />
        </GuideModal>
      ) : null}
    </>
  );
}
