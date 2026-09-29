import { useId, useMemo, useState } from "react";
import { COUNTRY_DIAL_CODES, dialCodeForCountry, type CountryOption } from "../lib/country-options";

const countryFlag = (isoCode: string) => {
  if (!isoCode || isoCode.length !== 2) return "";
  const codePoints = isoCode
    .toUpperCase()
    .split("")
    .map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
};

export type PhoneInputProps = {
  value: string;
  onChange: (value: string) => void;
  countries: CountryOption[];
  country?: string | null;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  id?: string;
  name?: string;
};

export default function PhoneInput({
  value,
  onChange,
  countries,
  country = "IN",
  placeholder = "98765 43210",
  required = false,
  disabled = false,
  autoComplete = "tel",
  id,
  name,
}: PhoneInputProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const [focused, setFocused] = useState(false);

  // Build dial options list from countries catalog and fallback codes
  const dialOptions = useMemo(() => {
    const list: Array<{ code: string; dial: string; name: string; flag: string }> = [];
    const seen = new Set<string>();

    // Priority countries
    const priority = ["IN", "US", "GB", "AE", "SG", "CA", "AU", "DE", "FR"];

    const addCountry = (c: CountryOption) => {
      const dial = c.dialCode || COUNTRY_DIAL_CODES[c.code.toUpperCase()];
      if (!dial) return;
      const key = `${c.code.toUpperCase()}-${dial}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        code: c.code.toUpperCase(),
        dial,
        name: c.name,
        flag: countryFlag(c.code),
      });
    };

    // First add priority countries if present
    for (const code of priority) {
      const match = countries.find((c) => c.code.toUpperCase() === code);
      if (match) addCountry(match);
    }

    // Then add all others
    for (const c of countries) {
      addCountry(c);
    }

    // Fallback if list empty
    if (!list.length) {
      list.push({ code: "IN", dial: "+91", name: "India", flag: "🇮🇳" });
    }

    return list;
  }, [countries]);

  // Determine current dial code and national digits from value
  const defaultDial = useMemo(
    () => dialCodeForCountry(countries, country) || "+91",
    [countries, country],
  );

  const { activeDial, nationalDigits } = useMemo(() => {
    const trimmed = (value || "").trim();
    if (!trimmed) {
      return { activeDial: defaultDial, nationalDigits: "" };
    }

    // Find longest matching dial code
    const sortedDials = [...new Set(dialOptions.map((o) => o.dial))].toSorted(
      (a, b) => b.length - a.length,
    );

    for (const dial of sortedDials) {
      const normalizedDial = dial.replace(/\D/g, "");
      const normalizedValue = trimmed.replace(/\D/g, "");

      if (trimmed.startsWith(dial)) {
        return {
          activeDial: dial,
          nationalDigits: trimmed.slice(dial.length).trim(),
        };
      }

      if (trimmed.startsWith("+") && normalizedValue.startsWith(normalizedDial)) {
        return {
          activeDial: dial,
          nationalDigits: trimmed.replace(new RegExp(`^\\+?${normalizedDial}[\\s-]*`), "").trim(),
        };
      }
    }

    // No dial code match, raw number
    return {
      activeDial: defaultDial,
      nationalDigits: trimmed.startsWith("+") ? trimmed.slice(1).trim() : trimmed,
    };
  }, [value, defaultDial, dialOptions]);

  const activeOption = useMemo(
    () =>
      dialOptions.find((o) => o.dial === activeDial) ||
      dialOptions.find((o) => o.code === (country || "IN").toUpperCase()) ||
      dialOptions[0],
    [dialOptions, activeDial, country],
  );

  const handleDialChange = (newDial: string) => {
    if (!nationalDigits) {
      onChange(newDial);
    } else {
      onChange(`${newDial} ${nationalDigits}`.trim());
    }
  };

  const handleNumberChange = (rawInput: string) => {
    // Keep numbers and spaces
    const cleaned = rawInput.replace(/[^\d\s-]/g, "");
    if (!cleaned.trim()) {
      onChange("");
    } else {
      onChange(`${activeDial} ${cleaned}`.trim());
    }
  };

  return (
    <div
      className={`phone-input-field${focused ? " is-focused" : ""}${disabled ? " is-disabled" : ""}`}
    >
      <div className="phone-dial-picker">
        <span className="phone-dial-flag" aria-hidden="true">
          {activeOption?.flag || "🌐"}
        </span>
        <span className="phone-dial-code">{activeDial}</span>
        <span className="phone-dial-arrow" aria-hidden="true">
          ▾
        </span>
        <select
          className="phone-dial-native-select"
          value={activeDial}
          onChange={(e) => handleDialChange(e.target.value)}
          disabled={disabled}
          aria-label="Country calling code"
          tabIndex={0}
        >
          {dialOptions.map((opt) => (
            <option key={`${opt.code}-${opt.dial}`} value={opt.dial}>
              {opt.flag} {opt.name} ({opt.dial})
            </option>
          ))}
        </select>
      </div>

      <div className="phone-input-separator" aria-hidden="true" />

      <input
        type="tel"
        id={inputId}
        name={name}
        className="phone-number-input"
        value={nationalDigits}
        onChange={(e) => handleNumberChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        inputMode="tel"
      />
    </div>
  );
}
