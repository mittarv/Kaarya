import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { readUser, saveSession, getToken } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { dialCodeForCountry, findCountryOption, withCountryDialCode } from "../lib/country-options";
import { personDisplayName } from "../lib/display-name";
import { validateMobileNumber, validatePostalCode } from "../lib/profile-contact";
import { removeProfilePhoto, uploadProfilePhoto } from "../lib/upload-logo";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";
import Select, { GENDER_OPTIONS } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";
import SettingsFold from "../ui/SettingsFold";

type SelfProfile = {
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string | null;
  employeeNumber: string | null;
  roleSlug?: string;
  profileComplete: boolean;
  missingFields: string[];
  profile: Record<string, string | null>;
};

export default function OrgProfilePage({
  roleName,
  onUserNameChange,
  onClose,
  onDirtyChange,
}: {
  roleName?: string;
  onUserNameChange?: (name: string) => void;
  onClose?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const orgName = readUser()?.memberships?.[0]?.organization.name;
  const countries = useCountryCatalog();
  const selectedCountry = findCountryOption(countries, form.country);
  const phoneDial = dialCodeForCountry(countries, form.country);
  const phonePlaceholder = phoneDial ? `${phoneDial} 98765 43210` : "+91 98765 43210";
  const postalLabel = selectedCountry?.postalLabel || "Postal code";

  const onCountryChange = (next: string) => {
    const previousDial = dialCodeForCountry(countries, form.country);
    const nextDial = dialCodeForCountry(countries, next);
    setForm((current) => ({
      ...current,
      country: next,
      phone: withCountryDialCode(current.phone || "", previousDial, nextDial),
      emergencyContactPhone: withCountryDialCode(
        current.emergencyContactPhone || "",
        previousDial,
        nextDial,
      ),
    }));
  };

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  useEffect(() => {
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile")
      .then((body) => {
        setMeta(body.data);
        setPhotoFile(null);
        setPhotoRemoved(false);
        setPhotoError("");
        setForm({
          firstName: body.data.firstName || "",
          lastName: body.data.lastName || "",
          ...Object.fromEntries(
            Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
          ),
        });
        setSnapshot({
          firstName: body.data.firstName || "",
          lastName: body.data.lastName || "",
          ...Object.fromEntries(
            Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
          ),
        });
        setEditing(false);
      })
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load profile."))
      .finally(() => setLoading(false));
  }, [showError]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const onSave = submitHandler(async () => {
    if (!editing) return;
    const phoneError = validateMobileNumber(form.phone, countries, form.country);
    if (phoneError) {
      showError(phoneError);
      return;
    }
    const emergencyPhoneError = validateMobileNumber(
      form.emergencyContactPhone,
      countries,
      form.country,
    );
    if (emergencyPhoneError) {
      showError(`Contact person's mobile: ${emergencyPhoneError}`);
      return;
    }
    const postalError = validatePostalCode(form.postalCode, countries, form.country);
    if (postalError) {
      showError(postalError);
      return;
    }
    setSaving(true);
    try {
      const body = await api<{
        success: true;
        message: string;
        data: { firstName?: string; lastName?: string; email?: string; phone?: string | null };
      }>("/api/org/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone,
          dateOfBirth: form.dateOfBirth,
          gender: form.gender,
          nationality: form.nationality || null,
          maritalStatus: form.maritalStatus || null,
          personalEmail: form.personalEmail || null,
          bloodGroup: form.bloodGroup || null,
          emergencyContactName: form.emergencyContactName,
          emergencyContactPhone: form.emergencyContactPhone,
          emergencyContactRelation: form.emergencyContactRelation || null,
          addressLine1: form.addressLine1,
          addressLine2: form.addressLine2 || null,
          city: form.city,
          state: form.state || null,
          postalCode: form.postalCode || null,
          country: form.country,
        }),
      });

      let avatarUrl = photoRemoved ? null : (meta?.avatarUrl ?? null);
      if (photoFile) {
        avatarUrl = await uploadProfilePhoto(photoFile);
      } else if (photoRemoved && meta?.avatarUrl) {
        await removeProfilePhoto();
        avatarUrl = null;
      }

      const token = getToken();
      const user = readUser();
      if (token && user) {
        const next = {
          ...user,
          firstName: body.data.firstName || form.firstName,
          lastName: body.data.lastName || form.lastName,
          phone: body.data.phone ?? form.phone,
          avatarUrl,
        };
        saveSession(token, next);
        onUserNameChange?.(personDisplayName(next.firstName, next.lastName, orgName, next.email));
      }
      setMeta((current) =>
        current
          ? {
              ...current,
              firstName: body.data.firstName || form.firstName,
              lastName: body.data.lastName || form.lastName,
              avatarUrl,
            }
          : current,
      );
      setPhotoFile(null);
      setPhotoRemoved(false);
      setPhotoError("");
      setSnapshot({ ...form });
      setEditing(false);
      showSuccess(body.message || "Profile saved.");
    } finally {
      setSaving(false);
    }
  }, showError);

  const dirty =
    editing &&
    (JSON.stringify(form) !== JSON.stringify(snapshot) || Boolean(photoFile) || photoRemoved);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const discardEdits = () => {
    setForm({ ...snapshot });
    setPhotoFile(null);
    setPhotoRemoved(false);
    setPhotoError("");
    setEditing(false);
    setConfirmClose(false);
  };

  const onCancel = () => {
    discardEdits();
  };

  const requestClose = () => {
    if (!onClose) {
      return;
    }
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  const shownPhoto = photoRemoved ? null : photoPreview || meta?.avatarUrl || null;

  if (loading) {
    return <LoadingMark label="Loading your profile" />;
  }

  return (
    <div className="org-stack">
      <header className="app-hero profile-modal-head">
        <div>
          <h1>Profile settings</h1>
          <p className="lede">
            {meta
              ? `${meta.email}${meta.employeeNumber ? ` · ${meta.employeeNumber}` : ""}${
                  roleName ? ` · ${roleName}` : ""
                }`
              : "View and update your personal details."}
          </p>
        </div>
        <div className="profile-modal-head-actions">
          {!editing && meta ? (
            <Button type="button" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              className="workspace-icon-btn profile-modal-close"
              aria-label="Close"
              onClick={requestClose}
            >
              <X size={16} strokeWidth={2.2} />
            </button>
          ) : null}
        </div>
      </header>

      {meta?.profileComplete === false && meta.missingFields?.length ? (
        <Callout title="Complete your profile" items={meta.missingFields}>
          {editing
            ? "Fill these required fields, then save."
            : "A few required details are still empty. Choose Edit to add them."}
        </Callout>
      ) : null}

      <form
        className={`card profile-settings-form ${editing ? "" : "is-readonly"}`}
        onSubmit={(event) => {
          if (!editing) {
            event.preventDefault();
            return;
          }
          void onSave(event);
        }}
      >
        <div className="profile-identity">
          <LogoControl
            variant="photo"
            previewUrl={shownPhoto}
            readOnly={!editing}
            error={photoError}
            emptyLabel={editing ? "Add photo" : "No photo"}
            onPicked={(file) => {
              setPhotoFile(file);
              setPhotoRemoved(false);
              setPhotoError("");
            }}
            onRemove={
              editing
                ? () => {
                    setPhotoFile(null);
                    setPhotoRemoved(true);
                    setPhotoError("");
                  }
                : undefined
            }
            onError={setPhotoError}
          />
          <div className="profile-identity-fields">
            <div className="grid-2">
              <label>
                <FieldLabel required={editing}>First name</FieldLabel>
                <input
                  value={form.firstName || ""}
                  onChange={(e) => set("firstName", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                />
              </label>
              <label>
                <FieldLabel required={editing}>Last name</FieldLabel>
                <input
                  value={form.lastName || ""}
                  onChange={(e) => set("lastName", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                />
              </label>
            </div>
            <label>
              Email
              <input value={meta?.email || ""} disabled />
            </label>
          </div>
        </div>

        <SettingsFold
          title="Personal details"
          hint="Keep these current so HR and emergencies can reach you."
          openWhen={editing || meta?.profileComplete === false}
          nested
        >
          <div className="profile-details-fields">
            <div className="grid-2">
              <label>
                <FieldLabel required={editing}>Phone</FieldLabel>
                <input
                  value={form.phone || ""}
                  onChange={(e) => set("phone", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder={phonePlaceholder}
                />
              </label>
              <label>
                <FieldLabel required={editing}>Date of birth</FieldLabel>
                <input
                  type="date"
                  value={form.dateOfBirth || ""}
                  onChange={(e) => set("dateOfBirth", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                <FieldLabel required={editing}>Gender</FieldLabel>
                <Select
                  value={form.gender || ""}
                  onChange={(next) => set("gender", next)}
                  disabled={!editing}
                  required={editing}
                  options={GENDER_OPTIONS}
                />
              </label>
              <label>
                Personal email
                <input
                  type="email"
                  value={form.personalEmail || ""}
                  onChange={(e) => set("personalEmail", e.target.value)}
                  readOnly={!editing}
                />
              </label>
            </div>
            <label>
              <FieldLabel required={editing}>Address line 1</FieldLabel>
              <input
                value={form.addressLine1 || ""}
                onChange={(e) => set("addressLine1", e.target.value)}
                readOnly={!editing}
                required={editing}
              />
            </label>
            <label>
              Address line 2
              <input
                value={form.addressLine2 || ""}
                onChange={(e) => set("addressLine2", e.target.value)}
                readOnly={!editing}
              />
            </label>
            <div className="grid-2">
              <label>
                <FieldLabel required={editing}>City</FieldLabel>
                <input
                  value={form.city || ""}
                  onChange={(e) => set("city", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                />
              </label>
              <label>
                State
                <input
                  value={form.state || ""}
                  onChange={(e) => set("state", e.target.value)}
                  readOnly={!editing}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                {postalLabel}
                <input
                  value={form.postalCode || ""}
                  onChange={(e) => set("postalCode", e.target.value)}
                  readOnly={!editing}
                  placeholder={selectedCountry?.postalHint || postalLabel}
                  inputMode="text"
                  autoComplete="postal-code"
                  pattern={selectedCountry?.postalPattern || undefined}
                />
              </label>
              <label>
                <FieldLabel required={editing}>Country</FieldLabel>
                <CountrySelect
                  value={form.country || ""}
                  onChange={onCountryChange}
                  required={editing}
                  readOnly={!editing}
                />
              </label>
            </div>
            <div className="profile-emergency-grid">
              <label>
                <FieldLabel required={editing}>Contact person</FieldLabel>
                <input
                  value={form.emergencyContactName || ""}
                  onChange={(e) => set("emergencyContactName", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                  placeholder="Name of someone we can call"
                />
              </label>
              <label>
                <FieldLabel required={editing}>Contact person's mobile</FieldLabel>
                <input
                  value={form.emergencyContactPhone || ""}
                  onChange={(e) => set("emergencyContactPhone", e.target.value)}
                  readOnly={!editing}
                  required={editing}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder={phonePlaceholder}
                />
              </label>
              <label>
                Relationship
                <input
                  value={form.emergencyContactRelation || ""}
                  onChange={(e) => set("emergencyContactRelation", e.target.value)}
                  readOnly={!editing}
                  placeholder="e.g. Spouse, parent"
                />
              </label>
            </div>
          </div>
        </SettingsFold>
        {editing ? (
          <div className="hero-actions">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className={saving ? "is-busy" : ""}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        ) : null}
      </form>

      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-discard-title"
          >
            <div className="guide-modal-head">
              <h2 id="profile-discard-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved profile changes. Are you sure you want to discard them?</p>
            <div className="row-actions">
              <Button type="button" onClick={() => setConfirmClose(false)}>
                Continue Editing
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  discardEdits();
                  onClose?.();
                }}
              >
                Discard Changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
