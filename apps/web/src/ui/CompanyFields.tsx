import type { ChangeEvent } from "react";
import { CURRENCIES, MONTHS, TIMEZONES, type CompanyForm, readLogoFile } from "../lib/org";

type Props = {
  value: CompanyForm;
  onChange: (value: CompanyForm) => void;
  onError?: (message: string) => void;
  required?: Array<"cin" | "legalName">;
};

export default function CompanyFields({ value, onChange, onError, required = [] }: Props) {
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
          Legal name
          <input
            value={value.legalName}
            onChange={(e) => set({ legalName: e.target.value })}
            placeholder="Registered company name"
            required={required.includes("legalName")}
            aria-required={required.includes("legalName")}
          />
        </label>
        <label>
          CIN
          <input
            value={value.cin}
            onChange={(e) => set({ cin: e.target.value.toUpperCase() })}
            placeholder="Corporate Identity Number"
            required={required.includes("cin")}
            aria-required={required.includes("cin")}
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
          <input
            value={value.country}
            onChange={(e) => set({ country: e.target.value })}
            placeholder="India"
          />
        </label>
      </div>
      <div className="grid-2">
        <label>
          City
          <input value={value.city} onChange={(e) => set({ city: e.target.value })} />
        </label>
        <label>
          Postal code
          <input value={value.postalCode} onChange={(e) => set({ postalCode: e.target.value })} />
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
            {TIMEZONES.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </label>
        <label>
          Currency
          <select value={value.currency} onChange={(e) => set({ currency: e.target.value })}>
            {CURRENCIES.map((code) => (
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
          <input value={value.taxId} onChange={(e) => set({ taxId: e.target.value })} />
        </label>
      </div>
    </div>
  );
}
