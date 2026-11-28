import { findCountryOption } from "../lib/country-options";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import Select from "./Select";

type Props = {
  value: string;
  onChange: (next: string) => void;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  id?: string;
};

export default function CountrySelect({
  value,
  onChange,
  required = false,
  disabled = false,
  readOnly = false,
  placeholder = "Select country",
  id,
}: Props) {
  const countries = useCountryCatalog();
  const selected = findCountryOption(countries, value);
  const selectValue = selected?.code ?? (value.trim() ? value : "");
  const orphan = value.trim() && !selected ? value.trim() : null;

  return (
    <Select
      id={id}
      value={selectValue}
      onChange={onChange}
      required={required}
      disabled={disabled || readOnly}
      placeholder={placeholder}
      matchTrigger
      className="profile-select"
      menuClassName="profile-select-menu"
      options={[
        { value: "", label: placeholder },
        ...(orphan ? [{ value: orphan, label: orphan }] : []),
        ...countries.map((country) => ({ value: country.code, label: country.name })),
      ]}
    />
  );
}
