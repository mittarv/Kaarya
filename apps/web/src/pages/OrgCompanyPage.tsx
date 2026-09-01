import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { uploadCompanyLogo } from "../lib/upload-logo";
import { useAppSnackbar } from "../lib/app-snackbar";
import { countryCatalogFallback } from "../lib/country-catalog-fallback";
import type { CompanyAddress, CompanyEntity, CountryOption, OrgSetupProgress } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";

const catalogFallback = countryCatalogFallback;

const resolveCountry = (countries: CountryOption[], value: string) => {
  const raw = value.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const lower = raw.toLowerCase();
  return (
    countries.find((row) => row.code.toUpperCase() === upper) ??
    countries.find((row) => row.name.toLowerCase() === lower) ??
    null
  );
};

type AddressForm = {
  addressLine: string;
  country: string;
  state: string;
  city: string;
  postalCode: string;
};

type EntityForm = {
  name: string;
  parentCompanyName: string;
  logoUrl: string | null;
  logoFile: File | null;
  removeLogo: boolean;
  registeredOffice: AddressForm;
  headquarters: AddressForm;
  corporate: AddressForm;
};

const emptyAddress = (): AddressForm => ({
  addressLine: "",
  country: "",
  state: "",
  city: "",
  postalCode: "",
});

const addressFrom = (value: CompanyAddress | null): AddressForm =>
  value
    ? {
        addressLine: value.addressLine || "",
        country: value.country || "",
        state: value.state || "",
        city: value.city || "",
        postalCode: value.postalCode || "",
      }
    : emptyAddress();

const formFromCompany = (company: CompanyEntity): EntityForm => ({
  name: company.name,
  parentCompanyName: company.parentCompanyName || "",
  logoUrl: company.logoUrl,
  logoFile: null,
  removeLogo: false,
  registeredOffice: addressFrom(company.registeredOffice),
  headquarters: addressFrom(company.headquarters),
  corporate: addressFrom(company.corporate),
});

const payloadAddress = (value: AddressForm, countries: CountryOption[] = []) => {
  if (
    !value.addressLine.trim() &&
    !value.country.trim() &&
    !value.state.trim() &&
    !value.city.trim() &&
    !value.postalCode.trim()
  ) {
    return null;
  }
  const matched = resolveCountry(countries, value.country);
  return {
    addressLine: value.addressLine.trim(),
    country: (matched?.code || value.country.trim()).toUpperCase(),
    state: value.state.trim() || null,
    city: value.city.trim() || null,
    postalCode: value.postalCode.trim() || null,
  };
};

const snapshot = (form: EntityForm, countries: CountryOption[] = []) =>
  JSON.stringify({
    name: form.name.trim(),
    parentCompanyName: form.parentCompanyName.trim(),
    logoFile: form.logoFile,
    removeLogo: form.removeLogo,
    registeredOffice: payloadAddress(form.registeredOffice, countries),
    headquarters: payloadAddress(form.headquarters, countries),
    corporate: payloadAddress(form.corporate, countries),
  });

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const formatAddress = (address: CompanyAddress | null) => {
  if (!address) {
    return "Not set";
  }
  return [address.city, address.state, address.country].filter(Boolean).join(", ") || "On file";
};

const stateChoices = (states: CountryOption["states"]) =>
  states.map((state) => (typeof state === "string" ? { code: state, name: state } : state));

const stateAllowed = (states: CountryOption["states"], value: string) => {
  const needle = value.trim().toLowerCase();
  return stateChoices(states).some(
    (row) => row.code.toLowerCase() === needle || row.name.toLowerCase() === needle,
  );
};

