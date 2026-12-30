import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import type { HrmsModule } from "../../lib/types";
import AuthMethodFields, { type AuthMethodValue } from "../../ui/AuthMethodFields";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import { readLogoFile } from "../../lib/org";
import { type EntityAdmin } from "../admin/utils";
import EntityAdministratorPicker, { type AdminPickerValue } from "./EntityAdministratorPicker";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";
import EntityModulesSelector from "./EntityModulesSelector";
import ReimbursementSetupModal, { beginBillablesConsent } from "./ReimbursementSetupModal";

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
  const [attempted, setAttempted] = useState(false);
  const [connectBillables, setConnectBillables] = useState(false);
  const [showReimbursementSetup, setShowReimbursementSetup] = useState(false);
  const [guide, setGuide] = useState<"google" | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [adminPick, setAdminPick] = useState<AdminPickerValue>(() =>
    initialAdminPick(existingAdmins),
  );
  const [form, setForm] = useState({
    name: "",
    logoDataUrl: null as string | null,
    moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
    holidayCalendarIds: [] as string[],
    reimbursementSource: "in_house" as "in_house" | "external" | "billables",
    reimbursementProvider: "",
    reimbursementApiUrl: "",
    reimbursementApiToken: "",
    auth: emptyAuth(),
  });

  useEffect(() => {
    if (modules.length > 0) {
      setForm((prev) => {
        if (prev.moduleIds.length === 0) {
          return {
            ...prev,
            moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
          };
        }
        return prev;
      });
    }
  }, [modules]);

  const onSubmit = submitHandler(async () => {
    setAttempted(true);
    if (form.name.trim().length < 2) {
      onError("Entity name is required.");
      return;
    }
    if (adminPick.mode === "existing" && !adminPick.userId) {
      onError("Choose an administrator from the list, or enter a work email to invite.");
      return;
    }
    if (adminPick.mode === "invite" && !adminPick.email.trim()) {
      onError("Enter an email address for the administrator invitation.");
      return;
    }
    if (form.moduleIds.includes("reimbursements") && form.reimbursementSource === "external") {
      try {
        const url = new URL(form.reimbursementApiUrl);
        if (
          url.protocol !== "https:" ||
          !form.reimbursementProvider.trim() ||
          url.username ||
          url.password
        )
          throw new Error();
      } catch {
        onError("Enter a provider name and a valid HTTPS API URL for external reimbursements.");
        return;
      }
    }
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

      const body = await api<{
        success: true;
        message: string;
        data: { organization: { id: string } };
      }>("/api/platform/organizations", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          logoUrl: form.logoDataUrl || undefined,
          adminEmail,
          adminMode,
          sharedAdminUserId,
          moduleIds: form.moduleIds,
          holidayCalendarIds: form.holidayCalendarIds,
          reimbursementSource: form.reimbursementSource,
          reimbursementProvider: form.reimbursementProvider.trim() || undefined,
          reimbursementApiUrl: form.reimbursementApiUrl.trim() || undefined,
          reimbursementApiToken: form.reimbursementApiToken || undefined,
          googleLoginEnabled: form.auth.googleLoginEnabled,
          googleClientId: form.auth.googleClientId || undefined,
          googleClientSecret: form.auth.googleClientSecret || undefined,
        }),
      });
      onCreated(body.message);
      onClose();
      if (connectBillables && form.moduleIds.includes("reimbursements")) {
        try {
          await beginBillablesConsent(body.data.organization.id);
        } catch (err) {
          onError(
            `Entity created. ${err instanceof Error ? err.message : "Connect Billables from Entity Features."}`,
          );
        }
      }
    } finally {
      setSaving(false);
    }
  }, onError);

  const sendingInvite = adminPick.mode === "invite";
  const invalidName = attempted && form.name.trim().length < 2;

  return (
    <>
      <AdminModal
        title="Add entity"
        subtitle="Create a legal entity and its first administrator."
        size="lg"
        onClose={() => !saving && !showReimbursementSetup && onClose()}
      >
        <form className="admin-modal-form onboard-entity-form" onSubmit={onSubmit} noValidate>
          <section
            className="onboard-section onboard-entity-details"
            aria-labelledby="onboard-details-title"
          >
            <h3 id="onboard-details-title" className="onboard-section-title">
              Entity details
            </h3>
            <div className="admin-field-grid">
              <label className={`admin-field${invalidName ? " is-invalid" : ""}`}>
                <span>Entity name</span>
                <input
                  className="onboard-entity-name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  required
                  minLength={2}
                  autoComplete="off"
                  aria-invalid={invalidName}
                  aria-describedby={invalidName ? "onboard-name-error" : undefined}
                />
                {invalidName ? (
                  <small id="onboard-name-error" className="field-error">
                    Entity name is required.
                  </small>
                ) : null}
              </label>
              <div className="admin-field">
                <span>Entity logo (optional)</span>
                <div className="onboard-logo-actions">
                  {form.logoDataUrl ? (
                    <img
                      className="onboard-logo-preview"
                      src={form.logoDataUrl}
                      alt="Entity logo preview"
                    />
                  ) : null}
                  <Button
                    variant="ghost"
                    className="btn-sm"
                    aria-describedby="onboard-logo-hint"
                    onClick={() => logoInputRef.current?.click()}
                  >
                    {form.logoDataUrl ? "Change logo" : "Upload logo"}
                  </Button>
                  {form.logoDataUrl ? (
                    <Button
                      variant="ghost"
                      className="btn-sm"
                      onClick={() => setForm((current) => ({ ...current, logoDataUrl: null }))}
                    >
                      Remove logo
                    </Button>
                  ) : null}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    hidden
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file) return;
                      try {
                        const dataUrl = await readLogoFile(file);
                        setForm((current) => ({ ...current, logoDataUrl: dataUrl }));
                      } catch (error) {
                        onError(
                          error instanceof Error ? error.message : "Could not read logo image.",
                        );
                      }
                    }}
                  />
                </div>
                <small id="onboard-logo-hint">PNG, JPEG, WebP, or SVG (under 1.5 MB)</small>
              </div>
            </div>
            <HolidayCalendarMultiSelect
              selectedIds={form.holidayCalendarIds}
              onChange={(holidayCalendarIds) => setForm({ ...form, holidayCalendarIds })}
            />
          </section>

          <section className="onboard-section onboard-section-wide">
            <EntityModulesSelector
              modules={modules}
              selectedIds={form.moduleIds}
              onChange={(moduleIds) => {
                const wasEnabled = form.moduleIds.includes("reimbursements");
                const isEnabled = moduleIds.includes("reimbursements");
                setForm({ ...form, moduleIds });
                if (!wasEnabled && isEnabled) setShowReimbursementSetup(true);
              }}
              disabled={saving}
            />
            {form.moduleIds.includes("reimbursements") ? (
              <button
                type="button"
                className="entity-modules-btn"
                onClick={() => setShowReimbursementSetup(true)}
                disabled={saving}
              >
                Configure Reimbursements
              </button>
            ) : null}
          </section>

          <section className="onboard-section">
            <div
              className={
                attempted &&
                ((adminPick.mode === "existing" && !adminPick.userId) ||
                  (adminPick.mode === "invite" && !adminPick.email.trim()))
                  ? "admin-field is-invalid"
                  : undefined
              }
            >
              <EntityAdministratorPicker
                admins={existingAdmins}
                value={adminPick}
                onChange={setAdminPick}
              />
              {attempted &&
              ((adminPick.mode === "existing" && !adminPick.userId) ||
                (adminPick.mode === "invite" && !adminPick.email.trim())) ? (
                <small className="field-error">Choose or invite an administrator.</small>
              ) : null}
            </div>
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
      </AdminModal>
      {showReimbursementSetup ? (
        <ReimbursementSetupModal
          connectAfterCreate={connectBillables}
          onConnectAfterCreateChange={setConnectBillables}
          value={{
            source: form.reimbursementSource,
            provider: form.reimbursementProvider,
            apiUrl: form.reimbursementApiUrl,
            apiToken: form.reimbursementApiToken,
          }}
          onChange={(setup) =>
            setForm({
              ...form,
              reimbursementSource: setup.source,
              reimbursementProvider: setup.provider,
              reimbursementApiUrl: setup.apiUrl,
              reimbursementApiToken: setup.apiToken,
            })
          }
          onClose={() => setShowReimbursementSetup(false)}
        />
      ) : null}
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </>
  );
}
