import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { api } from "../lib/api";
import { MONTHS, type CompanyForm, readLogoFile } from "../lib/org";

export type CountryOption = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
};

type Props = {
  value: CompanyForm;
  onChange: (value: CompanyForm) => void;
  onError?: (message: string) => void;
  required?: Array<"cin" | "legalName">;
};

export default function CompanyFields({ value, onChange, onError, required = [] }: Props) {
  const preview = value.logoDataUrl || value.logoUrl;
  const [countries, setCountries] = useState<CountryOption[]>([]);

  useEffect(() => {
    void api<{ success: true; data: CountryOption[] }>("/api/catalog/countries")
      .then((body) => {
        if (Array.isArray(body.data) && body.data.length > 0) {
          setCountries(body.data);
        }
      })
      .catch(() => {
        // Keep the form usable; avoid a blocking banner for catalog load.
      });
  }, []);

  const selectedCountry = useMemo(() => {
    const byName = countries.find((country) => country.name === value.country);
    if (byName) return byName;
    return countries.find((country) => country.code === value.country) ?? null;
  }, [countries, value.country]);

  const timezoneOptions = selectedCountry?.timezones?.length
    ? selectedCountry.timezones
    : value.timezone
      ? [value.timezone]
      : ["Asia/Kolkata"];

  const currencyOptions = useMemo(() => {
    const codes = new Set<string>(countries.map((country) => country.currencyCode));
    if (value.currency) codes.add(value.currency);
    return Array.from(codes).toSorted();
  }, [countries, value.currency]);

  const set = (patch: Partial<CompanyForm>) => onChange({ ...value, ...patch });

  const onCountryChange = (countryName: string) => {
    const match = countries.find((country) => country.name === countryName);
    if (!match) {
      set({ country: countryName });
      return;
    }
    set({
      country: match.name,
      currency: match.currencyCode,
      timezone: match.defaultTimezone,
    });
  };

  const onLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const logoDataUrl = await readLogoFile(file);
      set({ logoDataUrl });
      onError?.("");
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Could not read that image.");
    }
  };

  const requireLegal = required.includes("legalName");
  const requireCin = required.includes("cin");

  return (
    <div className="company-fields">
      <label className="logo-picker">
        {preview ? <img src={preview} alt="Organization logo preview" /> : <span>Add logo</span>}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          onChange={(event) => void onLogo(event)}
        />
      </label>
      <p className="hint">PNG, JPEG, WebP, or SVG. Optional, under 1.5 MB.</p>
      <div className="grid-2">
        <label>
          <span className="field-label">
            Legal name
            {requireLegal ? (
              <span className="req" aria-hidden="true">
                *
              </span>
            ) : null}
          </span>
          <input
            value={value.legalName}
            onChange={(e) => set({ legalName: e.target.value })}
            placeholder="Registered company name"
            required={requireLegal}
            aria-required={requireLegal}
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
            placeholder="Corporate Identity Number"
            required={requireCin}
            aria-required={requireCin}
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          Industry
          <input
            value={value.industry}
            onChange={(e) => set({ industry: e.target.value })}
            placeholder="Software, healthcare…"
          />
        </label>
        <label>
          Website
          <input
            value={value.website}
            onChange={(e) => set({ website: e.target.value })}
            placeholder="https://"
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          Phone
          <input
            value={value.phone}
            onChange={(e) => set({ phone: e.target.value })}
            placeholder="+91"
          />
        </label>
        <label>
          Country
          <select value={value.country} onChange={(e) => onCountryChange(e.target.value)} required>
            <option value="">Select country</option>
            {countries.map((country) => (
              <option key={country.code} value={country.name}>
                {country.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid-2">
        <label>
          City
          <input
            value={value.city}
            onChange={(e) => set({ city: e.target.value })}
            placeholder="Bengaluru"
          />
        </label>
        <label>
          Postal code
          <input
            value={value.postalCode}
            onChange={(e) => set({ postalCode: e.target.value })}
            placeholder="560001"
          />
        </label>
      </div>
      <label>
        Address
        <input
          value={value.addressLine1}
          onChange={(e) => set({ addressLine1: e.target.value })}
          placeholder="Line 1"
        />
      </label>
      <label>
        Address line 2
        <input
          value={value.addressLine2}
          onChange={(e) => set({ addressLine2: e.target.value })}
          placeholder="Optional"
        />
      </label>
      <div className="grid-2">
        <label>
          Timezone
          <select value={value.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {timezoneOptions.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </label>
        <label>
          Currency
          <select value={value.currency} onChange={(e) => set({ currency: e.target.value })}>
            {currencyOptions.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid-2">
        <label>
          Fiscal year starts
          <select
            value={value.fiscalYearStartMonth}
            onChange={(e) => set({ fiscalYearStartMonth: e.target.value })}
          >
            <option value="">Not set</option>
            {MONTHS.map((month, index) => (
              <option key={month} value={String(index + 1)}>
                {month}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tax / GST ID
          <input
            value={value.taxId}
            onChange={(e) => set({ taxId: e.target.value })}
            placeholder="Optional"
          />
        </label>
      </div>
    </div>
  );
}
