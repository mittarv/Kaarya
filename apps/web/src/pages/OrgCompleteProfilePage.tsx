import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, LockKeyhole, TriangleAlert, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { dialCodeForCountry, findCountryOption, type CountryOption } from "../lib/country-options";
import { personDisplayName } from "../lib/display-name";
import { getToken, readUser, saveSession, userOrgPath } from "../lib/auth";
import { validateMobileNumber, validatePostalCode } from "../lib/profile-contact";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { uploadProfilePhoto } from "../lib/upload-logo";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import { personInitials, PersonAvatar } from "../ui/PersonAvatar";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";
import Select, { genderOptionsFor } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";
import PhoneDialField from "../ui/PhoneDialField";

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

type SectionId = "about" | "address" | "emergency";

const REQUIRED_FIELDS = [
  { key: "phone", label: "Contact number", section: "about" as const },
  { key: "dateOfBirth", label: "Date of birth", section: "about" as const },
  { key: "gender", label: "Gender", section: "about" as const },
  { key: "addressLine1", label: "Address", section: "address" as const },
  { key: "city", label: "City", section: "address" as const },
  { key: "country", label: "Country", section: "address" as const },
  { key: "emergencyContactName", label: "Name", section: "emergency" as const },
  {
    key: "emergencyContactPhone",
    label: "Mobile number",
    section: "emergency" as const,
  },
] as const;

const DRAFT_KEY = "hrms_complete_profile_draft";

const filled = (value?: string | null) => Boolean(value?.trim());

const stateChoices = (countries: CountryOption[], countryValue: string) => {
  const country = findCountryOption(countries, countryValue);
  return (country?.states ?? []).map((state) =>
    typeof state === "string"
      ? { value: state, label: state }
      : { value: state.name, label: state.name },
  );
};

const countFilled = (form: Record<string, string>, keys: readonly string[]) =>
  keys.filter((key) => filled(form[key])).length;

