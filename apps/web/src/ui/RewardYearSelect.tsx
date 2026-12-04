import Select from "./Select";

type RewardYearSelectProps = {
  year: number;
  years: number[];
  onChange: (year: string) => void;
  label?: string;
  className?: string;
};

/** Reusable year selector for Rewards & Recognition, keeping the menu aligned to the trigger button. */
export default function RewardYearSelect({
  year,
  years,
  onChange,
  label = "Year",
  className = "",
}: RewardYearSelectProps) {
  return (
    <label className={`rr-year ${className}`.trim()} data-figma="Year selection">
      <span>{label}</span>
      <Select
        compact
        matchTrigger
        menuClassName="rr-year-menu"
        aria-label={label}
        value={String(year)}
        onChange={onChange}
        options={years.map((value) => ({
          value: String(value),
          label: String(value),
        }))}
      />
    </label>
  );
}
