import { COUNTRY_DIAL_CODES, splitPhone } from "../lib/country-options";

const DIAL_CHOICES = Object.entries(COUNTRY_DIAL_CODES)
  .map(([code, dial]) => ({ code, dial }))
  .toSorted((a, b) => a.dial.localeCompare(b.dial) || a.code.localeCompare(b.code));

const COUNTRY_NAMES: Record<string, string> = {
  IN: "India",
  US: "United States",
  GB: "United Kingdom",
  AE: "UAE",
  SG: "Singapore",
  DE: "Germany",
  FR: "France",
  AU: "Australia",
  CA: "Canada",
  JP: "Japan",
  CN: "China",
  NL: "Netherlands",
  IE: "Ireland",
  SA: "Saudi Arabia",
  ZA: "South Africa",
};

export default function PhoneDialField({
  value,
  onChange,
  disabled = false,
  required = false,
  suggestedDial,
  placeholder = "98765 43210",
  className = "",
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  required?: boolean;
  suggestedDial?: string | null;
  placeholder?: string;
  className?: string;
}) {
  const fallback = suggestedDial || "+91";
  const parsed = splitPhone(value, fallback);

  const emit = (dial: string, national: string) => {
    const rest = national.trim();
    onChange(rest ? `${dial} ${rest}` : dial);
  };

  return (
    <div className={`phone-dial-field${className ? ` ${className}` : ""}`}>
      <select
        aria-label="Country code"
        value={parsed.dial}
        disabled={disabled}
        onChange={(event) => emit(event.target.value, parsed.national)}
      >
        {DIAL_CHOICES.map((row) => (
          <option key={`${row.code}-${row.dial}`} value={row.dial}>
            {row.dial} {COUNTRY_NAMES[row.code] || row.code}
          </option>
        ))}
      </select>
      <input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={parsed.national}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onChange={(event) => emit(parsed.dial, event.target.value)}
      />
    </div>
  );
}
