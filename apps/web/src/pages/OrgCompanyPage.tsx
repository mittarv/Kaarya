import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { api, ApiError } from "../lib/api";
import { readLogoFile } from "../lib/org";
import type { CompanyAddress, CompanyEntity, CountryOption } from "../lib/types";
import Button from "../ui/Button";

type AddressForm = {
  addressLine: string;
  country: string;
  state: string;
  city: string;
  postalCode: string;
};

type EntityForm = {
  name: string;
  parentCompanyId: string;
  logoUrl: string | null;
  logoDataUrl: string | null;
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
  parentCompanyId: company.parentCompanyId || "",
  logoUrl: company.logoUrl,
  logoDataUrl: null,
  removeLogo: false,
  registeredOffice: addressFrom(company.registeredOffice),
  headquarters: addressFrom(company.headquarters),
  corporate: addressFrom(company.corporate),
});

const payloadAddress = (value: AddressForm) => {
  if (
    !value.addressLine.trim() &&
    !value.country.trim() &&
    !value.state.trim() &&
    !value.city.trim() &&
    !value.postalCode.trim()
  ) {
    return null;
  }
  return {
    addressLine: value.addressLine.trim(),
    country: value.country.trim().toUpperCase(),
    state: value.state.trim() || null,
    city: value.city.trim() || null,
    postalCode: value.postalCode.trim() || null,
  };
};

