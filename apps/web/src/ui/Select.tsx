import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

export type SelectOption = { value: string; label: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
  id?: string;
  "aria-label"?: string;
  name?: string;
  className?: string;
};

export default function Select({
  value,
  onChange,
  options,
  placeholder = "Select",
  disabled = false,
  required = false,
  compact = false,
  id,
  "aria-label": ariaLabel,
  name,
  className,
}: Props) {
  const generatedId = useId();
  const fieldId = id || generatedId;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const [query, setQuery] = useState("");

  const selected = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const searchable = options.length > 12;
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(term) || option.value.toLowerCase().includes(term),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setAlignEnd(false);
      return;
    }
    const root = rootRef.current;
    const menu = menuRef.current;
    if (!root || !menu) return;
    const trigger = root.getBoundingClientRect();
    const menuBox = menu.getBoundingClientRect();
    setAlignEnd(trigger.left + menuBox.width > window.innerWidth - 8);
  }, [open, visible.length, query]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div
      className={[
        "custom-select",
        open ? "is-open" : "",
        alignEnd ? "is-align-end" : "",
        compact ? "is-compact" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      ref={rootRef}
    >
      <input
        className="sr-only"
        id={fieldId}
        name={name}
        value={value}
        required={required}
        tabIndex={-1}
        aria-hidden
        onChange={() => undefined}
      />
      <button
        type="button"
        className="custom-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={ariaLabel ? undefined : fieldId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((current) => !current);
        }}
      >
        <span className={selected?.value ? "" : "is-placeholder"}>
          {selected?.label || placeholder}
        </span>
        <span className="custom-select-chevron" aria-hidden>
          <ChevronDown size={16} strokeWidth={2.2} />
        </span>
      </button>
      {open ? (
        <ul
          ref={menuRef}
          className="custom-select-menu"
          role="listbox"
          id={listId}
          aria-labelledby={fieldId}
        >
          {searchable ? (
            <li>
              <input
                className="custom-select-search"
                type="search"
                value={query}
                placeholder="Search"
                aria-label="Search options"
                onChange={(event) => setQuery(event.target.value)}
                onMouseDown={(event) => event.stopPropagation()}
                autoFocus
              />
            </li>
          ) : null}
          {visible.length ? (
            visible.map((option) => (
              <li key={option.value || "empty"}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={option.value === value ? "is-on" : ""}
                  onClick={() => pick(option.value)}
                >
                  {option.label}
                </button>
              </li>
            ))
          ) : (
            <li>
              <button type="button" disabled>
                No matches
              </button>
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}

export const GENDER_OPTIONS: SelectOption[] = [
  { value: "", label: "Select" },
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "non_binary", label: "Non-binary" },
  { value: "unspecified", label: "Prefer not to say" },
];
