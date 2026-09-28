import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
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
  detailsExtra?: ReactNode;
  showFinancial?: boolean;
  showContact?: boolean;
};

export default function CompanyFields({
  value,
  onChange,
  onError,
  required = [],
  readOnly = false,
  detailsExtra,
  showFinancial = false,
  showContact = true,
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

  return (
    <div className={`company-fields ${readOnly ? "is-readonly" : ""}`}>
      <SettingsFold title="Company details" nested>
        <fieldset className="company-block company-block-with-logo" disabled={readOnly}>
          <legend className="sr-only">Company details</legend>
          <aside className="company-logo-col">
            <LogoControl
              previewUrl={preview}
              alt="Entity logo"
              readOnly={readOnly}
              caption={requireLogo ? "Entity logo *" : "Entity logo"}
              emptyLabel="Add"
              hint=""
              showUpdateAction={!readOnly}
              onPicked={(file) => {
                set({ logoFile: file, logoUrl: null });
                onError?.("");
              }}
              onRemove={readOnly ? undefined : () => set({ logoFile: null, logoUrl: null })}
              onError={(message) => onError?.(message)}
            />
          </aside>
          <div className="grid-2">
            <label>
              <span className="field-label">
                Entity name
                {requireLegal ? (
                  <span className="req" aria-hidden="true">
                    *
                  </span>
                ) : null}
              </span>
              <input
                value={value.legalName}
                onChange={(e) => set({ legalName: e.target.value })}
                placeholder="Entity name"
                required={!readOnly && requireLegal}
                aria-required={!readOnly && requireLegal}
                readOnly={readOnly}
              />
            </label>
            <label>
              <span className="field-label">
                {isIndiaCountry(value.country) ? "CIN" : "CIN / registration ID"}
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
                    ? "Optional Corporate Identity Number"
                    : "Optional registration ID"
                }
                required={!readOnly && requireCin}
                aria-required={!readOnly && requireCin}
                readOnly={readOnly}
              />
            </label>
          </div>
          <div className="company-details-row">
            <label>
              Industry
              <input
                value={value.industry}
                onChange={(e) => set({ industry: e.target.value })}
                placeholder="Industry"
                readOnly={readOnly}
              />
            </label>
            {detailsExtra}
          </div>
        </fieldset>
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
                />
              </label>
            </div>
          </fieldset>
        </SettingsFold>
      ) : null}

      <SettingsFold title="Location" nested>
        <fieldset className="company-block" disabled={readOnly}>
          <legend className="sr-only">Location</legend>
          <div className="grid-3">
            <label>
              <FieldLabel required={!readOnly}>Country of Incorporation</FieldLabel>
              <Select
                value={countrySelectValue}
                onChange={onCountryChange}
                required={!readOnly}
                disabled={readOnly}
                placeholder="Select country"
                options={[
                  { value: "", label: "Select country" },
                  ...(orphanCountry ? [{ value: orphanCountry, label: orphanCountry }] : []),
                  ...countries.map((country) => ({ value: country.code, label: country.name })),
                ]}
              />
            </label>
            <label>
              <FieldLabel>Country of Operation</FieldLabel>
              <Select
                value={value.operatingCountry}
                onChange={(next) => set({ operatingCountry: next })}
                disabled={readOnly}
                placeholder="Select country"
                options={[
                  { value: "", label: "Select country" },
                  ...countries.map((country) => ({ value: country.code, label: country.name })),
                ]}
              />
            </label>
            <label>
              <FieldLabel required={!readOnly && Boolean(value.country)}>Timezone</FieldLabel>
              <Select
                value={value.timezone}
                onChange={(next) => set({ timezone: next })}
                required={!readOnly && Boolean(value.country)}
                disabled={readOnly}
                placeholder="Select timezone"
                options={[
                  { value: "", label: "Select timezone" },
                  ...timezoneOptions.map((zone) => ({ value: zone, label: zone })),
                ]}
              />
            </label>
            <label>
              City
              <input
                value={value.city}
                onChange={(e) => set({ city: e.target.value })}
                placeholder="City"
                readOnly={readOnly}
              />
            </label>
          </div>
          <div className="grid-3">
            <label>
              {selectedCountry?.postalLabel || "Postal code"}
              <input
                value={value.postalCode}
                onChange={(e) => set({ postalCode: e.target.value })}
                placeholder={selectedCountry?.postalHint || "Postal code"}
                readOnly={readOnly}
              />
            </label>
            <label>
              <FieldLabel required={!readOnly}>Address</FieldLabel>
              <input
                value={value.addressLine1}
                onChange={(e) => set({ addressLine1: e.target.value })}
                placeholder="Line 1"
                required={!readOnly}
                aria-required={!readOnly}
                readOnly={readOnly}
              />
            </label>
            <label>
              Address line 2
              <input
                value={value.addressLine2}
                onChange={(e) => set({ addressLine2: e.target.value })}
                placeholder="Optional"
                readOnly={readOnly}
              />
            </label>
          </div>
        </fieldset>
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
                />
              </label>
            </div>
          </fieldset>
        </SettingsFold>
      ) : null}
    </div>
  );
}
