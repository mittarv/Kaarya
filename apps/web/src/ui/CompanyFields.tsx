import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { Building2, Globe, SquarePen } from "lucide-react";
import { api } from "../lib/api";
import {
  COUNTRY_DIAL_CODES,
  FALLBACK_COUNTRIES,
  dialCodeForCountry,
  currencySelectOptions,
  findCountryOption,
  isIndiaCountry,
  withCountryDialCode,
  type CountryOption,
} from "../lib/country-options";
import { MONTHS, type CompanyForm } from "../lib/org";
import LogoControl from "./LogoControl";
import FieldLabel from "./FieldLabel";
import Select from "./Select";
import SettingsFold from "./SettingsFold";

type Props = {
  value: CompanyForm;
  onChange: (value: CompanyForm) => void;
  onError?: (message: string) => void;
  required?: Array<"cin" | "legalName" | "logo">;
  readOnly?: boolean;
  editingSection?: "details" | "location" | "addresses" | null;
  onStartEdit?: (section: "details" | "location" | "addresses") => void;
  onCancelEdit?: () => void;
  onSave?: () => void;
  saving?: boolean;
  parentCompanyName?: string;
  onParentCompanyChange?: (value: string) => void;
  detailsExtra?: ReactNode;
  showFinancial?: boolean;
  showContact?: boolean;
  detailsDefaultOpen?: boolean;
  highlightMissing?: boolean;
};

