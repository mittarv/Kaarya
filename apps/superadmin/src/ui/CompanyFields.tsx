import type { ChangeEvent } from "react";
import {
  CURRENCIES,
  CURRENCY_LABELS,
  MONTHS,
  TIMEZONES,
  type CompanyForm,
  readLogoFile,
} from "../lib/org";
import SearchableSelect from "./SearchableSelect";

type Props = {
  value: CompanyForm;
  onChange: (value: CompanyForm) => void;
  onError?: (message: string) => void;
};

export default function CompanyFields({ value, onChange, onError }: Props) {
  const preview = value.logoDataUrl || value.logoUrl;

  const set = (patch: Partial<CompanyForm>) => onChange({ ...value, ...patch });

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
          Entity name
          <input
            value={value.legalName}
            onChange={(e) => set({ legalName: e.target.value })}
            placeholder="Entity name"
          />
        </label>
        <label>
          Industry
          <input
            value={value.industry}
            onChange={(e) => set({ industry: e.target.value })}
            placeholder="Industry"
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          Website
          <input
            value={value.website}
            onChange={(e) => set({ website: e.target.value })}
            placeholder="https://"
          />
        </label>
        <label>
          Phone
          <input
            value={value.phone}
            onChange={(e) => set({ phone: e.target.value })}
            placeholder="+…"
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          Country of Incorporation
          <input
            value={value.country}
            onChange={(e) => set({ country: e.target.value })}
            placeholder="India"
          />
        </label>
        <label>
          City
          <input value={value.city} onChange={(e) => set({ city: e.target.value })} />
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
          Postal code
          <input value={value.postalCode} onChange={(e) => set({ postalCode: e.target.value })} />
        </label>
        <label>
          Timezone
          <SearchableSelect
            value={value.timezone}
            onChange={(timezone) => set({ timezone })}
            placeholder="Select timezone"
            searchPlaceholder="Search timezones"
            itemLabel="timezones"
            options={TIMEZONES.map((zone) => ({ value: zone, label: zone }))}
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          Currency
          <SearchableSelect
            value={value.currency}
            onChange={(currency) => set({ currency })}
            placeholder="Select currency"
            searchPlaceholder="Search currencies"
            itemLabel="currencies"
            options={CURRENCIES.map((code) => ({
              value: code,
              label: CURRENCY_LABELS[code] ?? code,
            }))}
          />
        </label>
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
      </div>
      <div className="grid-2">
        <label>
          Tax / GST ID
          <input value={value.taxId} onChange={(e) => set({ taxId: e.target.value })} />
        </label>
        <label>
          Registration number
          <input
            value={value.registrationNumber}
            onChange={(e) => set({ registrationNumber: e.target.value })}
          />
        </label>
      </div>
    </div>
  );
}
