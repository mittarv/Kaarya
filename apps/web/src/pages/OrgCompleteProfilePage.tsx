import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { dialCodeForCountry, findCountryOption, withCountryDialCode } from "../lib/country-options";
import { personDisplayName } from "../lib/display-name";
import { getToken, readUser, saveSession, userOrgPath } from "../lib/auth";
import { validateMobileNumber, validatePostalCode } from "../lib/profile-contact";
import { uploadProfilePhoto } from "../lib/upload-logo";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";
import Select, { GENDER_OPTIONS } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";

type SelfProfile = {
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string | null;
  employeeNumber: string | null;
  profileComplete: boolean;
  missingFields: string[];
  profile: Record<string, string | null>;
};

const required = [
  "phone",
  "dateOfBirth",
  "gender",
  "addressLine1",
  "city",
  "country",
  "emergencyContactName",
  "emergencyContactPhone",
] as const;

export default function OrgCompleteProfilePage() {
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const home = userOrgPath(readUser());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");

  useEffect(() => {
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile")
      .then((body) => {
        setMeta(body.data);
        if (body.data.profileComplete) {
          navigate(home, { replace: true });
          return;
        }
        setForm(
          Object.fromEntries(
            Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
          ),
        );
      })
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load profile."))
      .finally(() => setLoading(false));
  }, [navigate, showError]);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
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

  const onSave = submitHandler(async () => {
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
      await api("/api/org/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          section: "personal",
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
      if (photoFile) {
        const avatarUrl = await uploadProfilePhoto(photoFile);
        const token = getToken();
        const user = readUser();
        if (token && user) {
          saveSession(token, { ...user, avatarUrl });
        }
      }
      showSuccess("Profile saved.");
      navigate(home, { replace: true });
      window.location.assign(home);
    } finally {
      setSaving(false);
    }
  }, showError);

  if (loading) {
    return <LoadingMark label="Loading your profile" />;
  }

  return (
    <div className="org-stack">
      <header className="app-hero">
        <p className="eyebrow">Welcome</p>
        <h1>Complete your profile</h1>
        <p className="lede">
          You are an employee first — after this you land on My Space. HR or manager tools only
          appear in the nav if your system access role allows them.
        </p>
        <p className="hint">
          {meta
            ? `${personDisplayName(
                meta.firstName,
                meta.lastName,
                readUser()?.memberships?.[0]?.organization.name,
                meta.email,
              )} · ${meta.email}${meta.employeeNumber ? ` · ${meta.employeeNumber}` : ""}`
            : "Fill the required details before using HRMS."}
        </p>
      </header>
      <form className="card" onSubmit={onSave}>
        {meta?.missingFields?.length ? (
          <Callout title="Still needed" items={meta.missingFields}>
            Fill these required fields to finish your profile.
          </Callout>
        ) : (
          <p className="hint">
            Required fields must be filled. You will see this screen every time until they are
            complete.
          </p>
        )}
        <div className="profile-identity">
          <LogoControl
            variant="photo"
            previewUrl={photoPreview || meta?.avatarUrl || null}
            error={photoError}
            emptyLabel="Add photo"
            onPicked={(file) => {
              setPhotoFile(file);
              setPhotoError("");
            }}
            onRemove={
              photoFile
                ? () => {
                    setPhotoFile(null);
                    setPhotoError("");
                  }
                : undefined
            }
            onError={setPhotoError}
          />
          <p className="hint">Optional. Same file types as the organization logo — max 1.5 MB.</p>
        </div>
        <div className="grid-2">
          <label>
            <FieldLabel required>Phone</FieldLabel>
            <input
              value={form.phone || ""}
              onChange={(e) => set("phone", e.target.value)}
              required={required.includes("phone")}
              inputMode="tel"
              autoComplete="tel"
              placeholder={phonePlaceholder}
            />
          </label>
          <label>
            <FieldLabel required>Date of birth</FieldLabel>
            <input
              type="date"
              value={form.dateOfBirth || ""}
              onChange={(e) => set("dateOfBirth", e.target.value)}
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            <FieldLabel required>Gender</FieldLabel>
            <Select
              value={form.gender || ""}
              onChange={(next) => set("gender", next)}
              required
              options={GENDER_OPTIONS}
            />
          </label>
          <label>
            Personal email
            <input
              type="email"
              value={form.personalEmail || ""}
              onChange={(e) => set("personalEmail", e.target.value)}
            />
          </label>
        </div>
        <label>
          <FieldLabel required>Address</FieldLabel>
          <input
            value={form.addressLine1 || ""}
            onChange={(e) => set("addressLine1", e.target.value)}
            required
          />
        </label>
        <label>
          Address line 2
          <input
            value={form.addressLine2 || ""}
            onChange={(e) => set("addressLine2", e.target.value)}
          />
        </label>
        <div className="grid-2">
          <label>
            <FieldLabel required>City</FieldLabel>
            <input value={form.city || ""} onChange={(e) => set("city", e.target.value)} required />
          </label>
          <label>
            State
            <input value={form.state || ""} onChange={(e) => set("state", e.target.value)} />
          </label>
        </div>
        <div className="grid-2">
          <label>
            {postalLabel}
            <input
              value={form.postalCode || ""}
              onChange={(e) => set("postalCode", e.target.value)}
              placeholder={selectedCountry?.postalHint || postalLabel}
              inputMode="text"
              autoComplete="postal-code"
              pattern={selectedCountry?.postalPattern || undefined}
            />
          </label>
          <label>
            <FieldLabel required>Country</FieldLabel>
            <CountrySelect value={form.country || ""} onChange={onCountryChange} required />
          </label>
        </div>
        <div className="grid-2">
          <label>
            <FieldLabel required>Contact person</FieldLabel>
            <input
              value={form.emergencyContactName || ""}
              onChange={(e) => set("emergencyContactName", e.target.value)}
              required
              placeholder="Name of someone we can call"
            />
          </label>
          <label>
            <FieldLabel required>Contact person's mobile</FieldLabel>
            <input
              value={form.emergencyContactPhone || ""}
              onChange={(e) => set("emergencyContactPhone", e.target.value)}
              required
              inputMode="tel"
              autoComplete="tel"
              placeholder={phonePlaceholder}
            />
          </label>
        </div>
        <label>
          Relationship
          <input
            value={form.emergencyContactRelation || ""}
            onChange={(e) => set("emergencyContactRelation", e.target.value)}
            placeholder="e.g. Spouse, parent"
          />
        </label>
        <div className="form-save-actions">
          <Button type="submit" disabled={saving} className="btn-sm">
            {saving ? "Saving…" : "Save and continue"}
          </Button>
        </div>
      </form>
    </div>
  );
}