export default function CompanyFields({
  value,
  onChange,
  onError,
  required = [],
  readOnly = false,
  editingSection,
  onStartEdit,
  onCancelEdit,
  onSave,
  saving = false,
  parentCompanyName,
  onParentCompanyChange,
  detailsExtra,
  showFinancial = false,
  showContact = true,
  detailsDefaultOpen = true,
  highlightMissing = false,
}: Props) {
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!value.logoFile) {
      setLocalPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(value.logoFile);
    setLocalPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [value.logoFile]);

  const preview = localPreviewUrl || value.logoUrl;
  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);

  useEffect(() => {
    void api<{ success: true; data: CountryOption[] }>("/api/catalog/countries")
      .then((body) => {
        if (Array.isArray(body.data) && body.data.length > 0) {
          setCountries(body.data);
        }
      })
      .catch(() => {
        // Keep FALLBACK_COUNTRIES so the select stays usable.
      });
  }, []);

  const selectedCountry = useMemo(
    () => findCountryOption(countries, value.country),
    [countries, value.country],
  );

  const timezoneOptions = useMemo(() => {
    const zones = new Set<string>();
    if (selectedCountry?.timezones?.length) {
      for (const zone of selectedCountry.timezones) zones.add(zone);
    }
    if (value.timezone) zones.add(value.timezone);
    if (zones.size === 0 && selectedCountry?.defaultTimezone) {
      zones.add(selectedCountry.defaultTimezone);
    }
    return Array.from(zones);
  }, [selectedCountry, value.timezone]);

  const currencyOptions = useMemo(() => {
    const codes = countries.map((country) => country.currencyCode);
    if (value.currency) codes.push(value.currency);
    return currencySelectOptions(codes);
  }, [countries, value.currency]);

  const set = (patch: Partial<CompanyForm>) => onChange({ ...value, ...patch });

  const phoneDialCode = useMemo(
    () => dialCodeForCountry(countries, value.country),
    [countries, value.country],
  );
  const phonePlaceholder = phoneDialCode ?? "+…";

  const onCountryChange = (countryCodeOrName: string) => {
    if (!countryCodeOrName) {
      set({ country: "", currency: "", timezone: "" });
      return;
    }
    const match = findCountryOption(countries, countryCodeOrName);
    if (!match) {
      set({ country: countryCodeOrName });
      return;
    }
    const previousDial = dialCodeForCountry(countries, value.country);
    const nextDial = match.dialCode || COUNTRY_DIAL_CODES[match.code.toUpperCase()] || null;
    set({
      country: match.name,
      currency: match.currencyCode,
      timezone: match.defaultTimezone,
      phone: withCountryDialCode(value.phone, previousDial, nextDial),
    });
  };

  const requireLegal = required.includes("legalName");
  const requireCin = required.includes("cin");
  const requireLogo = required.includes("logo");
  const countrySelectValue = selectedCountry?.code ?? (value.country.trim() ? value.country : "");
  const orphanCountry = value.country.trim() && !selectedCountry ? value.country.trim() : null;

  const isEditingDetails = !readOnly && (!onStartEdit || editingSection === "details");
  const isEditingLocation = !readOnly && (!onStartEdit || editingSection === "location");
  const detailsReadOnly = readOnly || !isEditingDetails;
  const locationReadOnly = readOnly || !isEditingLocation;

  return (
    <div className={`company-fields ${readOnly ? "is-readonly" : ""}`}>
      <SettingsFold
        title="Company details"
        subtitle="Basic information about your organization."
        icon={<Building2 size={20} />}
        actions={
          !readOnly && !isEditingDetails && onStartEdit ? (
            <button
              type="button"
              className="company-section-edit-btn"
              onClick={(e) => {
                e.stopPropagation();
                onStartEdit("details");
              }}
            >
              <SquarePen size={14} aria-hidden />
              Edit
            </button>
          ) : null
        }
        defaultOpen={detailsDefaultOpen}
        openWhen={isEditingDetails}
        nested
      >
        {
          <fieldset className="company-block company-block-with-logo" disabled={detailsReadOnly}>
            <legend className="sr-only">Company details</legend>
            <div className="company-fields-col">
              <div className="grid-2">
                <label>
                  <span className="field-label">
                    ENTITY NAME
                    {requireLegal ? (
                      <span className="req" aria-hidden="true">
                        *
                      </span>
                    ) : null}
                  </span>
                  <input
                    value={value.legalName}
                    onChange={(e) => set({ legalName: e.target.value })}
                    placeholder="Enter entity name"
                    required={requireLegal}
                    aria-required={requireLegal}
                    aria-invalid={highlightMissing && requireLegal && !value.legalName.trim()}
                    className={
                      highlightMissing && requireLegal && !value.legalName.trim()
                        ? "is-invalid"
                        : undefined
                    }
                  />
                </label>
                <label>
                  <span className="field-label">
                    CIN
                    {requireCin ? (
                      <span className="req" aria-hidden="true">
                        *
                      </span>
                    ) : null}
                  </span>
                  <input
                    value={value.cin}
                    onChange={(e) => set({ cin: e.target.value.toUpperCase() })}
                    placeholder={
                      isIndiaCountry(value.country)
                        ? "e.g. U12345MH2020PTC123456"
                        : "e.g. Corporate / Registration ID"
                    }
                    required={requireCin}
                    aria-required={requireCin}
                  />
                </label>
              </div>
              <div className="company-details-row">
                <label>
                  <span className="field-label">INDUSTRY</span>
                  <input
                    value={value.industry}
                    onChange={(e) => set({ industry: e.target.value })}
                    placeholder="e.g. Technology, Retail, Healthcare"
                  />
                </label>
                {parentCompanyName !== undefined ? (
                  <label>
                    <span className="field-label">PARENT COMPANY</span>
                    <input
                      value={parentCompanyName}
                      onChange={(e) => onParentCompanyChange?.(e.target.value)}
                      placeholder="e.g. Parent entity or holding company"
                    />
                  </label>
                ) : (
                  detailsExtra
                )}
              </div>
            </div>
            <aside className="company-logo-col">
              <LogoControl
                previewUrl={preview}
                alt="Entity logo"
                readOnly={detailsReadOnly}
                caption={requireLogo ? "Entity logo *" : "Entity logo"}
                emptyLabel="Add logo"
                hint="PNG/JPG • Max 2MB"
                showUpdateAction={false}
                onPicked={(file) => {
                  set({ logoFile: file, logoUrl: null });
                  onError?.("");
                }}
                onRemove={() => set({ logoFile: null, logoUrl: null })}
                onError={(message) => onError?.(message)}
              />
            </aside>
          </fieldset>
        }
        {!readOnly && isEditingDetails && onSave && onCancelEdit ? (
          <div className="company-fold-actions">
            <button
              type="button"
              className="company-cancel-btn"
              onClick={onCancelEdit}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="button" className="company-save-btn" onClick={onSave} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        ) : null}
      </SettingsFold>

      {showContact ? (
        <SettingsFold title="Contact information" nested>
          <fieldset className="company-block" disabled={readOnly}>
            <legend className="sr-only">Contact information</legend>
            <div className="grid-2">
              <label>
                Website
                <input
                  value={value.website}
                  onChange={(e) => set({ website: e.target.value })}
                  placeholder="https://"
                  readOnly={readOnly}
                  tabIndex={readOnly ? -1 : undefined}
                />
              </label>
              <label>
                Phone
                <input
                  value={value.phone}
                  onChange={(e) => set({ phone: e.target.value })}
                  placeholder={phonePlaceholder}
                  inputMode="tel"
                  autoComplete="tel"
                  readOnly={readOnly}
                  tabIndex={readOnly ? -1 : undefined}
                />
              </label>
            </div>
          </fieldset>
        </SettingsFold>
      ) : null}

      <SettingsFold
        title="Location"
        subtitle="Primary office locations of your organization."
        icon={<Globe size={20} />}
        defaultOpen
        actions={
          !readOnly && !isEditingLocation && onStartEdit ? (
            <button
              type="button"
              className="company-section-edit-btn"
              onClick={(e) => {
                e.stopPropagation();
                onStartEdit("location");
              }}
            >
              <SquarePen size={14} aria-hidden />
              Edit
            </button>
          ) : null
        }
        openWhen={isEditingLocation}
        nested
      >
        {
          <fieldset className="company-block" disabled={locationReadOnly}>
            <legend className="sr-only">Location</legend>
            <div className="grid-3">
              <label>
                <span className="field-label">
                  Country of Incorporation
                  {!readOnly ? (
                    <span className="req" aria-hidden="true">
                      *
                    </span>
                  ) : null}
                </span>
                <Select
                  value={countrySelectValue}
                  onChange={onCountryChange}
                  disabled={locationReadOnly}
                  placeholder="Select country"
                  options={[
                    { value: "", label: "Select country" },
                    ...(orphanCountry ? [{ value: orphanCountry, label: orphanCountry }] : []),
                    ...countries.map((country) => ({ value: country.code, label: country.name })),
                  ]}
                />
              </label>
              <label>
                <span className="field-label">Country of Operation</span>
                <Select
                  value={value.operatingCountry}
                  onChange={(next) => {
                    set({ operatingCountry: next });
                  }}
                  disabled={locationReadOnly}
                  placeholder="Select country"
                  options={[
                    { value: "", label: "Select country" },
                    ...countries.map((country) => ({ value: country.code, label: country.name })),
                  ]}
                />
              </label>
              <label>
                <span className="field-label">
                  Timezone
                  {!readOnly && Boolean(value.country) ? (
                    <span className="req" aria-hidden="true">
                      *
                    </span>
                  ) : null}
                </span>
                <Select
                  value={value.timezone}
                  onChange={(next) => {
                    set({ timezone: next });
                  }}
                  disabled={locationReadOnly}
                  placeholder="Select timezone"
                  options={[
                    { value: "", label: "Select timezone" },
                    ...timezoneOptions.map((zone) => ({ value: zone, label: zone })),
                  ]}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                <span className="field-label">City</span>
                <input
                  value={value.city}
                  onChange={(e) => {
                    set({ city: e.target.value });
                  }}
                  placeholder="e.g. Mumbai"
                  readOnly={locationReadOnly}
                  tabIndex={locationReadOnly ? -1 : undefined}
                />
              </label>
              <label>
                <span className="field-label">PIN code</span>
                <input
                  value={value.postalCode}
                  onChange={(e) => {
                    set({ postalCode: e.target.value });
                  }}
                  placeholder="e.g. 400001"
                  readOnly={locationReadOnly}
                  tabIndex={locationReadOnly ? -1 : undefined}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                <span className="field-label">Address</span>
                <input
                  value={value.addressLine1}
                  onChange={(e) => {
                    set({ addressLine1: e.target.value });
                  }}
                  placeholder="Street address, building, suite"
                  readOnly={locationReadOnly}
                  tabIndex={locationReadOnly ? -1 : undefined}
                />
              </label>
              <label>
                <span className="field-label">Address line 2</span>
                <input
                  value={value.addressLine2}
                  onChange={(e) => {
                    set({ addressLine2: e.target.value });
                  }}
                  placeholder="Apartment, suite, unit (optional)"
                  readOnly={locationReadOnly}
                  tabIndex={locationReadOnly ? -1 : undefined}
                />
              </label>
            </div>
          </fieldset>
        }
        {!readOnly && isEditingLocation && onSave && onCancelEdit ? (
          <div className="company-fold-actions">
            <button
              type="button"
              className="company-cancel-btn"
              onClick={onCancelEdit}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="button" className="company-save-btn" onClick={onSave} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        ) : null}
      </SettingsFold>

      {showFinancial ? (
        <SettingsFold title="Financial details" nested>
          <fieldset className="company-block" disabled={readOnly}>
            <legend className="sr-only">Financial details</legend>
            <div className="grid-3">
              <label>
                <FieldLabel>Currency</FieldLabel>
                <Select
                  value={value.currency}
                  onChange={(next) => set({ currency: next })}
                  disabled={readOnly}
                  placeholder="Select currency"
                  options={[{ value: "", label: "Select currency" }, ...currencyOptions]}
                />
              </label>
              <label>
                Fiscal year starts
                <Select
                  value={value.fiscalYearStartMonth}
                  onChange={(next) => set({ fiscalYearStartMonth: next })}
                  disabled={readOnly}
                  placeholder="Not set"
                  options={[
                    { value: "", label: "Not set" },
                    ...MONTHS.map((month, index) => ({ value: String(index + 1), label: month })),
                  ]}
                />
              </label>
              <label>
                Tax / GST ID
                <input
                  value={value.taxId}
                  onChange={(e) => set({ taxId: e.target.value })}
                  placeholder="Optional"
                  readOnly={readOnly}
                  tabIndex={readOnly ? -1 : undefined}
                />
              </label>
            </div>
          </fieldset>
        </SettingsFold>
      ) : null}
    </div>
  );
}
