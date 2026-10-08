import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

const SELECT_OPEN_EVENT = "hrms-select-open";

let selectPassThroughInstalled = false;

/** A menu portaled above a later field swallows the click. Send that click to the dropdown underneath and let the open event close the menu that was covering it. */
function installSelectPassThrough() {
  if (selectPassThroughInstalled || typeof document === "undefined") return;
  selectPassThroughInstalled = true;
  document.addEventListener(
    "mousedown",
    (event) => {
      if (event.button !== 0) return;
      const menus = [...document.querySelectorAll<HTMLElement>(".custom-select-menu.is-portaled")];
      if (!menus.length) return;
      const target = event.target as Node | null;
      if (!menus.some((menu) => target && menu.contains(target))) return;
      const previous = menus.map((menu) => menu.style.pointerEvents);
      for (const menu of menus) menu.style.pointerEvents = "none";
      const under = document.elementFromPoint(event.clientX, event.clientY);
      menus.forEach((menu, index) => {
        menu.style.pointerEvents = previous[index] ?? "";
      });
      const trigger = under?.closest<HTMLButtonElement>(".custom-select-trigger");
      if (!trigger || trigger.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      trigger.click();
    },
    true,
  );
}

export type SelectOption = { value: string; label: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean;
  compact?: boolean;
  /** Keep the menu the same width and left edge as the trigger. */
  matchTrigger?: boolean;
  id?: string;
  "aria-label"?: string;
  name?: string;
  className?: string;
  zIndex?: number;
};

export default function Select({
  value,
  onChange,
  options,
  placeholder = "Select",
  disabled = false,
  required = false,
  searchable = false,
  compact = false,
  matchTrigger = false,
  id,
  "aria-label": ariaLabel,
  name,
  className,
  zIndex = 400,
}: Props) {
  const generatedId = useId();
  const fieldId = id || generatedId;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({
    position: "fixed",
    visibility: "hidden",
    zIndex,
  });

  const selected = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const showSearch = searchable || options.length > 12;
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(term) || option.value.toLowerCase().includes(term),
    );
  }, [options, query]);

  useEffect(() => {
    installSelectPassThrough();
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setMenuStyle((prev) => ({ ...prev, visibility: "hidden" }));
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    window.dispatchEvent(new CustomEvent(SELECT_OPEN_EVENT, { detail: fieldId }));
  }, [open, fieldId]);

  useEffect(() => {
    const onOtherOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== fieldId) setOpen(false);
    };
    window.addEventListener(SELECT_OPEN_EVENT, onOtherOpen);
    return () => window.removeEventListener(SELECT_OPEN_EVENT, onOtherOpen);
  }, [fieldId]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const root = rootRef.current;
      const menu = menuRef.current;
      if (!root) return;
      const trigger = root.getBoundingClientRect();
      const wanted = menu?.scrollHeight ?? Math.min(visible.length * 40 + 12, 480);
      const spaceBelow = window.innerHeight - trigger.bottom - 12;
      const spaceAbove = trigger.top - 12;
      const openAbove = spaceBelow < wanted && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, Math.min(wanted, openAbove ? spaceAbove : spaceBelow));
      const width = matchTrigger ? Math.max(trigger.width, 120) : Math.max(trigger.width, 168);
      const left = matchTrigger
        ? trigger.left
        : Math.min(Math.max(8, trigger.left), window.innerWidth - width - 8);
      const top = openAbove
        ? Math.max(8, trigger.top - maxHeight - 6)
        : Math.min(trigger.bottom + 6, window.innerHeight - maxHeight - 8);
      setMenuStyle({
        position: "fixed",
        top,
        left,
        width,
        maxHeight,
        right: "auto",
        zIndex,
        visibility: "visible",
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, visible.length, query, matchTrigger, zIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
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
      className={["custom-select", open ? "is-open" : "", compact ? "is-compact" : "", className]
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
      {open
        ? createPortal(
            <ul
              ref={menuRef}
              className={`custom-select-menu is-portaled${className ? ` ${className}-menu` : ""}`}
              role="listbox"
              id={listId}
              aria-labelledby={fieldId}
              style={menuStyle}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {showSearch ? (
                <li>
                  <input
                    className="custom-select-search"
                    type="text"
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
            </ul>,
            document.body,
          )
        : null}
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
