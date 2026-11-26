import { useEffect, useState } from "react";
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
  const [showReimbursementSetup, setShowReimbursementSetup] = useState(false);
  const [guide, setGuide] = useState<"google" | null>(null);
  const [adminPick, setAdminPick] = useState<AdminPickerValue>(() =>
    initialAdminPick(existingAdmins),
  );
  const [form, setForm] = useState({
    name: "",
    logoDataUrl: null as string | null,
    moduleIds: modules.filter((module) => module.defaultEnabled).map((module) => module.id),
    holidayCalendarIds: [] as string[],
    reimbursementSource: "in_house" as "in_house" | "external",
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

      const body = await api<{ success: true; message: string }>("/api/platform/organizations", {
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
    } finally {
      setSaving(false);
    }
  }, onError);

  const sendingInvite = adminPick.mode === "invite";

  return (
    <>
      <AdminModal
        title="Add entity"
        subtitle="Create a legal entity and its first administrator."
        size="lg"
        onClose={() => !saving && onClose()}
      >
        <form className="admin-modal-form onboard-entity-form" onSubmit={onSubmit} noValidate>
          <section className="onboard-section">
            <h3 className="onboard-section-title">Entity details</h3>
            <label
              className={`admin-field${attempted && form.name.trim().length < 2 ? " is-invalid" : ""}`}
            >
              <span>Entity name</span>
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                required
                minLength={2}
                autoComplete="off"
                aria-invalid={attempted && form.name.trim().length < 2}
              />
              {attempted && form.name.trim().length < 2 ? (
                <small className="field-error">Entity name is required.</small>
              ) : null}
            </label>
            <div className="admin-field">
              <span>Entity logo (optional)</span>
              <div
                style={{ display: "flex", alignItems: "center", gap: "1rem", marginTop: "0.35rem" }}
              >
                {form.logoDataUrl ? (
                  <div
                    style={{
                      position: "relative",
                      width: 52,
                      height: 52,
                      borderRadius: 8,
                      border: "1px solid var(--line, #cbd5e1)",
                      overflow: "hidden",
                      background: "var(--surface, #fff)",
                    }}
                  >
                    <img
                      src={form.logoDataUrl}
                      alt="Logo preview"
                      style={{ width: "100%", height: "100%", objectFit: "contain" }}
                    />
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, logoDataUrl: null })}
                      style={{
                        position: "absolute",
                        top: 2,
                        right: 2,
                        background: "rgba(0,0,0,0.6)",
                        color: "#fff",
                        border: "none",
                        borderRadius: "50%",
                        width: 18,
                        height: 18,
                        cursor: "pointer",
                        display: "grid",
                        placeItems: "center",
                        fontSize: 11,
                        lineHeight: 1,
                      }}
                      title="Remove logo"
                    >
                      ×
                    </button>
                  </div>
                ) : (
                  <label
                    className="button button--secondary"
                    style={{
                      cursor: "pointer",
                      fontSize: "0.85rem",
                      padding: "0.4rem 0.8rem",
                      margin: 0,
                    }}
                  >
                    Upload Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      style={{ display: "none" }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        try {
                          const dataUrl = await readLogoFile(file);
                          setForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
                        } catch (err) {
                          onError(
                            err instanceof Error ? err.message : "Could not read logo image.",
                          );
                        }
                      }}
                    />
                  </label>
                )}
                <span
                  className="hint"
                  style={{ fontSize: "0.8rem", color: "var(--muted, #64748b)" }}
                >
                  PNG, JPEG, WebP, or SVG (under 1.5 MB)
                </span>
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
        <AdminModal
          title="Set up Reimbursements"
          subtitle="Choose where this entity will manage and receive employee reimbursement claims."
          onClose={() => setShowReimbursementSetup(false)}
          size="md"
          footer={
            <Button
              type="button"
              className="admin-btn-primary"
              onClick={() => setShowReimbursementSetup(false)}
            >
              Done
            </Button>
          }
        >
          <label className="admin-field">
            <span>Reimbursement setup</span>
            <select
              value={form.reimbursementSource}
              onChange={(event) =>
                setForm({
                  ...form,
                  reimbursementSource: event.target.value as "in_house" | "external",
                })
              }
            >
              <option value="in_house">In-house (Kaarya)</option>
              <option value="external">External provider</option>
            </select>
          </label>
          {form.reimbursementSource === "external" ? (
            <>
              <label className="admin-field">
                <span>Provider name</span>
                <input
                  value={form.reimbursementProvider}
                  onChange={(event) =>
                    setForm({ ...form, reimbursementProvider: event.target.value })
                  }
                  placeholder="e.g. Acme Expenses"
                />
              </label>
              <label className="admin-field">
                <span>Claims API URL</span>
                <input
                  type="url"
                  value={form.reimbursementApiUrl}
                  onChange={(event) =>
                    setForm({ ...form, reimbursementApiUrl: event.target.value })
                  }
                  placeholder="https://provider.example/api/claims"
                />
              </label>
              <label className="admin-field">
                <span>Bearer token (optional)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.reimbursementApiToken}
                  onChange={(event) =>
                    setForm({ ...form, reimbursementApiToken: event.target.value })
                  }
                />
              </label>
              <p className="hint">
                Use the supported JSON contract described in Reimbursements after setup. The token
                is encrypted at rest.
              </p>
            </>
          ) : (
            <p className="hint">
              Employees will submit claims in Kaarya and your team will review them here.
            </p>
          )}
        </AdminModal>
      ) : null}
      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}
    </>
  );
}
