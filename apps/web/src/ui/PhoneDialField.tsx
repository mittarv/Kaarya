import { COUNTRY_DIAL_CODES, splitPhone } from "../lib/country-options";
import Select from "./Select";

const DIAL_CHOICES = [...new Set(Object.values(COUNTRY_DIAL_CODES))]
  .toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .map((dial) => ({ value: dial, label: dial }));

export default function PhoneDialField({
  value,
  onChange,
  disabled = false,
  required = false,
  suggestedDial,
  placeholder = "98765 43210",
  className = "",
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  required?: boolean;
  suggestedDial?: string | null;
  placeholder?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
}) {
  const fallback = suggestedDial || "+91";
  const parsed = splitPhone(value, fallback);

  const emit = (dial: string, national: string) => {
    const rest = national.trim();
    onChange(rest ? `${dial} ${rest}` : dial);
  };

  return (
    <div className={`phone-dial-field${className ? ` ${className}` : ""}`}>
      <Select
        className="phone-dial-select"
        aria-label="Country code"
        value={parsed.dial}
        displayLabel={parsed.dial}
        disabled={disabled}
        onChange={(dial) => emit(dial, parsed.national)}
        options={DIAL_CHOICES}
        menuMinWidth={144}
      />
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        aria-label={ariaLabel}
        value={parsed.national}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onChange={(event) => emit(parsed.dial, event.target.value)}
      />
    </div>
  );
}
