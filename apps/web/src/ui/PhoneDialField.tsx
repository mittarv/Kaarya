import { COUNTRY_DIAL_CODES, splitPhone } from "../lib/country-options";

const DIAL_CHOICES = [...new Set(Object.values(COUNTRY_DIAL_CODES))].toSorted((a, b) =>
  a.localeCompare(b, undefined, { numeric: true }),
);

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
      <select
        aria-label="Country code"
        value={parsed.dial}
        disabled={disabled}
        onChange={(event) => emit(event.target.value, parsed.national)}
      >
        {DIAL_CHOICES.map((dial) => (
          <option key={dial} value={dial}>
            {dial}
          </option>
        ))}
      </select>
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
