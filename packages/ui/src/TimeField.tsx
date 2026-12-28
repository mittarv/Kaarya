import { useId, useState, type ReactNode } from "react";
import Select from "./Select";
import { joinTime, splitTime, type TimeParts } from "./time";

const numbers = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => {
    const value = String(from + index).padStart(2, "0");
    return { value, label: value };
  });
const COLUMNS = [
  { key: "hour", name: "Hour", placeholder: "Hour", options: numbers(1, 12) },
  { key: "minute", name: "Minutes", placeholder: "Min", options: numbers(0, 59) },
  {
    key: "period",
    name: "AM or PM",
    placeholder: "AM/PM",
    options: ["AM", "PM"].map((value) => ({ value, label: value })),
  },
] as const;
const CLEAR = { value: "", label: "Clear" };

type Props = {
  label: ReactNode;
  labelClassName?: string;
  /** "HH:mm" in 24-hour time, or empty. */
  value: string;
  /** Gets "HH:mm", or an empty string until the hour, minutes and AM/PM are all chosen. */
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
};

/** 12-hour time entry. The browser's own time box follows each computer's settings instead. */
export default function TimeField({
  label,
  labelClassName = "time-field-label",
  value,
  onChange,
  required = false,
  disabled = false,
}: Props) {
  const labelId = useId();
  const [parts, setParts] = useState(() => splitTime(value));
  const incoming = splitTime(value);
  if (joinTime(incoming) !== joinTime(parts)) setParts(incoming);

  const started = Boolean(parts.hour || parts.minute || parts.period);
  const choose = (key: keyof TimeParts, next: string) => {
    const updated = next ? { ...parts, [key]: next } : splitTime("");
    setParts(updated);
    onChange(joinTime(updated));
  };

  return (
    <div className="time-field" role="group" aria-labelledby={labelId}>
      <span id={labelId} className={labelClassName}>
        {label}
      </span>
      <div className="time-field-parts">
        {COLUMNS.map((column) => (
          <Select
            key={column.key}
            aria-label={column.name}
            placeholder={column.placeholder}
            searchPlaceholder="Type"
            value={parts[column.key]}
            onChange={(next) => choose(column.key, next)}
            options={
              !required && parts[column.key] ? [CLEAR, ...column.options] : [...column.options]
            }
            // A half-chosen time must not be dropped silently, even in an optional field.
            required={required || started}
            disabled={disabled}
          />
        ))}
      </div>
      <small className="time-field-error">Choose the hour, minutes and AM or PM.</small>
    </div>
  );
}

type DateTimeProps = Omit<Props, "label" | "required"> & { dateLabel: string; timeLabel: string };

/** Optional date and 12-hour time. The value is "YYYY-MM-DDTHH:mm", or empty. */
export function DateTimeField({
  dateLabel,
  timeLabel,
  labelClassName = "time-field-label",
  value,
  onChange,
  disabled = false,
}: DateTimeProps) {
  const dateId = useId();
  const [parts, setParts] = useState({ date: value.slice(0, 10), time: value.slice(11, 16) });
  const join = (next: typeof parts) => (next.date && next.time ? `${next.date}T${next.time}` : "");
  if (join(parts) !== value.slice(0, 16)) {
    setParts({ date: value.slice(0, 10), time: value.slice(11, 16) });
  }
  const update = (next: typeof parts) => {
    setParts(next);
    onChange(join(next));
  };

  return (
    <div className="date-time-field">
      <div className="time-field">
        <label htmlFor={dateId} className={labelClassName}>
          {dateLabel}
        </label>
        <input
          id={dateId}
          type="date"
          value={parts.date}
          onChange={(event) => update({ ...parts, date: event.target.value })}
          required={Boolean(parts.time)}
          disabled={disabled}
        />
      </div>
      <TimeField
        label={timeLabel}
        labelClassName={labelClassName}
        value={parts.time}
        onChange={(time) => update({ ...parts, time })}
        required={Boolean(parts.date)}
        disabled={disabled}
      />
    </div>
  );
}
