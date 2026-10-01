import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconSearch } from "../modules/admin/icons";

export type SearchableSelectOption = { value: string; label: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  id?: string;
};

export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "Select",
  searchPlaceholder = "Search",
  emptyMessage = "No matches",
  disabled = false,
  id,
}: Props) {
  const generatedId = useId();
  const fieldId = id || generatedId;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [panelStyle, setPanelStyle] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );

  const selected = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(term) || option.value.toLowerCase().includes(term),
    );
  }, [options, query]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPanelStyle(null);
      return;
    }
    const place = () => {
      const control = rootRef.current?.querySelector(".searchable-select-control");
      if (!(control instanceof HTMLElement)) return;
      const rect = control.getBoundingClientRect();
      setPanelStyle({ top: rect.bottom + 6, left: rect.left, width: rect.width });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

  const inputValue = open ? query : (selected?.label ?? "");

  return (
    <div
      className={`searchable-select searchable-select-combobox${open ? " is-open" : ""}${disabled ? " is-disabled" : ""}`}
      ref={rootRef}
    >
      <div className="searchable-select-control">
        <IconSearch className="searchable-select-leading" aria-hidden />
        <input
          ref={inputRef}
          id={fieldId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          disabled={disabled}
          placeholder={open ? searchPlaceholder : placeholder}
          value={inputValue}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (disabled) return;
            setOpen(true);
            if (selected) {
              setQuery("");
            }
          }}
        />
        {selected && !open && value ? (
          <button
            type="button"
            className="searchable-select-clear"
            aria-label="Clear selection"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("");
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            Clear
          </button>
        ) : null}
      </div>

      {open && !disabled ? (
        <div
          className="searchable-select-panel"
          id={listId}
          role="listbox"
          aria-labelledby={fieldId}
          style={
            panelStyle
              ? {
                  position: "fixed",
                  top: panelStyle.top,
                  left: panelStyle.left,
                  width: panelStyle.width,
                  right: "auto",
                }
              : undefined
          }
        >
          {query.trim() ? (
            <p className="searchable-select-meta">
              {visible.length
                ? `${visible.length} ${visible.length === 1 ? "country" : "countries"}`
                : emptyMessage}
            </p>
          ) : (
            <p className="searchable-select-meta">
              <span>Type to filter</span>
              <span>
                {options.length} {options.length === 1 ? "country" : "countries"}
              </span>
            </p>
          )}
          <ul>
            {visible.length ? (
              visible.map((option) => (
                <li key={option.value || "empty"}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    className={option.value === value ? "is-on" : ""}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick(option.value)}
                  >
                    <span>{option.label}</span>
                    {option.value ? <small>{option.value}</small> : null}
                  </button>
                </li>
              ))
            ) : (
              <li className="searchable-select-empty">{emptyMessage}</li>
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
