import { useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import type { HrmsModule } from "../../lib/types";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import { adminDisplayName, type EntityAdmin } from "../admin/utils";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";

const emptyAuth = (): AuthMethodValue => ({
  googleLoginEnabled: false,
  googleClientId: "",
  googleClientSecret: "",
});

type Props = {
  modules: HrmsModule[];
  redirectUri: string;
  instanceRedirectUri: string;
  instanceGoogleConfigured: boolean;
  existingAdmins: EntityAdmin[];
  onClose: () => void;
  onCreated: (message: string) => void;
  onError: (message: string) => void;
};

export default function OnboardOrgModal({
  modules,
  redirectUri,
  instanceRedirectUri,
  instanceGoogleConfigured,
  existingAdmins,
  onClose,
  onCreated,
  onError,
}: Props) {
  const [saving, setSaving] = useState(false);
  const [guide, setGuide] = useState<"google" | null>(null);
  const [form, setForm] = useState({
    name: "",
    adminEmail: "",
    adminMode: "dedicated" as "shared" | "dedicated",
    sharedAdminUserId: "",
    moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
    holidayCalendarIds: [] as string[],
    auth: emptyAuth(),
  });

  const onSubmit = submitHandler(async () => {
    setSaving(true);
    try {
      const sharedAdmin =
        form.adminMode === "shared"
          ? existingAdmins.find((admin) => admin.id === form.sharedAdminUserId)
          : null;
      const adminEmail =
        form.adminMode === "shared" ? (sharedAdmin?.email ?? "") : form.adminEmail.trim();
      if (!adminEmail) {
        onError(
          form.adminMode === "shared"
            ? "Select an existing administrator, or invite a dedicated administrator."
            : "Administrator email is required.",
        );
        return;
      }
      const body = await api<{ success: true; message: string }>("/api/platform/organizations", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          adminEmail,
          adminMode: form.adminMode,
          sharedAdminUserId: sharedAdmin?.id,
          moduleIds: form.moduleIds,
          holidayCalendarIds: form.holidayCalendarIds,
          googleLoginEnabled: form.auth.googleLoginEnabled,
          googleClientId: form.auth.googleClientId || undefined,
          googleClientSecret: form.auth.googleClientSecret || undefined,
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
      <GuideModal title="Onboard an entity" onClose={onClose} confirmLabel={null} size="xl">
        <form className="admin-modal-form" onSubmit={onSubmit}>
          <p className="admin-help">
            Create a new entity and assign an administrator. One administrator can manage every
            entity, or each entity can have its own administrator.
          </p>
          <label className="admin-field">
            <span>Entity name</span>
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Entity name"
              required
            />
          </label>

          <HolidayCalendarMultiSelect
            selectedIds={form.holidayCalendarIds}
            onChange={(holidayCalendarIds) => setForm({ ...form, holidayCalendarIds })}
          />

          <fieldset className="admin-choice-fieldset">
            <legend>Administrator access</legend>
            <label className={`admin-choice${form.adminMode === "shared" ? " is-on" : ""}`}>
              <input
                type="radio"
                name="admin-mode"
                checked={form.adminMode === "shared"}
                disabled={existingAdmins.length === 0}
                onChange={() => setForm({ ...form, adminMode: "shared" })}
              />
              <span>
                <strong>Use an existing administrator</strong>
                <small>
                  {existingAdmins.length
                    ? "Grant an administrator who already manages another entity access to this one."
                    : "Available after at least one administrator has accepted an invitation."}
                </small>
              </span>
            </label>
            <label className={`admin-choice${form.adminMode === "dedicated" ? " is-on" : ""}`}>
              <input
                type="radio"
                name="admin-mode"
                checked={form.adminMode === "dedicated"}
                onChange={() => setForm({ ...form, adminMode: "dedicated" })}
              />
              <span>
                <strong>Invite a dedicated administrator</strong>
                <small>Send an invitation to a new administrator for this entity only.</small>
              </span>
            </label>
          </fieldset>

          {form.adminMode === "shared" ? (
            <label className="admin-field">
              <span>Administrator</span>
              <select
                value={form.sharedAdminUserId}
                onChange={(event) => setForm({ ...form, sharedAdminUserId: event.target.value })}
                required
                disabled={existingAdmins.length === 0}
              >
                {existingAdmins.length === 0 ? (
                  <option value="">No administrators available yet</option>
                ) : (
                  <>
                    <option value="">Select administrator</option>
                    {existingAdmins.map((admin) => (
                      <option key={admin.id} value={admin.id}>
                        {adminDisplayName(admin)} · {admin.email}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </label>
          ) : (
            <label className="admin-field">
              <span>Administrator email</span>
              <input
                type="email"
                value={form.adminEmail}
                onChange={(event) => setForm({ ...form, adminEmail: event.target.value })}
                placeholder="Administrator email"
                required
              />
            </label>
          )}

          <AuthMethodFields
            value={form.auth}
            onChange={(auth) => setForm({ ...form, auth })}
            instanceGoogleConfigured={instanceGoogleConfigured}
            redirectUri={redirectUri}
            onOpenGoogleGuide={() => setGuide("google")}
          />
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="admin-btn-primary" disabled={saving}>
              {saving
                ? "Creating entity…"
                : form.adminMode === "shared"
                  ? "Create entity"
                  : "Create entity and send invitation"}
            </Button>
          </div>
        </form>
      </GuideModal>
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </>
  );
}
