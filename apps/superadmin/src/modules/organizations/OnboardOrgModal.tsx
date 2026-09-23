import { useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import type { HrmsModule } from "../../lib/types";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import { type EntityAdmin } from "../admin/utils";
import EntityAdministratorPicker, { type AdminPickerValue } from "./EntityAdministratorPicker";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";
import HandbookPolicyMultiSelect from "./HandbookPolicyMultiSelect";

const emptyAuth = (): AuthMethodValue => ({
  googleLoginEnabled: false,
  googleClientId: "",
  googleClientSecret: "",
});

const initialAdminPick = (admins: EntityAdmin[]): AdminPickerValue =>
  admins.length > 0 ? { mode: "existing", userId: "" } : { mode: "invite", email: "" };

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
  const [adminPick, setAdminPick] = useState<AdminPickerValue>(() =>
    initialAdminPick(existingAdmins),
  );
  const [form, setForm] = useState({
    name: "",
    moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
    holidayCalendarIds: [] as string[],
    handbookPolicyIds: [] as string[],
    auth: emptyAuth(),
  });

  const onSubmit = submitHandler(async () => {
    setSaving(true);
    try {
      let adminMode: "shared" | "dedicated" = "dedicated";
      let adminEmail = "";
      let sharedAdminUserId: string | undefined;

      if (adminPick.mode === "existing") {
        if (!adminPick.userId) {
          onError("Choose an administrator from the list, or enter a work email to invite.");
          return;
        }
        const shared = existingAdmins.find((admin) => admin.id === adminPick.userId);
        if (!shared) {
          onError("Select a valid administrator.");
          return;
        }
        adminMode = "shared";
        adminEmail = shared.email;
        sharedAdminUserId = shared.id;
      } else {
        adminEmail = adminPick.email.trim();
        if (!adminEmail) {
          onError("Enter an email address for the administrator invitation.");
          return;
        }
      }

      const body = await api<{ success: true; message: string }>("/api/platform/organizations", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          adminEmail,
          adminMode,
          sharedAdminUserId,
          moduleIds: form.moduleIds,
          holidayCalendarIds: form.holidayCalendarIds,
          handbookPolicyIds: form.handbookPolicyIds,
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

  const sendingInvite = adminPick.mode === "invite";

  return (
    <>
      <GuideModal title="Onboard an entity" onClose={onClose} confirmLabel={null} size="xl">
        <form className="admin-modal-form onboard-entity-form" onSubmit={onSubmit}>
          <section className="onboard-section">
            <h3 className="onboard-section-title">Entity details</h3>
            <label className="admin-field">
              <span>Entity name</span>
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                required
                minLength={2}
                autoComplete="off"
              />
            </label>
            <HolidayCalendarMultiSelect
              selectedIds={form.holidayCalendarIds}
              onChange={(holidayCalendarIds) => setForm({ ...form, holidayCalendarIds })}
            />
            <HandbookPolicyMultiSelect
              selectedIds={form.handbookPolicyIds}
              onChange={(handbookPolicyIds) => setForm({ ...form, handbookPolicyIds })}
            />
          </section>

          <section className="onboard-section">
            <EntityAdministratorPicker
              admins={existingAdmins}
              value={adminPick}
              onChange={setAdminPick}
            />
          </section>

          <section className="onboard-section onboard-section-wide">
            <AuthMethodFields
              value={form.auth}
              onChange={(auth) => setForm({ ...form, auth })}
              instanceGoogleConfigured={instanceGoogleConfigured}
              redirectUri={redirectUri}
              onOpenGoogleGuide={() => setGuide("google")}
              layout="stacked"
            />
          </section>
          <div className="admin-form-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="admin-btn-primary" disabled={saving}>
              {saving
                ? "Creating entity…"
                : sendingInvite
                  ? "Create entity and send invitation"
                  : "Create entity"}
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