const validateClient = (form: EntityForm, countries: CountryOption[]) => {
  const fields: Record<string, string> = {};
  if (!form.name.trim()) {
    fields.name = "Company name is required.";
  }
  if (!form.logoFile && (form.removeLogo || !form.logoUrl)) {
    fields.logo = "Company logo is required.";
  }
  const check = (prefix: string, value: AddressForm) => {
    const payload = payloadAddress(value, countries);
    if (!payload) {
      return;
    }
    if (!payload.addressLine) {
      fields[`${prefix}.addressLine`] = "Complete address is required.";
    }
    if (!payload.city) {
      fields[`${prefix}.city`] = "City is required.";
    }
    const country = resolveCountry(countries, payload.country);
    if (!country) {
      fields[`${prefix}.country`] = "Country must be a supported country.";
      return;
    }
    if ((country.states ?? []).length) {
      if (!payload.state) {
        fields[`${prefix}.state`] = "State is required for the selected country.";
      } else if (!stateAllowed(country.states, payload.state)) {
        fields[`${prefix}.state`] = "State should match the selected country.";
      }
    }
    if (payload.postalCode && country.postalPattern) {
      if (!new RegExp(country.postalPattern, "i").test(payload.postalCode)) {
        fields[`${prefix}.postalCode`] = "ZIP/Postal code is not valid for the selected country.";
      }
    }
  };
  check("registeredOffice", form.registeredOffice);
  check("headquarters", form.headquarters);
  check("corporate", form.corporate);
  return fields;
};