export default function OrgCompleteProfilePage({ orgName = "Kaarya" }: { orgName?: string }) {
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const home = userOrgPath(readUser());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [sameAsResidential, setSameAsResidential] = useState(false);
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [activeSection, setActiveSection] = useState<SectionId>("about");
  const [showNeededBanner, setShowNeededBanner] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const aboutRef = useRef<HTMLElement | null>(null);
  const addressRef = useRef<HTMLElement | null>(null);
  const emergencyRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile")
      .then((body) => {
        setMeta(body.data);
        if (body.data.missingFields.length === 0) {
          navigate(home, { replace: true });
          return;
        }
        const fromApi = Object.fromEntries(
          Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
        );
        let merged = fromApi;
        try {
          const raw = sessionStorage.getItem(DRAFT_KEY);
          if (raw) {
            const draft = JSON.parse(raw) as Record<string, string>;
            merged = { ...fromApi, ...draft };
          }
        } catch {
          /* ignore corrupt draft */
        }
        setForm(merged);
        setSameAsResidential(permanentMatchesResidential(merged));
      })
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load profile."))
      .finally(() => setLoading(false));
  }, [home, navigate, showError]);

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
    if (loading || !meta) return;
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      /* private mode / quota */
    }
  }, [form, loading, meta]);

  useEffect(() => {
    if (!sameAsResidential) return;
    setForm((current) => {
      const copied = copyResidentialToPermanent(current);
      const unchanged =
        copied.permanentAddressLine1 === current.permanentAddressLine1 &&
        copied.permanentAddressLine2 === current.permanentAddressLine2 &&
        copied.permanentCity === current.permanentCity &&
        copied.permanentState === current.permanentState &&
        copied.permanentPostalCode === current.permanentPostalCode &&
        copied.permanentCountry === current.permanentCountry;
      return unchanged ? current : copied;
    });
  }, [
    sameAsResidential,
    form.addressLine1,
    form.addressLine2,
    form.city,
    form.state,
    form.postalCode,
    form.country,
  ]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const countries = useCountryCatalog();
  const selectedCountry = findCountryOption(countries, form.country);
  const phoneDial = dialCodeForCountry(countries, form.country);
  const postalLabel = selectedCountry?.postalLabel || "Postal code";

  const missingRequired = useMemo(
    () => REQUIRED_FIELDS.filter((field) => !filled(form[field.key])),
    [form],
  );
  const requiredTotal = REQUIRED_FIELDS.length;
  const requiredDone = requiredTotal - missingRequired.length;
  const percent = Math.round((requiredDone / requiredTotal) * 100);
  const canContinue = missingRequired.length === 0;

  const aboutDone = countFilled(form, ["phone", "dateOfBirth", "gender"]);
  const aboutTotal = 3;
  const addressDone = countFilled(form, ["addressLine1", "city", "country"]);
  const addressTotal = 3;
  const emergencyDone = countFilled(form, ["emergencyContactName", "emergencyContactPhone"]);
  const emergencyTotal = 2;

  const displayName = meta
    ? personDisplayName(meta.firstName, meta.lastName, orgName, meta.email)
    : "";
  const initials = personInitials(meta?.firstName, meta?.lastName, meta?.email);
  const identityLine = meta
    ? [displayName, meta.email, meta.employeeNumber].filter(Boolean).join(" · ")
    : "";

  const onCountryChange = (key: "country" | "permanentCountry", next: string) => {
    const stateKey = key === "country" ? "state" : "permanentState";
    const choices = stateChoices(countries, next);
    setForm((current) => {
      const currentState = current[stateKey] || "";
      const keep = choices.some((row) => row.value === currentState);
      return {
        ...current,
        [key]: next,
        [stateKey]: choices.length && !keep ? "" : currentState,
      };
    });
  };

  const jumpTo = (section: SectionId) => {
    setActiveSection(section);
    const node =
      section === "about"
        ? aboutRef.current
        : section === "address"
          ? addressRef.current
          : emergencyRef.current;
    node?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const fieldError = (key: string) =>
    attempted && !filled(form[key]) ? "Required to continue" : "";

  const onSave = submitHandler(async () => {
    setAttempted(true);
    if (!canContinue) {
      showError("Complete the required fields to continue.");
      const first = missingRequired[0];
      if (first) jumpTo(first.section);
      return;
    }
    const phoneError = validateMobileNumber(form.phone, countries, form.country);
    if (phoneError) {
      showError(phoneError);
      jumpTo("about");
      return;
    }
    const emergencyPhoneError = validateMobileNumber(
      form.emergencyContactPhone,
      countries,
      form.country,
    );
    if (emergencyPhoneError) {
      showError(`Mobile number: ${emergencyPhoneError}`);
      jumpTo("emergency");
      return;
    }
    const postalError = validatePostalCode(form.postalCode, countries, form.country);
    if (postalError) {
      showError(postalError);
      jumpTo("address");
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
          permanentAddressLine1: form.permanentAddressLine1 || null,
          permanentAddressLine2: form.permanentAddressLine2 || null,
          permanentCity: form.permanentCity || null,
          permanentState: form.permanentState || null,
          permanentPostalCode: form.permanentPostalCode || null,
          permanentCountry: form.permanentCountry || null,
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
      sessionStorage.removeItem(DRAFT_KEY);
      showSuccess("Profile saved. Welcome to your dashboard.");
      navigate(home, { replace: true });
      window.location.assign(home);
    } finally {
      setSaving(false);
    }
  }, showError);

  if (loading) {
    return <LoadingMark label="Loading your profile" fullPage showText />;
  }

  return (
    <div className="profile-setup">
      <div className="profile-setup-body">
        <nav className="profile-setup-crumb" aria-label="Breadcrumb">
          <Link to={home}>Dashboard</Link>
          <ChevronRight size={12} strokeWidth={2} aria-hidden />
          <span>Profile setup</span>
        </nav>

        <div className="profile-setup-layout">
          <aside className="profile-setup-rail">
            <section className="profile-setup-card profile-setup-identity-card">
              <div className="profile-setup-identity-row">
                <PersonAvatar
                  firstName={meta?.firstName}
                  lastName={meta?.lastName}
                  email={meta?.email}
                  avatarUrl={photoPreview || meta?.avatarUrl}
                  size="lg"
                />
                <div className="profile-setup-identity-copy">
                  <h2>{displayName || initials}</h2>
                  <p>{meta?.email}</p>
                  {meta?.employeeNumber ? <p>Employee ID · {meta.employeeNumber}</p> : null}
                </div>
              </div>
              <div className="profile-setup-progress-block">
                <div className="profile-setup-progress-meta">
                  <span>Profile completion</span>
                  <strong>{percent}%</strong>
                </div>
                <div className="profile-setup-progress-track" aria-hidden>
                  <div className="profile-setup-progress-fill" style={{ width: `${percent}%` }} />
                </div>
              </div>
              <div className="profile-setup-steps" role="navigation" aria-label="Profile setup">
                <p className="profile-setup-steps-label">Profile setup</p>
                {(
                  [
                    {
                      id: "about" as const,
                      title: "About you",
                      done: aboutDone,
                      total: aboutTotal,
                    },
                    {
                      id: "address" as const,
                      title: "Address",
                      done: addressDone,
                      total: addressTotal,
                    },
                    {
                      id: "emergency" as const,
                      title: "Emergency contact",
                      done: emergencyDone,
                      total: emergencyTotal,
                    },
                  ] as const
                ).map((step, index) => {
                  const complete = step.done >= step.total;
                  const active = activeSection === step.id;
                  return (
                    <button
                      key={step.id}
                      type="button"
                      className={`profile-setup-step${active ? " is-active" : ""}${complete ? " is-complete" : ""}`}
                      onClick={() => jumpTo(step.id)}
                    >
                      <span className="profile-setup-step-index">{index + 1}</span>
                      <span className="profile-setup-step-copy">
                        <strong>{step.title}</strong>
                        <span>
                          {Math.min(step.done, step.total)} of {step.total} complete
                        </span>
                      </span>
                      <span
                        className={`profile-setup-step-dot${complete ? " is-done" : step.done > 0 ? " is-partial" : ""}`}
                        aria-hidden
                      />
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="profile-setup-card" id="profile-setup-help">
              <h3>What happens next?</h3>
              <p>
                Once required details are complete, you&apos;ll land on Dashboard. Your access is
                controlled by your role.
              </p>
            </section>
          </aside>

          <main className="profile-setup-main">
            <header className="profile-setup-hero">
              <p className="profile-setup-eyebrow">Welcome</p>
              <h1>Complete your profile</h1>
              <p className="lede">
                A few details help your team reach you and keep your employee record accurate.
              </p>
              {identityLine ? <p className="profile-setup-identity-line">{identityLine}</p> : null}
            </header>

            <section className="profile-setup-card profile-setup-summary">
              <div className="profile-setup-summary-row">
                <strong>
                  {missingRequired.length
                    ? `${missingRequired.length} required field${missingRequired.length === 1 ? "" : "s"} remaining`
                    : "All required fields complete"}
                </strong>
                <span>{percent}% complete</span>
              </div>
              <div className="profile-setup-progress-track" aria-hidden>
                <div className="profile-setup-progress-fill" style={{ width: `${percent}%` }} />
              </div>
            </section>

            {showNeededBanner && missingRequired.length ? (
              <section className="profile-setup-needed" role="status">
                <button
                  type="button"
                  className="profile-setup-needed-close"
                  aria-label="Dismiss"
                  onClick={() => setShowNeededBanner(false)}
                >
                  <X size={16} strokeWidth={2} />
                </button>
                <div className="profile-setup-needed-icon" aria-hidden>
                  <TriangleAlert size={16} strokeWidth={2} />
                </div>
                <div className="profile-setup-needed-copy">
                  <div className="profile-setup-needed-head">
                    <div>
                      <strong>Still needed</strong>
                      <p>Complete the highlighted fields to finish your profile.</p>
                    </div>
                    <span>
                      {missingRequired.length} field{missingRequired.length === 1 ? "" : "s"}{" "}
                      remaining
                    </span>
                  </div>
                  <div className="profile-setup-chips">
                    {missingRequired.map((field) => (
                      <button
                        key={field.key}
                        type="button"
                        className="profile-setup-chip"
                        onClick={() => jumpTo(field.section)}
                      >
                        {field.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            ) : null}

            <form className="profile-setup-form" onSubmit={onSave}>
              <section
                ref={aboutRef}
                id="section-about"
                className={`profile-setup-card profile-setup-section${activeSection === "about" ? " is-active" : ""}`}
              >
                <div className="profile-setup-section-head">
                  <div>
                    <h2>About you</h2>
                    <p>Basic details used for your employee record.</p>
                  </div>
                  <div className="profile-setup-section-meta">
                    <span>
                      {Math.min(aboutDone, aboutTotal)} of {aboutTotal} complete
                    </span>
                  </div>
                </div>

                <div className="profile-setup-photo-row">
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
                  <p className="hint">PNG, JPEG, WebP, or SVG, up to 1.5 MB</p>
                </div>

                <div className="profile-setup-grid">
                  <label>
                    <FieldLabel required>Contact number</FieldLabel>
                    <PhoneDialField
                      value={form.phone || ""}
                      onChange={(next) => set("phone", next)}
                      suggestedDial={phoneDial}
                      required
                    />
                    {fieldError("phone") ? (
                      <span className="field-error">{fieldError("phone")}</span>
                    ) : null}
                  </label>
                  <label>
                    <FieldLabel required>Date of birth</FieldLabel>
                    <input
                      type="date"
                      value={form.dateOfBirth || ""}
                      onChange={(e) => set("dateOfBirth", e.target.value)}
                      onFocus={() => setActiveSection("about")}
                      required
                    />
                    {fieldError("dateOfBirth") ? (
                      <span className="field-error">{fieldError("dateOfBirth")}</span>
                    ) : null}
                  </label>
                  <label>
                    <FieldLabel required>Gender</FieldLabel>
                    <Select
                      value={form.gender || ""}
                      onChange={(next) => {
                        setActiveSection("about");
                        set("gender", next);
                      }}
                      required
                      options={genderOptionsFor(form.gender, meta?.profile?.gender, true)}
                    />
                    {fieldError("gender") ? (
                      <span className="field-error">{fieldError("gender")}</span>
                    ) : null}
                  </label>
                  <label>
                    Personal email
                    <input
                      type="email"
                      value={form.personalEmail || ""}
                      onChange={(e) => set("personalEmail", e.target.value)}
                      onFocus={() => setActiveSection("about")}
                      placeholder={meta?.email || "name@example.com"}
                    />
                  </label>
                </div>
              </section>

              <section
                ref={addressRef}
                id="section-address"
                className={`profile-setup-card profile-setup-section${activeSection === "address" ? " is-active" : ""}`}
              >
                <div className="profile-setup-section-head">
                  <div>
                    <h2>Address</h2>
                    <p>Where you currently live.</p>
                  </div>
                  <div className="profile-setup-section-meta">
                    <span>
                      {Math.min(addressDone, addressTotal)} of {addressTotal} complete
                    </span>
                  </div>
                </div>
                <div className="profile-setup-grid">
                  <label className="profile-setup-span-2">
                    <FieldLabel required>Address</FieldLabel>
                    <input
                      value={form.addressLine1 || ""}
                      onChange={(e) => set("addressLine1", e.target.value)}
                      onFocus={() => setActiveSection("address")}
                      required
                    />
                    {fieldError("addressLine1") ? (
                      <span className="field-error">{fieldError("addressLine1")}</span>
                    ) : null}
                  </label>
                  <label className="profile-setup-span-2">
                    Address line 2
                    <input
                      value={form.addressLine2 || ""}
                      onChange={(e) => set("addressLine2", e.target.value)}
                      onFocus={() => setActiveSection("address")}
                    />
                  </label>
                  <label>
                    <FieldLabel required>Country</FieldLabel>
                    <CountrySelect
                      value={form.country || ""}
                      onChange={(next) => {
                        setActiveSection("address");
                        onCountryChange("country", next);
                      }}
                      required
                    />
                    {fieldError("country") ? (
                      <span className="field-error">{fieldError("country")}</span>
                    ) : null}
                  </label>
                  <label>
                    State
                    {stateChoices(countries, form.country).length ? (
                      <Select
                        value={form.state || ""}
                        onChange={(next) => {
                          setActiveSection("address");
                          set("state", next);
                        }}
                        placeholder="Select state"
                        options={stateChoices(countries, form.country)}
                      />
                    ) : (
                      <input
                        value={form.state || ""}
                        onChange={(e) => set("state", e.target.value)}
                        onFocus={() => setActiveSection("address")}
                        placeholder="State"
                      />
                    )}
                  </label>
                  <label>
                    <FieldLabel required>City</FieldLabel>
                    <input
                      value={form.city || ""}
                      onChange={(e) => set("city", e.target.value)}
                      onFocus={() => setActiveSection("address")}
                      required
                    />
                    {fieldError("city") ? (
                      <span className="field-error">{fieldError("city")}</span>
                    ) : null}
                  </label>
                  <label>
                    {postalLabel}
                    <input
                      value={form.postalCode || ""}
                      onChange={(e) => set("postalCode", e.target.value)}
                      onFocus={() => setActiveSection("address")}
                      placeholder={selectedCountry?.postalHint || postalLabel}
                      inputMode="text"
                      autoComplete="postal-code"
                    />
                  </label>
                </div>
                <div className="profile-setup-same">
                  <label className="address-same-as">
                    <input
                      type="checkbox"
                      checked={sameAsResidential}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSameAsResidential(checked);
                        if (checked) setForm((current) => copyResidentialToPermanent(current));
                      }}
                    />
                    <span>Same as residential address</span>
                  </label>
                </div>
                <div className="profile-setup-grid">
                  <label className="profile-setup-span-2">
                    Permanent address line 1
                    <input
                      value={form.permanentAddressLine1 || ""}
                      onChange={(e) => set("permanentAddressLine1", e.target.value)}
                      disabled={sameAsResidential}
                    />
                  </label>
                  <label className="profile-setup-span-2">
                    Permanent address line 2
                    <input
                      value={form.permanentAddressLine2 || ""}
                      onChange={(e) => set("permanentAddressLine2", e.target.value)}
                      disabled={sameAsResidential}
                    />
                  </label>
                  <label>
                    Country
                    <CountrySelect
                      value={form.permanentCountry || ""}
                      onChange={(next) => onCountryChange("permanentCountry", next)}
                      disabled={sameAsResidential}
                    />
                  </label>
                  <label>
                    State
                    {stateChoices(countries, form.permanentCountry).length ? (
                      <Select
                        value={form.permanentState || ""}
                        onChange={(next) => set("permanentState", next)}
                        placeholder="Select state"
                        options={stateChoices(countries, form.permanentCountry)}
                        disabled={sameAsResidential}
                      />
                    ) : (
                      <input
                        value={form.permanentState || ""}
                        onChange={(e) => set("permanentState", e.target.value)}
                        placeholder="State"
                        disabled={sameAsResidential}
                      />
                    )}
                  </label>
                  <label>
                    City
                    <input
                      value={form.permanentCity || ""}
                      onChange={(e) => set("permanentCity", e.target.value)}
                      disabled={sameAsResidential}
                    />
                  </label>
                  <label>
                    Postal code
                    <input
                      value={form.permanentPostalCode || ""}
                      onChange={(e) => set("permanentPostalCode", e.target.value)}
                      disabled={sameAsResidential}
                    />
                  </label>
                </div>
              </section>

              <section
                ref={emergencyRef}
                id="section-emergency"
                className={`profile-setup-card profile-setup-section${activeSection === "emergency" ? " is-active" : ""}`}
              >
                <div className="profile-setup-section-head">
                  <div>
                    <h2>Emergency contact</h2>
                  </div>
                  <div className="profile-setup-section-meta">
                    <span>
                      {Math.min(emergencyDone, emergencyTotal)} of {emergencyTotal} complete
                    </span>
                  </div>
                </div>
                <div className="profile-setup-grid">
                  <label>
                    <FieldLabel required>Name</FieldLabel>
                    <input
                      value={form.emergencyContactName || ""}
                      onChange={(e) => set("emergencyContactName", e.target.value)}
                      onFocus={() => setActiveSection("emergency")}
                      required
                      placeholder="Name of someone we can call"
                    />
                    {fieldError("emergencyContactName") ? (
                      <span className="field-error">{fieldError("emergencyContactName")}</span>
                    ) : null}
                  </label>
                  <label>
                    <FieldLabel required>Mobile number</FieldLabel>
                    <PhoneDialField
                      value={form.emergencyContactPhone || ""}
                      onChange={(next) => set("emergencyContactPhone", next)}
                      suggestedDial={phoneDial}
                      required
                    />
                    {fieldError("emergencyContactPhone") ? (
                      <span className="field-error">{fieldError("emergencyContactPhone")}</span>
                    ) : null}
                  </label>
                  <label className="profile-setup-span-2">
                    Relationship
                    <input
                      value={form.emergencyContactRelation || ""}
                      onChange={(e) => set("emergencyContactRelation", e.target.value)}
                      onFocus={() => setActiveSection("emergency")}
                      placeholder="e.g. Spouse, parent"
                    />
                  </label>
                </div>
              </section>

              <footer className="profile-setup-actions">
                <Button
                  type="submit"
                  disabled={saving || !canContinue}
                  className="profile-setup-submit"
                >
                  {!canContinue ? <LockKeyhole size={16} strokeWidth={2} aria-hidden /> : null}
                  {saving ? "Saving…" : "Save and continue"}
                </Button>
              </footer>
            </form>
          </main>
        </div>
      </div>
    </div>
  );
}