const snapshot = (form: EntityForm) =>
  JSON.stringify({
    name: form.name.trim(),
    parentCompanyId: form.parentCompanyId,
    logoDataUrl: form.logoDataUrl,
    removeLogo: form.removeLogo,
    registeredOffice: payloadAddress(form.registeredOffice),
    headquarters: payloadAddress(form.headquarters),
    corporate: payloadAddress(form.corporate),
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
  const check = (prefix: string, value: AddressForm) => {
    const payload = payloadAddress(value);
    if (!payload) {
      return;
    }
    if (!payload.addressLine) {
      fields[`${prefix}.addressLine`] = "Complete address is required.";
    }
    if (!payload.city) {
      fields[`${prefix}.city`] = "City is required.";
    }
    const country = countries.find((row) => row.code === payload.country);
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

export default function OrgCompanyPage({
  permissions,
  onError,
}: {
  permissions: string[];
  onError: (value: string) => void;
}) {
  const canEdit = permissions.includes("company.manage");
  const [companies, setCompanies] = useState<CompanyEntity[] | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [editing, setEditing] = useState<CompanyEntity | null>(null);
  const [form, setForm] = useState<EntityForm | null>(null);
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const load = async () => {
    const companyBody = await api<{ success: true; data: CompanyEntity[] }>("/api/org/companies");
    setCompanies(companyBody.data);
    try {
      const countryBody = await api<{ success: true; data: CountryOption[] }>(
        "/api/catalog/countries",
      );
      setCountries(countryBody.data);
    } catch {
      setCountries([]);
    }
    return companyBody.data;
  };

  useEffect(() => {
    void load().catch((err) =>
      onError(err instanceof Error ? err.message : "Could not load companies."),
    );
  }, [onError]);

  const openEdit = async (company: CompanyEntity) => {
    if (!canEdit) {
      return;
    }
    try {
      const body = await api<{ success: true; data: CompanyEntity }>(
        `/api/org/companies/${company.id}`,
      );
      const next = formFromCompany(body.data);
      setEditing(body.data);
      setForm(next);
      setBaseline(snapshot(next));
      setFields({});
      setConfirmClose(false);
      onError("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Company/entity not found.");
    }
  };

  const dirty = Boolean(form && snapshot(form) !== baseline);

  const closeModal = () => {
    if (saving) {
      return;
    }
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    setEditing(null);
    setForm(null);
  };

  useEffect(() => {
    if (!editing) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (confirmClose) {
          setConfirmClose(false);
          return;
        }
        closeModal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, confirmClose, dirty, saving]);

  const discard = () => {
    setConfirmClose(false);
    setEditing(null);
    setForm(null);
  };

  const onLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !form) {
      return;
    }
    try {
      const logoDataUrl = await readLogoFile(file);
      setForm({ ...form, logoDataUrl, removeLogo: false });
      setFields((current) => ({ ...current, logo: "" }));
    } catch (err) {
      setFields((current) => ({
        ...current,
        logo:
          err instanceof Error
            ? err.message
            : "Unable to upload the company logo. Please try again.",
      }));
    }
  };

  const onSave = async () => {
    if (!editing || !form || saving) {
      return;
    }
    const nextFields = validateClient(form, countries);
    if (Object.keys(nextFields).length) {
      setFields(nextFields);
      onError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    onError("");
    try {
      const body = await api<{ success: true; message: string; data: CompanyEntity }>(
        `/api/org/companies/${editing.id}`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: form.name.trim(),
            parentCompanyId: form.parentCompanyId || null,
            removeLogo: form.removeLogo,
            logoDataUrl: form.logoDataUrl,
            registeredOffice: payloadAddress(form.registeredOffice),
            headquarters: payloadAddress(form.headquarters),
            corporate: payloadAddress(form.corporate),
          }),
        },
      );
      setNotice(body.message);
      setEditing(null);
      setForm(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields) {
          setFields(err.fields);
        }
        if (err.status === 403) {
          onError("You do not have permission to update company information.");
        } else if (err.status >= 500) {
          onError("Something went wrong while updating the company information. Please try again.");
        } else {
          onError(err.message || "Please correct the highlighted fields.");
        }
      } else {
        onError("Something went wrong while updating the company information. Please try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  const parents = useMemo(
    () => companies?.filter((row) => row.id !== editing?.id) ?? [],
    [companies, editing?.id],
  );

  return (
    <section className="card">
      <div className="god-section-head">
        <h2>Companies / entities</h2>
        <p className="hint">
          Legal entities in this organization. Edit company details, logo, parent company, and
          addresses.
        </p>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      {companies === null ? <p className="hint">Loading companies…</p> : null}
      {companies && companies.length === 0 ? (
        <p className="empty-state">No companies/entities have been configured yet.</p>
      ) : null}
      {companies && companies.length ? (
        <ul className="company-grid">
          {companies.map((company) => {
            const preview = company.logoUrl;
            return (
              <li key={company.id} className="company-card">
                {preview ? (
                  <img className="company-card-logo" src={preview} alt="" />
                ) : (
                  <span className="company-card-logo is-placeholder" aria-hidden>
                    {initials(company.name) || "Co"}
                  </span>
                )}
                <div className="company-card-body">
                  <strong>{company.name}</strong>
                  <span>
                    {company.parentCompany
                      ? `Parent: ${company.parentCompany.name}`
                      : "No parent company"}
                  </span>
                  <span>Registered office · {formatAddress(company.registeredOffice)}</span>
                  <span
                    className={`status-pill ${company.status === "INACTIVE" ? "is-inactive" : ""}`}
                  >
                    {company.status === "ACTIVE" ? "Active" : "Inactive"}
                  </span>
                </div>
                {canEdit ? (
                  <Button variant="ghost" onClick={() => void openEdit(company)}>
                    Edit
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {editing && form ? (
        <div className="guide-overlay" role="presentation" onClick={closeModal}>
          <div
            className="guide-modal company-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-company-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="guide-modal-head">
              <h2 id="edit-company-title">Edit company / entity</h2>
              <button type="button" className="text-btn" onClick={closeModal}>
                Close
              </button>
            </div>
            <form
              className="company-edit-form"
              onSubmit={(event) => {
                event.preventDefault();
                void onSave();
              }}
            >
              <fieldset>
                <legend>Basic information</legend>
                <label className="logo-picker">
                  {form.logoDataUrl || (!form.removeLogo && form.logoUrl) ? (
                    <img src={form.logoDataUrl || form.logoUrl || ""} alt="Company logo preview" />
                  ) : (
                    <span>Add logo</span>
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(event) => void onLogo(event)}
                  />
                </label>
                <p className="hint">PNG, JPEG, WebP, or SVG. Optional, under 1.5 MB.</p>
                {fields.logo ? <p className="field-error">{fields.logo}</p> : null}
                {form.logoUrl || form.logoDataUrl ? (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setForm({ ...form, logoDataUrl: null, removeLogo: true })}
                  >
                    Remove logo
                  </button>
                ) : null}
                <label>
                  Company name
                  <input
                    value={form.name}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                    required
                    aria-invalid={Boolean(fields.name)}
                  />
                  {fields.name ? <span className="field-error">{fields.name}</span> : null}
                </label>
                <label>
                  Parent company
                  <select
                    value={form.parentCompanyId}
                    onChange={(event) => setForm({ ...form, parentCompanyId: event.target.value })}
                  >
                    <option value="">None</option>
                    {parents.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                  {fields.parentCompanyId ? (
                    <span className="field-error">{fields.parentCompanyId}</span>
                  ) : null}
                </label>
              </fieldset>
              <AddressSection
                title="Registered office"
                prefix="registeredOffice"
                value={form.registeredOffice}
                countries={countries}
                fields={fields}
                onChange={(registeredOffice) => setForm({ ...form, registeredOffice })}
              />
              <AddressSection
                title="Headquarters"
                prefix="headquarters"
                value={form.headquarters}
                countries={countries}
                fields={fields}
                onChange={(headquarters) => setForm({ ...form, headquarters })}
              />
              <AddressSection
                title="Corporate address"
                prefix="corporate"
                value={form.corporate}
                countries={countries}
                fields={fields}
                onChange={(corporate) => setForm({ ...form, corporate })}
              />
              <div className="hero-actions">
                <Button variant="ghost" type="button" onClick={closeModal} disabled={saving}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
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
              <Button onClick={discard}>Discard changes</Button>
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
  onChange,
}: {
  title: string;
  prefix: string;
  value: AddressForm;
  countries: CountryOption[];
  fields: Record<string, string>;
  onChange: (value: AddressForm) => void;
}) {
  const country = countries.find((row) => row.code === value.country);
  const states = stateChoices(country?.states ?? []);
  const error = (key: string) => fields[`${prefix}.${key}`];
  const stateValues = new Set(states.map((row) => row.code));
  if (value.state && !stateValues.has(value.state)) {
    const current = states.find((row) => row.name === value.state);
    if (!current) {
      states.unshift({ code: value.state, name: value.state });
    }
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      <label>
        Complete address
        <textarea
          value={value.addressLine}
          onChange={(event) => onChange({ ...value, addressLine: event.target.value })}
          rows={3}
          aria-invalid={Boolean(error("addressLine"))}
        />
        {error("addressLine") ? <span className="field-error">{error("addressLine")}</span> : null}
      </label>
      <div className="grid-2">
        <label>
          Country
          <select
            value={value.country}
            onChange={(event) => onChange({ ...value, country: event.target.value, state: "" })}
            aria-invalid={Boolean(error("country"))}
          >
            <option value="">Select country</option>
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
          {states.length ? (
            <select
              value={value.state}
              onChange={(event) => onChange({ ...value, state: event.target.value })}
              aria-invalid={Boolean(error("state"))}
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
              aria-invalid={Boolean(error("state"))}
            />
          )}
          {error("state") ? <span className="field-error">{error("state")}</span> : null}
        </label>
      </div>
      <div className="grid-2">
        <label>
          City
          <input
            value={value.city}
            onChange={(event) => onChange({ ...value, city: event.target.value })}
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
            aria-invalid={Boolean(error("postalCode"))}
          />
          {error("postalCode") ? <span className="field-error">{error("postalCode")}</span> : null}
        </label>
      </div>
    </fieldset>
  );
}