const focusableSelector =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function OrgCompanyPage({
  permissions,
  onBrandChange,
}: {
  permissions: string[];
  onBrandChange?: (brand: { name: string; logoUrl: string | null }) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = permissions.includes("company.manage");
  const [companies, setCompanies] = useState<CompanyEntity[] | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>(catalogFallback);
  const [entitySetupGap, setEntitySetupGap] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<CompanyEntity | null>(null);
  const [form, setForm] = useState<EntityForm | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const setupAutoOpenRef = useRef(false);

  const loadCountries = async () => {
    try {
      const countryBody = await api<{ success: true; data: CountryOption[] }>(
        "/api/catalog/countries",
      );
      if (Array.isArray(countryBody.data) && countryBody.data.length > 0) {
        setCountries(countryBody.data);
        return countryBody.data;
      }
    } catch {
      setCountries(catalogFallback());
    }
    return catalogFallback();
  };

  const load = async () => {
    const companyBody = await api<{ success: true; data: CompanyEntity[] }>("/api/org/companies");
    const rows = Array.isArray(companyBody.data) ? companyBody.data : [];
    setCompanies(rows);
    await loadCountries();
    try {
      const progressBody = await api<{ success: true; data: OrgSetupProgress }>(
        "/api/org/setup-progress",
      );
      const entityStep = progressBody.data.steps.find(
        (step) => step.id === "entity_registered_office",
      );
      setEntitySetupGap(
        entityStep && !entityStep.complete && entityStep.missingFields?.length
          ? entityStep.missingFields
          : null,
      );
    } catch {
      setEntitySetupGap(null);
    }
    return rows;
  };

  useEffect(() => {
    void load().catch((err) => {
      setCompanies([]);
      setLoadFailed(true);
      showError(err instanceof Error ? err.message : "Could not load companies.");
    });
  }, [showError]);

  useEffect(() => {
    if (!form?.logoFile) {
      setLogoPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(form.logoFile);
    setLogoPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [form?.logoFile]);

  const openModal = async (company: CompanyEntity, mode: "edit" | "view") => {
    if (mode === "edit" && !canEdit) {
      return;
    }
    setOpeningId(company.id);
    try {
      const loadedCountries = await loadCountries();
      const body = await api<{ success: true; data: CompanyEntity }>(
        `/api/org/companies/${company.id}`,
      );
      const next = formFromCompany(body.data);
      setEditing(body.data);
      setForm(next);
      setReadOnly(mode === "view" || !canEdit);
      setBaseline(snapshot(next, loadedCountries));
      setFields({});
      setConfirmClose(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Company/entity not found.");
    } finally {
      setOpeningId(null);
    }
  };

  useEffect(() => {
    if (
      setupAutoOpenRef.current ||
      searchParams.get("setup") !== "entity" ||
      !canEdit ||
      !companies?.length
    ) {
      return;
    }
    setupAutoOpenRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("setup");
    setSearchParams(nextParams, { replace: true });
    void openModal(companies[0]!, "edit");
  }, [canEdit, companies, searchParams, setSearchParams]);

  const dirty = Boolean(form && !readOnly && snapshot(form, countries) !== baseline);
  dirtyRef.current = dirty;
  savingRef.current = saving;

  const forceClose = useCallback(() => {
    setConfirmClose(false);
    setEditing(null);
    setForm(null);
    setReadOnly(false);
    setFields({});
  }, []);

  const closeModal = useCallback(() => {
    if (savingRef.current) {
      return;
    }
    if (dirtyRef.current) {
      setConfirmClose(true);
      return;
    }
    forceClose();
  }, [forceClose]);

  useEffect(() => {
    if (!editing) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const root = confirmClose ? confirmRef.current : dialogRef.current;
    const focusTarget = root?.querySelector<HTMLElement>(focusableSelector);
    focusTarget?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Logo view overlay handles its own Escape; ignore if still open in DOM.
        if (document.querySelector(".logo-view-overlay")) {
          return;
        }
        event.preventDefault();
        if (confirmClose) {
          setConfirmClose(false);
          return;
        }
        closeModal();
        return;
      }
      if (event.key !== "Tab" || !root) {
        return;
      }
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (node) => node.offsetParent !== null || node === document.activeElement,
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [editing, confirmClose, closeModal]);

  const onSave = async () => {
    if (!editing || !form || saving || readOnly) {
      return;
    }
    const nextFields = validateClient(form, countries);
    if (Object.keys(nextFields).length) {
      setFields(nextFields);
      showError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    try {
      if (form.logoFile) {
        await uploadCompanyLogo(editing.id, form.logoFile);
      }
      const body = await api<{ success: true; message: string; data: CompanyEntity }>(
        `/api/org/companies/${editing.id}`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: form.name.trim(),
            parentCompanyName: form.parentCompanyName.trim() || null,
            removeLogo: form.removeLogo,
            registeredOffice: payloadAddress(form.registeredOffice, countries),
            headquarters: payloadAddress(form.headquarters, countries),
            corporate: payloadAddress(form.corporate, countries),
          }),
        },
      );
      showSuccess(body.message || "Company information saved.");
      onBrandChange?.({
        name: body.data.name,
        logoUrl: body.data.logoUrl,
      });
      forceClose();
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields) {
          setFields(err.fields);
        }
        if (err.status === 403) {
          showError("You do not have permission to update company information.");
        } else if (err.status >= 500) {
          showError(
            "Something went wrong while updating the company information. Please try again.",
          );
        } else {
          showError(err.message || "Please correct the highlighted fields.");
        }
      } else {
        showError("Something went wrong while updating the company information. Please try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <div className="god-section-head">
        <h2>Companies / entities</h2>
        <p className="hint">
          This is the <strong>legal employer</strong> — not your workspace profile from onboarding.
          Payroll, leave calendars, and contracts attach here. Confirm the default entity name,
          logo, parent company, and at least the <strong>registered office</strong> address.
        </p>
      </div>
      {entitySetupGap ? (
        <div className="myspace-admin-note company-setup-gap">
          <strong>Setup still needs:</strong> {entitySetupGap.join(" · ")}. Edit your default
          company below and complete the <strong>Registered office</strong> section
          {entitySetupGap.some((field) => field.toLowerCase().includes("state")) ? (
            <>
              {" "}
              — choose a <strong>State</strong> from the dropdown for your country
            </>
          ) : null}
          .
          {canEdit && companies?.length ? (
            <>
              {" "}
              <button
                type="button"
                className="text-btn"
                disabled={Boolean(openingId)}
                onClick={() => void openModal(companies[0]!, "edit")}
              >
                Edit registered office
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {loadFailed ? (
        <div className="company-load-error">
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              setLoadFailed(false);
              setCompanies(null);
              void load().catch((err) => {
                setCompanies([]);
                setLoadFailed(true);
                showError(err instanceof Error ? err.message : "Could not load companies.");
              });
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {companies === null ? <LoadingMark label="Loading companies" /> : null}
      {companies && companies.length === 0 ? (
        <p className="empty-state">No companies/entities have been configured yet.</p>
      ) : null}
      {companies && companies.length ? (
        <ul className="company-grid">
          {companies.map((company) => {
            const preview = company.logoUrl;
            const busy = openingId === company.id;
            return (
              <li key={company.id} className="company-card">
                {preview ? (
                  <img className="company-card-logo" src={preview} alt={`${company.name} logo`} />
                ) : (
                  <span className="company-card-logo is-placeholder" aria-hidden>
                    {initials(company.name) || "Co"}
                  </span>
                )}
                <div className="company-card-body">
                  <div className="company-card-title">
                    <strong>{company.name}</strong>
                    <span
                      className={`status-pill ${company.status === "INACTIVE" ? "is-inactive" : ""}`}
                      role="status"
                      title="Status is set by the system and cannot be changed here."
                    >
                      {company.status === "ACTIVE" ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <span>
                    {company.parentCompanyName
                      ? `Parent: ${company.parentCompanyName}`
                      : "No parent company"}
                  </span>
                  <span>Registered office · {formatAddress(company.registeredOffice)}</span>
                  <span>Headquarters · {formatAddress(company.headquarters)}</span>
                  <span>Corporate · {formatAddress(company.corporate)}</span>
                </div>
                <div className="company-card-actions">
                  {canEdit ? (
                    <Button
                      variant="ghost"
                      disabled={Boolean(openingId)}
                      onClick={() => void openModal(company, "edit")}
                    >
                      {busy ? "Opening…" : "Edit"}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={Boolean(openingId)}
                      onClick={() => void openModal(company, "view")}
                    >
                      {busy ? "Opening…" : "View"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {editing && form ? (
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <div
            ref={dialogRef}
            className="guide-modal company-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-company-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="edit-company-title">
                {readOnly ? "View company / entity" : "Edit company / entity"}
              </h2>
              <button type="button" className="text-btn" onClick={closeModal}>
                Close
              </button>
            </div>
            <form
              className="company-edit-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!readOnly) {
                  void onSave();
                }
              }}
            >
              <div className="company-edit-scroll">
                <div className="company-edit-basics">
                  <p className="company-edit-section-label">Basic information</p>
                  <LogoControl
                    previewUrl={
                      logoPreviewUrl || (!form.removeLogo && form.logoUrl ? form.logoUrl : null)
                    }
                    alt="Company logo"
                    readOnly={readOnly}
                    error={fields.logo}
                    onPicked={(file) => {
                      setForm({ ...form, logoFile: file, removeLogo: false });
                      setFields((current) => ({ ...current, logo: "" }));
                    }}
                    onRemove={
                      readOnly
                        ? undefined
                        : () => setForm({ ...form, logoFile: null, removeLogo: true })
                    }
                    onError={(message) =>
                      setFields((current) => ({
                        ...current,
                        logo: message,
                      }))
                    }
                  />
                  <fieldset disabled={readOnly}>
                    <legend className="sr-only">Company identity</legend>
                    <label>
                      Company name
                      <input
                        value={form.name}
                        onChange={(event) => setForm({ ...form, name: event.target.value })}
                        required={!readOnly}
                        readOnly={readOnly}
                        aria-invalid={Boolean(fields.name)}
                      />
                      {fields.name ? <span className="field-error">{fields.name}</span> : null}
                    </label>
                    <label>
                      Parent company
                      <input
                        value={form.parentCompanyName}
                        onChange={(event) =>
                          setForm({ ...form, parentCompanyName: event.target.value })
                        }
                        placeholder="Optional"
                        readOnly={readOnly}
                        aria-invalid={Boolean(fields.parentCompanyName)}
                      />
                      {fields.parentCompanyName ? (
                        <span className="field-error">{fields.parentCompanyName}</span>
                      ) : null}
                    </label>
                  </fieldset>
                </div>
                <AddressSection
                  title="Registered office"
                  prefix="registeredOffice"
                  value={form.registeredOffice}
                  countries={countries}
                  fields={fields}
                  readOnly={readOnly}
                  highlightMissing={Boolean(entitySetupGap?.length)}
                  onChange={(registeredOffice) => setForm({ ...form, registeredOffice })}
                />
                <AddressSection
                  title="Headquarters"
                  prefix="headquarters"
                  value={form.headquarters}
                  countries={countries}
                  fields={fields}
                  readOnly={readOnly}
                  onChange={(headquarters) => setForm({ ...form, headquarters })}
                />
                <AddressSection
                  title="Corporate address"
                  prefix="corporate"
                  value={form.corporate}
                  countries={countries}
                  fields={fields}
                  readOnly={readOnly}
                  onChange={(corporate) => setForm({ ...form, corporate })}
                />
              </div>
              <div className="company-edit-actions hero-actions">
                <Button variant="ghost" type="button" onClick={closeModal} disabled={saving}>
                  {readOnly ? "Close" : "Cancel"}
                </Button>
                {!readOnly ? (
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving…" : "Save"}
                  </Button>
                ) : null}
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
            ref={confirmRef}
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="discard-title"
          >
            <h2 id="discard-title">
              You have unsaved changes. Are you sure you want to discard them?
            </h2>
            <div className="hero-actions">
              <Button variant="ghost" onClick={() => setConfirmClose(false)}>
                Continue editing
              </Button>
              <Button onClick={forceClose}>Discard changes</Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function AddressSection({
  title,
  prefix,
  value,
  countries,
  fields,
  readOnly,
  highlightMissing = false,
  onChange,
}: {
  title: string;
  prefix: string;
  value: AddressForm;
  countries: CountryOption[];
  fields: Record<string, string>;
  readOnly: boolean;
  highlightMissing?: boolean;
  onChange: (value: AddressForm) => void;
}) {
  const country = resolveCountry(countries, value.country);
  const countrySelectValue = country?.code ?? (value.country.trim() ? value.country : "");
  const orphanCountry = value.country.trim() && !country ? value.country.trim() : null;
  const states = stateChoices(country?.states ?? []);
  const stateRequired = states.length > 0;
  const error = (key: string) => fields[`${prefix}.${key}`];
  const stateValues = new Set(states.map((row) => row.code));
  if (value.state && !stateValues.has(value.state)) {
    const current = states.find((row) => row.name === value.state);
    if (!current) {
      states.unshift({ code: value.state, name: value.state });
    }
  }
  return (
    <fieldset disabled={readOnly}>
      <legend>{title}</legend>
      <label>
        Complete address
        <textarea
          value={value.addressLine}
          onChange={(event) => onChange({ ...value, addressLine: event.target.value })}
          rows={3}
          readOnly={readOnly}
          aria-invalid={Boolean(error("addressLine"))}
        />
        {error("addressLine") ? <span className="field-error">{error("addressLine")}</span> : null}
      </label>
      <div className="grid-2">
        <label>
          Country
          <select
            value={countrySelectValue}
            onChange={(event) => onChange({ ...value, country: event.target.value, state: "" })}
            disabled={readOnly}
            aria-invalid={Boolean(error("country"))}
          >
            <option value="">Select country</option>
            {orphanCountry ? <option value={orphanCountry}>{orphanCountry}</option> : null}
            {countries.map((row) => (
              <option key={row.code} value={row.code}>
                {row.name}
              </option>
            ))}
          </select>
          {error("country") ? <span className="field-error">{error("country")}</span> : null}
        </label>
        <label>
          State
          {stateRequired && !readOnly ? (
            <span className="req" aria-hidden="true">
              *
            </span>
          ) : null}
          {stateRequired ? (
            <select
              value={value.state}
              onChange={(event) => onChange({ ...value, state: event.target.value })}
              disabled={readOnly}
              required={!readOnly}
              aria-invalid={Boolean(error("state"))}
              aria-required={!readOnly}
              className={
                highlightMissing && prefix === "registeredOffice" && !value.state.trim()
                  ? "field-attention"
                  : undefined
              }
            >
              <option value="">Select state</option>
              {states.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={value.state}
              onChange={(event) => onChange({ ...value, state: event.target.value })}
              placeholder="Optional"
              readOnly={readOnly}
              aria-invalid={Boolean(error("state"))}
            />
          )}
          {error("state") ? <span className="field-error">{error("state")}</span> : null}
          {stateRequired && !value.country.trim() ? (
            <span className="hint">Select a country first to choose a state.</span>
          ) : null}
        </label>
      </div>
      <div className="grid-2">
        <label>
          City
          <input
            value={value.city}
            onChange={(event) => onChange({ ...value, city: event.target.value })}
            readOnly={readOnly}
            aria-invalid={Boolean(error("city"))}
          />
          {error("city") ? <span className="field-error">{error("city")}</span> : null}
        </label>
        <label>
          {country?.postalLabel || "ZIP/Postal code"}
          <input
            value={value.postalCode}
            onChange={(event) => onChange({ ...value, postalCode: event.target.value })}
            placeholder={country?.postalHint || undefined}
            readOnly={readOnly}
            aria-invalid={Boolean(error("postalCode"))}
          />
          {error("postalCode") ? <span className="field-error">{error("postalCode")}</span> : null}
        </label>
      </div>
    </fieldset>
  );
}
