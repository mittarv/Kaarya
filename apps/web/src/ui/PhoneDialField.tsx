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
  placeholder = "",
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
  const digitsOnly = (raw: string) => raw.replace(/\D/g, "");
  const nationalDigits = digitsOnly(parsed.national);

  const emit = (dial: string, national: string) => {
    const rest = digitsOnly(national);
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
        onChange={(dial) => emit(dial, nationalDigits)}
        options={DIAL_CHOICES}
        menuMinWidth={144}
      />
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="tel-national"
        maxLength={15}
        aria-label={ariaLabel}
        value={nationalDigits}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onChange={(event) => emit(parsed.dial, event.target.value)}
      />
    </div>
  );
}
